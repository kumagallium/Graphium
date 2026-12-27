// トピックの一覧。本の索引・用語集の形で、題・定義の 1 文・もとになったノートの名前を並べる。
//
// 表では「1」「—」のような数字と印しか見えず、何のページかは開くまで分からなかった。
// 種類（概念・手法など）ごとに節で分け、並べ替え・絞り込み・全選択は列見出しの代わりに
// ツールバー（TopicIndexTools）へ置く。選択・範囲選択・開く動きは表（WikiListView）と同じ束を使う。

import { memo, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDownUp, Filter, Share2, SmilePlus, Trash2 } from "lucide-react";
import { Dropdown, MenuItem } from "@/ui";
import type { DropdownPosition } from "@/ui/dropdown";
import { useT } from "../../i18n";
import { TOPIC_TYPES, type TopicType } from "../../lib/document-types";
import { formatDate, formatDateTime } from "../../lib/format-datetime";
import { cn } from "../../lib/utils";
import { LinkCountBadge } from "../navigation/LinkCountBadge";
import { SourceVerdictCell, WikiRowReactions } from "./wiki-list-cells";
import type { SortDirection, WikiListEntry, WikiListRowHandlers, WikiListSortKey } from "./WikiListView";

/** 行に名前を出すもとの数。残りは「ほか n 件」にまとめる */
const SHOWN_SOURCES = 2;

/** 種類ごとの節。並びは TOPIC_TYPES の順で、種類の無いものは最後。節の中は渡された並びのまま */
export function groupTopicsByType<T extends { topicType?: TopicType }>(
  entries: readonly T[],
): { type: TopicType | "unset"; entries: T[] }[] {
  const byType = new Map<TopicType | "unset", T[]>();
  for (const e of entries) {
    const key = e.topicType && TOPIC_TYPES.includes(e.topicType) ? e.topicType : "unset";
    const list = byType.get(key);
    if (list) list.push(e);
    else byType.set(key, [e]);
  }
  return [...TOPIC_TYPES, "unset" as const].flatMap((type) => {
    const list = byType.get(type);
    return list ? [{ type, entries: list }] : [];
  });
}

const SORT_LABEL = {
  title: "wikiList.colTitle",
  kind: "wikiList.colType",
  modifiedAt: "wikiList.colModified",
  createdAt: "wikiList.colCreated",
  sources: "wikiList.colSources",
  derived: "wikiList.colDerived",
  incoming: "wikiList.colIncoming",
  outgoing: "wikiList.colOutgoing",
  verdict: "wikiList.colWorldVerdict",
  sourceVerdict: "wikiList.colSourceVerdict",
  model: "wikiList.colModel",
} as const satisfies Record<WikiListSortKey, string>;

type TopicIndexToolsProps = {
  allSelected: boolean;
  onToggleSelectAll: () => void;
  typeFilterCount: number;
  onOpenTypeFilter?: (button: HTMLElement) => void;
  reactionFilterCount: number;
  onOpenReactionFilter?: (button: HTMLElement) => void;
  sortKey: WikiListSortKey;
  sortDir: SortDirection;
  sortKeys: readonly WikiListSortKey[];
  /** 今の基準をもう一度選ぶと向きが変わる（列見出しを押すのと同じ） */
  onSort: (key: WikiListSortKey) => void;
};

const TOOL_BUTTON =
  "gph-touch-target inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs whitespace-nowrap transition-colors";

