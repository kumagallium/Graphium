// API キーを OS の入力シートで受け取る。値は Rust だけが持ち、ここには引換券が返る。

import { invoke } from "@tauri-apps/api/core";
import { getLocale } from "../i18n";
import type { McpServerEntry } from "../features/settings/store";
import { refreshCredentials, TICKET_PREFIX } from "./host-tauri";
import { confirmSendConsent } from "./send-consent";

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
 */
export async function secureRemoteEntry(entry: McpServerEntry): Promise<McpServerEntry | null> {
  if (entry.type !== "remote") return entry;
  const sse = entry.transport === "sse";
  const base = baseOf(entry.url);
  const known = await refreshCredentials();
  const usable = (value: string, header: string | null) =>
    value.startsWith(TICKET_PREFIX) &&
    known.some((c) => c.ticket === value && c.kind === "mcp" && c.hasSecret && c.base === base && c.sse === sse && c.header === header);
  const ask = (extra: Partial<KeyTarget>) =>
    promptForCredential({ kind: "mcp", base: entry.url, sse, ...extra });

  // Authorization はヘッダー欄に書かれていても apiKey として扱う
  let apiKey = entry.apiKey ?? "";
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(entry.headers ?? {})) {
    if (name.toLowerCase() === "authorization") apiKey ||= value;
    else headers[name] = value;
  }

  let tickets = 0;
  for (const [name, value] of Object.entries(headers)) {
    if (!value.startsWith(TICKET_PREFIX) && !SECRET_HEADER.test(name)) continue;
    if (!usable(value, name.toLowerCase())) {
      const ticket = await ask({ header: name });
      if (!ticket) return null;
      headers[name] = ticket;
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
