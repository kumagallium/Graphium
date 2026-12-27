// 画面の中で中核を動かすときの土台。端末に触る部分は Rust（src-tauri/src/core_host.rs）が持つ。
//
// 中核の読み書きの口は同期の約束なので、設定のファイルは起動時に全部読んで写しを持ち、
// 書き込みは写しを変えてから順番に Rust へ送る（loadTauriHost を待ってから中核を使うこと）。
//
// API キーの値はここには来ない。中核が受け取るのは引換券（graphium-credential:<id>）だけで、
// Rust が送る直前に、登録した宛先のときだけ本物に差し替える。守りの全体は docs/ARCHITECTURE.md §4.5。

import { Channel, invoke } from "@tauri-apps/api/core";
import { createMemoryHost } from "../server/host/memory.js";
import type { Host } from "../server/host/types.js";
import { ConnectionLostError, resendAfterSleep } from "./resend-after-sleep.js";
import { statusTextFor } from "./status-text.js";
import { ownGet, ownSet } from "../lib/own-table";

export const TICKET_PREFIX = "graphium-credential:";
/** 鍵が要らない接続先の印（settings の KEYLESS_PLACEHOLDER と同じ値） */
const KEYLESS = "local";
/** モデルの id → 引換券 の対応。秘密は入らない */
const REFS_FILE = "credential-refs.json";
const ROOT = "app-data:";

export type CredentialInfo = {
  id: string;
  kind: string;
  base: string;
  ticket: string;
  hasSecret: boolean;
  header: string | null;
  sse: boolean;
  keyless: boolean;
};

const files = new Map<string, string>();
let refs: Record<string, string> = {};
let credentials: CredentialInfo[] = [];
let root = ROOT;
/** あるのに読めなかったファイル。空とみなして上書きすると中身を失うので、次の起動まで書かない */
const unreadable = new Set<string>();
/** 対応表（REFS_FILE）が実際と食い違っているかもしれない印。ある間は札を片付けない */
const REFS_UNSURE = "graphium-core-refs-unsure";

function assertReadable(name: string): void {
  if (unreadable.has(name)) throw new Error(`Could not read ${name}. Restart the app and try again.`);
}

// ── 書き込み: 1 本の列に並べる（同じファイルの新旧が入れ替わらないように） ──
let writeQueue: Promise<void> = Promise.resolve();
function persist(name: string, text: string): void {
  assertReadable(name);
  files.set(name, text);
  writeQueue = writeQueue
    .then(() => invoke<void>("core_store_write", { name, text }))
    .catch((e) => {
      console.error(`[in-process] could not save ${name}:`, e);
      if (name === REFS_FILE) localStorage.setItem(REFS_UNSURE, "1");
    });
}
/** 並んでいる書き込みが済むのを待つ */
export function flushStore(): Promise<void> {
  return writeQueue;
}

// ── 外への通信 ──

type NetEvent = { type: "chunk"; data: string } | { type: "end" } | { type: "error"; message: string };

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException("The operation was aborted.", "AbortError");

/** 通信が切れた・つながらなかったときの Rust の文（core_host.rs の net_fetch と同じ） */
const CONNECTION_LOST = new Set([
  "The request failed.",
  "The connection timed out.",
  "Could not connect to the server.",
  "The response timed out.",
  "The response was cut off.",
]);
/** 公開の読み取りで、内向きの番地だったときの Rust の文（core_host.rs の BLOCKED と同じ） */
const BLOCKED = "This host is not allowed.";
function netError(message: string): Error {
  if (message === BLOCKED) return Object.assign(new Error(message), { name: "BlockedTargetError" });
  return CONNECTION_LOST.has(message) ? new ConnectionLostError(message) : new TypeError(message);
}

/** AI への問い合わせか（2 回送っても相手の状態は変わらない）。MCP の道具は含めない */
function isModelCall(request: Request): boolean {
  if (request.method !== "POST") return false;
  const under = (base: string) => request.url === base || request.url.startsWith(`${base.replace(/(?<!\/)\/+$/, "")}/`);
  if (credentials.some((c) => c.kind === "mcp" && under(c.base))) return false;
  const values = [...request.headers.values()].join("\n");
  return credentials.some((c) => c.kind !== "mcp" && values.includes(c.ticket));
}

