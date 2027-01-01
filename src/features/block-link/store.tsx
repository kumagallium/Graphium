// ──────────────────────────────────────────────
// linkMap ストア: ブロック間リンクの一元管理
//
// 実装方式: 独立アノテーション層（A 方式）を恒久採用。
// ブロックの props には寝かせず、外部配列として管理する。
// 詳細は docs/internal/design-registry.md L-001 を参照。
//
// ブロック削除・コピー等 ID が動く局面では
// useBlockLifecycle (features/block-lifecycle) を経由させる。
// ──────────────────────────────────────────────

import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useState,
} from "react";
import type { BlockLink, CreatedBy, LinkLayer, LinkType } from "./link-types";
import { isProvLink } from "./link-types";

let linkIdCounter = 0;
export function generateLinkId() {
  return `link-${Date.now()}-${linkIdCounter++}`;
}

export type AddLinkResult = { error: null; link: BlockLink } | { error: "cycle_detected"; link: null };

type CrossNoteLinkPatch = Partial<
  Pick<
    BlockLink,
    | "targetEntityId"
    | "targetEntityIndex"
    | "targetEntityCount"
    | "targetEntityStable"
    | "targetSourceModifiedAt"
    | "targetEntityLabel"
    | "targetNoteTitle"
    | "targetStepTitle"
  >
>;

export type LinkStore = {
  /** このストアを所有するエディタのノート ID */
  readonly noteId: string | null;
  links: BlockLink[];
  /** リンクを追加（PROV 層は循環検出あり） */
  addLink: (params: {
    sourceBlockId: string;
    targetBlockId: string;
    type: LinkType;
    createdBy: CreatedBy;
    targetPageId?: string;
    targetNoteId?: string;
    targetEntityId?: string;
    targetEntityIndex?: number;
    targetEntityCount?: number;
    targetEntityStable?: boolean;
    targetSourceModifiedAt?: string;
    sourceEntityId?: string;
    sourceRowIdentity?: string;
    targetEntityLabel?: string;
    targetNoteTitle?: string;
    targetStepTitle?: string;
    layer?: LinkLayer;
    fromAnswer?: BlockLink["fromAnswer"];
  }) => AddLinkResult;
  /** リンクを削除 */
  removeLink: (linkId: string) => void;
  /**
   * まとめて外して足す（つなぎ替え）。1 本ずつ addLink すると、外す前の状態で輪を判定してしまう。
   * 輪にならないことは呼ぶ側が確かめる。同じ id のリンクがあれば足さない（元に戻すで 2 重にしない）
   */
  rewriteLinks: (removeIds: readonly string[], add: readonly BlockLink[]) => void;
  /** ノート横断参照の解決結果・スナップショットだけを更新 */
  updateLink: (linkId: string, patch: CrossNoteLinkPatch) => void;
  /** 特定ブロックから出るリンク（正参照） */
  getOutgoing: (blockId: string) => BlockLink[];
  /** 特定ブロックへ来るリンク（逆参照） */
  getIncoming: (blockId: string) => BlockLink[];
  /** 全リンク取得（テンプレート保存用） */
  getAllLinks: () => BlockLink[];
  /** リンク一括復元（テンプレート読み込み用） */
  restoreLinks: (links: BlockLink[]) => void;
  /** あるブロック ID に紐づくリンクを別のブロック ID に転送する */
  transferLinks: (fromBlockId: string, toBlockId: string) => void;
  /** 指定ブロックに関連するリンクを一括削除（ブロック削除時のクリーンアップ用） */
  removeLinksForBlock: (blockId: string) => void;
};

const LinkStoreContext = createContext<LinkStore | null>(null);

