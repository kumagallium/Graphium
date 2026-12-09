// ノートの画像ブロックの上に、注釈（文字・矢印・四角・円）を重ねる層。
//
// MemoBlockLayer / MemoQuoteLayer と同じ「層」方式:
// エディタの外枠（wrapperEl）の中へポータルで描き、ブロックの DOM
// （`[data-node-type="blockOuter"][data-id]` の中の `.bn-block-content[data-content-type="image"]`
// → `img.bn-visual-media`）は読むだけで触らない。画像の DOM に直接 SVG を差すと、
// 同意前の外部画像の差し替え（gated-media-spec）や BlockNote の DOM 作り直しと衝突する。
//
// 対象は「注釈があるブロック」と「編集中のブロック」だけ。img の矩形を外枠のローカル座標
// （スクロール込み）に直し、同じ位置・大きさの絶対配置の箱に ImageAnnotationLayer（重ね描き）を置く。
// 見るだけの間は pointer-events: none（画像のクリック・選択・ドラッグを邪魔しない）。
// ストアが無い画面（Provider の外）では何も描かない。

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImageAnnotationLayer } from "./ImageAnnotationLayer";
import { useImageAnnotationStoreOptional } from "./store";

type Rect = { top: number; left: number; width: number; height: number };

/**
 * 注釈の箱の置き場所（外枠のローカル座標。スクロール量込み）。画像の矩形と同じ位置・大きさ。
 * 外枠の矩形・スクロール量は箱の位置の基準なので、スクロールしても注釈は画像に付いて動く。
 */
export function annotationBoxPosition(
  img: Rect,
  root: { top: number; left: number },
  scroll: { top: number; left: number },
): Rect {
  return {
    top: img.top - root.top + scroll.top,
    left: img.left - root.left + scroll.left,
    width: img.width,
    height: img.height,
  };
}

/** ツールバーを画像の上の外に出せる最小の余白（ツールバーの高さ＋隙間）。足りなければ画像の中へ */
export const ANNOTATION_TOOLBAR_ROOM = 48;

/** ツールバーの置き場。上に余白が足りない（スクロール領域の最上部の画像）ときは画像の中の左上 */
export function annotationToolbarPlacement(boxTop: number): "above" | "inside" {
  return boxTop >= ANNOTATION_TOOLBAR_ROOM ? "above" : "inside";
}

type Placement = { blockId: string } & Rect;

function samePlacements(a: Placement[], b: Placement[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (p, i) =>
      p.blockId === b[i].blockId &&
      Math.abs(p.top - b[i].top) < 0.5 &&
      Math.abs(p.left - b[i].left) < 0.5 &&
      Math.abs(p.width - b[i].width) < 0.5 &&
      Math.abs(p.height - b[i].height) < 0.5,
  );
}

const LAYER_ATTR = "data-image-annotation-layer";
const CONTENT_SELECTOR = '.bn-block-content[data-content-type="image"]';

export type ImageAnnotationBlockLayerProps = {
  /** ブロックを引くエディタ（まだ無い間は null） */
  editor: any | null;
  /** エディタの外枠（ポータル先）。null の間は何も描かない */
  wrapperEl: HTMLElement | null | undefined;
  /** false なら編集に入らない（読むだけのノート・共有表示・ビューア） */
  editable: boolean;
  /** モバイルで全画面オーバーレイが開いている間は描かない */
  hidden?: boolean;
};

