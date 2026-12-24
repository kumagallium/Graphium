// 目次のための、見出しの集め方・畳んだ節を開く処理。
//
// 見出しは開いているエディタの文書からその場で集める（ノートにも索引にも保存しない）。
// 文書全体をブロックに直すと長いノートで重いので、ProseMirror の文書を歩いて
// 見出しだけ拾い、題の文字だけ BlockNote のブロックから取る。

import { collapsibleHeadingKey } from "../collapsible-heading/collapse-plugin";
import { hidingHeadingAt } from "../collapsible-heading/collapse-range";
import { inlineContentToText } from "../markdown-export/inline-text";
import type { NoteTocItem } from "./NoteTocRail";

/** これより見出しが少ないノートには目次を出さない */
export const TOC_MIN_HEADINGS = 3;
/** 目次に載せる見出しの段（H1〜H3） */
const MAX_LEVEL = 3;

function pmView(editor: any): any | null {
  return editor?._tiptapEditor?.view ?? null;
}

/** エディタの文書から、目次の項目（H1〜H3）を並び順に集める */
export function collectTocItems(editor: any): NoteTocItem[] {
  const doc = editor?._tiptapEditor?.state?.doc;
  if (!doc) return [];
  const items: NoteTocItem[] = [];
  doc.descendants((node: any) => {
    if (node.type?.name !== "blockContainer") return true;
    const first = node.firstChild;
    if (first?.type?.name !== "heading") return true;
    const level = typeof first.attrs?.level === "number" ? first.attrs.level : 1;
    const id = node.attrs?.id;
    if (typeof id !== "string" || level > MAX_LEVEL) return true;
    let text = "";
    try {
      // 題の中のリンク・数式・@ も文字にする（検索や一覧と同じ直し方）
      text = inlineContentToText(editor.getBlock(id)?.content ?? []);
    } catch {
      text = first.textContent ?? "";
    }
    items.push({ id, text: text.replace(/\s+/g, " ").trim(), level: level as 1 | 2 | 3 });
    return true;
  });
  return items;
}

/** 項目の並びが同じか（描き直しを減らすため） */
export function sameTocItems(a: readonly NoteTocItem[], b: readonly NoteTocItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => x.id === b[i].id && x.text === b[i].text && x.level === b[i].level);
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
