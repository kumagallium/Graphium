// ノート一覧のツールバー（ソート・テキスト検索）
// 2026-05-22: ラベルフィルタは列ヘッダ filter popup に移行したため、ここからは外した。
// 単一情報源（列ヘッダ）を維持するため、ツールバー側にラベル選択を残さない。

import { useRef, useState, type ReactNode, type Ref } from "react";
import { useT } from "../../i18n";
import { Dropdown } from "@/ui/dropdown";
import { listSearchInputProps } from "@/hooks/use-list-search-hotkey";

export type SortKey =
  | "outgoingLinkCount"
  | "incomingLinkCount"
  | "modifiedAt"
  | "createdAt"
  | "sourceDate"
  | "title"
  | "labels"
  | "noteContexts"
  | "knowledgeCount"
  | "author";
export type SortDirection = "asc" | "desc";

// 資料の日付（sourceDate）は、どのノートにも付いていない一覧では出さない（作成日順と同じ並びになるだけなので）。
// NoteListView が sortOptions に NOTE_LIST_SORT_KEYS から外して渡す
export const NOTE_LIST_SORT_KEYS: { key: SortKey; labelKey: string }[] = [
  { key: "outgoingLinkCount", labelKey: "nav.outgoing" },
  { key: "incomingLinkCount", labelKey: "nav.incoming" },
  { key: "modifiedAt", labelKey: "nav.modifiedDate" },
  { key: "createdAt", labelKey: "nav.createdDate" },
  { key: "sourceDate", labelKey: "nav.sourceDate" },
  { key: "title", labelKey: "nav.title" },
];
// 2026-05-21 ユーザー要望「全ての列が並び替え対象になるよう」に従い、列ヘッダから
// labels / knowledgeCount / author でもソートできる。ツールバー側の NOTE_LIST_SORT_KEYS には
// あえて入れない（一覧上で使うことが少ない sort key を吸い込んで肥大化させない）。

// 列の見出しからだけ並べ替えるキー・候補から外した日付の列。札には列の名前を出す
const COLUMN_SORT_LABEL_KEYS: Record<string, string> = {
  ...Object.fromEntries(NOTE_LIST_SORT_KEYS.map((o) => [o.key, o.labelKey])),
  labels: "nav.labels",
  noteContexts: "nav.noteContexts",
  knowledgeCount: "nav.knowledgeColumn",
  author: "nav.author",
};

/** 並び替えの基準と向きを選ぶボタンとメニュー。同じ基準をもう一度選んだときの向きの反転は onSort 側で行う */
export function ListSortMenu<K extends string>({
  sortKey,
  sortDir,
  onSort,
  options,
}: {
  sortKey: K;
  sortDir: SortDirection;
  onSort: (key: K) => void;
  options: readonly { key: K; labelKey: string }[];
}) {
  const t = useT();
  const [showSortMenu, setShowSortMenu] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);
  // Dropdown の外側クリックで閉じた直後に、同じ押下の click でボタンが開き直さないための印
  const sortWasOpenRef = useRef(false);

  return (
    <div className="relative" ref={sortRef}>
      <button
        onMouseDown={() => {
          sortWasOpenRef.current = showSortMenu;
        }}
        onClick={() => {
          if (sortWasOpenRef.current) {
            sortWasOpenRef.current = false;
            setShowSortMenu(false);
            return;
          }
          setShowSortMenu(true);
        }}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground px-2 py-1 rounded hover:bg-muted transition-colors"
      >
        {t(options.find((o) => o.key === sortKey)?.labelKey ?? COLUMN_SORT_LABEL_KEYS[sortKey] ?? "")}
        {sortDir === "desc" ? " ↓" : " ↑"}
      </button>
      {/* 一覧の overflow・浮かせたピークの下に潜らないよう Dropdown（body・fixed）で出す。
          項目に w-full を付けると fixed 箱の max-content が膨らむので、flex-col の stretch で幅を揃える */}
      {showSortMenu && sortRef.current && (
        <Dropdown
          position={{
            top: sortRef.current.getBoundingClientRect().bottom + 4,
            left: sortRef.current.getBoundingClientRect().left,
          }}
          anchorRect={sortRef.current.getBoundingClientRect()}
          onClose={() => setShowSortMenu(false)}
          minWidth={120}
          className="py-1 flex flex-col"
        >
          {options.map((opt) => (
            <button
              key={opt.key}
              onClick={() => {
                onSort(opt.key);
                setShowSortMenu(false);
              }}
              className={`text-left text-xs whitespace-nowrap px-3 py-1.5 hover:bg-muted transition-colors ${
                sortKey === opt.key ? "text-foreground font-medium" : "text-muted-foreground"
              }`}
            >
              {t(opt.labelKey)}
              {sortKey === opt.key && (sortDir === "desc" ? " ↓" : " ↑")}
            </button>
          ))}
        </Dropdown>
      )}
    </div>
  );
}

// K は並び替えキーの型。省略時は既存の SortKey（ノート一覧用）のまま動く。
// SharedLibraryTable のように候補セットが異なる呼び出し元は sortOptions で
// 差し替える（例: 共有日 / タイトル / 作者 / 版）。
export function NoteListToolbar<K extends string = SortKey>({
  sortKey,
  sortDir,
  onSort,
  searchQuery,
  onSearchChange,
  sortOptions,
  searchInputRef,
  leading,
}: {
  sortKey: K;
  sortDir: SortDirection;
  onSort: (key: K) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** 並び替え候補を差し替える（省略時は既定の NOTE_LIST_SORT_KEYS） */
  sortOptions?: { key: K; labelKey: string }[];
  /** 検索欄に外部からフォーカスを当てるための ref（復元レポートの「ノートを検索する」から使う） */
  searchInputRef?: Ref<HTMLInputElement>;
  /** 並び替えの左に置くもの（列の見出しを出さないスマホ幅の、全選択のチェック） */
  leading?: ReactNode;
}) {
  const t = useT();
  // 省略時のみ既定候補を使う。K は呼び出し元の sortKey から推論されるため、
  // sortOptions 未指定の呼び出しでは K = SortKey に固定される（呼び出し側で保証）。
  const options = sortOptions ?? (NOTE_LIST_SORT_KEYS as unknown as { key: K; labelKey: string }[]);

  return (
    <div className="flex items-center gap-2 px-6 py-2 border-b border-border/50">
      {leading}
      <ListSortMenu sortKey={sortKey} sortDir={sortDir} onSort={onSort} options={options} />

      {/* テキスト検索 */}
      <div className="flex-1" />
      <input
        ref={searchInputRef}
        type="text"
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        {...listSearchInputProps}
        placeholder={t("common.search")}
        className="text-xs px-2.5 py-1 rounded border border-border bg-background text-foreground placeholder:text-muted-foreground/60 w-48 focus:outline-none focus:ring-1 focus:ring-primary/40"
      />
    </div>
  );
}
