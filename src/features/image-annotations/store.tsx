// ──────────────────────────────────────────────
// imageAnnotationStore: 画像ブロックの上に描いた注釈のサイドストア
//
// 画像の注釈（文字・矢印・四角・円）は、mediaOcr / memoQuotes と同じ「独立アノテーション層」
// 方式で blockId → ImageAnnotation[] の Map として独立に持つ。保存時は page.imageAnnotations に
// 書き、読み込み時に restoreSnapshot で戻す。画像ブロック自体（BlockNote 標準）は変えない。
// どの画像を編集中か（editingBlockId）もここで持ち、書式ツールバーの入口と層をつなぐ。
// ──────────────────────────────────────────────

import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { MAX_ANNOTATIONS_PER_NOTE, sanitizeAnnotations } from "./geometry";
import type { ImageAnnotation } from "./types";

export type ImageAnnotationStore = {
  /** blockId → 注釈の並び（描く順。後ろが手前） */
  annotations: Map<string, ImageAnnotation[]>;
  /** 注釈を設定する。null または空配列で外す（画像は残る） */
  setAnnotations: (blockId: string, items: ImageAnnotation[] | null) => void;
  getAnnotations: (blockId: string) => ImageAnnotation[] | undefined;
  /** スナップショット（保存用） */
  getSnapshot: () => Record<string, ImageAnnotation[]>;
  /** 復元（ロード用）。各値を消毒する。undefined・オブジェクト以外ならクリア */
  restoreSnapshot: (snapshot: unknown) => void;
  /** 注釈を編集中の画像ブロック（無ければ null）。保存はしない一時状態 */
  editingBlockId: string | null;
  setEditingBlockId: (blockId: string | null) => void;
};

const Ctx = createContext<ImageAnnotationStore | null>(null);

export function ImageAnnotationProvider({ children }: { children: ReactNode }) {
  const [annotations, setAnnotationsState] = useState<Map<string, ImageAnnotation[]>>(new Map());
  const [editingBlockId, setEditingBlockIdState] = useState<string | null>(null);

  const setAnnotations = useCallback((blockId: string, items: ImageAnnotation[] | null) => {
    setAnnotationsState((prev) => {
      const empty = !items || items.length === 0;
      if (empty && !prev.has(blockId)) return prev;
      const next = new Map(prev);
      if (empty) next.delete(blockId);
      else next.set(blockId, items);
      return next;
    });
  }, []);

  const getAnnotations = useCallback((blockId: string) => annotations.get(blockId), [annotations]);

  const getSnapshot = useCallback((): Record<string, ImageAnnotation[]> => {
    const obj: Record<string, ImageAnnotation[]> = {};
    for (const [k, v] of annotations) obj[k] = v;
    return obj;
  }, [annotations]);

  const restoreSnapshot = useCallback((snapshot: unknown) => {
    const m = new Map<string, ImageAnnotation[]>();
    // 他人の共有ノートからも来るので、各値を必ず消毒する
    if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)) {
      let total = 0;
      for (const [k, v] of Object.entries(snapshot as Record<string, unknown>)) {
        // __proto__ は保存（getSnapshot の obj[k] = v）で書けないキー。ブロック id にはならない
        if (k === "__proto__") continue;
        // ノート全体の上限。画像ごとの上限（200）だけだと、画像を並べた他人のノートで描画が膨らむ
        if (total >= MAX_ANNOTATIONS_PER_NOTE) break;
        const items = sanitizeAnnotations(v).slice(0, MAX_ANNOTATIONS_PER_NOTE - total);
        if (items.length > 0) {
          m.set(k, items);
          total += items.length;
        }
      }
    }
    setAnnotationsState(m);
  }, []);

  const setEditingBlockId = useCallback((blockId: string | null) => {
    setEditingBlockIdState((prev) => (prev === blockId ? prev : blockId));
  }, []);

  // 値が変わらない限り同じ参照を返す（消費者の useEffect / useMemo の依存が無駄に動かないように）
  const value = useMemo<ImageAnnotationStore>(
    () => ({
      annotations,
      setAnnotations,
      getAnnotations,
      getSnapshot,
      restoreSnapshot,
      editingBlockId,
      setEditingBlockId,
    }),
    [annotations, setAnnotations, getAnnotations, getSnapshot, restoreSnapshot, editingBlockId, setEditingBlockId],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useImageAnnotationStore(): ImageAnnotationStore {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("ImageAnnotationProvider が見つかりません");
  return ctx;
}

/** 非必須コンテキスト用フック。Provider が無い場合は null（Storybook・共有表示など） */
export function useImageAnnotationStoreOptional(): ImageAnnotationStore | null {
  return useContext(Ctx);
}

/** ブロック木のうち、種別が image のブロックの ID（子ブロックを含む） */
function collectImageBlockIds(blocks: readonly any[] | null | undefined): Set<string> {
  const ids = new Set<string>();
  const walk = (list: readonly any[]) => {
    for (const block of list) {
      if (block?.id && block.type === "image") ids.add(block.id);
      if (Array.isArray(block?.children) && block.children.length > 0) walk(block.children);
    }
  };
  walk(blocks ?? []);
  return ids;
}

/**
 * 保存に書く注釈を、本文に実在する image ブロックのものだけにする。
 * ストアの項目は消さない — Undo でブロックが戻れば、次の保存で注釈ごと戻る。
 * 残る項目が無ければ undefined（項目ごと省く）。
 */
export function pruneImageAnnotations(
  snapshot: Record<string, ImageAnnotation[]>,
  blocks: readonly any[] | null | undefined,
): Record<string, ImageAnnotation[]> | undefined {
  const live = collectImageBlockIds(blocks);
  const kept: Record<string, ImageAnnotation[]> = {};
  for (const [blockId, items] of Object.entries(snapshot)) {
    if (live.has(blockId) && items.length > 0) kept[blockId] = items;
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}
