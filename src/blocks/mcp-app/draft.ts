// カスタムブロックの「AI の下書き」: 置き場（保存しない）と、届け先の判定・回答からの取り出し（純関数）
//
// AI が書き終えた HTML は、まず入口のブロックに下書きとして戻ってくる。利用者が「これにする」を押すまで、
// ノートには何も書かない。下書きはエディタごとのメモリの置き場にだけ持ち、ノートのファイルには書かない（読み直せば消える）。
// 置き場の流儀は callbacks.ts と同じ（エディタごとの WeakMap ＋ 購読）。ブロックは useMcpAppDraft で読む。

import { useSyncExternalStore } from "react";
import { htmlBlockName } from "../../features/custom-blocks/html-block";
import { originFields, type AiDraftOrigin } from "../../features/document-provenance/ai-draft-adopt";
import { emptyCustomBlockTarget, isCustomBlockHtml } from "./html-keep";

/**
 * 下書き 1 件。保存形式ではない（メモリの置き場だけ）。
 * - kind "ai": AI が書いた HTML（名前の書き置きがあり、大きさが上限の内側のもの）
 * - kind "version": 棚にある新しい版（書き置きは要らない）。fileId はその素材の id（「これにする」で再アップロードしない）、
 *   at はその版を置いた日時、fileName は素材のファイル名（名前の補いに使う）
 */
export type CustomBlockDraft = {
  html: string;
  name: string;
  kind: "ai" | "version";
  fileId?: string;
  at?: string;
  fileName?: string;
  /** kind "ai" の下書きを書いたチャットの情報（確定の来歴に使う。分からなければ無し） */
  model?: string;
  chatId?: string;
};

const drafts = new WeakMap<object, Map<string, CustomBlockDraft>>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of [...listeners]) l();
}

export function subscribeMcpAppDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 下書きを置く（同じブロックにあれば上書き）。下書きにできない HTML（書き置きなし・大きすぎ）は置かず false */
export function setMcpAppDraft(editor: object | null | undefined, blockId: string, html: string, origin?: AiDraftOrigin): boolean {
  if (!editor || !blockId || !isCustomBlockHtml(html)) return false;
  let map = drafts.get(editor);
  if (!map) {
    map = new Map();
    drafts.set(editor, map);
  }
  map.set(blockId, { html, name: htmlBlockName(html), kind: "ai", ...originFields(origin) });
  notify();
  return true;
}

/** 棚の新しい版を下書きに置く（名前の書き置きは要らない。素材の id つきなので、確定しても再アップロードしない） */
export function setMcpAppVersionDraft(
  editor: object | null | undefined,
  blockId: string,
  html: string,
  version: { fileId: string; at?: string; fileName?: string },
): boolean {
  if (!editor || !blockId || !version.fileId || !html) return false;
  let map = drafts.get(editor);
  if (!map) {
    map = new Map();
    drafts.set(editor, map);
  }
  map.set(blockId, {
    html,
    name: htmlBlockName(html, version.fileName),
    kind: "version",
    fileId: version.fileId,
    ...(version.at ? { at: version.at } : {}),
    ...(version.fileName ? { fileName: version.fileName } : {}),
  });
  notify();
  return true;
}

export function getMcpAppDraft(editor: object | null | undefined, blockId: string | null | undefined): CustomBlockDraft | undefined {
  if (!editor || !blockId) return undefined;
  return drafts.get(editor)?.get(blockId);
}

/**
 * 下書きを消す。expected を渡したときは、まだその下書きのときだけ消す
 * （確定の保存を待つ間に、新しい下書きで上書きされていたら消さない）
 */
export function clearMcpAppDraft(editor: object | null | undefined, blockId: string, expected?: CustomBlockDraft): void {
  if (!editor) return;
  const map = drafts.get(editor);
  const cur = map?.get(blockId);
  if (!map || !cur) return;
  if (expected && cur !== expected) return;
  map.delete(blockId);
  notify();
}

/** ブロックが無くなった下書きを捨てる（exists は文書にそのブロックが今もあるか）。捨てた件数を返す */
export function pruneMcpAppDrafts(editor: object | null | undefined, exists: (blockId: string) => boolean): number {
  const map = editor ? drafts.get(editor) : undefined;
  if (!map) return 0;
  let n = 0;
  for (const id of [...map.keys()]) {
    if (!exists(id)) {
      map.delete(id);
      n++;
    }
  }
  if (n > 0) notify();
  return n;
}

/** この HTML を下書きに持っているブロックの id（無ければ null）。チャットのカードが「ブロックに下書きを出しました」を出す判定に使う */
export function findMcpAppDraftBlock(editor: object | null | undefined, html: string): string | null {
  const map = editor ? drafts.get(editor) : undefined;
  if (!map) return null;
  for (const [id, d] of map) if (d.html === html) return id;
  return null;
}

