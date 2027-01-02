// Shared Library の一覧表示（表形式）。
// NoteListView / NoteListToolbar / FilterPopup と同じ「型」を踏襲する
// （表のクラス・列ヘッダの絞り込み・トリガー座標を state で持つ作法）。
//
// 呼び出し側（SharedLibraryView）が type タブ（note / knowledge / asset）に
// 応じて entries を絞ってから渡す。ここでは検索・並び替え・絞り込みのみを担う。

import { folderKey } from "../../lib/folder-path";
import type { DropdownPosition } from "@/ui/dropdown";
import { useCallback, useMemo, useRef, useState } from "react";
import { Check, Download, FileText, Filter, GitFork, Link2, Paperclip, Trash2 } from "lucide-react";
import type { AuthorIdentity } from "../document-provenance/types";
import type { BlobRef, SharedEntry } from "../../lib/storage/shared";
import { NoteListToolbar } from "../navigation/NoteListToolbar";
import { ContextBadge } from "../note-context/ContextBadge";
import { aggregateNoteContexts, noteContextHue } from "../note-context/context-tags";
import { UNFILED_PATH } from "../note-context/folder-tree-model";
import { getSharedNoteContexts, useSharedLibrary } from "./shared-library-store";
import {
  blobKindLabelKey,
  blobRowTitle,
  buildSharedBlobRows,
  type SharedAssetItem,
} from "./shared-blob-rows";
import { countCommentsByTarget } from "./shared-comments";
import { RenderInChild, SharedItemBoundary } from "./SharedItemBoundary";
import {
  countProposalsByTarget,
  proposalStatus,
  readProposalExtra,
  type ProposalStatus,
} from "./share-proposal";
import {
  isUpdatedSince,
  newCommentCount,
  readSeenStore,
  type SharedSeenStore,
} from "./shared-seen";
import { FilterPopup, type FilterOption } from "../../ui/filter-popup";
import { formatDate } from "../../lib/format-datetime";
import { cn } from "../../lib/utils";
import { useLocale, useT } from "../../i18n";
import { listCollationLocale } from "../../lib/locale-format";
import { HashBadge, type HashStatus } from "./hash-badge";
import { ownGet } from "../../lib/own-table";

// ラベル / プロセスは共有ノートの投影から描くタブで、この表は使わない。
// タブの識別子だけ共通の型に載せる（呼び出し側のタブ状態が 1 つで済む）。
export type SharedLibraryTab =
  | "note"
  | "knowledge"
  | "asset"
  | "labels"
  | "process"
  | "template"
  | "proposal";
export type SharedLibrarySortKey = "updatedAt" | "title" | "author" | "version";
export type SharedLibraryTableProps = {
  tab: SharedLibraryTab;
  /** 呼び出し側で tab 分に絞ってある */
  entries: SharedEntry[];
  currentIdentity: AuthorIdentity | null;
  hashStatus: Record<string, HashStatus>;
  selectedId: string | null;
  busyId: string | null;
  copiedId: string | null;
  onSelect: (entry: SharedEntry) => void;
  /**
   * 行のダブルクリックで全画面表示を開く。個人のノート一覧の鏡
   * （クリック = サイドピーク、ダブルクリック = 全画面）。
   * blob 行はそれ自体が共有エントリではないので、親ノートを渡す。
   * 未指定ならダブルクリックしても選択のままにする（全画面を持たない環境）。
   */
  onOpenFull?: (entry: SharedEntry) => void;
  onVerifyHash: (entry: SharedEntry) => void;
  onCopyCitation: (entry: SharedEntry) => void;
  /** 他人作かつ fork 可能（note / knowledge）な行だけに出す */
  onFork?: (entry: SharedEntry) => void;
  /** 自分作の行だけに出す */
  onUnshare: (entry: SharedEntry) => void;
  /**
   * 素材タブに仮想行として並べる「共有ノート内の画像・ファイル」の親。
   * 呼び出し側が extra.blobs を持つ note エントリだけを絞って渡す。
   */
  blobParents?: SharedEntry[];
  /**
   * blob 行の「自分の素材に取り込む」。blob root 未設定などで取り込めないときは
   * 未指定にする（操作は無効化して理由をツールチップで出す）。
   */
  onImportBlob?: (parent: SharedEntry, blob: BlobRef) => Promise<void>;
  /**
   * DI: コメント封筒を含む共有エントリ一覧（新着コメントの数え上げに使う）。
   * 既定は共有ストアのスナップショット。Storybook / テストで差し替える。
   */
  commentEntries?: readonly SharedEntry[];
  /** DI: 既読の控え。既定は localStorage（graphium-shared-seen） */
  seenStore?: SharedSeenStore;
  /**
   * DI: 提案封筒を含む共有エントリ一覧（行の「提案 N」の数え上げに使う）。
   * コメントと同じ扱い —— 提案は一覧タブでは別扱いだが、元のノートの行には
   * 「いくつ提案が来ているか」が要る。
   */
  proposalEntries?: readonly SharedEntry[];
  /**
   * 提案タブの「元のノート」列・「状態」列を描くための元エントリの解決。
   * 未指定なら元が引けない扱い（状態は「元のノートが見つかりません」になる）。
   */
  resolveTargetEntry?: (id: string) => SharedEntry | null;
  /** 提案タブの「元のノート」列のクリック（元エントリを開く） */
  onOpenTarget?: (id: string) => void;
  /**
   * 行のエントリがある共有フォルダの名前（範囲。§26）。渡したときだけ「範囲」列を出す
   * （共有フォルダが 1 件なら全行同じなので、呼び出し側は渡さない）。blob 行は親ノートの範囲
   */
  scopeOf?: (entry: SharedEntry) => string | null;
  /** フォルダの絞り込みを外から持つとき（左ナビの木と同じ値にする）。渡さなければ表の中で持つ */
  folderFilterValue?: string[];
  onFolderFilterChange?: (values: string[]) => void;
};

