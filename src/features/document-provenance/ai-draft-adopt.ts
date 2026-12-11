// AI の下書き（Python ブロック・カスタムブロック）を、利用者が差分を見て確定したときの来歴の記録
//
// アプリの AI チャットが書いたブロックの下書きは、利用者が「これにする」を押すまでノートに入らない。
// 押した時点で、ブロックはここへ知らせる（ホストのノート画面が受け口を登録する。エディタごと）。
// ホストは知らせを保存まで溜め、保存の来歴で「ai_draft_adopt」の版を 1 つ残す（recordAiDraftAdopts）。
// 種類の意味と記録の仕方は types.ts の EditActivityType と DATA_MODEL.md §2.4 を参照。

import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { recordRevision } from "./tracker";

/** 下書きの種類。python = Python ブロックのコード、customBlock = カスタムブロックの HTML */
export type AiDraftAdoptKind = "python" | "customBlock";

export type AiDraftAdoptRecord = {
  blockId: string;
  kind: AiDraftAdoptKind;
  /** その下書きを書いたチャットで使ったモデルの表示名（分からなければ無し → 「AI」） */
  model?: string;
  /** その下書きを書いたチャットの id（分からなければ無し → used を付けない） */
  chatId?: string;
};

/** 下書きの置き場に持ち回る、書いたチャットの情報 */
export type AiDraftOrigin = { model?: string; chatId?: string };

/** 版の agent の表示名。モデル名が分からなければ「AI」 */
export function aiDraftAdoptLabel(rec: Pick<AiDraftAdoptRecord, "model">): string {
  const m = typeof rec.model === "string" ? rec.model.trim() : "";
  return m || "AI";
}

/** EditActivity.used に入れるもの（チャットの id が分かるときだけ） */
export function aiDraftAdoptSources(rec: Pick<AiDraftAdoptRecord, "chatId">): string[] {
  const id = typeof rec.chatId === "string" ? rec.chatId.trim() : "";
  return id ? [`chat:${id}`] : [];
}

// ---- ブロック → ホストの受け口（エディタごと） ----

export type AiDraftAdoptHandler = (rec: AiDraftAdoptRecord) => void;

const handlers = new WeakMap<object, AiDraftAdoptHandler>();

export function setAiDraftAdoptHandler(editor: object | null | undefined, cb: AiDraftAdoptHandler | null): void {
  if (!editor) return;
  if (cb) handlers.set(editor, cb);
  else handlers.delete(editor);
}

/** 下書きを確定した（ブロックが props を書いたあとに呼ぶ）。受け口の無いエディタでは何もしない */
export function reportAiDraftAdopt(editor: object | null | undefined, rec: AiDraftAdoptRecord): void {
  if (!editor) return;
  handlers.get(editor)?.(rec);
}

// ---- 保存での記録 ----

/**
 * 溜めた確定を、来歴の版にする。1 件ごとに ai_draft_adopt を 1 つ（最初の 1 件が本文の差分を持ち、
 * 残りは差分なしで足す）。agent は ai（label は表示名・無ければ「AI」）、used は chat:<チャットの id>。
 * 返す prevPage は、このあとの通常の記録の土台にする（確定した変更を二重に数えない）。
 * 確定の記録が無ければ doc・prevPage をそのまま返す
 */
export async function recordAiDraftAdopts(
  doc: GraphiumDocument,
  prevPage: GraphiumPage | null,
  adopts: AiDraftAdoptRecord[],
): Promise<{ doc: GraphiumDocument; prevPage: GraphiumPage | null }> {
  if (adopts.length === 0 || !doc.pages[0]) return { doc, prevPage };
  let cur = doc;
  let base = prevPage;
  for (const rec of adopts) {
    const sources = aiDraftAdoptSources(rec);
    cur = await recordRevision(cur, base, "ai_draft_adopt", {
      force: true,
      agentLabel: aiDraftAdoptLabel(rec),
      ...(sources.length > 0 ? { sources } : {}),
    });
    base = cur.pages[0] ?? base;
  }
  return { doc: cur, prevPage: base };
}

/** 下書きに持たせる出どころ（文字列のものだけ・空は持たない） */
export function originFields(origin: AiDraftOrigin | undefined): AiDraftOrigin {
  const out: AiDraftOrigin = {};
  if (typeof origin?.model === "string" && origin.model.trim()) out.model = origin.model.trim();
  if (typeof origin?.chatId === "string" && origin.chatId.trim()) out.chatId = origin.chatId.trim();
  return out;
}
