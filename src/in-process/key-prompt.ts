// API キーを OS の入力シートで受け取る。値は Rust だけが持ち、ここには引換券が返る。

import { invoke } from "@tauri-apps/api/core";
import { getLocale, t } from "../i18n";
import { confirmAction } from "../ui/confirm-dialog";
import type { McpServerEntry } from "../features/settings/store";
import { refreshCredentials, TICKET_PREFIX } from "./host-tauri";
import { confirmSendConsent } from "./send-consent";
import { ownGet, ownSet } from "../lib/own-table";

export type KeyTarget = {
  kind: string;
  base: string;
  /** MCP: 鍵を入れるヘッダー名。無ければ Authorization: Bearer */
  header?: string;
  /** MCP: SSE 方式か */
  sse?: boolean;
  /** 鍵の無い接続先（宛先だけを確かめてもらう） */
  keyless?: boolean;
};

/** 入力シートを出す。文は Rust が決める（宛先を隠せないように）。やめたときは null */
export async function promptForCredential(target: KeyTarget): Promise<string | null> {
  // 何をどこへ送るかを先に見せて同意を取る（App Store 5.1.2(i)）。断られたら入力シートも出さない
  if (!(await confirmSendConsent({ kind: target.kind, base: target.base }))) return null;
  const ticket = await invoke<string | null>("credential_prompt", {
    target: { ...target, base: target.base.trim() || null },
    lang: getLocale(),
  });
  if (ticket) await refreshCredentials();
  return ticket;
}

const SECRET_HEADER = /key|token|secret|passw|pwd|auth|credential|jwt|signature|^sig$/i;
// ヘッダー名が鍵らしいか。core_host.rs の key_like_header（応答から消す対象）と同じ規則にする
const KEY_HEADER = new RegExp(`cookie|session|${SECRET_HEADER.source}`, "i");
// ヘッダーの値は既定で秘密として扱う（端末の保存領域に平文で残さない）。
// ここに挙げるのは秘密でないと分かっている名前と、鍵を入れられない名前（core_host.rs の normalize_header が断る）
const PUBLIC_HEADERS = new Set([
  "accept", "accept-charset", "accept-encoding", "accept-language", "cache-control", "content-type", "content-length",
  "user-agent", "host", "origin", "referer", "connection", "keep-alive", "transfer-encoding", "te", "trailer",
  "upgrade", "expect", "last-event-id",
]);
// 鍵ではありえない値（真偽値・日付・版番号・ごく短い語）。入力し直してもらう必要が無いので平文のまま。
// 名前が鍵らしいヘッダーには使わない
const NOT_A_KEY_VALUE = /^(true|false|\d{4}-\d{2}-\d{2}|v?\d{1,4}(\.\d{1,4}){0,3}|.{1,4})$/i;
// mcp- で始まる名前は MCP の通信が使うもので、鍵を持たせられない（core_host.rs の normalize_header が断る）。
// Mcp-Session-Id などを入力シートに回さないよう、cookie・session の規則は当てない
const isKeyHeader = (name: string) => {
  const n = name.trim().toLowerCase();
  return (n.startsWith("mcp-") ? SECRET_HEADER : KEY_HEADER).test(n);
};
const isSecretHeader = (name: string, value: string) => {
  const n = name.trim().toLowerCase();
  return isKeyHeader(n) || (!PUBLIC_HEADERS.has(n) && !n.startsWith("mcp-") && !NOT_A_KEY_VALUE.test(value.trim()));
};
// 送信の前に落とされる（使われない）ヘッダー。core_host.rs の drop_request_header のうち鍵が入りうる名前
const UNSENT_HEADERS = new Set(["cookie", "proxy-authorization", "proxy-connection"]);

