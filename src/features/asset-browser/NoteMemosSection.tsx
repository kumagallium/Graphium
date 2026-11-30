// ノート編集画面の右パネル「Memos」タブの中身。
// AssetMemosSection と並列の存在で、「素材に紐づくメモ」ではなく
// 「ノートに紐づくメモ」を表示する。
//
// データソースは同じ CaptureIndex。ノート用のフィルタは
// `sourceNote.fileId === noteFileId` で判定する。AssetMemosSection が
// `sourceAsset.fileId` を見るのと対になる。
//
// 旧仕様（テキスト末尾の出典ラベル）は素材のみで使われていたため、
// ノート側ではテキスト一致のフォールバックを設けない。新規メモは
// すべて構造化された sourceNote を持つ前提。
//
// ブロック紐付きメモ（sourceNote.blockId あり）は、紐付け先ブロックの
// テキスト抜粋チップ（¶）を表示する。カードのクリックで該当ブロックを
// ハイライト + スクロール表示する（履歴タブの差分ハイライトと同じ
// highlightBlockIds 機構を親から借りる。再クリックで解除）。
// ブロックに付けたメモ（¶）は、エディタ側に常時バッジを出さない — PROV ラベルと右端の
// 場所を奪い合うため、対応関係は「メモ → ブロック」の方向でだけ見せる。
// 例外は素材のメモ: ノートに貼った素材（画像・動画・PDF）のブロックには、素材に付いた
// メモの印を絵の内側の右上に出す（MemoBlockLayer）。ブロックの右端の外ではないので
// PROV ラベルと場所を奪い合わない。素材ブロックに付けたメモは sourceAsset と
// sourceNote（blockId つき）の両方を持つので、印の小窓にもこの一覧にも出る。
// 素材の一覧・ピーク・全画面から書いたメモ（sourceAsset のみ）はこの一覧に出ない。
// ブロックが既に削除されている場合、チップは表示するがハイライトは
// 当たらない（メモ自体はノート単位の出典として生き続ける）。
//
// つながり（作業手順・工程グラフの線）に付けたメモ（sourceEdge あり）は、¶ の代わりに
// 矢印アイコン＋「{渡す側} → {受け取る側}」のチップを出す。名前は作成時のスナップショット
// （端点の名前が変わっても読める）。ブロックではないので、クリックでのハイライトはしない。

import { useEffect, useMemo, useRef, useState } from "react";
import { Trash2, FileText, Pilcrow, ArrowRight } from "lucide-react";
import type { CaptureIndex, CaptureEntry } from "../mobile-capture";
import { formatDateTime } from "../../lib/format-datetime";
import { formatMemoEdgeLabel } from "../mobile-capture/memo-edge";
import { MemoComposer } from "./MemoComposer";
import { useT } from "../../i18n";
import { PanelReactionButtons } from "../reactions/PanelReactionButtons";

export type NoteMemosSectionProps = {
  /** 現在開いているノートの fileId */
  noteFileId: string;
  /** 表示用のノートタイトル（empty メッセージで使う） */
  noteTitle?: string;
  /** 全メモのインデックス。null/undefined のときは空表示 */
  captureIndex?: CaptureIndex | null;
  /** メモ削除（オプション）。渡されない場合は削除ボタン非表示 */
  onDeleteMemo?: (memoId: string) => void;
  /**
   * 入力欄から直接メモを追加（オプション）。渡されると上部に textarea が出る。
   * 親が sourceNote の付与・state 反映を担当する想定。
   */
  onCreateMemo?: (text: string) => void | Promise<void>;
  /**
   * ブロック紐付きメモの選択で該当ブロックをハイライトする（オプション）。
   * blockId でハイライト、null で解除。親（NoteEditorInner）が履歴タブの
   * 差分表示と同じ highlightBlockIds 機構で描画する。
   */
  onHighlightBlock?: (blockId: string | null) => void;
  /**
   * ¶ チップのライブ解決（オプション）。現在のエディタからブロックの表示
   * ラベルを返す。ブロックが編集されてもチップが古い抜粋のままにならない。
   * null（ブロック削除済み等）のときは blockText スナップショットに
   * フォールバックする — スナップショットは「何に対するメモだったか」の
   * 墓標としてだけ使う。
   */
  resolveBlockLabel?: (blockId: string) => string | null;
};

