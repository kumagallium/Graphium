// MCP Apps の画面を配る専用オリジン（<乱数>.localhost:<画面用ポート>）の登録簿と、親との相互確認（HMAC）。
// 設計: docs/internal/mcp-app-panel-origin-design-2026-12.md §3.2〜§3.4。
//
//   - MCP サーバーの id（名前ではない）ごとに乱数のホスト名を持つ。appdata の panel-origins.json に
//     保存して起動をまたぐ。「画面の保存領域を消す」は乱数を回すだけ（古いホストは 404 になる）
//   - 宣言（通信先ドメイン）は登録のたびに更新する。CSP は必ずこの宣言から組み立てる（クエリを読まない）
//   - HMAC: 起動ごとの画面用の乱数鍵（合言葉・desktopSidecarProof と別）。親は認証済みの API で
//     一回限りの nonce と期待する proof を受け取り、隔離ページは ?n=<nonce> から proof を作って ready に付ける。
//     親は一致を比べるだけで鍵を持たない
//
// ここは純粋寄りの登録簿だけ。待ち受けは panel-server.ts、本体側の API は routes/mcp-app-panel-origin.ts。

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sanitizeDeclaration, sanitizeDeclarationDetailed, type DroppedDomain, type PanelDeclaration } from "./panel-domains.js";

/** 画面用サーバーの既定ポート。環境変数 PANEL_PORT で変えられる（0 で待ち受けない）。
 *  選んだ理由: IANA のウェルノウン・登録ポートの代表的な用途と重ならず、OS の一時ポート帯
 *  （Linux 32768〜、macOS・Windows 49152〜）の外。Graphium の既存の口（3001・3002・5174・6006）や
 *  一般的な開発用ポート（3000・4173・5173・8000・8080・24678 など）とも別 */
export const DEFAULT_PANEL_PORT = 29517;

/** Tauri の予約名・登録済みプロトコル名（Windows では <名前>.localhost がローカル扱い）。乱数は衝突しないが念のため弾く */
const RESERVED_LABELS = new Set(["ipc", "tauri", "asset", "localhost", "www"]);

/** 本体（親）として常に許すオリジン（frame-ancestors の土台） */
export const TAURI_PARENT_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];

const MAX_SERVER_ID_CHARS = 256;
// 親のオリジンの上限。超えたら「最後に使ったのが古いもの」から落とす（配列は古い順＝先頭が一番古い）
const MAX_PARENT_ORIGINS = 16;
const NONCE_TTL_MS = 60_000;
const NONCE_MAX_PENDING = 256;
const FILE_VERSION = 1;

type Entry = { label: string; declaration: PanelDeclaration; parentOrigins: string[] };
// サーバー id はユーザー由来の文字列。普通のオブジェクトのキーにすると __proto__ などが効くので Map で持つ
type Store = { version: number; servers: Map<string, Entry> };

let dataDir: string | undefined;
let store: Store | undefined;

/** appdata の置き場所を設定する（起動時に 1 度。テストでは一時ディレクトリを渡す） */
export function setPanelDataDir(dir: string): void {
  dataDir = dir;
  store = undefined;
}

function filePath(): string {
  return join(dataDir ?? process.env.DATA_DIR ?? join(process.cwd(), "data"), "panel-origins.json");
}

function emptyStore(): Store {
  return { version: FILE_VERSION, servers: new Map() };
}

function isLabel(v: unknown): v is string {
  return typeof v === "string" && /^[a-z2-7]{26,63}$/.test(v) && !RESERVED_LABELS.has(v);
}

function load(): Store {
  if (store) return store;
  const path = filePath();
  const out = emptyStore();
  try {
    if (existsSync(path)) {
      const raw = JSON.parse(readFileSync(path, "utf8")) as { servers?: Record<string, Partial<Entry>> };
      const seen = new Set<string>();
      for (const [id, v] of Object.entries(raw.servers ?? {})) {
        // 壊れた行・重複した乱数は捨てる（乱数が 2 つの鍵で共有されないことを守る）
        if (!v || !isLabel(v.label) || seen.has(v.label) || id.length > MAX_SERVER_ID_CHARS) continue;
        seen.add(v.label);
        out.servers.set(id, {
          label: v.label,
          declaration: sanitizeDeclaration(v.declaration),
          parentOrigins: sanitizeParentOrigins(v.parentOrigins),
        });
      }
    }
  } catch {
    // 読めないときは空から始める（登録のたびに作り直される。保存領域は持ち越さない側に倒れる）
  }
  store = out;
  return out;
}