/** Rust を通る fetch。AI への問い合わせは、アプリが隠れている間に切れたら送り直す */
export function createTauriFetch(timeoutMs: number): typeof globalThis.fetch {
  const send = createSingleFetch(timeoutMs);
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const signal = init?.signal ?? request.signal;
    if (!isModelCall(request)) return send(request, { signal });
    return resendAfterSleep(() => send(request.clone(), { signal }), signal);
  }) as typeof globalThis.fetch;
}

/** 公開の Web を読むだけの fetch（鍵なし・GET だけ。宛先は Rust がつなぐ直前に確かめる） */
export function createPublicFetch(timeoutMs: number): typeof globalThis.fetch {
  const send = createSingleFetch(timeoutMs, true);
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const signal = init?.signal ?? request.signal;
    let url = request.url;
    for (let hop = 0; hop <= 5; hop++) {
      const res = await send(new Request(url, { headers: request.headers }), { signal });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (location && (init?.redirect ?? "follow") === "follow") {
        // 転送先も 1 段ずつ Rust を通る（内向きの番地へ飛ばされたら、そこで止まる）
        void res.body?.cancel();
        url = new URL(location, url).href;
        continue;
      }
      // 組み立てた Response の url は空になる。記事の中の相対リンクの基準に使うので入れておく
      Object.defineProperty(res, "url", { value: url.split("#")[0] });
      return res;
    }
    throw new TypeError("Too many redirects");
  }) as typeof globalThis.fetch;
}

/** 1 回だけ送る。登録した宛先だけが通る（ほかは Rust が断る）。publicRead なら公開の読み取りとして送る */
function createSingleFetch(timeoutMs: number, publicRead = false): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const signal = init?.signal ?? request.signal;
    if (signal.aborted) throw abortReason(signal);

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const body = hasBody ? new Uint8Array(await request.arrayBuffer()) : null;
    if (signal.aborted) throw abortReason(signal);

    const id = crypto.randomUUID();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    let finished = false;
    const finish = () => {
      finished = true;
      signal.removeEventListener("abort", onAbort);
    };
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
      cancel() {
        if (finished) return;
        finish();
        void invoke("net_fetch_cancel", { id });
      },
    });
    let rejectHead: (reason: unknown) => void = () => {};
    const aborted = new Promise<never>((_, reject) => {
      rejectHead = reject;
    });
    aborted.catch(() => {});
    const onAbort = () => {
      if (finished) return;
      finish();
      const reason = abortReason(signal);
      controller.error(reason);
      rejectHead(reason);
      void invoke("net_fetch_cancel", { id });
    };
    signal.addEventListener("abort", onAbort, { once: true });

    const onEvent = new Channel<NetEvent>();
    onEvent.onmessage = (event) => {
      if (finished) return;
      if (event.type === "chunk") controller.enqueue(fromBase64(event.data));
      else if (event.type === "end") {
        finish();
        controller.close();
      } else {
        finish();
        controller.error(netError(event.message));
      }
    };

    let head: { status: number; headers: [string, string][] };
    try {
      head = await Promise.race([
        invoke<{ status: number; headers: [string, string][] }>("net_fetch", {
          request: {
            id,
            method: request.method,
            url: request.url,
            headers: [...request.headers.entries()],
            body: body && body.length ? toBase64(body) : null,
            timeoutMs,
            public: publicRead,
          },
          onEvent,
        }),
        aborted,
      ]);
    } catch (e) {
      if (signal.aborted) throw abortReason(signal);
      finish();
      throw netError(typeof e === "string" ? e : e instanceof Error ? e.message : "The request failed.");
    }
    return new Response(NULL_BODY_STATUS.has(head.status) ? null : stream, {
      status: head.status,
      statusText: statusTextFor(head.status),
      headers: head.headers,
    });
  }) as typeof globalThis.fetch;
}

