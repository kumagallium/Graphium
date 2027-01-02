// ──────────────────────────────────────────────
// ラベル自動設定ロジック
//
// 1. 箇条書きで Enter → 次行に同じラベルを継承
// 2. ラベル付き箇条書きをインデント → [属性] に変更
// 3. ブロック削除時 → 孤立ラベルをクリーンアップ
// ──────────────────────────────────────────────

import type { LabelStore } from "./store";
import type { StepAttributes } from "./label-attributes";
import { wouldCreateCycle, type LinkStore } from "../block-link/store";
import type { BlockLink } from "../block-link/link-types";

// 継承対象のラベル（箇条書きで Enter → 空の次行にもコピーするラベル）
const INHERITABLE_LABELS = new Set([
  "material",
  "tool",
  "output",
  "attribute",
]);

// 分割時のみ継承するラベル（Enter でブロックが分割され、新ブロックにコンテンツがある場合のみ）
const SPLIT_ONLY_LABELS = new Set([
  "procedure",
]);

// インデント時に attribute に変換するラベル
const INDENT_TO_ATTRIBUTE_LABELS = new Set([
  "material",
  "tool",
  "output",
]);

type RemovedLabel = { label: string; attributes?: StepAttributes };

// 消えたブロックのラベル。ラベルは取り消し履歴の外にあるので、⌘Z / ⌘⇧Z でブロックが
// 同じ id で戻ったときに付け直せるように覚えておく。setupLabelAutoAssign はストアが
// 変わるたびに呼び直されるため、エディタごとに外で持つ
const removedLabels = new WeakMap<object, Map<string, RemovedLabel>>();
// 消えたブロックに付いていたつながり。ラベルと同じ理由で覚えておく
const removedLinks = new WeakMap<object, Map<string, BlockLink[]>>();

/**
 * エディタの変更を監視してラベルの自動設定を行う。
 * editor.onChange のタイミングで呼び出す。
 *
 * 戻り値: cleanup 関数（不要）
 */