function save(): void {
  const path = filePath();
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  const st = load();
  // Object.fromEntries は __proto__ も普通の自前のキーとして作る
  writeFileSync(tmp, JSON.stringify({ version: st.version, servers: Object.fromEntries(st.servers) }), { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows 等で失敗しても動作は続ける
  }
}

/** base32（小文字・a-z2-7）、160 bit = 32 文字。DNS のラベル（63 文字まで）に収まる */
export function generatePanelLabel(): string {
  const bytes = randomBytes(20);
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

function newUniqueLabel(s: Store): string {
  const used = new Set([...s.servers.values()].map((e) => e.label));
  for (;;) {
    const label = generatePanelLabel();
    if (!used.has(label) && isLabel(label)) return label;
  }
}

/** 親のオリジン（frame-ancestors に入れる）。http(s) のオリジンの形だけ。パス・ワイルドカード・Tauri 以外のスキームは捨てる */
export function sanitizeParentOrigins(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    try {
      const u = new URL(v);
      if ((u.protocol !== "http:" && u.protocol !== "https:") || u.origin !== v) continue;
      // 画面のオリジン自身（*.localhost）は親にしない
      // 末尾のドット（http://evil.localhost.）も同じ名前なので外してから見る
      const hn = u.hostname.replace(/\.$/, "");
      if (hn.endsWith(".localhost") && hn !== "localhost") continue;
      if (!out.includes(v)) out.push(v);
    } catch {
      // URL にならないものは捨てる
    }
  }
  return out.slice(0, MAX_PARENT_ORIGINS);
}

export function isValidServerId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= MAX_SERVER_ID_CHARS;
}

export type PanelRegistration = { serverId: string; label: string; declaration: PanelDeclaration; parentOrigins: string[] };

/**
 * 登録簿を書いてよいのは、画面用のポートを持っているプロセスだけ。
 * 取れなかった（unavailable）プロセスが書くと、ポートを持つ別のプロセスの登録簿を上書きしてしまう
 */
function mayWrite(): boolean {
  return status.available;
}

/**
 * サーバーを登録する（無ければ乱数を作る）。宣言は毎回置き換える（厳しい規則で検査し、落としたものは dropped で返す）。
 * 親のオリジンは使うたびに末尾へ寄せ、上限（16）を超えたら先頭＝最後に使ったのが古いものから落とす。
 * 戻り値のホスト名は乱数だけでできている（サーバー名・id を含まない）。
 * 画面用のポートを持たないプロセスでは何もせず null
 */
export function registerPanelOrigin(args: { serverId: string; declaration: unknown; parentOrigins?: unknown }): (PanelRegistration & { dropped: DroppedDomain[] }) | null {
  if (!mayWrite()) return null;
  const s = load();
  const { declaration, dropped } = sanitizeDeclarationDetailed(args.declaration);
  const incoming = sanitizeParentOrigins(args.parentOrigins);
  const prev = s.servers.get(args.serverId);
  const parentOrigins = [...(prev?.parentOrigins ?? [])];
  for (const o of incoming) {
    const i = parentOrigins.indexOf(o);
    if (i !== -1) parentOrigins.splice(i, 1);
    parentOrigins.push(o);
  }
  while (parentOrigins.length > MAX_PARENT_ORIGINS) parentOrigins.shift();
  const label = prev?.label ?? newUniqueLabel(s);
  s.servers.set(args.serverId, { label, declaration, parentOrigins });
  save();
  return { serverId: args.serverId, label, declaration, parentOrigins, dropped };
}

/** 乱数を回す（「画面の保存領域を消す」）。古いホストは登録から外れて 404 になる。未登録なら null */
export function rotatePanelOrigin(serverId: string): PanelRegistration | null {
  if (!mayWrite()) return null;
  const s = load();
  const prev = s.servers.get(serverId);
  if (!prev) return null;
  const label = newUniqueLabel(s);
  s.servers.set(serverId, { ...prev, label });
  save();
  // 回したことで古い乱数向けの未使用 nonce は意味を失う
  dropNoncesFor(`${prev.label}.localhost`);
  return { serverId, label, declaration: prev.declaration, parentOrigins: prev.parentOrigins };
}

