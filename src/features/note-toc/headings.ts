// 目次のための、見出しとステップの集め方・畳んだ節を開く処理。
//
// 見出しは開いているエディタの文書からその場で集める（ノートにも索引にも保存しない）。
// 文書全体をブロックに直すと長いノートで重いので、ProseMirror の文書を歩いて
// 見出しだけ拾い、題の文字だけ BlockNote のブロックから取る。

import { nodeToBlock } from "@blocknote/core";
import { collapsibleHeadingKey } from "../collapsible-heading/collapse-plugin";
import { hidingHeadingAt } from "../collapsible-heading/collapse-range";
import { isDefaultStepTitle } from "../../blocks/step/default-title";
import { inlineContentToText } from "../markdown-export/inline-text";
import type { NoteTocItem } from "./NoteTocRail";

/** 見出しとステップを合わせてこれより少ないノートには目次を出さない */
export const TOC_MIN_HEADINGS = 3;
/** 目次に載せる見出しの段（H1〜H3） */
const MAX_LEVEL = 3;

function pmView(editor: any): any | null {
  return editor?._tiptapEditor?.view ?? null;
}

/** エディタの文書から、目次の項目（H1〜H3 とステップ）を並び順に集める */
export function collectTocItems(editor: any): NoteTocItem[] {
  const doc = editor?._tiptapEditor?.state?.doc;
  if (!doc) return [];
  const items: NoteTocItem[] = [];
  const titleOf = (node: any, fallback: string): string => {
    let text = "";
    try {
      // 題の中のリンク・数式・@ も文字にする（検索や一覧と同じ直し方）。
      // ブロックは、いま見ているノードから直に作る。id で引き直す editor.getBlock は 1 回ごとに文書を先頭から歩くので、
      // 見出しの多いノートで「見出しの数 × ノートの長さ」の時間が掛かる（結果は同じ）
      text = inlineContentToText(((nodeToBlock(node, doc) as any)?.content ?? []) as any);
    } catch {
      text = fallback;
    }
    return text.replace(/\s+/g, " ").trim();
  };
  /** ステップの外で、直前に載せた見出しの段（無ければ 0） */
  let headingLevel = 0;
  /** いま中にいるステップの終わりの位置と段（外なら null） */
  let step: { end: number; level: number } | null = null;
  /** ステップの番号（エディタの帯と同じ数え方: 他のステップの中にあるものは数えない） */
  let stepCount = 0;
  doc.descendants((node: any, pos: number) => {
    if (step && pos >= step.end) step = null;
    if (node.type?.name !== "blockContainer") return true;
    const first = node.firstChild;
    const id = node.attrs?.id;
    if (typeof id !== "string") return true;

    if (first?.type?.name === "step") {
      // ステップの中のステップ（古いノートに残る形）は載せない
      if (step) return true;
      stepCount += 1;
      // 直前の見出しの 1 段下。見出しが無ければ 1 段目
      const level = Math.min(headingLevel + 1, MAX_LEVEL) as 1 | 2 | 3;
      step = { end: pos + node.nodeSize, level };
      const text = titleOf(node, first.textContent ?? "");
      items.push({
        id,
        text,
        level,
        kind: "step",
        // 題が既定の「ステップ N」なら番号を重ねない（エディタの帯と同じ）
        stepNumber: isDefaultStepTitle(text) ? null : stepCount,
      });
      return true;
    }

    if (first?.type?.name !== "heading") return true;
    const raw = typeof first.attrs?.level === "number" ? first.attrs.level : 1;
    if (raw > MAX_LEVEL) return true;
    if (step) {
      // ステップの中の見出しは、ステップの 1 段下にそろえる。3 段を超える分は載せない
      if (step.level >= MAX_LEVEL) return true;
      items.push({ id, text: titleOf(node, first.textContent ?? ""), level: (step.level + 1) as 2 | 3 });
      return true;
    }
    headingLevel = raw;
    items.push({ id, text: titleOf(node, first.textContent ?? ""), level: raw as 1 | 2 | 3 });
    return true;
  });
  return items;
}

/** 項目の並びが同じか（描き直しを減らすため） */
export function sameTocItems(a: readonly NoteTocItem[], b: readonly NoteTocItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (x, i) =>
      x.id === b[i].id && x.text === b[i].text && x.level === b[i].level &&
      x.kind === b[i].kind &&
      (x.stepNumber ?? null) === (b[i].stepNumber ?? null),
  );
}

/**
 * その見出しが畳まれた節の中にあれば、見えるまで外側から開く。
 * 開いた見出しの id を返す。
 */
export function revealHeading(editor: any, id: string): string[] {
  const view = pmView(editor);
  if (!view) return [];
  const opened: string[] = [];
  // 入れ子の分だけ繰り返す（上限は念のため）
  for (let i = 0; i < 20; i++) {
    const state = collapsibleHeadingKey.getState(view.state);
    if (!state || state.ranges.length === 0) break;
    let pos = -1;
    view.state.doc.descendants((node: any, at: number) => {
      if (pos >= 0) return false;
      if (node.type?.name === "blockContainer" && node.attrs?.id === id) {
        pos = at;
        return false;
      }
      return true;
    });
    if (pos < 0) break;
    const hiding = hidingHeadingAt(state.ranges, pos + 1);
    if (!hiding || opened.includes(hiding)) break;
    view.dispatch(view.state.tr.setMeta(collapsibleHeadingKey, { type: "expand", id: hiding }));
    opened.push(hiding);
  }
  return opened;
}