export function setupLabelAutoAssign(
  editor: any,
  labelStore: LabelStore,
  linkStore?: LinkStore,
) {
  // 前回のブロック構成を記録（新規ブロック検出用）
  let prevBlockIds = new Set<string>();
  // 前回のインデントレベルを記録
  let prevIndents = new Map<string, number>();
  // 前回のブロック内容を記録（先頭 Enter 検出用）
  let prevContents = new Map<string, boolean>(); // blockId → hasContent
  const removed = removedLabels.get(editor) ?? new Map<string, RemovedLabel>();
  removedLabels.set(editor, removed);
  const droppedLinks = removedLinks.get(editor) ?? new Map<string, BlockLink[]>();
  removedLinks.set(editor, droppedLinks);

  /** 戻ってきたブロックのつながりを付け直す。相手がまだ戻っていなければ、相手の側で待つ */
  function restoreDroppedLinks(currentBlockIds: ReadonlySet<string>) {
    if (!linkStore || droppedLinks.size === 0) return;
    const add: BlockLink[] = [];
    for (const blockId of currentBlockIds) {
      const waiting = prevBlockIds.has(blockId) ? undefined : droppedLinks.get(blockId);
      if (!waiting) continue;
      droppedLinks.delete(blockId);
      for (const link of waiting) {
        const missing = [link.sourceBlockId, link.targetNoteId ? "" : link.targetBlockId].find((id) => id && !currentBlockIds.has(id));
        if (missing) {
          droppedLinks.set(missing, [...(droppedLinks.get(missing) ?? []), link]);
          continue;
        }
        const now = [...linkStore.links, ...add];
        if (now.some((l) => l.id === link.id)) continue;
        // 消えている間に張り直されて、戻すと輪になるときは戻さない
        if (link.layer === "prov" && !link.targetNoteId && wouldCreateCycle(now, link.sourceBlockId, link.targetBlockId)) continue;
        add.push(link);
      }
    }
    if (add.length > 0) linkStore.rewriteLinks([], add);
  }

  function getBlockIndent(block: any): number {
    // BlockNote の nestingLevel を取得（親ブロックの深さ）
    // document 上のブロックは flat なので、children の深さで判定
    return 0; // BlockNote v0.x ではネストはブロックの children として表現
  }

  /**
   * エディタの全ブロックをフラットに走査する
   *
   * マルチカラム（columnList / column）はレイアウト用ラッパーなので depth を
   * 増やさず透過する。木の depth をそのまま使うと「ブロックをカラムに移動」が
   * +2 のインデント増加に見え、下の「インデント変更 → [属性] 変換」が誤発火して
   * [材料/ツール/結果] ラベルが勝手に [属性] に化けてしまう。
   *
   * ただし透過すると flat 列の上ではカラム 1 の末尾とカラム 2 の先頭が
   * 「同じ depth の隣接ブロック」に見えてしまうため、所属カラムの id を
   * columnId として持たせ、ラベル継承（findPrevSiblingAt）が列の境界を
   * 越えないようにする。
   */
  function flattenBlocks(
    blocks: any[],
    depth = 0,
    columnId: string | null = null,
    result: { block: any; depth: number; columnId: string | null }[] = [],
  ): { block: any; depth: number; columnId: string | null }[] {
    for (const block of blocks) {
      if (block.type === "columnList" || block.type === "column") {
        if (block.children?.length) {
          flattenBlocks(block.children, depth, block.type === "column" ? block.id : columnId, result);
        }
        continue;
      }
      result.push({ block, depth, columnId });
      if (block.children?.length) {
        flattenBlocks(block.children, depth + 1, columnId, result);
      }
    }
    return result;
  }

  function onDocChange() {
    const allBlocks = flattenBlocks(editor.document);
    const currentBlockIds = new Set(allBlocks.map((b) => b.block.id));
    const currentIndents = new Map<string, number>();
    const currentContents = new Map<string, boolean>();
    allBlocks.forEach((b) => {
      currentIndents.set(b.block.id, b.depth);
      currentContents.set(b.block.id, blockHasContent(b.block));
    });

    // 0. 先頭 Enter 検出 → ラベル転送
    //    ラベル付きブロックが空になり、直後に新ブロック（コンテンツあり）がある場合、
    //    ラベルを空ブロックから新ブロックに移す
    for (let i = 0; i < allBlocks.length; i++) {
      const { block } = allBlocks[i];
      // 既存ブロック & ラベル付き & 以前はコンテンツがあったが今は空
      if (
        prevBlockIds.has(block.id) &&
        labelStore.labels.has(block.id) &&
        prevContents.get(block.id) &&
        !blockHasContent(block)
      ) {
        // 直後の新ブロックを探す（カラム境界を越えての転送はしない）
        const next = allBlocks[i + 1];
        if (
          next &&
          next.columnId === allBlocks[i].columnId &&
          !prevBlockIds.has(next.block.id) &&
          blockHasContent(next.block)
        ) {
          const label = labelStore.labels.get(block.id)!;
          const attrs = labelStore.attributes.get(block.id);
          labelStore.setLabel(block.id, null);
          labelStore.setLabel(next.block.id, label);
          if (attrs) {
            labelStore.setAttributes(next.block.id, attrs);
          }
          // リンクも新ブロックに転送
          linkStore?.transferLinks(block.id, next.block.id);
        }
      }
    }

    // 戻ってきたブロック（削除の取り消し・作成のやり直し）のラベルを付け直す
    const restored = new Set<string>();
    for (const { block } of allBlocks) {
      if (prevBlockIds.has(block.id)) continue;
      const memory = removed.get(block.id);
      if (!memory) continue;
      removed.delete(block.id);
      if (labelStore.labels.has(block.id)) continue;
      labelStore.setLabel(block.id, memory.label);
      if (memory.attributes) labelStore.setAttributes(block.id, memory.attributes);
      restored.add(block.id);
    }

    restoreDroppedLinks(currentBlockIds);

    // 1. 新規ブロックの検出 → ラベル継承
    for (let i = 0; i < allBlocks.length; i++) {
      const { block, depth } = allBlocks[i];
      if (prevBlockIds.has(block.id)) continue; // 既存ブロック
      if (labelStore.labels.has(block.id)) continue; // 既にラベルあり
      if (restored.has(block.id)) continue; // 付け直した直後（labels への反映はまだ）

      // 箇条書き・段落・見出しブロックを対象
      if (
        block.type !== "bulletListItem" &&
        block.type !== "numberedListItem" &&
        block.type !== "paragraph" &&
        block.type !== "heading"
      ) continue;

      // 直前のブロック（同じ深さ）を探す
      const prev = findPrevSiblingAt(allBlocks, i, depth);
      // 表のラベルは引き継がない。欄に出して隠した表の後ろで書いた行や、⌘Z で戻った行が、
      // 材料や結果になってしまう（継承は箇条書きなどの行を続けて書くためのもの）
      if (!prev || prev.block.type === "table") continue;

      const prevLabel = labelStore.labels.get(prev.block.id);
      if (!prevLabel) continue;

      if (INHERITABLE_LABELS.has(prevLabel)) {
        // 箇条書きラベル: 空行でも継承（Enter で次行を追加するフロー）
        labelStore.setLabel(block.id, prevLabel);
      } else if (SPLIT_ONLY_LABELS.has(prevLabel) && blockHasContent(block)) {
        // 見出しラベル: 分割時（新ブロックにコンテンツあり）のみ継承
        labelStore.setLabel(block.id, prevLabel);
      }
    }

    // 2. インデント変更の検出 → [属性] に変換
    for (const { block, depth } of allBlocks) {
      const prevDepth = prevIndents.get(block.id);
      if (prevDepth === undefined) continue; // 新規ブロック（上で処理済み）
      if (depth <= prevDepth) continue; // インデント増加なし

      const currentLabel = labelStore.labels.get(block.id);
      if (currentLabel && INDENT_TO_ATTRIBUTE_LABELS.has(currentLabel)) {
        labelStore.setLabel(block.id, "attribute");
      }
    }

    // 3. 削除されたブロックのラベル・リンクをクリーンアップ
    const claimed = new Set<string>();
    for (const blockId of prevBlockIds) {
      if (!currentBlockIds.has(blockId)) {
        const label = labelStore.labels.get(blockId);
        if (label) {
          removed.set(blockId, { label, attributes: labelStore.attributes.get(blockId) });
          labelStore.setLabel(blockId, null);
        }
        // 削除ブロックに関連するリンクも除去（孤立リンク防止）。戻ってきたときのために控える。
        // 一緒に消えた相手の側にも控えると 2 重に戻すので、1 本は 1 か所だけ
        const own = (linkStore?.links ?? []).filter(
          (l) => (l.sourceBlockId === blockId || l.targetBlockId === blockId) && !claimed.has(l.id),
        );
        if (own.length > 0) {
          own.forEach((l) => claimed.add(l.id));
          droppedLinks.set(blockId, own);
        }
        linkStore?.removeLinksForBlock(blockId);
      }
    }

    prevBlockIds = currentBlockIds;
    prevIndents = currentIndents;
    prevContents = currentContents;
  }

  // 初期状態を記録
  const allBlocks = flattenBlocks(editor.document);
  prevBlockIds = new Set(allBlocks.map((b) => b.block.id));
  allBlocks.forEach((b) => {
    prevIndents.set(b.block.id, b.depth);
    prevContents.set(b.block.id, blockHasContent(b.block));
  });

  return onDocChange;
}

