// 回答の引用の置き場所の印（answer-citations.ts）を、番号の要素に組み直す rehype プラグイン。
//
// 文字のどこに印があっても（打ち消し線・見出し・表など）番号になるよう、部品ごとではなく木の上で替える。
// コード・生の HTML・リンク先の中では番号にせず、元の `[Source: "題"]` に戻す
// （コードの写し・取り込み・リンク先に印の文字を残さない）。

import { restoreCitations, splitCitationTokens, type CitationMarkInfo } from "./answer-citations";

/** このプラグインが読む範囲の hast ノード（@types/hast は直接の依存に無いので必要な形だけ持つ） */
type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** 番号の要素。描くときに panel.tsx が CitationMark に替える */
export const CITATION_TAG = "graphium-citation";

const CODE_TAGS = new Set(["pre", "code"]);

function walk(node: HastNode, marks: readonly CitationMarkInfo[], inCode: boolean): void {
  if (node.properties) {
    for (const [key, value] of Object.entries(node.properties)) {
      // リンク先では印が %EE%80%80 の形になっていることもある
      if (typeof value === "string") node.properties[key] = restoreCitations(value.replace(/%EE%80%8([01])/gi, (_all, n) => (n === "0" ? "\uE000" : "\uE001")), marks);
    }
  }
  if (!node.children) return;
  const code = inCode || CODE_TAGS.has(node.tagName ?? "");
  const out: HastNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && !code) {
      for (const part of splitCitationTokens(child.value ?? "")) {
        if (typeof part === "number") {
          if (marks[part]) out.push({ type: "element", tagName: CITATION_TAG, properties: { index: part }, children: [] });
        } else if (part) out.push({ type: "text", value: part });
      }
      continue;
    }
    if (child.value !== undefined) child.value = restoreCitations(child.value, marks);
    walk(child, marks, code);
    out.push(child);
  }
  node.children = out;
}

/** ReactMarkdown の rehypePlugins に、[rehypeCitationMarks, marks] の形で渡す */
export function rehypeCitationMarks(marks: readonly CitationMarkInfo[]) {
  return (tree: HastNode) => walk(tree, marks, false);
}
