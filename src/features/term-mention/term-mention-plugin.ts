// 本文に出てくる用語（トピックの題）に薄い下線を付ける（試作機能・既定オフ）。
//
// 文書は書き換えない（ProseMirror の decoration で見た目だけ）。AI は使わず文字の一致だけ。
// 語は外から setTermMentionTerms で渡す。渡さないエディタには何も出ない。
//
// 本文が変わっても、打鍵のたびには当て直さない（位置をずらすだけにして、300ms 後にまとめて組み直す）。
// 組み直しで照合するのは、変わった段落だけ（ProseMirror は変わっていない段落のノードを使い回すので、
// ノードごとに照合の結果を覚えておく）。長いノートでも、1 か所の編集で全文を照合し直さない。
// 日本語の変換中に変換中の文字のまわりの DOM を描き直すと変換が壊れるため、変換中は組み直さない。

import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";
import {
  candidateTerms,
  compileTerms,
  findTermRangesCompiled,
  type CompiledTerms,
  type Term,
} from "./find-term-ranges";

/** 印の class（app.css とペア） */
export const TERM_MENTION_CLASS = "gph-term-mention";
const REBUILD_DELAY_MS = 300;

export type TermMentionState = {
  compiled: CompiledTerms | null;
  decorations: DecorationSet;
  /** 本文が変わって、組み直しがまだ */
  dirty: boolean;
};

type Meta = { type: "terms"; compiled: CompiledTerms | null } | { type: "rebuild" };

export const termMentionPluginKey = new PluginKey<TermMentionState>("termMention");

/** 印を当てない文字: リンク・コード・@ のリンク（青い文字。mention-kind-plugin と同じ判定） */
const isSkippedText = (node: PMNode): boolean =>
  node.marks.some(
    (m) =>
      m.type.name === "link" ||
      m.type.name === "code" ||
      (m.type.name === "textColor" && m.attrs.stringValue === "blue"),
  );

/** 段落の中の当たり（位置は段落の中身の先頭から） */
type BlockRange = { from: number; to: number; termId: string };

/** 段落（ノード）ごとの照合の結果。語の一覧が変われば別の表になる。ノードが捨てられれば一緒に消える */
const blockCache = new WeakMap<CompiledTerms, WeakMap<PMNode, readonly BlockRange[]>>();

/** これより多くの段落を一度に照合するときは、先に文書全体で語を絞る（開いた直後など） */
const PREFILTER_BLOCKS = 8;

/** 当ててよい文字が続く所を 1 本の文字列にする（start は段落の中身の先頭から） */
function runsOf(block: PMNode): { text: string; start: number }[] {
  const runs: { text: string; start: number }[] = [];
  let text = "";
  let start = 0;
  const flush = () => {
    if (text) runs.push({ text, start });
    text = "";
  };
  block.forEach((child, offset) => {
    if (!child.isText || isSkippedText(child)) return flush();
    if (!text) start = offset;
    text += child.text ?? "";
  });
  flush();
  return runs;
}

function matchBlock(block: PMNode, terms: CompiledTerms): BlockRange[] {
  const out: BlockRange[] = [];
  for (const run of runsOf(block)) {
    // この段落に出うる語だけで照合する（段落 × 全部の語の正規表現を避ける）
    const inRun = candidateTerms(run.text, terms);
    if (inRun.matchers.length === 0) continue;
    for (const r of findTermRangesCompiled(run.text, inRun, { firstOnly: false })) {
      out.push({ from: run.start + r.start, to: run.start + r.end, termId: r.termId });
    }
  }
  return out;
}