export function ImageAnnotationBlockLayer({
  editor,
  wrapperEl,
  editable,
  hidden = false,
}: ImageAnnotationBlockLayerProps) {
  const store = useImageAnnotationStoreOptional();
  const [placements, setPlacements] = useState<Placement[]>([]);

  const annotations = store?.annotations;
  const editingBlockId = editable ? (store?.editingBlockId ?? null) : null;

  // 対象のブロック: 注釈があるもの＋編集中のもの。測り直しの中で最新を読めるよう ref に持つ
  const targetsRef = useRef<Set<string>>(new Set());
  const targets = new Set<string>(annotations ? annotations.keys() : []);
  if (editingBlockId) targets.add(editingBlockId);
  targetsRef.current = targets;
  const targetsKey = [...targets].sort().join("\u0001");

  const compute = useCallback(() => {
    const ids = targetsRef.current;
    if (!wrapperEl || !editor || ids.size === 0) {
      setPlacements((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const rootRect = wrapperEl.getBoundingClientRect();
    const next: Placement[] = [];
    wrapperEl.querySelectorAll<HTMLElement>(CONTENT_SELECTOR).forEach((content) => {
      const outer = content.closest<HTMLElement>('[data-node-type="blockOuter"]');
      const blockId = outer?.getAttribute("data-id");
      if (!blockId || !ids.has(blockId)) return;
      // 同意前の外部画像のプレースホルダなどで img が無いときは描かない
      const img = content.querySelector<HTMLElement>("img.bn-visual-media");
      if (!img) return;
      const rect = img.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      next.push({
        blockId,
        ...annotationBoxPosition(
          { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
          rootRect,
          { top: wrapperEl.scrollTop, left: wrapperEl.scrollLeft },
        ),
      });
    });
    setPlacements((prev) => (samePlacements(prev, next) ? prev : next));
  }, [wrapperEl, editor]);

  // 位置の測り直し: 本文の変化・リサイズ・画像の読み込み。連続した変化は 1 フレームにまとめる。
  // 層は外枠の中身として一緒にスクロールするので、スクロール自体では動かさない
  useEffect(() => {
    if (!wrapperEl) return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        compute();
      });
    };
    schedule();
    const isMine = (n: Node) => n instanceof Element && n.hasAttribute(LAYER_ATTR);
    const observer = new MutationObserver((records) => {
      // 自分の層の出し入れ・中身の変化（描画のたびに起きる）では測り直さない
      const mine = records.every((r) => {
        if (r.target instanceof Element && r.target.closest(`[${LAYER_ATTR}]`)) return true;
        if (r.type !== "childList") return false;
        const touched = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
        return touched.length > 0 && touched.every(isMine);
      });
      if (!mine) schedule();
    });
    observer.observe(wrapperEl, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["style", "src", "width", "height", "data-content-type"],
    });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(schedule);
      resizeObserver.observe(wrapperEl);
    }
    window.addEventListener("resize", schedule);
    // load は bubble しない。画像の読み込みで大きさが変わるので捕まえる
    wrapperEl.addEventListener("load", schedule, true);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", schedule);
      wrapperEl.removeEventListener("load", schedule, true);
    };
  }, [wrapperEl, compute]);

  // 対象が変わったら（注釈の追加・編集に入る）すぐ測る
  useEffect(() => {
    compute();
  }, [targetsKey, compute]);

  // 編集中のブロックが本文から消えた・画像でなくなったら編集を終える
  useEffect(() => {
    if (!editor || !store || !editingBlockId) return;
    const tiptap = editor._tiptapEditor;
    const check = () => {
      const block = editor.getBlock?.(editingBlockId);
      if (!block || block.type !== "image") store.setEditingBlockId(null);
    };
    check();
    tiptap?.on?.("update", check);
    return () => tiptap?.off?.("update", check);
  }, [editor, store, editingBlockId]);

  // 編集中に層の外を押したら編集を終える（ツールバー・文字入力は層の中なので除く）
  useEffect(() => {
    if (!store || !editingBlockId) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.(`[${LAYER_ATTR}]`)) return;
      store.setEditingBlockId(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [store, editingBlockId]);

  if (!store || !wrapperEl || hidden) return null;

  return createPortal(
    placements.map((p) => {
      const items = store.annotations.get(p.blockId) ?? [];
      const editing = editingBlockId === p.blockId;
      return (
        <div
          key={p.blockId}
          {...{ [LAYER_ATTR]: p.blockId }}
          style={{
            position: "absolute",
            top: p.top,
            left: p.left,
            width: p.width,
            height: p.height,
            // 見るだけの間は下の画像の操作を邪魔しない。編集中は画像の操作より前に出す
            pointerEvents: "none",
            zIndex: editing ? 7 : 5,
          }}
        >
          <ImageAnnotationLayer
            items={items}
            editing={editing}
            onChange={(next) => store.setAnnotations(p.blockId, next)}
            onExitEditing={() => store.setEditingBlockId(null)}
            toolbarPlacement={annotationToolbarPlacement(p.top)}
          />
        </div>
      );
    }),
    wrapperEl,
  );
}