/** 全選択・種別・リアクションの絞り込み・並べ替え（ツールバーの左側に並べる） */
export function TopicIndexTools({
  allSelected,
  onToggleSelectAll,
  typeFilterCount,
  onOpenTypeFilter,
  reactionFilterCount,
  onOpenReactionFilter,
  sortKey,
  sortDir,
  sortKeys,
  onSort,
}: TopicIndexToolsProps) {
  const t = useT();
  const [menuPos, setMenuPos] = useState<DropdownPosition | null>(null);
  const sortBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const arrow = sortDir === "desc" ? "↓" : "↑";
  const filterButton = (label: string, title: string, count: number, icon: ReactNode, open: (el: HTMLElement) => void) => (
    <button
      type="button"
      aria-label={title}
      data-tooltip={title}
      onClick={(e) => open(e.currentTarget)}
      className={cn(
        TOOL_BUTTON,
        count > 0
          ? "text-primary bg-primary/10 hover:bg-primary/15"
          : "text-muted-foreground hover:text-foreground hover:bg-muted",
      )}
    >
      {icon}
      {label}
      {count > 0 && <span className="tabular-nums">({count})</span>}
    </button>
  );
  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
  const onMenuKey = (e: KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") list[(i + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(i - 1 + list.length) % list.length]?.focus();
    else return;
    e.preventDefault();
  };
  const closeMenu = () => {
    setMenuPos(null);
    sortBtnRef.current?.focus();
  };
  return (
    <>
      <input
        type="checkbox"
        checked={allSelected}
        onChange={onToggleSelectAll}
        className="ml-2 mr-1 w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
        data-tooltip={allSelected ? t("wikiList.deselectAll") : t("wikiList.selectAll")}
        aria-label={allSelected ? t("wikiList.deselectAll") : t("wikiList.selectAll")}
      />
      {onOpenTypeFilter &&
        filterButton(t("wikiList.colType"), t("wikiList.filterType"), typeFilterCount, <Filter size={12} aria-hidden />, onOpenTypeFilter)}
      {onOpenReactionFilter &&
        filterButton(t("wikiList.colReactions"), t("wikiList.filterReactions"), reactionFilterCount, <SmilePlus size={12} aria-hidden />, onOpenReactionFilter)}
      <button
        ref={sortBtnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={!!menuPos}
        onMouseDown={(e) => { if (menuPos) e.stopPropagation(); }}
        onClick={(e) => {
          if (menuPos) return setMenuPos(null);
          const rect = e.currentTarget.getBoundingClientRect();
          setMenuPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
        }}
        className={cn(TOOL_BUTTON, "text-muted-foreground hover:text-foreground hover:bg-muted")}
      >
        <ArrowDownUp size={12} aria-hidden />
        {t("wikiList.sortedBy", { column: t(SORT_LABEL[sortKey]), arrow })}
      </button>
      {menuPos && (
        <Dropdown position={menuPos} onClose={closeMenu} minWidth={180}>
          <div
            ref={(el) => {
              menuRef.current = el;
              if (el && !el.contains(document.activeElement)) (items().find((b) => b.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
            }}
            role="menu"
            onKeyDown={onMenuKey}
            className="py-1"
          >
            {sortKeys.map((key) => (
              <MenuItem
                key={key}
                role="menuitemradio"
                aria-checked={key === sortKey}
                className={cn(key === sortKey && "font-semibold")}
                onClick={() => {
                  onSort(key);
                  closeMenu();
                }}
              >
                {t(SORT_LABEL[key])}
                {key === sortKey && <span className="ml-auto text-xs text-muted-foreground">{arrow}</span>}
              </MenuItem>
            ))}
          </div>
        </Dropdown>
      )}
    </>
  );
}

type TopicIndexListProps = {
  /** groupTopicsByType の並びにそろえた全件 */
  entries: readonly WikiListEntry[];
  /** 先頭から何件まで描くか（長い一覧は少しずつ描く） */
  visible: number;
  selectedIds: ReadonlySet<string>;
  sharedIds: ReadonlySet<string>;
  sourceNameOf: (id: string) => string | undefined;
  sortKey: WikiListSortKey;
  showReactions: boolean;
  handlers: WikiListRowHandlers;
  /** 続きを描く目印 */
  more: ReactNode;
};

export function TopicIndexList({
  entries,
  visible,
  selectedIds,
  sharedIds,
  sourceNameOf,
  sortKey,
  showReactions,
  handlers,
  more,
}: TopicIndexListProps) {
  const t = useT();
  const groups = useMemo(() => {
    let start = 0;
    return groupTopicsByType(entries).map((g) => {
      const group = { ...g, start };
      start += g.entries.length;
      return group;
    });
  }, [entries]);
  return (
    <div className="pb-6">
      {groups
        .filter((g) => g.start < visible)
        .map((g) => (
          <section key={g.type} aria-label={t(`wikiTypes.topicType.${g.type}`)}>
            {/* どの種類にも分けていない一覧（全部が未分類）では、節の見出しを出さない */}
            {!(groups.length === 1 && g.type === "unset") && (
              <h3 className="sticky top-0 z-[1] bg-background px-2 pt-4 pb-1.5 text-xs font-semibold text-muted-foreground border-b border-border">
                {t(`wikiTypes.topicType.${g.type}`)}
                <span className="ml-2 font-normal tabular-nums">{g.entries.length}</span>
              </h3>
            )}
            <ul className="list-none m-0 p-0">
              {g.entries.slice(0, visible - g.start).map((entry, i) => (
                <TopicIndexRow
                  key={entry.id}
                  entry={entry}
                  index={g.start + i}
                  selected={selectedIds.has(entry.id)}
                  shared={sharedIds.has(entry.id)}
                  sourceNameOf={sourceNameOf}
                  sortKey={sortKey}
                  showReactions={showReactions}
                  handlers={handlers}
                />
              ))}
            </ul>
          </section>
        ))}
      {more}
    </div>
  );
}

type TopicIndexRowProps = {
  entry: WikiListEntry;
  index: number;
  selected: boolean;
  shared: boolean;
  sourceNameOf: (id: string) => string | undefined;
  sortKey: WikiListSortKey;
  showReactions: boolean;
  handlers: WikiListRowHandlers;
};

/** 1 件。memo して、props が変わった行だけを描き直す（表の行と同じ） */
const TopicIndexRow = memo(function TopicIndexRow({
  entry,
  index,
  selected,
  shared,
  sourceNameOf,
  sortKey,
  showReactions,
  handlers,
}: TopicIndexRowProps) {
  const t = useT();
  const dates = [
    `${t("wikiList.colModified")}: ${formatDateTime(entry.modifiedAt)}`,
    `${t("wikiList.colCreated")}: ${formatDateTime(entry.createdAt)}`,
    ...(entry.model ? [`${t("wikiList.colModel")}: ${entry.model}`] : []),
  ].join("\n");
  const byCreated = sortKey === "createdAt";
  return (
    <li
      data-testid="topic-index-row"
      className={cn(
        "group flex items-start gap-3 px-2 py-2.5 border-b border-border/50 cursor-pointer transition-colors hover:bg-muted/50",
        selected && "bg-primary/5",
      )}
      onMouseDown={(e) => handlers.onRowMouseDown(e, index)}
      onMouseEnter={() => handlers.onRowMouseEnter(index)}
      onClick={() => handlers.onOpen(entry.id)}
      onDoubleClick={() => handlers.onOpenFull(entry.id)}
    >
      <span
        className="shrink-0 -m-2 p-2 pt-3 cursor-pointer"
        data-tooltip={t("wikiList.dragToRangeSelect")}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => handlers.onCheckboxMouseDown(e, index)}
      >
        <input
          type="checkbox"
          checked={selected}
          readOnly
          tabIndex={-1}
          aria-label={entry.title}
          className="block w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none"
        />
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {/* button 要素にすると、題の上から始めたドラッグや Shift+クリックの範囲選択が効かない（useRangeSelect が
              ボタンの上では始めないため）。押したことは行の onClick に伝わるので、ここではキーだけを受ける */}
          <span
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              handlers.onOpen(entry.id);
            }}
            className="min-w-0 text-[15px] font-semibold text-foreground cursor-pointer group-hover:text-primary transition-colors"
          >
            {entry.title}
          </span>
          {shared && (
            <span
              className="inline-flex text-primary shrink-0"
              data-tooltip={t("share.badgeTooltip")}
              aria-label={t("share.badge")}
              role="img"
              data-testid="wiki-list-shared-mark"
            >
              <Share2 size={12} aria-hidden />
            </span>
          )}
          {entry.sourceCheck && <SourceVerdictCell sourceCheck={entry.sourceCheck} />}
        </div>
        {entry.lead && <p className="m-0 mt-0.5 text-sm text-foreground line-clamp-3 md:line-clamp-2">{entry.lead}</p>}
        <SourceLine ids={entry.sourceIds} count={entry.sources} nameOf={sourceNameOf} />
      </div>
      <div className="shrink-0 flex flex-col items-end gap-1 text-xs text-muted-foreground">
        <span className="tabular-nums whitespace-nowrap" data-tooltip={dates}>
          {/* 日付で並べている間は、ツールバーの「並び順」が何の日付かを示している */}
          {!byCreated && sortKey !== "modifiedAt" && `${t("wikiList.colModified")} `}
          {formatDate(byCreated ? entry.createdAt : entry.modifiedAt)}
        </span>
        <SortValue entry={entry} sortKey={sortKey} />
        <span
          className="flex items-center"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {showReactions && <WikiRowReactions noteId={entry.id} />}
          <button
            type="button"
            onClick={() => handlers.onDelete(entry.id)}
            className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive transition-all p-1"
            data-tooltip={t("wikiList.deleteRowTitle")}
            aria-label={t("wikiList.deleteRowTitle")}
          >
            <Trash2 size={14} />
          </button>
        </span>
      </div>
    </li>
  );
});