/** 文書の decoration を組み立てる（純関数。テストから呼ぶ） */
export function buildTermDecorations(doc: PMNode, compiled: CompiledTerms | null): DecorationSet {
  if (!compiled || compiled.matchers.length === 0) return DecorationSet.empty;

  let cache = blockCache.get(compiled);
  if (!cache) blockCache.set(compiled, (cache = new WeakMap()));

  const blocks: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (!node.type.spec.code && node.content.size > 0) blocks.push({ node, pos });
    return false;
  });

  // まだ照合していない段落だけ照合する。多いときは、先にその全体に出うる語へ絞る
  const fresh = blocks.filter((b) => !cache.has(b.node));
  if (fresh.length > 0) {
    const terms =
      fresh.length > PREFILTER_BLOCKS
        ? candidateTerms(fresh.map((b) => b.node.textContent).join("\n"), compiled)
        : compiled;
    for (const b of fresh) cache.set(b.node, terms.matchers.length > 0 ? matchBlock(b.node, terms) : []);
  }

  // 同じ語はノート全体で最初の 1 か所だけ。
  // 出した語を照合から外すと、その中の短い語が当たるようになるので、当てた後で捨てる
  const seen = new Set<string>();
  const decorations: Decoration[] = [];
  for (const b of blocks) {
    for (const r of cache.get(b.node) ?? []) {
      if (seen.has(r.termId)) continue;
      seen.add(r.termId);
      decorations.push(
        Decoration.inline(b.pos + 1 + r.from, b.pos + 1 + r.to, {
          class: TERM_MENTION_CLASS,
          "data-term-id": r.termId,
        }),
      );
    }
  }
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** 変換中に渡された語。変換が終わってから流す */
const pendingTerms = new WeakMap<EditorView, CompiledTerms | null>();

function dispatchMeta(view: EditorView, meta: Meta): void {
  // 見た目だけ。取り消しの履歴に積まず、選択範囲も動かさない
  view.dispatch(view.state.tr.setMeta(termMentionPluginKey, meta).setMeta("addToHistory", false));
}

/** 語を渡して組み直す。null か空なら印を消す */
export function setTermMentionTerms(view: EditorView, terms: Term[] | null): void {
  const cur = termMentionPluginKey.getState(view.state);
  if (!cur) return;
  const compiled = terms && terms.length > 0 ? compileTerms(terms) : null;
  // 語が変わっていなければ何もしない（索引は保存のたびに新しくなる。オフのときは null のまま）。
  // 変換中に積んだ古い語も捨てる
  if (cur.compiled === compiled) {
    pendingTerms.delete(view);
    return;
  }
  if (view.composing) {
    pendingTerms.set(view, compiled);
    return;
  }
  pendingTerms.delete(view);
  dispatchMeta(view, { type: "terms", compiled });
}

export function createTermMentionPlugin(): Plugin<TermMentionState> {
  return new Plugin<TermMentionState>({
    key: termMentionPluginKey,
    state: {
      init: () => ({ compiled: null, decorations: DecorationSet.empty, dirty: false }),
      apply(tr, prev) {
        const meta = tr.getMeta(termMentionPluginKey) as Meta | undefined;
        if (meta) {
          const compiled = meta.type === "terms" ? meta.compiled : prev.compiled;
          return { compiled, decorations: buildTermDecorations(tr.doc, compiled), dirty: false };
        }
        if (!tr.docChanged || !prev.compiled) return prev;
        // 位置をずらすだけにして、組み直しは後でまとめる
        return { compiled: prev.compiled, decorations: prev.decorations.map(tr.mapping, tr.doc), dirty: true };
      },
    },
    props: {
      decorations: (state) => termMentionPluginKey.getState(state)?.decorations,
    },
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const clear = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      };
      const needsFlush = () =>
        pendingTerms.has(editorView) || !!termMentionPluginKey.getState(editorView.state)?.dirty;
      // 呼ぶたびに数え直す（連続入力ではまとめる）
      const schedule = () => {
        clear();
        timer = setTimeout(flush, REBUILD_DELAY_MS);
      };
      const flush = () => {
        timer = null;
        if (editorView.isDestroyed || !needsFlush()) return;
        if (editorView.composing) return schedule();
        if (pendingTerms.has(editorView)) {
          const compiled = pendingTerms.get(editorView) ?? null;
          pendingTerms.delete(editorView);
          dispatchMeta(editorView, { type: "terms", compiled });
        } else {
          dispatchMeta(editorView, { type: "rebuild" });
        }
      };
      const onCompositionEnd = () => schedule();
      editorView.dom.addEventListener("compositionend", onCompositionEnd);
      return {
        update(view, prevState) {
          // 選択だけの更新では数え直さない
          if (prevState.doc !== view.state.doc && needsFlush()) schedule();
        },
        destroy() {
          clear();
          pendingTerms.delete(editorView);
          editorView.dom.removeEventListener("compositionend", onCompositionEnd);
        },
      };
    },
  });
}

/** すべてのエディタ（SandboxEditor）に入れる拡張。語を渡すまで何も出ない */
export const termMentionExtension = createExtension({
  key: "term-mention",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "termMention",
      addProseMirrorPlugins() {
        return [createTermMentionPlugin()];
      },
    }),
  ],
});
