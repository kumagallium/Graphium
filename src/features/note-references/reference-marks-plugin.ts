// ノートの本文の [1] を、論文のように小さな上付きの番号で見せる。
//
// - 末尾に参考文献の節があり、その行が「[1] 題」の形のときだけ。手で同じ形に書いたノートにも効く。
//   番号の無い一覧・一覧に無い番号・コードの中には付けない
// - 文書は書き換えない（decoration）。保存・書き出し・コピーは [1] の文字のまま
// - マウスを乗せると資料の題が出て、押すと一覧の行へ移る
// - ナレッジページの番号（features/wiki/citation-number-plugin.ts）は「@題」を番号に見せる別の仕組み。
//   ナレッジの一覧の行には番号の文字が無いので、ここでは何も付かない

import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { isReferencesHeading, referenceRowNumber } from "../../lib/note-references";

const pluginKey = new PluginKey<DecorationSet>("referenceMarks");

/** 文書の decoration を組み立てる（純関数。テストから呼ぶ） */
export function buildReferenceMarkDecorations(doc: PMNode): DecorationSet {
  const blocks: { node: PMNode; pos: number; level: number | null }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    blocks.push({ node, pos, level: node.type.name === "heading" ? Number(node.attrs.level) || 1 : null });
    return false;
  });

  // 参考文献の節（最後のもの）
  let start = blocks.length - 1;
  while (start >= 0 && !(blocks[start].level !== null && isReferencesHeading(blocks[start].node.textContent))) start -= 1;
  if (start < 0) return DecorationSet.empty;
  let end = start + 1;
  while (end < blocks.length && !(blocks[end].level !== null && blocks[end].level! <= blocks[start].level!)) end += 1;

  const titles = new Map<number, string>();
  for (const { node } of blocks.slice(start + 1, end)) {
    const n = referenceRowNumber(node.textContent);
    if (n !== null && !titles.has(n)) titles.set(n, node.textContent.replace(/^\s*\[\d+\]\s*@?/, "").trim().slice(0, 200));
  }
  if (titles.size === 0) return DecorationSet.empty;

  const decorations: Decoration[] = [];
  blocks.forEach(({ node, pos }, i) => {
    if ((i >= start && i < end) || node.type.spec.code) return;
    node.descendants((child, offset) => {
      if (!child.isText || child.marks.some((m) => m.type.name === "code" || m.type.name === "link")) return;
      for (const m of (child.text ?? "").matchAll(/\[(\d{1,3})\]/g)) {
        const title = titles.get(Number(m[1]));
        if (title === undefined) continue;
        const from = pos + 1 + offset + m.index;
        decorations.push(
          Decoration.inline(from, from + m[0].length, { class: "gm-ref-mark", "data-ref-num": m[1], title }),
        );
      }
    });
  });
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** 一覧の行（番号が n のもの）の DOM。同じ番号が本文の段落の頭にあっても、節の中の行を選ぶ */
function rowElement(doc: PMNode, n: number, domAt: (pos: number) => Node | null): HTMLElement | null {
  let inside = false;
  let found: number | null = null;
  let level = 1;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.name === "heading") {
      const own = Number(node.attrs.level) || 1;
      if (isReferencesHeading(node.textContent)) {
        inside = true;
        level = own;
        found = null;
      } else if (own <= level) inside = false;
    } else if (inside && found === null && referenceRowNumber(node.textContent) === n) found = pos;
    return false;
  });
  const dom = found === null ? null : domAt(found);
  return dom instanceof HTMLElement ? dom : null;
}

/** BlockNote の editor 生成時に `extensions` へ渡す拡張（citationNumberExtension と同じ形） */
export const referenceMarksExtension = createExtension({
  key: "reference-marks",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "referenceMarks",
      addProseMirrorPlugins() {
        return [
          new Plugin<DecorationSet>({
            key: pluginKey,
            state: {
              init: (_config, state) => buildReferenceMarkDecorations(state.doc),
              apply: (tr, old, _oldState, newState) => (tr.docChanged ? buildReferenceMarkDecorations(newState.doc) : old),
            },
            props: {
              decorations: (state) => pluginKey.getState(state) ?? DecorationSet.empty,
              handleClick: (view, _pos, event) => {
                const mark = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(".gm-ref-mark");
                if (!mark || event.button !== 0) return false;
                const row = rowElement(view.state.doc, Number(mark.dataset.refNum), (pos) => view.nodeDOM(pos));
                row?.scrollIntoView({
                  block: "center",
                  behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
                });
                // カーソルはいつもどおり置く（番号の前後を直せるように）
                return false;
              },
            },
          }),
        ];
      },
    }),
  ],
});