/** URL のパスやクエリに、鍵らしい文字列があるか（知らせるためだけの目安。見落としはありうる） */
function urlMayContainKey(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const rest = `${u.pathname}${u.search}`;
  for (const [, name] of rest.matchAll(/(?<![^?&/;=])([^?&/;=]+)=[^&/;]+/g)) {
    if (SECRET_HEADER.test(name)) return true;
  }
  return rest.split(/[?&/;=]/).some((part) => {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part)) return true;
    const words = part.split(/[-_.~]/);
    // 単語をつないだだけの名前（my-server-2024 など）は鍵と見なさない
    if (words.every((w) => /^([A-Za-z]*|\d{1,8}|v\d+)$/.test(w))) return words.some((w) => w.length >= 32);
    return part.length >= 16 && /[A-Za-z]/.test(part) && /\d/.test(part);
  });
}

/** 同じ起動の中で、URL の鍵を知らせて続けると答えた URL */
const acceptedKeyUrls = new Set<string>();

async function confirmKeyInUrl(url: string): Promise<boolean> {
  if (!urlMayContainKey(url) || acceptedKeyUrls.has(url)) return true;
  const ok = await confirmAction(t("ipad.urlKey.message"), {
    confirmLabel: t("ipad.urlKey.continue"),
    cancelLabel: t("common.cancel"),
  });
  if (ok) acceptedKeyUrls.add(url);
  return ok;
}

/** テスト用: 知らせた記録を消す */
export function __resetKeyUrlNoticeForTest(): void {
  acceptedKeyUrls.clear();
}

const baseOf = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return null;
  }
};

/**
 * MCP の接続先 1 件を、引換券だけを持つ形にする。登録（利用者の確かめ）がまだなら、ここでシートを出す。
 * 貼られた鍵は使わずに捨て、シートで入れ直してもらう。やめたときは null。
 * publicValues は、公開の一覧が値まで決めているヘッダー（秘密でないので平文のまま）。
 */
export async function secureRemoteEntry(
  entry: McpServerEntry,
  publicValues: Record<string, string> = {},
): Promise<McpServerEntry | null> {
  if (entry.type !== "remote") return entry;
  const sse = entry.transport === "sse";
  const base = baseOf(entry.url);
  const known = await refreshCredentials();
  const usable = (value: string, header: string | null) =>
    value.startsWith(TICKET_PREFIX) &&
    known.some((c) => c.ticket === value && c.kind === "mcp" && c.hasSecret && c.base === base && c.sse === sse && c.header === header);
  const ask = (extra: Partial<KeyTarget>) => promptForCredential({ kind: "mcp", base: entry.url, sse, ...extra });
  // 入力シートが出ない変更（URL のクエリだけを足すなど）でも知らせる
  if (!(await confirmKeyInUrl(entry.url))) return null;

  // Authorization はヘッダー欄に書かれていても apiKey として扱う
  let apiKey = entry.apiKey ?? "";
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(entry.headers ?? {})) {
    if (name.toLowerCase() === "authorization") apiKey ||= value;
    // 使われないヘッダーは、平文で残さず捨てる
    else if (!UNSENT_HEADERS.has(name.trim().toLowerCase())) ownSet(headers, name, value);
  }

  let tickets = 0;
  for (const [name, value] of Object.entries(headers)) {
    if (!value.startsWith(TICKET_PREFIX)) {
      const published = ownGet(publicValues, name) === value && !isKeyHeader(name);
      if (!value || published || !isSecretHeader(name, value)) continue;
    }
    if (!usable(value, name.toLowerCase())) {
      const ticket = await ask({ header: name });
      if (!ticket) return null;
      ownSet(headers, name, ticket);
    }
    tickets++;
  }
  if (apiKey && !usable(apiKey, null)) {
    // 鍵の無い接続先の URL を変えたときは、鍵を求めずに宛先だけを確かめ直す
    const old = known.find((c) => c.ticket === apiKey);
    const ticket = await ask(old?.keyless ? { keyless: true } : {});
    if (!ticket) return null;
    apiKey = ticket;
  }
  if (!apiKey && tickets === 0) {
    const ticket = await ask({ keyless: true });
    if (!ticket) return null;
    apiKey = ticket;
  }
  const { apiKey: _old, headers: _oldHeaders, ...rest } = entry;
  return { ...rest, ...(apiKey ? { apiKey } : {}), ...(Object.keys(headers).length ? { headers } : {}) };
}