// ── 鍵（引換券だけを扱う） ──

function setRef(id: string, value: string): void {
  assertReadable(REFS_FILE);
  if (value === "") {
    // 購読型の登録は空文字で来る。指す先を持たないだけにする
    delete refs[id];
  } else if (value === KEYLESS) {
    ownSet(refs, id, value);
  } else if (value.startsWith(TICKET_PREFIX)) {
    if (!credentials.some((c) => c.ticket === value && c.kind !== "mcp")) {
      throw new Error("This API key is not registered on this device. Enter the key again.");
    }
    ownSet(refs, id, value);
  } else {
    // 本物の鍵らしい値。中核を通って鍵が保存される道を塞ぐ
    throw new Error("Enter the API key with the system key sheet on this device.");
  }
  persist(REFS_FILE, JSON.stringify(refs, null, 2));
}

/** 札の一覧を読み直す（入力シートで新しい札ができたあとに呼ぶ） */
export async function refreshCredentials(): Promise<CredentialInfo[]> {
  credentials = await invoke<CredentialInfo[]>("credential_list");
  return credentials;
}

const fallback = createMemoryHost();

export const host: Host = {
  ...fallback,
  privateFiles: {
    readText: (name) => {
      assertReadable(name);
      return files.get(name) ?? null;
    },
    writeText: persist,
    describe: (name) => `${root}/${name}`,
    setRoot: (next) => {
      root = next;
    },
    getRoot: () => root,
  },
  secrets: {
    isEnabled: () => true,
    get: (id) => ownGet(refs, id) ?? null,
    set: setRef,
    delete: (id) => {
      assertReadable(REFS_FILE);
      delete refs[id];
      persist(REFS_FILE, JSON.stringify(refs, null, 2));
    },
  },
  net: {
    ...fallback.net,
    fetch: createTauriFetch(60_000),
    fetchPublic: createPublicFetch(60_000),
    // 名前は引けないが、Rust がつなぐ直前の番地を見る（内向きはすべて止める）
    checksTargetsOnConnect: true,
    createLongWaitFetch: createTauriFetch,
  },
};

/** 対応表を読む。形が違えば null */
function parseRefs(text: string | undefined): Record<string, string> | null {
  if (text === undefined) return {};
  try {
    const value: unknown = JSON.parse(text);
    const ok = typeof value === "object" && value !== null && !Array.isArray(value);
    return ok && Object.values(value).every((v) => typeof v === "string") ? (value as Record<string, string>) : null;
  } catch {
    return null;
  }
}

/** 起動時に 1 回。設定の写しと札の一覧を読み、どのモデルも指さなくなった札を片付ける */
export async function loadTauriHost(): Promise<void> {
  const stored = await invoke<{ files: Record<string, string>; unreadable: string[] }>("core_store_load");
  for (const [name, text] of Object.entries(stored.files)) files.set(name, text);
  for (const name of stored.unreadable) unreadable.add(name);
  await refreshCredentials();
  // 対応が読めないときは、札を消さない（鍵の入れ直しを強いないため）
  if (unreadable.has(REFS_FILE)) return;
  const parsed = parseRefs(files.get(REFS_FILE));
  refs = parsed ?? {};
  if (!parsed) localStorage.setItem(REFS_UNSURE, "1");
  if (localStorage.getItem(REFS_UNSURE)) return;
  const used = new Set(Object.values(refs));
  // MCP の引換券は、画面の保存領域にある接続先の設定が指している
  for (let i = 0; i < localStorage.length; i++) {
    const text = localStorage.getItem(localStorage.key(i) ?? "") ?? "";
    for (const m of text.matchAll(/graphium-credential:[0-9a-f]+/g)) used.add(m[0]);
  }
  const orphans = credentials.filter((c) => !used.has(c.ticket));
  for (const c of orphans) await invoke("credential_delete", { id: c.id }).catch(() => {});
  if (orphans.length) await refreshCredentials();
}
