// 保存されたチャットの appPanels の形の検査（純粋関数）
//
// チャットはノートの JSON に入っており、共有ノートなど他人から来ることもある。
// 描く前に形を確かめ、通らないものは黙って捨てる。input・result は信頼しない（パネルに渡すだけ）。

import type { ChatAppPanel } from "../../lib/document-types";

const MAX_NAME = 256;
const MAX_URI = 2048;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function shortString(v: unknown, max: number): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= max;
}

export function isValidChatAppPanel(x: unknown): x is ChatAppPanel {
  if (!isPlainObject(x)) return false;
  if (!shortString(x.server, MAX_NAME) || !shortString(x.tool, MAX_NAME)) return false;
  if (!shortString(x.resourceUri, MAX_URI) || !x.resourceUri.startsWith("ui://")) return false;
  if (!isPlainObject(x.input)) return false;
  if (x.result !== undefined && (x.result === null || typeof x.result !== "object")) return false;
  if (x.resultOmitted !== undefined && typeof x.resultOmitted !== "boolean") return false;
  return true;
}

/** 描いてよいパネルだけ残す（配列でなければ空） */
export function validChatAppPanels(v: unknown): ChatAppPanel[] {
  return Array.isArray(v) ? v.filter(isValidChatAppPanel) : [];
}