/** wiki: / skill: の接頭辞を外す（PROV 出力の stripDocKeyPrefix と同じ規則。疎結合のためここに置く） */
function stripDocKeyPrefixLocal(id: string): string {
  return id.replace(/^(wiki|skill):/, "");
}

/**
 * ノート `noteFileId` に紐づくメモを抽出する。
 *
 * 判定は `sourceNote.fileId` の一致のみ（wiki: / skill: の接頭辞は無視して比べる）。旧仕様の互換は不要なので
 * AssetMemosSection と違いテキスト一致のフォールバックは持たない。
 */
export function filterMemosByNote(
  captureIndex: CaptureIndex | null | undefined,
  noteFileId: string,
): CaptureEntry[] {
  if (!captureIndex) return [];
  if (!noteFileId) return [];
  return captureIndex.captures
    .filter((c) => !c.archivedAt && !c.deletedAt)
    // 接頭辞（wiki: / skill:）の有無は区別しない（接頭辞つきで保存された既存メモも拾う）
    .filter((c) => c.sourceNote?.fileId && stripDocKeyPrefixLocal(c.sourceNote.fileId) === stripDocKeyPrefixLocal(noteFileId))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** 紐付け先ブロックへスクロールする（ハイライトは親の highlightBlockIds が担う） */
function scrollToBlock(blockId: string) {
  const el = document.querySelector(
    `[data-id="${blockId}"][data-node-type="blockOuter"]`
  ) as HTMLElement | null;
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
}

export function NoteMemosSection({
  noteFileId,
  noteTitle,
  captureIndex,
  onDeleteMemo,
  onCreateMemo,
  onHighlightBlock,
  resolveBlockLabel,
}: NoteMemosSectionProps) {
  const t = useT();
  const memos = useMemo(
    () => filterMemosByNote(captureIndex, noteFileId),
    [captureIndex, noteFileId],
  );

  // 選択中メモ（そのブロックをエディタ側でハイライト表示中）
  const [selectedMemoId, setSelectedMemoId] = useState<string | null>(null);
  // onHighlightBlock は毎レンダリング変わりうるため ref 経由で最新を参照する
  const onHighlightBlockRef = useRef(onHighlightBlock);
  onHighlightBlockRef.current = onHighlightBlock;

  // アンマウント時（タブ切替・パネル閉）にハイライトを解除する
  useEffect(() => {
    return () => {
      onHighlightBlockRef.current?.(null);
    };
  }, []);

  // 選択中メモが一覧から消えたら（削除・アーカイブ）ハイライトも解除する
  useEffect(() => {
    if (!selectedMemoId) return;
    if (!memos.some((m) => m.id === selectedMemoId)) {
      setSelectedMemoId(null);
      onHighlightBlockRef.current?.(null);
    }
  }, [memos, selectedMemoId]);

  const handleSelect = (memo: CaptureEntry) => {
    const blockId = memo.sourceNote?.blockId;
    if (!blockId || !onHighlightBlock) return;
    if (selectedMemoId === memo.id) {
      // 再クリックで解除
      setSelectedMemoId(null);
      onHighlightBlock(null);
      return;
    }
    setSelectedMemoId(memo.id);
    onHighlightBlock(blockId);
    scrollToBlock(blockId);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {onCreateMemo && <MemoComposer onSubmit={onCreateMemo} />}

      {memos.length === 0 ? (
        <div
          style={{
            padding: 24,
            color: "var(--color-text-tertiary)",
            fontSize: 12,
            textAlign: "center",
            lineHeight: 1.6,
          }}
        >
          {noteTitle
            ? t("memo.emptyForNoteTitled", { title: noteTitle })
            : t("memo.emptyForNote")}
          {onCreateMemo && (
            <>
              <br />
              {t("memo.writeHint")}
            </>
          )}
        </div>
      ) : (
        memos.map((memo) => {
          const blockId = memo.sourceNote?.blockId;
          const edge = memo.sourceEdge;
          const selectable = Boolean(blockId && onHighlightBlock);
          const isSelected = selectedMemoId === memo.id;
          // ¶ チップ: 現在のブロック内容（ライブ）→ 作成時スナップショット → 汎用文言
          const liveLabel = blockId ? resolveBlockLabel?.(blockId) : null;
          const chipLabel =
            liveLabel || memo.sourceNote?.blockText || t("memo.linkedBlock");
          return (
            <div
              key={memo.id}
              onClick={selectable ? () => handleSelect(memo) : undefined}
              data-tooltip={selectable ? t("memo.showLinkedBlock") : undefined}
              style={{
                padding: "10px 12px 10px 10px",
                // エディタ側のブロックハイライト（青系）と同じ色で対応関係を示す
                borderLeft: isSelected
                  ? "2px solid rgba(59, 130, 246, 0.5)"
                  : "2px solid transparent",
                borderBottom: "1px solid var(--color-border-subtle)",
                fontSize: 12,
                lineHeight: 1.55,
                color: "var(--color-foreground)",
                backgroundColor: isSelected ? "rgba(59, 130, 246, 0.08)" : undefined,
                cursor: selectable ? "pointer" : undefined,
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                <FileText
                  size={12}
                  style={{ marginTop: 3, color: "var(--color-text-tertiary)", flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {blockId && (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        maxWidth: "100%",
                        margin: "0 0 4px",
                        padding: "1px 6px",
                        border: "1px solid var(--color-border-subtle)",
                        borderRadius: 9999,
                        color: "var(--color-text-tertiary)",
                        fontSize: 10,
                      }}
                    >
                      <Pilcrow size={9} style={{ flexShrink: 0 }} />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {chipLabel}
                      </span>
                    </span>
                  )}
                  {edge && !blockId && (
                    <span
                      data-test="noteMemoEdgeChip"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        maxWidth: "100%",
                        margin: "0 0 4px",
                        padding: "1px 6px",
                        border: "1px solid var(--color-border-subtle)",
                        borderRadius: 9999,
                        color: "var(--color-text-tertiary)",
                        fontSize: 10,
                      }}
                    >
                      <ArrowRight size={9} style={{ flexShrink: 0 }} />
                      <span
                        title={formatMemoEdgeLabel(edge)}
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatMemoEdgeLabel(edge)}
                      </span>
                    </span>
                  )}
                  <p style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {memo.text}
                  </p>
                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: 10,
                      color: "var(--color-text-tertiary)",
                    }}
                  >
                    {formatDateTime(memo.createdAt)}
                    {memo.usedIn && memo.usedIn.length > 0 && (
                      <span style={{ marginLeft: 8 }}>{t("memo.citedCount", { count: String(memo.usedIn.length) })}</span>
                    )}
                  </p>
                </div>
                {/* リアクション。ボタン側で伝播を止めるので、カードのブロック選択とは混線しない */}
                <PanelReactionButtons captureId={memo.id} />
                {onDeleteMemo && (
                  <button
                    type="button"
                    onClick={(e) => {
                      // カードのブロック選択と混線しないよう伝播を止める
                      e.stopPropagation();
                      onDeleteMemo(memo.id);
                    }}
                    data-tooltip={t("memo.delete")}
                    aria-label={t("memo.delete")}
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--color-text-tertiary)",
                      cursor: "pointer",
                      padding: 2,
                      flexShrink: 0,
                    }}
                    className="hover:text-foreground transition-colors"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
