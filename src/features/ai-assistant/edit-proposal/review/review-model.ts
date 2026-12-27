// AI の直しの案を、いまの本文に重ねるための形にする（純粋な関数）
//
// - 重ねるのは文字の直し（書き換え・追加・削除）だけ。チャート・計算・Python の案はチャットのカードで見る
// - 案を出したあとに本文が変わっていた書き換え・削除は conflict にし、利用者にどちらを残すかを選んでもらう
// - ここで作るのは表示だけ。本文は「反映」を押すまで変わらない

import type { ChatEditChange, ChatEditProposal } from "../../../../lib/document-types";
import { blockOwnMarkdown, isRewritable, markdownToNewBlocks, normalizeForCompare } from "../edit-ops";
import { diffText, type DiffPart } from "./text-diff";

/** 文字のひとまとまり（太字・コードだけを持ち運ぶ） */
export type PreviewRun = { text: string; bold?: boolean; code?: boolean };
/** 足す側のブロックの見本 */
export type PreviewBlock = { type: string; level?: number; checked?: boolean; runs: PreviewRun[] };

export type ReviewRow = {
  id: string;
  op: "replace" | "insert" | "delete";
  blockId: string;
  /**
   * inline = 文の中に消す・足すを重ねる / whole = 元の文を消して、下に新しい文を出す /
   * conflict = 案のあとに自分でも直しているので、2 つを並べる / note = 表・画像など文に重ねられないものの下に、変わる中身の箱を出す
   */
  mode: "inline" | "whole" | "conflict" | "note";
  /** 重ねるときの、今の本文（文字だけ）。描くときに文書とずれていれば描かない */
  currentText: string;
  /** 利用者が見ている今の本文（Markdown）。反映のときに、見たものから変わっていないかを確かめる */
  seen: string;
  parts: DiffPart[];
  /** 本文の下に足して見せるブロック */
  added: PreviewBlock[];
  /** 足す文を出す場所（blockId のブロックから見て。省略は後ろ） */
  place?: "after" | "before";
  /** 同じ所に足すものを、並びの順のまま上から出す（省略時は後の案ほど上） */
  inOrder?: boolean;
  /** mode が note のときの箱の中身 */
  note?: { title: string; lines: { label?: string; parts: DiffPart[] }[]; conflict?: boolean };
  /** ノートの題の変更（本文には出さず、バーに出す） */
  title?: { before: string; after: string };
};

/** 利用者も直しているので、どちらを残すかを選んでもらう行か */
export function isConflictRow(row: ReviewRow): boolean {
  return row.mode === "conflict" || !!row.note?.conflict;
}

export type ReviewModel = {
  rows: ReviewRow[];
  /** 相手のブロックが本文から消えていて、出せない変更 */
  missing: string[];
};

export function isTextChange(change: Pick<ChatEditChange, "op">): boolean {
  return change.op === "replace" || change.op === "insert" || change.op === "delete";
}

function runsOf(content: unknown): PreviewRun[] {
  if (typeof content === "string") return content ? [{ text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.flatMap((c: any): PreviewRun[] => {
    if (c?.type !== "text" || typeof c.text !== "string") return [];
    return [{ text: c.text, ...(c.styles?.bold ? { bold: true } : {}), ...(c.styles?.code ? { code: true } : {}) }];
  });
}

const textOf = (runs: PreviewRun[]) => runs.map((r) => r.text).join("");
/** 太字・コードの付いた所だけを並べたもの。同じなら、文字の違いだけで直しを言い表せる */
const styledOf = (runs: PreviewRun[]) =>
  JSON.stringify(runs.filter((r) => r.bold || r.code).map((r) => [r.text, !!r.bold, !!r.code]));

function previewOf(block: any): PreviewBlock {
  return {
    type: String(block?.type ?? "paragraph"),
    ...(block?.type === "heading" ? { level: Number(block.props?.level ?? 2) } : {}),
    runs: runsOf(block?.content),
  };
}

const sameKind = (a: PreviewBlock, b: PreviewBlock) => a.type === b.type && a.level === b.level;

function indexBlocks(blocks: any[]): Map<string, { block: any; order: number }> {
  const out = new Map<string, { block: any; order: number }>();
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (typeof b?.id === "string") out.set(b.id, { block: b, order: out.size });
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/** 案のうち、まだ決めていない文字の直しを、本文の順に並べる */
export function buildReviewModel(
  blocks: any[],
  proposal: ChatEditProposal,
  isOpen: (changeId: string) => boolean,
): ReviewModel {
  const index = indexBlocks(blocks);
  const rows: { row: ReviewRow; order: number }[] = [];
  const missing: string[] = [];
  for (const change of proposal.changes) {
    if (!isTextChange(change) || !isOpen(change.id)) continue;
    const hit = index.get(change.blockId);
    if (!hit) {
      missing.push(change.id);
      continue;
    }
    const op = change.op as ReviewRow["op"];
    const seen = blockOwnMarkdown(hit.block);
    const now = previewOf(hit.block);
    const currentText = textOf(now.runs);
    const fresh = op === "delete" ? [] : markdownToNewBlocks(change.after ?? "").map(previewOf);
    const base = { id: change.id, op, blockId: change.blockId, currentText, seen };
    if (op === "insert") {
      // 足すだけなら、前の文が変わっていても消えるものは無い。そのまま下に見せる
      rows.push({ row: { ...base, mode: "whole", parts: [], added: fresh }, order: hit.order });
      continue;
    }
    const changedSince =
      typeof change.before !== "string" || normalizeForCompare(seen) !== normalizeForCompare(change.before);
    // 途中でリンクや式が入ったブロックは書き換えられない（反映しても当たらない）
    if (changedSince || !isRewritable(hit.block)) {
      rows.push({ row: { ...base, mode: "conflict", parts: [], added: fresh }, order: hit.order });
      continue;
    }
    if (op === "delete") {
      const parts: DiffPart[] = currentText ? [{ kind: "del", text: currentText }] : [];
      rows.push({ row: { ...base, mode: "inline", parts, added: [] }, order: hit.order });
      continue;
    }
    const [first, ...rest] = fresh;
    const inline = !!first && sameKind(first, now) && styledOf(first.runs) === styledOf(now.runs);
    rows.push({
      row: inline
        ? { ...base, mode: "inline", parts: diffText(currentText, textOf(first.runs)), added: rest }
        : { ...base, mode: "whole", parts: currentText ? [{ kind: "del", text: currentText }] : [], added: fresh },
      order: hit.order,
    });
  }
  rows.sort((a, b) => a.order - b.order);
  return { rows: rows.map((r) => r.row), missing };
}

/** 「AI の案にする」を選べるか（リンクなどが入って書き換えられないブロックでは選べない） */
export function canForce(blocks: any[], row: ReviewRow): boolean {
  const hit = indexBlocks(blocks).get(row.blockId);
  if (!hit || !isRewritable(hit.block)) return false;
  return row.op !== "delete" || !(Array.isArray(hit.block.children) && hit.block.children.length > 0);
}