/**
 * ブロックがテキストコンテンツを持つかどうかを判定する
 */
function blockHasContent(block: any): boolean {
  // BlockNote のブロックは content 配列にインラインコンテンツを持つ
  if (!block.content) return false;
  if (Array.isArray(block.content)) {
    return block.content.some((c: any) => c.text?.trim());
  }
  return false;
}

/**
 * allBlocks 配列で index の手前にある同じ depth のブロックを探す
 *
 * カラム境界（columnId の変化）は壁として扱う: カラムを透過した flat 列では
 * カラム 1 の末尾とカラム 2 の先頭が隣接して見えるが、ラベルの継承が列を
 * 越えて伝播するのは直感に反するため、columnId が違えば兄弟なしとする。
 */
function findPrevSiblingAt(
  allBlocks: { block: any; depth: number; columnId: string | null }[],
  index: number,
  depth: number
): { block: any; depth: number; columnId: string | null } | null {
  const columnId = allBlocks[index]?.columnId ?? null;
  for (let i = index - 1; i >= 0; i--) {
    if (allBlocks[i].columnId !== columnId) return null; // カラム境界 → 兄弟なし
    if (allBlocks[i].depth === depth) return allBlocks[i];
    if (allBlocks[i].depth < depth) return null; // 親に到達 → 兄弟なし
  }
  return null;
}
