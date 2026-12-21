// 残したつながりの一覧（見た目だけの部品）。メモの一覧の画面に、メモのカードと同じ見た目で並べる。
// 1 枚 = 2 つのメモを左右に並べたカード（メモのカード 2 枚ぶんの幅）＋本人の一言（あれば）。
// 幅が足りない場所（右パネルなど）では 2 つのメモが上下に並ぶ。
// - 2 つのメモは原文をそのまま見せる（AI の説明文は付けない）。文字・行数・付け先の行はメモのカードと同じ
// - 一言はここでも書ける・書き直せる。書かなくてもよい
// 保存先・置き場所は持たない（呼び出し側が渡す）。並びも呼び出し側が決める（新しい順を想定）。

import { FileText, Spline } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "../../lib/format-datetime";
import { useT } from "../../i18n";
import { ExpandableMemoText } from "../mobile-capture/ExpandableMemoText";
import { MemoSourceLine } from "../mobile-capture/MemoSourceLine";
import type { MemoSourceView } from "../mobile-capture/memo-source";
import { NoteField } from "./MemoConnectionSuggestions";

/** つながりの片方のメモ（kind = "note" ならノート。text は題、createdAt は更新日時）。消えたメモは null（記録だけが残っている） */
export type MemoConnectionListMemo = {
  id: string;
  kind?: "note";
  text: string;
  createdAt: string;
  /** 付け先（メモのカードと同じ行で出す） */
  source?: MemoSourceView;
} | null;

export type MemoConnectionListItem = {
  /** つながりのキー */
  key: string;
  a: MemoConnectionListMemo;
  b: MemoConnectionListMemo;
  /** 残した日時 */
  keptAt: string;
  /** 本人の一言（無くてもよい） */
  note?: string;
};

export type MemoConnectionListProps = {
  items: readonly MemoConnectionListItem[];
  /** 一言を書く・消す（空文字で消す） */
  onNoteChange: (key: string, note: string) => void;
  /** 残したものから外す */
  onRemove: (key: string) => void;
  /** メモを開く（任意） */
  onOpen?: (memoId: string) => void;
  className?: string;
};

function MemoCell({ memo, onOpen }: { memo: MemoConnectionListMemo; onOpen?: (memoId: string) => void }) {
  const t = useT();
  if (!memo) {
    return <div className="min-w-0 text-sm text-muted-foreground">{t("memoConnection.missing")}</div>;
  }
  return (
    <div
      className={cn("flex min-w-0 flex-col", onOpen && "cursor-pointer")}
      onClick={onOpen ? () => onOpen(memo.id) : undefined}
    >
      {memo.kind === "note" ? (
        <div className="flex items-start gap-1.5 text-sm font-medium">
          <FileText size={14} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 break-words">{memo.text}</span>
        </div>
      ) : (
        <ExpandableMemoText text={memo.text} variant="card" />
      )}
      <div className="mt-auto pt-2">
        {memo.source && <MemoSourceLine source={memo.source} className="mb-1" />}
        <span className="text-[10px] text-muted-foreground" data-tooltip={formatDateTime(memo.createdAt)}>
          {formatDate(memo.createdAt)}
        </span>
      </div>
    </div>
  );
}

export function MemoConnectionList({ items, onNoteChange, onRemove, onOpen, className }: MemoConnectionListProps) {
  const t = useT();
  if (items.length === 0) {
    return (
      <div className={cn("flex flex-col items-center justify-center gap-3 py-16", className)}>
        <Spline size={32} className="text-muted-foreground/50" />
        <p className="text-sm text-muted-foreground">{t("memoConnection.listEmpty")}</p>
      </div>
    );
  }
  return (
    // 1 枚はメモのカード（下限 220px）2 枚ぶん。狭い場所では 1 列になる
    <div
      className={cn("grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(452px,100%),1fr))]", className)}
      aria-label={t("memoConnection.listHeading")}
    >
      {items.map((item) => (
        <div key={item.key} className="flex flex-col rounded-lg border border-border bg-card p-4">
          {/* 幅があれば左右、狭ければ上下。間は細い線で分ける */}
          <div className="grid flex-1 gap-x-4 gap-y-3 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
            <MemoCell memo={item.a} onOpen={onOpen} />
            <MemoCell memo={item.b} onOpen={onOpen} />
          </div>
          <div className="mt-3 border-t border-border-subtle pt-1.5">
            <NoteField note={item.note} onCommit={(note) => onNoteChange(item.key, note)} />
            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1 whitespace-nowrap" data-tooltip={formatDateTime(item.keptAt)}>
                <Spline size={10} className="shrink-0" />
                {t("memoConnection.keptAt", { date: formatDate(item.keptAt) })}
              </span>
              <button
                type="button"
                data-tooltip={t("memoConnection.removeHint")}
                className={cn(
                  "-mr-2 h-6 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors duration-200 hover:bg-accent hover:text-accent-foreground",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                )}
                onClick={() => onRemove(item.key)}
              >
                {t("memoConnection.remove")}
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