const SORT_OPTIONS: { key: SharedLibrarySortKey; labelKey: string }[] = [
  { key: "updatedAt", labelKey: "library.sort.sharedAt" },
  { key: "title", labelKey: "library.sort.title" },
  { key: "author", labelKey: "library.sort.author" },
  { key: "version", labelKey: "library.sort.version" },
];

function entryTitle(entry: SharedEntry, t: (k: string) => string): string {
  const title = (entry.extra as Record<string, unknown> | undefined)?.title;
  if (typeof title === "string" && title.trim()) return title;
  return t("library.untitled");
}

/** 説明列の値（テンプレートのみ）。共有時に extra.description へ書かれる。 */
function entryDescription(entry: SharedEntry): string {
  const description = (entry.extra as Record<string, unknown> | undefined)?.description;
  return typeof description === "string" ? description : "";
}

/** 種別列の表示値。asset タブは reference/data-manifest、knowledge タブは wikiKind。 */
function entryKind(entry: SharedEntry, t: (k: string) => string): { value: string; label: string } {
  const extra = entry.extra as Record<string, unknown> | undefined;
  if (entry.type === "reference") {
    return { value: "url", label: t("asset.type.url") };
  }
  if (entry.type === "data-manifest") {
    const mediaType = typeof extra?.media_type === "string" ? extra.media_type : "other";
    return { value: mediaType, label: t(`asset.type.${mediaType}`) };
  }
  if (entry.type === "knowledge") {
    const wikiKind = typeof extra?.wikiKind === "string" ? extra.wikiKind : "";
    // wikiKind の表示名キーは無い（自由拡張中の分類のため生文字列を表示）
    return { value: wikiKind, label: wikiKind };
  }
  return { value: entry.type, label: entry.type };
}