export function LinkStoreProvider({
  children,
  noteId = null,
}: {
  children: ReactNode;
  noteId?: string | null;
}) {
  const [links, setLinks] = useState<BlockLink[]>([]);

  const addLink = useCallback(
    (params: {
      sourceBlockId: string;
      targetBlockId: string;
      type: LinkType;
      createdBy: CreatedBy;
      targetPageId?: string;
      targetNoteId?: string;
      targetEntityId?: string;
      targetEntityIndex?: number;
      targetEntityCount?: number;
      targetEntityStable?: boolean;
      targetSourceModifiedAt?: string;
      sourceEntityId?: string;
      sourceRowIdentity?: string;
      targetEntityLabel?: string;
      targetNoteTitle?: string;
      targetStepTitle?: string;
      layer?: LinkLayer;
      fromAnswer?: BlockLink["fromAnswer"];
    }): AddLinkResult => {
      const layer = params.layer ?? (isProvLink(params.type) ? "prov" : "knowledge");

      // PROV 層は DAG 制約: 循環検出
      if (layer === "prov" && !params.targetNoteId) {
        const wouldCycle = wouldCreateCycle(links, params.sourceBlockId, params.targetBlockId);
        if (wouldCycle) {
          return { error: "cycle_detected", link: null };
        }
      }

      const link: BlockLink = {
        id: generateLinkId(),
        sourceBlockId: params.sourceBlockId,
        targetBlockId: params.targetBlockId,
        type: params.type,
        layer,
        createdBy: params.createdBy,
        targetPageId: params.targetPageId,
        targetNoteId: params.targetNoteId,
        targetEntityId: params.targetEntityId,
        targetEntityIndex: params.targetEntityIndex,
        targetEntityCount: params.targetEntityCount,
        targetEntityStable: params.targetEntityStable,
        targetSourceModifiedAt: params.targetSourceModifiedAt,
        sourceEntityId: params.sourceEntityId,
        sourceRowIdentity: params.sourceRowIdentity,
        targetEntityLabel: params.targetEntityLabel,
        targetNoteTitle: params.targetNoteTitle,
        targetStepTitle: params.targetStepTitle,
        ...(params.fromAnswer ? { fromAnswer: params.fromAnswer } : {}),
      };
      setLinks((prev) => [...prev, link]);
      return { error: null, link };
    },
    [links],
  );

  const removeLink = useCallback((linkId: string) => {
    setLinks((prev) => prev.filter((l) => l.id !== linkId));
  }, []);

  const rewriteLinks = useCallback((removeIds: readonly string[], add: readonly BlockLink[]) => {
    setLinks((prev) => {
      const next = prev.filter((l) => !removeIds.includes(l.id));
      for (const link of add) {
        if (next.some((l) => l.id === link.id)) continue;
        // 消えている間に張り直されて、戻すと輪になる線は戻さない
        if (link.layer === "prov" && !link.targetNoteId && wouldCreateCycle(next, link.sourceBlockId, link.targetBlockId)) continue;
        next.push(link);
      }
      return next;
    });
  }, []);

  const updateLink = useCallback((linkId: string, patch: CrossNoteLinkPatch) => {
    setLinks((prev) =>
      prev.map((link) => (link.id === linkId ? { ...link, ...patch } : link)),
    );
  }, []);

  const getOutgoing = useCallback(
    (blockId: string) => links.filter((l) => l.sourceBlockId === blockId),
    [links],
  );

  const getIncoming = useCallback(
    (blockId: string) => links.filter((l) => l.targetBlockId === blockId),
    [links],
  );

  const getAllLinks = useCallback(() => [...links], [links]);

  const transferLinks = useCallback((fromBlockId: string, toBlockId: string) => {
    setLinks((prev) =>
      prev.map((link) => {
        let updated = link;
        if (link.sourceBlockId === fromBlockId) {
          updated = { ...updated, sourceBlockId: toBlockId };
        }
        if (link.targetBlockId === fromBlockId) {
          updated = { ...updated, targetBlockId: toBlockId };
        }
        return updated === link ? link : updated;
      }),
    );
  }, []);

  const removeLinksForBlock = useCallback((blockId: string) => {
    setLinks((prev) => prev.filter((l) => l.sourceBlockId !== blockId && l.targetBlockId !== blockId));
  }, []);

  const restoreLinks = useCallback((restored: BlockLink[]) => {
    // v1 → v2 マイグレーション: layer フィールドがない場合は自動付与
    const migrated = restored.map((link) => {
      if (!link.layer) {
        return { ...link, layer: (isProvLink(link.type) ? "prov" : "knowledge") as LinkLayer };
      }
      return link;
    });
    setLinks(migrated);
  }, []);

  return (
    <LinkStoreContext.Provider
      value={{
        noteId,
        links,
        addLink,
        removeLink,
        rewriteLinks,
        updateLink,
        getOutgoing,
        getIncoming,
        getAllLinks,
        restoreLinks,
        transferLinks,
        removeLinksForBlock,
      }}
    >
      {children}
    </LinkStoreContext.Provider>
  );
}

export function useLinkStore(): LinkStore {
  const ctx = useContext(LinkStoreContext);
  if (!ctx) throw new Error("LinkStoreProvider が見つかりません");
  return ctx;
}

/**
 * PROV 層の DAG 循環検出。
 * source → target の辺を追加した場合に、target から source への経路が存在するかチェック。
 */
export function wouldCreateCycle(
  links: BlockLink[],
  sourceBlockId: string,
  targetBlockId: string,
): boolean {
  // target から BFS で source に到達可能か？
  const provLinks = links.filter((l) => l.layer === "prov" && !l.targetNoteId);
  const adjacency = new Map<string, string[]>();
  for (const link of provLinks) {
    const targets = adjacency.get(link.sourceBlockId) ?? [];
    targets.push(link.targetBlockId);
    adjacency.set(link.sourceBlockId, targets);
  }

  // 新しい辺を仮追加
  const fromSource = adjacency.get(sourceBlockId) ?? [];
  fromSource.push(targetBlockId);
  adjacency.set(sourceBlockId, fromSource);

  // target から BFS で source に到達可能か
  const visited = new Set<string>();
  const queue = [targetBlockId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === sourceBlockId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const neighbors = adjacency.get(current) ?? [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) queue.push(neighbor);
    }
  }
  return false;
}
