// マウスが乗っているブロックの下に敷く淡い塗り。
//
// 以前は塗るたびに <style> を head に足し・消していた。WebKit（macOS のデスクトップ版の画面）は
// スタイルシートが変わるたびにページ全体の見た目を計算し直すので、大きなノートでは
// マウスが別のブロックへ移るたびに 1 回 110ms ほど詰まっていた（2026-12-18 実測、約 5,700 要素）。
// あわせて document.fonts の loadingdone も出て、チャートと改ページの線が描き直されていた。
//
// ここでは ProseMirror の装飾（Decoration.node）でブロックに class を付け、塗りは app.css の
// 固定の規則で付ける。class が変わるのは 2 つのブロックだけなので、計算し直しもそこだけで済む。
// （チャットの対象範囲の塗り＝ScopeHighlight は範囲が変わるときだけなので、<style> のまま）
// 要素に直接 class や属性を書くと、ProseMirror が自分の DOM の変化として読み直し、
// ブロックを作り直してしまうので使わない（装飾なら ProseMirror が自分で付ける）。

import { Plugin, PluginKey, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { createExtension } from "@blocknote/core";
import { Extension as TiptapExtension } from "@tiptap/core";

/** マウスが乗っているブロックに付ける class（app.css とペア） */
export const HOVER_UNDERLAY_CLASS = "gph-underlay-hover";

export interface BlockUnderlayState {
  hover: string | null;
  decorations: DecorationSet;
}

export const blockUnderlayPluginKey = new PluginKey<BlockUnderlayState>("blockUnderlay");

/** 塗るブロックに装飾を付ける。BlockNote のブロックは blockContainer ノード（attrs.id が blockId） */
export function buildUnderlayDecorations(doc: EditorState["doc"], hover: string | null): DecorationSet {
  if (!hover) return DecorationSet.empty;
  let found: Decoration | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "blockContainer" && node.attrs.id === hover) {
      found = Decoration.node(pos, pos + node.nodeSize, { class: HOVER_UNDERLAY_CLASS });
      return false;
    }
    // 子ブロック（字下げ・ステップの中）にも降りる
    return true;
  });
  return found ? DecorationSet.create(doc, [found]) : DecorationSet.empty;
}

export function createBlockUnderlayPlugin(): Plugin<BlockUnderlayState> {
  return new Plugin<BlockUnderlayState>({
    key: blockUnderlayPluginKey,
    state: {
      init: () => ({ hover: null, decorations: DecorationSet.empty }),
      apply(tr: Transaction, prev: BlockUnderlayState): BlockUnderlayState {
        const meta = tr.getMeta(blockUnderlayPluginKey) as { hover: string | null } | undefined;
        if (meta) return { hover: meta.hover, decorations: buildUnderlayDecorations(tr.doc, meta.hover) };
        if (!tr.docChanged || prev.decorations === DecorationSet.empty) return prev;
        // 本文が変わったら、付けた位置をずらして保つ（ブロックを探し直さない）
        return { ...prev, decorations: prev.decorations.map(tr.mapping, tr.doc) };
      },
    },
    props: {
      decorations(state) {
        return blockUnderlayPluginKey.getState(state)?.decorations;
      },
    },
  });
}

/**
 * 塗るブロックを変える（null で外す）。変わらないときは transaction を流さない
 * （マウスが同じブロックの中を動くたびに流さない）。
 */
export function setHoverUnderlay(view: EditorView, blockId: string | null): void {
  const cur = blockUnderlayPluginKey.getState(view.state);
  if (!cur || cur.hover === blockId) return;
  // 日本語の変換中は流さない（変換中の文字に触る描き直しを避ける。塗りは次に動いたときに付く）
  if (view.composing) return;
  // 塗りは見た目だけ。取り消しの履歴に積まない
  view.dispatch(view.state.tr.setMeta(blockUnderlayPluginKey, { hover: blockId }).setMeta("addToHistory", false));
}

/** 要素の中のエディタ（tiptap が .ProseMirror に付ける editor）の view。無ければ null */
export function findEditorView(root: ParentNode | null | undefined): EditorView | null {
  const el = root?.querySelector?.(".bn-editor") as (HTMLElement & { editor?: { view?: EditorView; isDestroyed?: boolean } }) | null | undefined;
  const editor = el?.editor;
  if (!editor || editor.isDestroyed) return null;
  return editor.view ?? null;
}

/** すべてのエディタ（SandboxEditor）に入れる拡張 */
export const blockUnderlayExtension = createExtension({
  key: "block-underlay",
  tiptapExtensions: [
    TiptapExtension.create({
      name: "blockUnderlay",
      addProseMirrorPlugins() {
        return [createBlockUnderlayPlugin()];
      },
    }),
  ],
});
