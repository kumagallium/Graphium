// 保存済みのノートに残る「@🤖 Topic: 題」の、種類の英語だけを画面で隠す。
//
// 文書は書き換えない（ProseMirror の decoration で見た目だけ変える）。保存・コピー・クリックは
// 今までどおり元の文字で働く。今の形（@🤖 題）で入れたものには何もしない。

import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import { LEGACY_MENTION_HEAD } from "./wiki-mention-label";

const mentionKindPluginKey = new PluginKey<DecorationSet>("mentionKind");

const isBlueText = (node: PMNode): boolean =>
  node.isText && node.marks.some((m) => m.type.name === "textColor" && m.attrs.stringValue === "blue");

/** 文書の decoration を組み立てる（純関数。テストから呼ぶ） */
export function buildMentionKindDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // 途中で別のスタイルが付いた @ は複数の text に分かれるので、続く青い文字をつなげて読む
    let run = "";
    let start = 0;
    const flush = () => {
      for (const m of run.matchAll(LEGACY_MENTION_HEAD)) {
        const to = start + m.index + m[0].length;
        decorations.push(Decoration.inline(to - m[1].length, to, { class: "gm-mention-kind" }));
      }
      run = "";
    };
    node.forEach((child, offset) => {
      if (!isBlueText(child)) return flush();
      if (!run) start = pos + 1 + offset;
      run += child.text ?? "";
    });
    flush();
    return false;
  });
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** BlockNote の editor 生成時に `extensions` へ渡す拡張（citationNumberExtension と同じ形） */
export const mentionKindExtension = createExtension({
  key: "mention-kind",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "mentionKind",
      addProseMirrorPlugins() {
        return [
          new Plugin<DecorationSet>({
            key: mentionKindPluginKey,
            state: {
              init: (_config, state) => buildMentionKindDecorations(state.doc),
              apply: (tr, old, _oldState, newState) =>
                tr.docChanged ? buildMentionKindDecorations(newState.doc) : old,
            },
            props: {
              decorations: (state) => mentionKindPluginKey.getState(state) ?? DecorationSet.empty,
            },
          }),
        ];
      },
    }),
  ],
});
