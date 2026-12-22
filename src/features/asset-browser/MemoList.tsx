// メモの一覧（本文と出典を分けて表示し、日時を添える）
// 素材の「Memos」タブ（AssetMemosSection）と、ノートの素材ブロックに付く小窓（MemoPopover）が
// 同じ見た目で並べるための共通部品。付け先（素材・ノート・つながり）に依存しない。
//
// 並びは呼び出し側が決める（filterMemosByAsset は新しい順で返す）。
// 編集ボタンは onEditMemo、削除ボタンは onDeleteMemo があるときだけ、項目を押す動作は onOpenMemo があるときだけ出す。

import type { KeyboardEvent, ReactNode } from "react";
import { FileText } from "lucide-react";
import type { CaptureEntry } from "../mobile-capture";
import { MemoItemFooter } from "./MemoItemFooter";
import { MemoEditor, useMemoEditing, type EditMemoHandler } from "./MemoEditor";
import { splitMemoBody } from "./memo-body";

export type MemoListProps = {
  memos: CaptureEntry[];
  /** メモ削除（オプション）。渡されない場合は削除ボタン非表示 */
  onDeleteMemo?: (memoId: string) => void;
  /** メモの書き直し（オプション）。渡されない場合は編集ボタン非表示。失敗したら reject する */
  onEditMemo?: EditMemoHandler;
  /** 項目を押したときの動作（オプション）。渡されると項目が押せる見た目になる */
  onOpenMemo?: (memoId: string) => void;
  /** メモが 0 件のときに出す中身。省略時は何も出さない */
  emptyContent?: ReactNode;
  /** 各メモにリアクション（納得・ワクワク）のボタンを出す（右パネルの一覧用。小窓では出さない） */
  reactions?: boolean;
  /** 各メモの下（操作の行の下）に足す中身（オプション）。メモの id を受け取る */
  renderBelow?: (memoId: string) => ReactNode;
};

export { splitMemoBody };

export function MemoList({ memos, onDeleteMemo, onEditMemo, onOpenMemo, emptyContent, reactions, renderBelow }: MemoListProps) {
  const editing = useMemoEditing();
  if (memos.length === 0) {
    if (!emptyContent) return null;
    return (
      <div
        style={{
          padding: 24,
          color: "var(--color-text-tertiary)",
          fontSize: 12,
          textAlign: "center",
          lineHeight: 1.6,
        }}
      >
        {emptyContent}
      </div>
    );
  }

  return (
    <>
      {memos.map((memo) => {
        const { body, sourceLine } = splitMemoBody(memo.text);
        const openable = Boolean(onOpenMemo);
        const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
          if (!onOpenMemo) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenMemo(memo.id);
          }
        };
        return (
          <div
            key={memo.id}
            style={{
              padding: "10px 12px",
              borderBottom: "1px solid var(--color-border-subtle)",
              fontSize: 12,
              lineHeight: 1.55,
              color: "var(--color-foreground)",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <FileText
                size={12}
                style={{ marginTop: 3, color: "var(--color-text-tertiary)", flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                {onEditMemo && editing.isEditing(memo.id) ? (
                  <MemoEditor memo={memo} onEdit={onEditMemo} onClose={() => editing.stop(memo.id)} />
                ) : (
                  <>
                    <div
                      style={{ cursor: openable ? "pointer" : undefined }}
                      {...(openable
                        ? {
                            role: "button",
                            tabIndex: 0,
                            onClick: () => onOpenMemo?.(memo.id),
                            onKeyDown: handleKeyDown,
                            "data-test": "memoListItem",
                          }
                        : {})}
                    >
                      <p style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{body}</p>
                      {sourceLine && (
                        <p
                          style={{
                            margin: "4px 0 0",
                            fontSize: 11,
                            color: "var(--color-text-tertiary)",
                            fontStyle: "italic",
                          }}
                        >
                          {sourceLine}
                        </p>
                      )}
                    </div>
                    {/* 項目を開く操作の外に置く（押しても項目は開かない） */}
                    <MemoItemFooter
                      memo={memo}
                      page={memo.sourceAsset?.pageNumber}
                      reactions={reactions}
                      onEdit={onEditMemo && (() => editing.start(memo.id))}
                      onDelete={onDeleteMemo && (() => onDeleteMemo(memo.id))}
                    />
                  </>
                )}
                {renderBelow?.(memo.id)}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