// FilterPopup の左側に置く小さな色チップ（NoteListView の LabelDot と同じ見た目）。
// 表本体の ContextBadge と同じ HSL を使い、絞り込みの選択肢と行のピルが同じ色で対応する。
// color 無しは「色を持たない選択肢」（未分類）用の中空チップ — 行の左端が揃うようにする。
function LabelDot({ color }: { color?: string }) {
  return (
    <span
      className={cn("block w-2.5 h-2.5 rounded-full", color ? "" : "border border-border")}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

function isForkable(type: SharedEntry["type"]): boolean {
  return type === "note" || type === "knowledge";
}

/** 提案の状態の色。ヘッダのバッジ（NoteProposalStatusBadge）と揃える */
const PROPOSAL_STATUS_CLASS: Record<ProposalStatus, string> = {
  open: "text-primary",
  adopted: "text-emerald-700 dark:text-emerald-400",
  stale: "text-amber-700 dark:text-amber-400",
  missing: "text-text-tertiary",
};

// ── 行（SharedAssetItem）へのアクセサ ──
// blob 行は SharedEntry ではないので、作者・共有日・フォルダは親ノートから引く。
// 検索 / 絞り込み / 並び替えを 1 本の経路で回すために、値の取り出しをここに集める。

/** 作者・共有日・フォルダ・行クリックの起点になるエントリ（blob 行は親ノート）。 */
function itemSourceEntry(item: SharedAssetItem): SharedEntry {
  return item.kind === "entry" ? item.entry : item.parent;
}

function itemKey(item: SharedAssetItem): string {
  return item.kind === "entry" ? `entry:${item.entry.id}` : item.key;
}

function itemTitle(item: SharedAssetItem, t: (k: string) => string): string {
  return item.kind === "entry" ? entryTitle(item.entry, t) : blobRowTitle(item);
}

function itemKind(
  item: SharedAssetItem,
  t: (k: string) => string,
): { value: string; label: string } {
  if (item.kind === "entry") return entryKind(item.entry, t);
  const key = blobKindLabelKey(item.blob);
  return { value: key, label: t(key) };
}

/** 版の並び替え用。blob 行は版を持たないので 0（共有エントリより後ろに寄る）。 */
function itemVersion(item: SharedAssetItem): number {
  return item.kind === "entry" ? (item.entry.version ?? 1) : 0;
}

export function SharedLibraryTable({
  tab,
  entries,
  currentIdentity,
  hashStatus,
  selectedId,
  busyId,
  copiedId,
  onSelect,
  onOpenFull,
  onVerifyHash,
  onCopyCitation,
  onFork,
  onUnshare,
  blobParents,
  onImportBlob,
  commentEntries,
  seenStore,
  proposalEntries,
  resolveTargetEntry,
  onOpenTarget,
  scopeOf,
  folderFilterValue,
  onFolderFilterChange,
}: SharedLibraryTableProps) {
  const t = useT();
  const collation = listCollationLocale(useLocale().locale);
  const showKindColumn = tab === "asset" || tab === "knowledge";
  // 素材のフォルダは共有時に書かれた extra.noteContexts（自分で付けた分 ∪ 貼ったノート由来）。
  // ノートと同じ意味の列なので、ノート一覧と同じ見せ方で出す（鏡の原則）
  const showFolderColumn = tab === "note" || tab === "asset";
  // テンプレートは「何の雛形か」が題名だけでは伝わらないので、共有時の説明を 1 行で出す。
  // フォルダは持たない（共有した人の整理であって雛形の属性ではない）ので列を出さない
  const showDescriptionColumn = tab === "template";
  // 提案は「何への提案か」と「取り込まれたか」が一覧の要。この 2 列は提案タブだけ
  const showTargetColumn = tab === "proposal";
  const showStatusColumn = tab === "proposal";
  // 表は表示専用なので、フォルダの値はストアのスナップショットから引く
  // （共有時に書かれた extra を優先し、無ければ本文から拾った控えで補う）
  const sharedSnapshot = useSharedLibrary();

  // ── 「更新あり」「新着コメント N」の印（手元の控えとの差分） ──
  // コメント自体は一覧タブに出さない（対象に付くもの）が、行の印には数が要る。
  const commentSource = commentEntries ?? sharedSnapshot.entries;
  // 控えは localStorage 読み出しなので、行ごとではなく 1 回だけ取る。
  // 詳細パネルを開くと控えが書き換わるため、選択が変わったら取り直す
  const seen = useMemo(
    () => seenStore ?? readSeenStore(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seenStore, selectedId, entries],
  );
  // 対象ごとのコメント件数。行ごとに数え直すと「表示行数 × コメント総数」の走査に
  // なるので、コメント側を 1 回だけ走らせて対応表にする（行はそこから引くだけ）。
  // 自動再読込・コメント投稿のたびに作り直されるため、ここの計算量が効いてくる
  const commentCounts = useMemo(() => countCommentsByTarget(commentSource), [commentSource]);
  // 元のノートの行に出す「提案 N」。コメント件数と同じく、行ごとに数え直さず
  // 提案側を 1 回だけ走らせて対応表にする
  const proposalSource = proposalEntries ?? sharedSnapshot.entries;
  const proposalCounts = useMemo(
    () => countProposalsByTarget(proposalSource),
    [proposalSource],
  );

  const [sortKey, setSortKey] = useState<SharedLibrarySortKey>("updatedAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<string[]>([]);
  const [authorFilter, setAuthorFilter] = useState<string[]>([]);
  const [folderFilterInner, setFolderFilterInner] = useState<string[]>([]);
  const folderFilter = folderFilterValue ?? folderFilterInner;
  const setFolderFilter = onFolderFilterChange ?? setFolderFilterInner;

  // blob 行の取り込み中表示。busyId は共有エントリ id なので blob 行には使えない
  const [importingKey, setImportingKey] = useState<string | null>(null);

  const [folderFilterOpen, setFolderFilterOpen] = useState(false);
  const [folderFilterPos, setFolderFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const folderFilterBtnRef = useRef<HTMLButtonElement>(null);
  const [kindFilterOpen, setKindFilterOpen] = useState(false);
  const [kindFilterPos, setKindFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const kindFilterBtnRef = useRef<HTMLButtonElement>(null);
  const [authorFilterOpen, setAuthorFilterOpen] = useState(false);
  const [authorFilterPos, setAuthorFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const authorFilterBtnRef = useRef<HTMLButtonElement>(null);

  const handleSort = (key: SharedLibrarySortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "title" ? "asc" : "desc");
  };

  // 共有ノート内の画像・ファイルは SharedEntry ではないので、行として合流させる。
  // blobParents は素材タブのときだけ渡ってくる（他タブは kind: "entry" だけになる）
  const blobRows = useMemo(
    () => (blobParents?.length ? buildSharedBlobRows(blobParents) : []),
    [blobParents],
  );
  const items = useMemo<SharedAssetItem[]>(
    () => [
      ...entries.map((entry) => ({ kind: "entry" as const, entry })),
      ...blobRows.map((row) => ({ kind: "blob" as const, ...row })),
    ],
    [entries, blobRows],
  );
  // 出どころ列は blob 行があるときだけ意味を持つ（無ければ全行ダッシュになる）
  const showOriginColumn = blobRows.length > 0;

  const kindFilterOptions = useMemo<FilterOption[]>(() => {
    if (!showKindColumn) return [];
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of items) {
      const kind = itemKind(item, t);
      if (!kind.value) continue;
      const prev = counts.get(kind.value);
      counts.set(kind.value, { label: kind.label, count: (prev?.count ?? 0) + 1 });
    }
    return Array.from(counts.entries())
      .map(([value, { label, count }]) => ({ value, label, count }))
      .sort((a, b) => a.label.localeCompare(b.label, collation));
  }, [items, showKindColumn, t, collation]);

  const contextsOf = useCallback(
    (entry: SharedEntry) => getSharedNoteContexts(entry, sharedSnapshot),
    [sharedSnapshot],
  );

  const authorFilterOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of items) {
      const entry = itemSourceEntry(item);
      const email = entry.author?.email;
      if (!email) continue;
      const prev = counts.get(email);
      counts.set(email, {
        label: entry.author?.name || email,
        count: (prev?.count ?? 0) + 1,
      });
    }
    return Array.from(counts.entries())
      .map(([value, { label, count }]) => ({ value, label, count }))
      .sort((a, b) => a.label.localeCompare(b.label, collation));
  }, [items, collation]);

  // フォルダの選択肢（表示中の行から集計）。「未分類」は該当が 1 件以上あるときだけ出す
  const folderFilterOptions = useMemo<FilterOption[]>(() => {
    if (!showFolderColumn) return [];
    const options: FilterOption[] = aggregateNoteContexts(
      items.map((item) => ({ noteContexts: contextsOf(itemSourceEntry(item)) })),
    )
      // 色チップはノート一覧のフォルダ列フィルタと同じ（表のピルと同色で対応が付く）
      .map(({ value, count }) => ({
        value,
        label: value,
        count,
        icon: <LabelDot color={`hsl(${noteContextHue(value)} 45% 45%)`} />,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, collation));
    const unfiled = items.filter((item) => contextsOf(itemSourceEntry(item)).length === 0).length;
    // 未分類は実在するフォルダではないので色を持たない（中空チップで左端だけ揃える）
    if (unfiled > 0)
      options.push({ value: UNFILED_PATH, label: t("nav.unfiled"), count: unfiled, icon: <LabelDot /> });
    return options;
  }, [items, showFolderColumn, contextsOf, t, collation]);

  const filtered = useMemo(() => {
    let result = items;

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter((item) => {
        const entry = itemSourceEntry(item);
        const title = itemTitle(item, t).toLowerCase();
        const authorName = (entry.author?.name ?? "").toLowerCase();
        // フォルダ名も検索対象（列に出ている値はどれも同じ部分一致で当たる）
        const folderHit =
          showFolderColumn && contextsOf(entry).some((c) => c.toLowerCase().includes(q));
        // 「列に出ている値はどれも同じ部分一致で当たる」を説明列でも守る
        const descriptionHit =
          showDescriptionColumn && entryDescription(entry).toLowerCase().includes(q);
        // 提案タブの「元のノート」列も同じ扱い（元の題名で提案を探せる）
        const targetHit =
          showTargetColumn &&
          (readProposalExtra(entry)?.targetTitle ?? "").toLowerCase().includes(q);
        return (
          title.includes(q) || authorName.includes(q) || folderHit || descriptionHit || targetHit
        );
      });
    }

    // フォルダフィルタ（OR） — 小文字比較で名寄せする。
    // UNFILED_PATH は「フォルダ無し」を意味する特殊値（ノート一覧と同じ扱い）
    if (folderFilter.length > 0) {
      const hasUnfiled = folderFilter.includes(UNFILED_PATH);
      const set = new Set(
        folderFilter.filter((c) => c !== UNFILED_PATH).map(folderKey),
      );
      result = result.filter((item) => {
        const contexts = contextsOf(itemSourceEntry(item));
        return (
          (hasUnfiled && contexts.length === 0) || contexts.some((c) => set.has(folderKey(c)))
        );
      });
    }

    if (kindFilter.length > 0) {
      const set = new Set(kindFilter);
      result = result.filter((item) => set.has(itemKind(item, t).value));
    }

    if (authorFilter.length > 0) {
      const set = new Set(authorFilter);
      result = result.filter((item) => set.has(itemSourceEntry(item).author?.email ?? ""));
    }

    const sorted = [...result].sort((x, y) => {
      const a = itemSourceEntry(x);
      const b = itemSourceEntry(y);
      let cmp = 0;
      switch (sortKey) {
        case "updatedAt":
          cmp = new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime();
          break;
        case "title":
          cmp = itemTitle(x, t).localeCompare(itemTitle(y, t), collation);
          break;
        case "author":
          cmp = (a.author?.name ?? "").localeCompare(b.author?.name ?? "", collation);
          break;
        case "version":
          cmp = itemVersion(x) - itemVersion(y);
          break;
      }
      return sortDir === "desc" ? -cmp : cmp;
    });

    // 提案タブでは、取り込み済みのものを下へ落とす（§25b C-2）。
    // 受け付け中＝これから見るもの、取り込み済み＝もう済んだもの。並びの中で
    // 混ざると「まだ見ていないもの」を探す手間が増える。並び替えの指定は保つ
    // （同じ状態どうしは選ばれた列で並ぶ）
    if (!showTargetColumn) return sorted;
    const adoptedRank = (item: SharedAssetItem): number => {
      const entry = item.kind === "entry" ? item.entry : null;
      if (!entry) return 0;
      const extra = readProposalExtra(entry);
      if (!extra) return 0;
      return proposalStatus(entry, resolveTargetEntry?.(extra.target) ?? null) === "adopted"
        ? 1
        : 0;
    };
    return sorted.sort((x, y) => adoptedRank(x) - adoptedRank(y));
  }, [items, searchQuery, kindFilter, authorFilter, folderFilter, contextsOf, showFolderColumn, showDescriptionColumn, showTargetColumn, sortKey, sortDir, resolveTargetEntry, t, collation]);

  const handleImportBlob = useCallback(
    async (parent: SharedEntry, item: SharedAssetItem & { kind: "blob" }) => {
      if (!onImportBlob) return;
      setImportingKey(item.key);
      try {
        await onImportBlob(parent, item.blob);
      } finally {
        setImportingKey(null);
      }
    },
    [onImportBlob],
  );

  const emptyKey =
    tab === "note"
      ? "library.empty.note"
      : tab === "knowledge"
        ? "library.empty.knowledge"
        : tab === "template"
          ? "library.empty.template"
          : tab === "proposal"
            ? "library.empty.proposal"
            : "library.empty.asset";
  const isFilteredEmpty = items.length > 0 && filtered.length === 0;

  return (
    <div className="flex flex-col h-full">
      <NoteListToolbar<SharedLibrarySortKey>
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={handleSort}
        sortOptions={SORT_OPTIONS}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />

      <div className="flex-1 overflow-auto">
        {(sharedSnapshot.unreadable ?? 0) > 0 && (
          <div className="px-3 py-1.5 text-xs text-muted-foreground">
            {t("library.unreadable", { count: String(sharedSnapshot.unreadable) })}
          </div>
        )}
        {items.length === 0 ? (
          <div className="text-center py-12 text-sm text-muted-foreground">{t(emptyKey)}</div>
        ) : isFilteredEmpty ? (
          <div className="text-center py-12 text-sm text-muted-foreground">{t("library.noMatch")}</div>
        ) : (
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold bg-secondary text-secondary-foreground border-b border-border">
                <th
                  className="py-2 px-3 cursor-pointer hover:text-foreground"
                  onClick={() => handleSort("title")}
                >
                  {t("library.col.title")}
                  {sortKey === "title" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {/* 範囲列（エントリがある共有フォルダの名前）。共有フォルダが 2 件以上のときだけ */}
                {scopeOf && (
                  <th className="py-2 px-3 w-[140px]" data-tooltip={t("library.col.scopeHint")}>
                    {t("library.col.scope")}
                  </th>
                )}
                {/* フォルダ列（共有した時点のフォルダ）。ノート一覧の同名列と同じ見せ方 */}
                {showFolderColumn && (
                  <th className="py-2 px-3 w-[150px]" data-tooltip={t("nav.noteContextsTooltip")}>
                    <div className="inline-flex items-center gap-1">
                      <span>{t("nav.noteContexts")}</span>
                      {folderFilterOptions.length > 0 && (
                        <button
                          ref={folderFilterBtnRef}
                          type="button"
                          onClick={() => {
                            if (folderFilterBtnRef.current) {
                              const rect = folderFilterBtnRef.current.getBoundingClientRect();
                              setFolderFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                            }
                            setFolderFilterOpen((v) => !v);
                          }}
                          className={cn(
                            "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                            folderFilter.length > 0
                              ? "text-primary bg-primary/10 hover:bg-primary/15"
                              : "text-text-tertiary hover:text-foreground hover:bg-muted",
                          )}
                          aria-label={t("library.filterFolder")}
                          data-tooltip={t("library.filterFolder")}
                        >
                          <Filter size={12} strokeWidth={2.25} />
                        </button>
                      )}
                      {folderFilter.length > 0 && (
                        <span className="text-[10px] tabular-nums text-primary">({folderFilter.length})</span>
                      )}
                    </div>
                  </th>
                )}
                {showDescriptionColumn && (
                  <th className="py-2 px-3">{t("library.col.description")}</th>
                )}
                {/* 提案タブ: 何への提案か。共有時に控えた題名を出す（元が消えても分かる） */}
                {showTargetColumn && (
                  <th className="py-2 px-3 w-[200px]">{t("library.col.target")}</th>
                )}
                {showKindColumn && (
                  <th className="py-2 px-3 w-[120px]">
                    <div className="inline-flex items-center gap-1">
                      <span>{t("library.col.kind")}</span>
                      {kindFilterOptions.length > 0 && (
                        <button
                          ref={kindFilterBtnRef}
                          type="button"
                          onClick={() => {
                            if (kindFilterBtnRef.current) {
                              const rect = kindFilterBtnRef.current.getBoundingClientRect();
                              setKindFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                            }
                            setKindFilterOpen((v) => !v);
                          }}
                          className={cn(
                            "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                            kindFilter.length > 0
                              ? "text-primary bg-primary/10 hover:bg-primary/15"
                              : "text-text-tertiary hover:text-foreground hover:bg-muted",
                          )}
                          aria-label={t("library.filterKind")}
                          data-tooltip={t("library.filterKind")}
                        >
                          <Filter size={12} strokeWidth={2.25} />
                        </button>
                      )}
                      {kindFilter.length > 0 && (
                        <span className="text-[10px] tabular-nums text-primary">({kindFilter.length})</span>
                      )}
                    </div>
                  </th>
                )}
                {/* 出どころ（blob 行がどの共有ノートに貼られているか）。
                    共有エントリ自身は「出どころ」を持たないので空欄になる */}
                {showOriginColumn && (
                  <th className="py-2 px-3 w-[140px]">{t("library.col.origins")}</th>
                )}
                <th className="py-2 px-3 w-[140px]">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      className="hover:text-foreground"
                      onClick={() => handleSort("author")}
                    >
                      {t("nav.author")}
                      {sortKey === "author" && (sortDir === "desc" ? " ↓" : " ↑")}
                    </button>
                    {authorFilterOptions.length > 0 && (
                      <button
                        ref={authorFilterBtnRef}
                        type="button"
                        onClick={() => {
                          if (authorFilterBtnRef.current) {
                            const rect = authorFilterBtnRef.current.getBoundingClientRect();
                            setAuthorFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                          }
                          setAuthorFilterOpen((v) => !v);
                        }}
                        className={cn(
                          "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                          authorFilter.length > 0
                            ? "text-primary bg-primary/10 hover:bg-primary/15"
                            : "text-text-tertiary hover:text-foreground hover:bg-muted",
                        )}
                        aria-label={t("nav.filterAuthor")}
                        data-tooltip={t("nav.filterAuthor")}
                      >
                        <Filter size={12} strokeWidth={2.25} />
                      </button>
                    )}
                    {authorFilter.length > 0 && (
                      <span className="text-[10px] tabular-nums text-primary">({authorFilter.length})</span>
                    )}
                  </div>
                </th>
                <th
                  className="py-2 px-3 w-[110px] cursor-pointer hover:text-foreground"
                  onClick={() => handleSort("updatedAt")}
                >
                  {t("library.col.sharedAt")}
                  {sortKey === "updatedAt" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {/* 「v1 · 更新 N 回」が入るので blob 行だけの頃より広く取る */}
                <th
                  className="py-2 px-3 w-[110px] cursor-pointer hover:text-foreground"
                  onClick={() => handleSort("version")}
                >
                  {t("library.col.version")}
                  {sortKey === "version" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {/* 提案タブ: 受け付け中 / 取り込み済み / 元が更新された（封筒からの導出） */}
                {showStatusColumn && (
                  <th className="py-2 px-3 w-[190px]">{t("library.col.status")}</th>
                )}
                <th className="py-2 px-3 w-[72px]">{t("library.col.verified")}</th>
                <th className="py-2 px-3 w-[110px]" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                // 1 行の描画に失敗しても、その行だけを「表示できません」にする
                <SharedItemBoundary
                  key={itemKey(item)}
                  fallback={
                    <tr>
                      <td colSpan={99} role="alert" className="py-2 px-3 text-xs text-muted-foreground">
                        {t("library.itemBroken")}
                      </td>
                    </tr>
                  }
                >
                <RenderInChild render={() => {
                // blob 行は SharedEntry ではないので、作者・共有日・フォルダ・行クリックは親ノートを使う
                const source = itemSourceEntry(item);
                const entry = item.kind === "entry" ? item.entry : null;
                const isMine = !!currentIdentity && source.author?.email === currentIdentity.email;
                const status = entry ? (ownGet(hashStatus, entry.id) ?? "unknown") : "unknown";
                const isBusy = entry ? busyId === entry.id : importingKey === itemKey(item);
                const kind = showKindColumn ? itemKind(item, t) : null;
                const description = showDescriptionColumn && entry ? entryDescription(entry) : "";
                const contexts = showFolderColumn ? contextsOf(source) : [];
                // 印は共有エントリの行だけ（blob 行は共有エントリではない）。
                // 「更新あり」は控えを持っていて hash が変わったとき・自分作には出さない
                const isUpdated = entry
                  ? isUpdatedSince(entry, currentIdentity?.email ?? null, seen)
                  : false;
                const newComments = entry
                  ? newCommentCount(entry.id, commentCounts.get(entry.id) ?? 0, seen)
                  : 0;
                const updateCount = entry?.history?.length ?? 0;
                // 提案タブの 2 列（元のノート / 状態）。封筒だけで解けるので本文は読まない
                const proposalExtra =
                  showTargetColumn && entry ? readProposalExtra(entry) : null;
                const proposalTarget = proposalExtra
                  ? resolveTargetEntry?.(proposalExtra.target) ?? null
                  : null;
                const proposalState: ProposalStatus | null =
                  entry && proposalExtra ? proposalStatus(entry, proposalTarget) : null;
                // 元のノートの行に出す「提案 N」（提案タブ自身では出さない — 提案への提案は無い）
                const proposalCount =
                  entry && !showTargetColumn ? (proposalCounts.get(entry.id) ?? 0) : 0;
                return (
                  <tr
                    className={cn(
                      "border-b border-border/50 hover:bg-muted/50 transition-colors cursor-pointer group",
                      entry && selectedId === entry.id ? "bg-primary/5" : "",
                      // 取り込み済みの提案は済んだ話なので薄く出す（§25b C-2）
                      proposalState === "adopted" ? "opacity-60" : "",
                    )}
                    onClick={() => onSelect(source)}
                    // 1 度目のクリックで選択（サイドピーク）が開いた上に全画面が重なる形。
                    // 個人のノート一覧と同じ挙動なので、選択を打ち消す小細工はしない
                    onDoubleClick={() => onOpenFull?.(source)}
                  >
                    <td className="py-2 px-3">
                      <span className="inline-flex items-center gap-1.5 text-foreground">
                        {/* ノートに貼られたファイル（共有エントリではない）と分かるようにする */}
                        {item.kind === "blob" && (
                          <Paperclip size={12} className="text-muted-foreground shrink-0" />
                        )}
                        {itemTitle(item, t)}
                        {isUpdated && (
                          <span
                            className="px-1 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[9px] shrink-0"
                            data-tooltip={t("comment.updatedBadgeHint")}
                          >
                            {t("comment.updatedBadge")}
                          </span>
                        )}
                        {newComments > 0 && (
                          <span
                            className="px-1 py-0.5 rounded bg-primary/10 text-primary text-[9px] tabular-nums shrink-0"
                            data-tooltip={t("comment.newBadgeHint")}
                          >
                            {t("comment.newBadge", { count: String(newComments) })}
                          </span>
                        )}
                        {proposalCount > 0 && (
                          <span
                            className="px-1 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[9px] tabular-nums shrink-0"
                            data-tooltip={t("library.detail.proposals", { count: String(proposalCount) })}
                          >
                            {t("library.proposalCount", { count: String(proposalCount) })}
                          </span>
                        )}
                      </span>
                    </td>
                    {scopeOf && (
                      <td className="py-2 px-3 text-xs text-muted-foreground truncate max-w-[140px]">
                        {scopeOf(source) ?? <span className="text-muted-foreground/30">—</span>}
                      </td>
                    )}
                    {showFolderColumn && (
                      <td className="py-2 px-3">
                        {contexts.length > 0 ? (
                          <span
                            className="inline-flex flex-wrap items-center gap-1"
                            title={contexts.join(", ")}
                          >
                            {contexts.slice(0, 2).map((c) => (
                              <ContextBadge key={c} value={c} />
                            ))}
                            {contexts.length > 2 && (
                              <span className="text-[11px] text-muted-foreground">
                                +{contexts.length - 2}
                              </span>
                            )}
                          </span>
                        ) : (
                          // 空欄のダッシュはノート一覧と同じ薄さ（/30）にする
                          <span className="text-muted-foreground/30 text-xs">—</span>
                        )}
                      </td>
                    )}
                    {showDescriptionColumn && (
                      <td className="py-2 px-3 text-xs text-muted-foreground max-w-0">
                        {description ? (
                          // 1 行省略で表の高さを揃える。全文は title 属性で読める
                          <span className="block truncate" title={description}>
                            {description}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/30">—</span>
                        )}
                      </td>
                    )}
                    {showTargetColumn && (
                      <td
                        className="py-2 px-3 text-xs max-w-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {proposalExtra ? (
                          <button
                            type="button"
                            onClick={() => onOpenTarget?.(proposalExtra.target)}
                            // 元が一覧に無い（共有解除・未読込）ときは押せない
                            disabled={!proposalTarget || !onOpenTarget}
                            className="block truncate text-left text-primary hover:underline disabled:text-muted-foreground disabled:no-underline max-w-full"
                            title={proposalExtra.targetTitle || proposalExtra.target}
                          >
                            {proposalExtra.targetTitle || proposalExtra.target}
                          </button>
                        ) : (
                          <span className="text-muted-foreground/30">—</span>
                        )}
                      </td>
                    )}
                    {showKindColumn && (
                      <td className="py-2 px-3 text-xs text-muted-foreground">{kind?.label}</td>
                    )}
                    {showOriginColumn && (
                      <td className="py-2 px-3 text-xs text-muted-foreground truncate">
                        {item.kind === "blob" ? (
                          item.parents.length > 1 ? (
                            <span title={item.parents.map((p) => entryTitle(p, t)).join(", ")}>
                              {t("library.blobOrigins", { count: String(item.parents.length) })}
                            </span>
                          ) : (
                            <span className="truncate">{entryTitle(item.parent, t)}</span>
                          )
                        ) : (
                          <span className="text-muted-foreground/30">—</span>
                        )}
                      </td>
                    )}
                    <td className="py-2 px-3 text-xs text-muted-foreground truncate" title={source.author?.email}>
                      <span className="inline-flex items-center gap-1">
                        <span className="truncate">{source.author?.name || t("library.unknownAuthor")}</span>
                        {isMine && (
                          <span className="px-1 py-0.5 rounded bg-primary/10 text-primary text-[9px] uppercase tracking-wide shrink-0">
                            {t("library.you")}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {formatDate(source.updated_at)}
                    </td>
                    {/* blob は共有エントリではないので版も検証（hash 照合）も持たない。空欄にする */}
                    <td className="py-2 px-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {entry ? (
                        <>
                          {`v${entry.version ?? 1}`}
                          {/* 同じ id を上書きした回数。版は変わらないので、ここでしか見えない */}
                          {updateCount > 0 && (
                            <span className="ml-1 text-[10px] text-text-tertiary">
                              · {t("library.updateCount", { count: String(updateCount) })}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground/30">—</span>
                      )}
                    </td>
                    {showStatusColumn && (
                      <td className="py-2 px-3 text-xs max-w-0">
                        {proposalState ? (
                          <span
                            className={cn("block truncate", PROPOSAL_STATUS_CLASS[proposalState])}
                            data-tooltip={t(`proposal.status.${proposalState}Hint`)}
                            data-testid={`proposal-status-${proposalState}`}
                          >
                            {t(`proposal.status.${proposalState}`)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/30">—</span>
                        )}
                      </td>
                    )}
                    <td className="py-2 px-3" onClick={(e) => e.stopPropagation()}>
                      {entry ? (
                        <HashBadge
                          status={status}
                          onClick={() => onVerifyHash(entry)}
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground/30">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3" onClick={(e) => e.stopPropagation()}>
                      <div className="gph-touch-show gph-touch-actions flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        {item.kind === "blob" && (
                          <>
                            <button
                              onClick={() => onSelect(item.parent)}
                              className="gph-touch-target p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                              data-tooltip={t("library.openParentNote")}
                              aria-label={t("library.openParentNote")}
                            >
                              <FileText size={13} />
                            </button>
                            <button
                              onClick={() => void handleImportBlob(item.parent, item)}
                              // 取り込みは blob root から bytes を読む。未設定なら押せない理由を出す
                              disabled={!onImportBlob || isBusy}
                              className="gph-touch-target p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                              data-tooltip={
                                onImportBlob ? t("library.importBlob") : t("share.noBlobRootPreview")
                              }
                              aria-label={t("library.importBlob")}
                            >
                              <Download size={13} />
                            </button>
                          </>
                        )}
                        {entry && (
                          <>
                            <button
                              onClick={() => onCopyCitation(entry)}
                              className="gph-touch-target p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                              data-tooltip={t("share.copyCitation")}
                              aria-label={t("share.copyCitation")}
                            >
                              {copiedId === entry.id ? (
                                <Check size={13} className="text-emerald-600" />
                              ) : (
                                <Link2 size={13} />
                              )}
                            </button>
                            {!isMine && onFork && isForkable(entry.type) && (
                              <button
                                onClick={() => onFork(entry)}
                                disabled={isBusy}
                                className="gph-touch-target p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                                data-tooltip={
                                  entry.type === "knowledge"
                                    ? t("library.forkToKnowledge")
                                    : t("library.forkToNotes")
                                }
                                aria-label={
                                  entry.type === "knowledge"
                                    ? t("library.forkToKnowledge")
                                    : t("library.forkToNotes")
                                }
                              >
                                <GitFork size={13} />
                              </button>
                            )}
                            {isMine && (
                              <button
                                onClick={() => onUnshare(entry)}
                                disabled={isBusy}
                                className="gph-touch-target p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                                data-tooltip={
                                  entry.type === "proposal"
                                    ? t("library.withdrawProposal")
                                    : t("library.unshare")
                                }
                                aria-label={
                                  entry.type === "proposal"
                                    ? t("library.withdrawProposal")
                                    : t("library.unshare")
                                }
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
                }} />
                </SharedItemBoundary>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {folderFilterOpen && (
        <FilterPopup
          position={folderFilterPos}
          onClose={() => setFolderFilterOpen(false)}
          title={t("library.filterFolder")}
          options={folderFilterOptions}
          selected={folderFilter}
          onChange={setFolderFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          noMatchText={t("library.noMatch")}
          minWidth={220}
        />
      )}
      {kindFilterOpen && (
        <FilterPopup
          position={kindFilterPos}
          onClose={() => setKindFilterOpen(false)}
          title={t("library.filterKind")}
          options={kindFilterOptions}
          selected={kindFilter}
          onChange={setKindFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          noMatchText={t("library.noMatch")}
          minWidth={200}
        />
      )}
      {authorFilterOpen && (
        <FilterPopup
          position={authorFilterPos}
          onClose={() => setAuthorFilterOpen(false)}
          title={t("nav.filterAuthor")}
          options={authorFilterOptions}
          selected={authorFilter}
          onChange={setAuthorFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          noMatchText={t("library.noMatch")}
          minWidth={220}
        />
      )}
    </div>
  );
}