/** もとになったノート・素材の名前。長い名前は省略し、「ほか n 件」は必ず残す */
function SourceLine({ ids, count, nameOf }: { ids: readonly string[]; count: number; nameOf: (id: string) => string | undefined }) {
  const t = useT();
  const total = ids.length || count;
  if (total === 0) return null;
  const names: string[] = [];
  for (const id of ids) {
    const name = nameOf(id);
    if (name && !names.includes(name)) names.push(name);
    if (names.length === SHOWN_SOURCES) break;
  }
  const line = "mt-1 flex gap-1.5 min-w-0 text-xs text-muted-foreground";
  if (names.length === 0) return <div className={line}>{t("topicIndex.sourceCount", { count: String(total) })}</div>;
  const rest = total - names.length;
  return (
    <div className={line} data-testid="topic-index-sources">
      <span className="truncate">{t("topicIndex.from", { names: names.join(" · ") })}</span>
      {rest > 0 && <span className="shrink-0">{t("topicIndex.moreSources", { count: String(rest) })}</span>}
    </div>
  );
}

/** 行に出していない値で並べ替えているときだけ、その値を添える（なぜこの順かが分かるように） */
function SortValue({ entry, sortKey }: { entry: WikiListEntry; sortKey: WikiListSortKey }) {
  const t = useT();
  if (sortKey === "model") return entry.model ? <span className="max-w-[140px] truncate">{entry.model}</span> : null;
  if (sortKey === "incoming" || sortKey === "outgoing") return <LinkCountBadge direction={sortKey} count={entry[sortKey]} />;
  if (sortKey === "derived" && entry.derived > 0) return <span>{t("wikiList.colDerived")} {entry.derived}</span>;
  return null;
}
