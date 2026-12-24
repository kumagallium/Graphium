// つなげたメモの一覧（見た目だけの部品）。
// 1 枚 = 軸のメモ 1 つと、そこから線でつながる相手のメモ（group-connections.ts がまとめる）。
// 同じメモから出る線は 1 枚にまとまる（鎖のようにつながると、軸の相手が別の 1 枚で軸になることはある）。
// - 線の上に本人の一言を置く（つながりそのものの言葉なので、2 つのメモの間に出す）。書かなくてもよい
// - メモは原文をそのまま見せる（AI の説明文は付けない）。文字・行数・付け先の行はメモのカードと同じ
// 保存先・置き場所は持たない（呼び出し側が渡す）。

import type { ReactNode } from "react";
import { FileText, Spline } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "../../lib/format-datetime";
import { useT } from "../../i18n";
import { ExpandableMemoText } from "../mobile-capture/ExpandableMemoText";
import { MemoSourceLine } from "../mobile-capture/MemoSourceLine";
import type { MemoSourceView } from "../mobile-capture/memo-source";
import { NoteField } from "./MemoConnectionSuggestions";
import { groupMemoConnections } from "./group-connections";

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
  /** メモのリアクション（日付の行の右側に出す。ノートと消えたメモには出さない） */
  renderReactions?: (memoId: string) => ReactNode;
  className?: string;
};

function MemoCell({
  memo,
  onOpen,
  renderReactions,
  trailing,
}: {
  memo: MemoConnectionListMemo;
  onOpen?: (memoId: string) => void;
  renderReactions?: (memoId: string) => ReactNode;
  /** 日付の行の右端に置くもの（つなげた日・外す） */
  trailing?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="group/reactions flex min-w-0 flex-col">
      {!memo ? (
        <div className="text-sm text-muted-foreground">{t("memoConnection.missing")}</div>
      ) : (
        <div className={cn("min-w-0", onOpen && "cursor-pointer")} onClick={onOpen ? () => onOpen(memo.id) : undefined}>
          {memo.kind === "note" ? (
            <div className="flex items-start gap-1.5 text-sm font-medium">
              <FileText size={14} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 break-words">{memo.text}</span>
            </div>
          ) : (
            <ExpandableMemoText text={memo.text} variant="card" />
          )}
        </div>
      )}
      {/* 付け先と日付は 1 行にまとめる（行を増やさない） */}
      <div className="mt-0.5 flex min-h-6 items-center justify-between gap-2 text-[10px] text-muted-foreground">
        {memo ? (
          <span className="flex min-w-0 items-center gap-2">
            {memo.source && <MemoSourceLine source={memo.source} className="min-w-0" />}
            <span className="shrink-0" data-tooltip={formatDateTime(memo.createdAt)}>
              {formatDate(memo.createdAt)}
            </span>
          </span>
        ) : (
          <span />
        )}
        <span className="flex shrink-0 items-center gap-2">
          {memo && memo.kind !== "note" && renderReactions?.(memo.id)}
          {trailing}
        </span>
      </div>
    </div>
  );
}

// 線の色と太さ（縦の幹と、一言へ伸びる横の枝で同じにする）
const LINE = "border-primary/40";

export function MemoConnectionList({ items, onNoteChange, onRemove, onOpen, renderReactions, className }: MemoConnectionListProps) {
  const t = useT();
  if (items.length === 0) {
    return (
      <div className={cn("flex flex-col items-center justify-center gap-3 py-16", className)}>
        <Spline size={32} className="text-muted-foreground/50" />
        <p className="text-sm text-muted-foreground">{t("memoConnection.listEmpty")}</p>
      </div>
    );
  }
  const groups = groupMemoConnections(items);
  return (
    // 1 枚の下限はメモのカード 2 枚ぶん。狭い場所では 1 列になる。高さは中身なりにする（枝の数で変わる）
    <div
      className={cn(
        "grid items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(452px,100%),1fr))]",
        className,
      )}
      aria-label={t("memoConnection.listHeading")}
    >
      {groups.map((group) => (
        <section key={group.branches[0].key} className="rounded-lg border border-border bg-card p-4">
          <MemoCell memo={group.axis} onOpen={onOpen} renderReactions={renderReactions} />
          <ul className="ml-1.5 mt-1">
            {group.branches.map((branch, i) => {
              const last = i === group.branches.length - 1;
              return (
                <li key={branch.key} className={cn("relative pl-5", !last && "pb-3")}>
                  {/* 縦の幹。最後の枝では、一言の高さで止める */}
                  <span
                    aria-hidden
                    className={cn("absolute left-0 top-0 border-l-[1.5px]", LINE, last ? "h-3" : "bottom-0")}
                  />
                  {/* 一言 = 線の上の言葉。横の枝の先に置く */}
                  <div className="relative flex min-h-6 items-center">
                    <span aria-hidden className={cn("absolute -left-5 top-3 w-4 border-t-[1.5px]", LINE)} />
                    <NoteField variant="edge" note={branch.note} onCommit={(note) => onNoteChange(branch.key, note)} />
                  </div>
                  <div className="mt-1.5">
                    <MemoCell
                      memo={branch.other}
                      onOpen={onOpen}
                      renderReactions={renderReactions}
                      trailing={
                        // つなげた日は、枝ごとに並べると同じ日付が続くので、「外す」のツールチップに入れる
                        <button
                          type="button"
                          data-tooltip={`${t("memoConnection.keptAt", { date: formatDate(branch.keptAt) })} · ${t("memoConnection.removeHint")}`}
                          className={cn(
                            "-mr-2 h-6 shrink-0 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors duration-200 hover:bg-accent hover:text-accent-foreground",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          )}
                          onClick={() => onRemove(branch.key)}
                        >
                          {t("memoConnection.remove")}
                        </button>
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