/** ブロックが読む下書き（React から。置き場が変わると描き直す） */
export function useMcpAppDraft(editor: object | null | undefined, blockId: string | null | undefined): CustomBlockDraft | undefined {
  return useSyncExternalStore(
    subscribeMcpAppDraft,
    () => getMcpAppDraft(editor, blockId),
    () => undefined,
  );
}

// ---- 届け先の判定（純関数） ----

/** 入口のブロックの今の姿。empty = 置いたままの準備状態、html = 自作の HTML のブロック */
export type DraftTargetKind = "empty" | "html";

/**
 * 入口として覚えたブロックが、下書きの届け先として今も使えるか。
 * 空の準備状態なら "empty"、source="html" のカスタムブロック（素材の id あり）なら "html"、
 * 消えた・別の種類（ツールを選んだ・別のブロックになった）なら null
 */
export function draftTargetKind(document: unknown, blockId: string | null | undefined): DraftTargetKind | null {
  if (!blockId) return null;
  if (emptyCustomBlockTarget(document, blockId)) return "empty";
  const block = findBlock(document, blockId);
  if (!block || block.type !== "mcpApp") return null;
  const p = block.props ?? {};
  return p.source === "html" && typeof p.htmlFileId === "string" && p.htmlFileId !== "" ? "html" : null;
}

/** 文書（入れ子も）から id のブロックを探す */
export function findBlock(blocks: unknown, id: string): any | null {
  if (!Array.isArray(blocks)) return null;
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    if ((b as any).id === id) return b;
    const inner = findBlock((b as any).children, id);
    if (inner) return inner;
  }
  return null;
}

// ---- 回答からの取り出し ----

/**
 * 回答の中の ```html（html / htm）のコードを、出てくる順に。**閉じの囲みがあるものだけ**
 * （途中で切れた回答の断片を、下書き・自動実行・ブロック化に使わない。カードの表示は別に出してよい）
 */
export function htmlFencesOf(markdown: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)[ \t]{0,3}(`{3,}|~{3,})[ \t]*(?:html|htm)\b[^\n]*\n([\s\S]*?)(?:(\n[ \t]{0,3}\1[`~]*[ \t]*(?=\n|$))|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    if (m[3] !== undefined) out.push(m[2].replace(/\n$/, ""));
  }
  return out;
}

/** 回答の中の、最後のカスタムブロック用 HTML（閉じた囲みで、名前の書き置きがあり、512 KB 以下のもの）。無ければ null */
export function lastCustomBlockHtml(markdown: string): string | null {
  const all = htmlFencesOf(markdown);
  for (let i = all.length - 1; i >= 0; i--) if (isCustomBlockHtml(all[i])) return all[i];
  return null;
}

// ---- 入口の判定（純関数） ----

/** 「AI に頼む」の入口。chatId は結びついた会話（null = まだ会話が決まらない待ち受け） */
export type DraftEntry = { blockId: string; fileId: string | null; chatId: string | null };

export type DraftDelivery =
  | { deliver: true; entry: DraftEntry }
  /** deliver が false のとき、entry は判定後に覚えておく入口（null なら忘れる） */
  | { deliver: false; entry: DraftEntry | null };

/**
 * 書き終えた回答の HTML を、入口のブロックへ下書きで届けるか。
 * - 読み取り専用: 届けない（入口はそのまま）
 * - ブロックが消えた・別の種類になった: 届けない・入口を忘れる
 * - 待ち受け（chatId が null）は、この回答の会話に結びつける。結びついたあとは、その会話の回答だけ届ける
 * - 入口が html のブロックなら、回答の HTML の名前（前後の空白を落として）がブロックの名前（props.tool）と同じときだけ届ける
 * - 入口が空のブロックなら、名前を問わず届ける
 */
export function resolveDraftDelivery(params: {
  entry: DraftEntry | null;
  runChatId: string | null;
  readOnly: boolean;
  html: string;
  document: unknown;
}): DraftDelivery {
  const { entry, runChatId, readOnly, html, document } = params;
  if (!entry) return { deliver: false, entry: null };
  if (readOnly) return { deliver: false, entry };
  const kind = draftTargetKind(document, entry.blockId);
  if (!kind) return { deliver: false, entry: null };
  const bound: DraftEntry = entry.chatId === null ? { ...entry, chatId: runChatId } : entry;
  if (bound.chatId !== runChatId) return { deliver: false, entry: bound };
  if (kind === "html") {
    const block = findBlock(document, entry.blockId);
    const blockName = typeof block?.props?.tool === "string" ? block.props.tool.trim() : "";
    if (blockName === "" || blockName !== htmlBlockName(html).trim()) return { deliver: false, entry: bound };
  }
  return { deliver: true, entry: bound };
}

/** 完了から時間が経ちすぎた回答（遅れて適用されたもの）か。時刻が読めなければ false */
export function isStaleCompletion(timestamp: string | undefined, now: number = Date.now(), maxMs = 60_000): boolean {
  const at = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(at) && now - at > maxMs;
}