/** 孤児の掃除: 対応表のうち、今ある MCP サーバー id に無い行を外す。外した id の一覧を返す */
export function prunePanelOrigins(liveServerIds: string[]): string[] {
  if (!mayWrite()) return [];
  const s = load();
  const live = new Set(liveServerIds);
  const removed: string[] = [];
  for (const [id, e] of [...s.servers]) {
    if (live.has(id)) continue;
    dropNoncesFor(`${e.label}.localhost`);
    s.servers.delete(id);
    removed.push(id);
  }
  if (removed.length > 0) save();
  return removed;
}

export function getPanelRegistration(serverId: string): PanelRegistration | null {
  const e = load().servers.get(serverId);
  return e ? { serverId, ...e } : null;
}

/** 正規化済みの Host（ポートなし・小文字）から登録を引く。<乱数>.localhost の完全一致だけ */
export function findPanelByHostname(hostname: string): PanelRegistration | null {
  const m = /^([a-z2-7]+)\.localhost$/.exec(hostname);
  if (!m) return null;
  for (const [serverId, e] of load().servers) {
    if (e.label === m[1]) return { serverId, ...e };
  }
  return null;
}

// ---- 親との相互確認（HMAC）----

// 起動ごとの画面用の乱数鍵。合言葉・desktopSidecarProof とは別（どちらからも導かない）
let proofKey = randomBytes(32);

/** テスト用: 鍵を作り直す */
export function resetPanelProofKeyForTest(): void {
  proofKey = randomBytes(32);
  pending.clear();
}

const PROOF_PREFIX = "graphium-panel-proof-v1:";

/** nonce とホスト（<乱数>.localhost）に結んだ proof。ホストを混ぜるので、別の画面の proof は使い回せない */
export function computePanelProof(nonce: string, hostname: string): string {
  return createHmac("sha256", proofKey).update(`${PROOF_PREFIX}${nonce}:${hostname}`, "utf8").digest("base64url");
}

/** 期待値と受け取った値の一致を定数時間で見る（違う長さ・未指定は false） */
export function panelProofMatches(given: unknown, expected: string): boolean {
  if (typeof given !== "string") return false;
  // バイト長で見る（文字数が同じでもバイト長が違うと timingSafeEqual は例外を投げる）
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const pending = new Map<string, { hostname: string; expires: number }>();

function dropNoncesFor(hostname: string): void {
  for (const [n, v] of pending) if (v.hostname === hostname) pending.delete(n);
}

function sweepNonces(now: number): void {
  for (const [n, v] of pending) if (v.expires <= now) pending.delete(n);
  // 上限を超えたら古いものから落とす（Map は挿入順）
  while (pending.size >= NONCE_MAX_PENDING) {
    const first = pending.keys().next().value;
    if (first === undefined) break;
    pending.delete(first);
  }
}

/** 一回限りの nonce と、期待する proof を出す（親が認証済みの API で受け取る）。未登録なら null */
export function issuePanelNonce(serverId: string, now = Date.now()): { nonce: string; proof: string; hostname: string } | null {
  const e = load().servers.get(serverId);
  if (!e) return null;
  const hostname = `${e.label}.localhost`;
  sweepNonces(now);
  const nonce = randomBytes(24).toString("base64url");
  pending.set(nonce, { hostname, expires: now + NONCE_TTL_MS });
  return { nonce, proof: computePanelProof(nonce, hostname), hostname };
}

/** 隔離ページを返すときに nonce を使い切る。期限切れ・使用済み・別のホスト向けなら null。成功なら proof */
export function consumePanelNonce(nonce: string, hostname: string, now = Date.now()): string | null {
  const v = pending.get(nonce);
  if (!v) return null;
  pending.delete(nonce);
  if (v.expires <= now || v.hostname !== hostname) return null;
  return computePanelProof(nonce, hostname);
}

// ---- 待ち受けの状態（panel-server.ts が更新し、API が読む）----

export type PanelServerStatus = { available: boolean; port: number | null; reason?: string };
let status: PanelServerStatus = { available: false, port: null, reason: "not-started" };

export function setPanelServerStatus(s: PanelServerStatus): void {
  status = s;
}
export function getPanelServerStatus(): PanelServerStatus {
  return status;
}

/** 環境変数から待ち受けポートを決める。0 は待ち受けない。不正な値は既定に戻さず「使えない」（黙って別のポートを開かない） */
export function resolvePanelPort(env: string | undefined): number | null {
  if (env === undefined || env === "") return DEFAULT_PANEL_PORT;
  if (!/^\d{1,5}$/.test(env)) return null;
  const n = Number(env);
  if (n === 0 || n > 65535) return null;
  return n;
}
