// Wiki リストビュー（メインエリアに表示）
// Summary / Claim / Synthesis カテゴリ別に Wiki ドキュメント一覧をテーブル形式で表示
// NoteListView と一貫したテーブル + ソート + チェックボックス削除構造。
// トピックだけは表でなく、題・定義・もとの名前が並ぶ索引の形で出す（TopicIndexList）

import { DIALOG_LAYER } from "@/ui/z-layers";
import type { DropdownPosition } from "@/ui/dropdown";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Bot, Filter, Search, Share2, Trash2, RefreshCw, Globe2, Eraser, Merge } from "lucide-react";
import { BulkActionBar, type BulkAction } from "@/ui/bulk-action-bar";
import { WikiListMenu } from "./WikiListMenu";
import { FilterPopup, type FilterOption } from "../../ui/filter-popup";
import { cn } from "../../lib/utils";
import type {
  AtomType,
  ClaimRole,
  GroundingValidityVerdict,
  SourceCheckVerdict,
  SynthesisMode,
  WikiKind,
  WikiMetaSummary,
} from "../../lib/document-types";
import { ownGet } from "../../lib/own-table";
import { useGoneSharedIds } from "../sharing/shared-library-store";
import { isNeedsReviewVerdict } from "../source-check/needs-review";
import { TOPIC_TYPES, type GraphiumFile, type TopicType } from "../../lib/document-types";
import { compareKindLabels, kindSortLabel } from "./wiki-list-kind-sort";
import type { GraphiumIndex } from "../navigation/index-file";
import { buildLinkCounts, linkCountsOf } from "../navigation/link-counts";
import { LinkCountBadge } from "../navigation/LinkCountBadge";
import { Breadcrumb } from "../../components/Breadcrumb";
import { ListBackTitle } from "../../components/ListBackTitle";
import { useLocale, useT } from "../../i18n";
import { listCollationLocale } from "../../lib/locale-format";
import { ExperimentalMark } from "../../ui/experimental-mark";
import { keepListed, useRangeSelect } from "../../hooks/use-range-select";
import { useResponsiveColumns } from "../../hooks/use-responsive-columns";
import { useIncrementalRows } from "../../hooks/use-incremental-rows";
import { tableMinWidth } from "../../lib/responsive-columns";
import {
  WIKI_LIST_TITLE_COMPACT_MIN_WIDTH,
  WIKI_LIST_TITLE_MIN_WIDTH,
  buildWikiListColumnPlan,
  type WikiListHideableColumn,
} from "./wiki-list-columns";
import { formatDateTime } from "../../lib/format-datetime";
import { listSearchInputProps } from "@/hooks/use-list-search-hotkey";
import { SourceVerdictCell, WikiRowReactions } from "./wiki-list-cells";
import { TopicIndexList, TopicIndexTools, groupTopicsByType } from "./TopicIndexList";
import { createSourceNameResolver } from "./source-names";
import type { MediaIndex } from "../asset-browser/media-index";
import { NO_REACTIONS, filterByReactions, reactionsAvailable, reactionTargetForWiki, useReactions } from "../reactions/reaction-store";
import { ownTable } from "../../lib/own-table";

export type WikiListSortKey =
  | "title"
  | "kind"
  | "modifiedAt"
  | "createdAt"
  | "sources"
  | "derived"
  | "incoming"
  | "outgoing"
  | "verdict"
  | "sourceVerdict"
  | "model";
type SortKey = WikiListSortKey;
export type SortDirection = "asc" | "desc";

// 世界モデル照合 verdict のソート順。値が小さいほど "established" 寄りで先頭に。
// undefined（KB マッチなし / 未照合）は最後に並べる。
const VERDICT_ORDER: Record<string, number> = ownTable({
  established: 0,
  supported: 1,
  weak: 2,
  contested: 3,
});
function verdictRank(verdict?: string): number {
  if (!verdict) return 99;
  return VERDICT_ORDER[verdict] ?? 50;
}

// 出典照合 verdict のソート順（aggregate.ts の優先順位と揃える）。
// 注意が要る順（ドキュメント単位の集約 aggregateDocumentVerdict と同じ順）。
const SOURCE_VERDICT_ORDER: Record<SourceCheckVerdict, number> = {
  contradicted: 0,
  "not-in-source": 1,
  unclear: 2,
  "source-missing": 3,
  supported: 4,
};
function sourceVerdictRank(verdict?: SourceCheckVerdict): number {
  if (!verdict) return 99;
  return SOURCE_VERDICT_ORDER[verdict] ?? 50;
}

const NO_SOURCE_IDS: readonly string[] = [];

// PR 2A 方針 §5: 当初は一覧の verdict 列のソートを外していたが、
// 2026-05-21 のユーザー要望「全ての列が並び替え対象になるように」に従って sort を許可した。
// verdict は「妥当度ランキング」ではなく KB からの位置づけとして読まれるべきなので、
// 一覧で並び替えできる UI は誤った含意（強い→弱い順）を与える。

type Props = {
  noteIndex: GraphiumIndex | null;
  /** 素材の索引。トピックの一覧で、もとになった素材の名前を引くのに使う */
  mediaIndex?: MediaIndex | null;
  wikiKind: WikiKind;
  wikiFiles: GraphiumFile[];
  wikiMetas: Map<string, WikiMetaSummary>;
  /** クリック時（サイドピーク表示用） */
  onOpenWiki: (wikiId: string) => void;
  /** ダブルクリック or フルで開く */
  onOpenWikiFull?: (wikiId: string) => void;
  onBack: () => void;
  /** ゴミ箱に移す（まとめて 1 回。「元に戻す」は呼び出し側が出す） */
  onDeleteWikis: (wikiIds: string[]) => Promise<unknown>;
  /** 一括再生成（任意）— 提供時のみアクションバーに表示 */
  onRegenerateWiki?: (wikiId: string) => Promise<unknown> | void;
  /**
   * 一括世界照合（任意, Phase 2 / PR 2A）— 提供時のみアクションバーに表示。
   * Summary は対象外。蒸留 KB のみで照合するため fire-and-forget で並列実行を許容する。
   */
  onWorldCheckWiki?: (wikiId: string) => Promise<unknown> | void;
  /**
   * 一括世界照合クリア（任意）— 提供時のみアクションバーに表示。
   * 選択した Wiki に焼き付いた verdict / 出典を消す。間違った判定や幻覚 URL を
   * まとめて剥がす用途。KB 側は触らない（ノートの grounding.validity のみ）。
   */
  onClearWorldValidity?: (wikiId: string) => Promise<unknown> | void;
  /**
   * 世界照合機能のマスタースイッチ（設定の features.worldGrounding、既定 true）。
   * false のときは「世界」列と verdict ソートを出さない。一括操作は
   * onWorldCheckWiki / onClearWorldValidity が undefined になることで隠れる
   * （呼び出し側が既に判定して渡す）。
   */
  worldGroundingEnabled?: boolean;
  /**
   * 一括チーム共有（任意）— 提供時のみアクションバーに表示。
   * 選択 id を渡すだけで、実行と進捗表示は呼び出し側（BulkShareModal）が担う。
   * デスクトップ + shared root + identity が揃っている場合にのみ渡される。
   */
  onShareSelected?: (wikiIds: string[]) => void;
  /**
   * テーマの選択統合（任意, wikiKind === "topic" のときだけ意味を持つ）— 提供時のみ
   * 一括操作バーに「統合」ボタンが出る（2 件以上選択時）。keepId に他を吸収させて
   * ゴミ箱へ送り、本文を書き直す。モデルは呼ばない（明示選択のみ）。
   */
  onMergeTopics?: (keepId: string, mergeIds: string[]) => Promise<{ merged: number } | void>;
  /**
   * 知見の構造を付け直す（任意, wikiKind === "claim" の「…」メニューに出す）— 選択に依存しない。
   * 選ぶと呼び出し側が対象数を数えて確認ダイアログを出す。自動では走らせない。
   */
  onFrameBackfill?: () => void;
  /** 付け直しの実行中。true の間はメニュー項目を無効化して二重起動を防ぐ */
  frameBackfillBusy?: boolean;
  /** 直近の付け直しの結果を開く（結果があるときだけ渡す。トーストは消えるので、ここが再到達の入口） */
  onShowLastBackfillResult?: () => void;
  /** Asterism 向けの書き出し（任意, wikiKind === "claim" の「…」メニュー）— 選択に依存せず、AI 無効でも出る */
  onAsterismExport?: () => void;
  /** 「Asterism と連携する」設定。false（既定）なら書き出し項目を出さない */
  asterismEnabled?: boolean;
};

// テーマ統合の確認ダイアログ — 残すテーマをラジオで選ぶ（既定は知見数が最も多いもの）
function MergeTopicsDialog({
  candidates,
  defaultKeepId,
  onConfirm,
  onCancel,
  merging,
}: {
  candidates: { id: string; title: string; sources: number }[];
  defaultKeepId: string;
  onConfirm: (keepId: string) => void;
  onCancel: () => void;
  merging: boolean;
}) {
  const t = useT();
  const [keepId, setKeepId] = useState(defaultKeepId);
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-sm w-full mx-4">
        <h3 className="text-sm font-semibold text-foreground mb-2">
          {t("wikiList.mergeConfirmTitle")}
        </h3>
        <p className="text-xs text-muted-foreground mb-3">
          {t("wikiList.mergeConfirmMessage")}
        </p>
        <div className="flex flex-col gap-1.5 mb-4 max-h-60 overflow-y-auto">
          {candidates.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="radio"
                name="merge-topic-keep"
                checked={keepId === c.id}
                onChange={() => setKeepId(c.id)}
                disabled={merging}
              />
              <span className="truncate">{c.title}</span>
              <span className="text-text-tertiary shrink-0">({c.sources})</span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={merging}
            className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {t("wikiList.mergeConfirmCancel")}
          </button>
          <button
            onClick={() => onConfirm(keepId)}
            disabled={merging}
            className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            {merging ? t("wikiList.merging") : t("wikiList.mergeConfirmOk")}
          </button>
        </div>
      </div>
    </div>
  );
}

// Wiki 一覧の「種別」列に表示する意味的なバッジ。
// 一覧は既に kind でフィルタされているため kind 自体は冗長で、代わりに
// 提案 v4 Phase 1 の意味的な型（claimRole / atomType / synthesisMode）を見せる。
// 型が未推定のエントリは小さなフォールバック（— または kind の小ラベル）を返す。
//
// hypothesisStatus はユーザー操作で状態を昇格させる UI フローが無く、
// 既定値以外がほぼ出ないため一覧では表示しない（データは wikiMeta に残す）。
function TypeBadge({
  kind,
  claimRole,
  atomType,
  synthesisMode,
  topicType,
}: {
  kind: WikiKind;
  claimRole?: ClaimRole[];
  atomType?: AtomType;
  synthesisMode?: SynthesisMode;
  topicType?: TopicType;
}) {
  const t = useT();

  if (kind === "summary") {
    return (
      <span className="inline-block px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[11px] font-medium">
        {t("wikiList.kindSummary")}
      </span>
    );
  }

  if (kind === "claim") {
    if (!claimRole || claimRole.length === 0) {
      return <span className="text-muted-foreground/40 text-[11px]">—</span>;
    }
    return (
      <span className="inline-flex items-center gap-1 flex-wrap">
        {claimRole.map((role) => (
          <span
            key={role}
            data-tooltip={t(`wikiTypes.claimRole.${role}` as any)}
            className="inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[11px] font-medium"
          >
            {t(`wikiTypes.claimRole.${role}` as any)}
          </span>
        ))}
      </span>
    );
  }

  if (kind === "atom") {
    if (!atomType) {
      return <span className="text-muted-foreground/40 text-[11px]">—</span>;
    }
    return (
      <span
        data-tooltip={t(`wikiTypes.atomType.${atomType}` as any)}
        className="inline-block px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-400 text-[11px] font-medium"
      >
        {t(`wikiTypes.atomType.${atomType}` as any)}
      </span>
    );
  }

  if (kind === "synthesis") {
    if (!synthesisMode) {
      return <span className="text-muted-foreground/40 text-[11px]">—</span>;
    }
    return (
      <span
        data-tooltip={t(`wikiTypes.synthesisMode.${synthesisMode}` as any)}
        className="inline-block px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-400 text-[11px] font-medium"
      >
        {t(`wikiTypes.synthesisMode.${synthesisMode}` as any)}
      </span>
    );
  }

  // topic は種類（topicType: 概念 / 物質・材料 / 手法・装置 / 人・組織 / 場所）を出す。
  // 無ければ「未分類」（薄く）。設定の「トピックに種類を付ける」かページ上で付けられる。
  if (kind === "topic") {
    return topicType ? (
      <span className="inline-block px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[11px] font-medium" data-tooltip={t(`wikiTypes.topicType.${topicType}` as never)}>
        {t(`wikiTypes.topicType.${topicType}` as never)}
      </span>
    ) : (
      <span className="text-text-tertiary text-[11px]">{t("wikiTypes.topicType.unset")}</span>
    );
  }

  // answer も topic と同じく細目分類を持たない
  if (kind === "answer") {
    return (
      <span className="inline-block px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[11px] font-medium">
        {t("wikiList.kindAnswer")}
      </span>
    );
  }

  return null;
}

export function WikiListView({
  noteIndex,
  mediaIndex = null,
  wikiKind,
  wikiFiles,
  wikiMetas,
  onOpenWiki,
  onOpenWikiFull,
  onBack,
  onDeleteWikis,
  onRegenerateWiki,
  onWorldCheckWiki,
  onClearWorldValidity,
  worldGroundingEnabled = true,
  onShareSelected,
  onMergeTopics,
  onFrameBackfill,
  frameBackfillBusy = false,
  onShowLastBackfillResult,
  onAsterismExport,
  asterismEnabled = false,
}: Props) {
  const t = useT();
  const collation = listCollationLocale(useLocale().locale);
  const [searchQuery, setSearchQuery] = useState("");
  // 既定は作成日の新しい順（ツールバーで並べ替え可能）
  const [pickedSortKey, setSortKey] = useState<SortKey>("createdAt");
  // 種別は節で分けてあり、世界照合は対象外なので、トピックではこの 2 つを基準にしない（ほかの一覧から移ったとき）
  const sortKey: SortKey =
    wikiKind === "topic" && (pickedSortKey === "kind" || pickedSortKey === "verdict") ? "createdAt" : pickedSortKey;
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const deletingRef = useRef(false);
  const [mergeTarget, setMergeTarget] = useState<string[] | null>(null);
  const [merging, setMerging] = useState(false);
  // 列フィルタ。Type 列は wikiKind ごとに claimRole / atomType / synthesisMode を対象にする。
  // wikiKind が切り替わると意味が変わるので、別 kind の選択は引きずらない。
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [typeFilterOpen, setTypeFilterOpen] = useState(false);
  const [typeFilterPos, setTypeFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  // リアクションの絞り込み（ワクワク / 納得。複数選択は OR）。種別フィルタと同じ部品・同じ流儀
  const [reactionFilter, setReactionFilter] = useState<string[]>([]);
  const [reactionFilterOpen, setReactionFilterOpen] = useState(false);
  const [reactionFilterPos, setReactionFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const reactions = useReactions();
  // 絞り込んでいないときは、リアクションを押すたびに全件の絞り込みと並べ替えをやり直さない
  const reactionsForFilter = reactionFilter.length > 0 ? reactions : NO_REACTIONS;
  // リアクションを付けられない保存先では列ごと出さない
  const showReactions = reactionsAvailable();
  const reactionFilterOptions = useMemo<FilterOption[]>(
    () => [
      { value: "convinced", label: t("reaction.convinced") },
      { value: "spark", label: t("reaction.spark") },
    ],
    [t],
  );
  // 出典照合の「要確認のみ」フィルタ（claim/topic のみ意味を持つ）。既定は全件表示。
  const [sourceCheckNeedsReviewOnly, setSourceCheckNeedsReviewOnly] = useState(false);

  // 参照先・被参照・派生はノート一覧と同じ規則で数える（navigation/link-counts.ts）。
  // もと（生成元）と派生の関係は参照先・被参照に数えない — 本文の出典リンクはほぼ必ず生成元を
  // 指すので、数えると「生成元」「派生」と同じ数字が並ぶだけになる。
  // 古い索引には derivedFromClaims が無いことがあるので、読み込み済みの wikiMeta の分も渡す
  const linkCounts = useMemo(() => {
    const extra = new Map<string, readonly string[]>();
    for (const [id, meta] of wikiMetas) {
      if (meta.derivedFromClaims?.length) extra.set(id, meta.derivedFromClaims);
    }
    return buildLinkCounts(noteIndex, extra);
  }, [noteIndex, wikiMetas]);

  // 生成元ノート数を index から引く（doc を読み込まなくても済むように）
  // 同一ノートが derivedFromNotes に重複登録されている場合に備えて Set で dedupe する。
  const sourcesCountById = useMemo(() => {
    const counts = new Map<string, number>();
    if (!noteIndex) return counts;
    for (const entry of noteIndex.notes) {
      const unique = new Set(entry.derivedFromNotes ?? []);
      counts.set(entry.noteId, unique.size);
    }
    return counts;
  }, [noteIndex]);

  // もとになったノート・素材の id。古い形式のトピックは知見を束ねているので、その知見のもとをたどる
  const topicSourceIds = useCallback((id: string): string[] => {
    const own = wikiMetas.get(id)?.derivedFromNotes ?? [];
    if (own.length > 0) return [...new Set(own.filter(Boolean))];
    const claims = wikiMetas.get(id)?.derivedFromClaims ?? [];
    return [...new Set(claims.flatMap((c) => wikiMetas.get(c)?.derivedFromNotes ?? []).filter(Boolean))];
  }, [wikiMetas]);
  const sourceNameOf = useMemo(() => createSourceNameResolver(noteIndex, mediaIndex), [noteIndex, mediaIndex]);

  const sharedEntryIds = useMemo(
    () => (noteIndex?.notes ?? []).flatMap((n) => (n.sharedEntryId ? [n.sharedEntryId] : [])),
    [noteIndex],
  );
  // 共有をやめて写しがどこにも無いものには印を付けない（ノート右上の共有ボタンと同じ判定）
  const goneSharedIds = useGoneSharedIds(sharedEntryIds);
  // 共有フォルダに共有しているページ（索引の sharedEntryId から）。題の横に印を出す
  const sharedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of noteIndex?.notes ?? []) {
      if (entry.sharedEntryId && !goneSharedIds.has(entry.sharedEntryId)) ids.add(entry.noteId);
    }
    return ids;
  }, [noteIndex, goneSharedIds]);

  // 作成日は索引（= 知見に書かれた作成日）から引く。ファイルの作成時刻はコピー・同期・
  // 復元でその時刻に変わるので、索引に無いときの補いにだけ使う
  const createdAtById = useMemo(() => {
    const map = new Map<string, string>();
    if (!noteIndex) return map;
    for (const entry of noteIndex.notes) {
      if (entry.createdAt) map.set(entry.noteId, entry.createdAt);
    }
    return map;
  }, [noteIndex]);

  const wikiEntries = useMemo((): WikiListEntry[] => {
    const real = wikiFiles
      .filter((f) => {
        const meta = wikiMetas.get(f.id);
        return meta && meta.kind === wikiKind;
      })
      .map((f) => ({
        id: f.id,
        title: wikiMetas.get(f.id)!.title,
        modifiedAt: f.modifiedTime,
        createdAt: createdAtById.get(f.id) ?? f.createdTime,
        kind: wikiMetas.get(f.id)!.kind,
        level: wikiMetas.get(f.id)!.level,
        status: wikiMetas.get(f.id)!.status,
        model: wikiMetas.get(f.id)!.model,
        // 提案 v4 Phase 1: 意味的な型を一覧で見せるためのフィールド
        claimRole: wikiMetas.get(f.id)!.claimRole,
        atomType: wikiMetas.get(f.id)!.atomType,
        synthesisMode: wikiMetas.get(f.id)!.synthesisMode,
        topicType: wikiMetas.get(f.id)!.topicType,
        hypothesisStatus: wikiMetas.get(f.id)!.hypothesisStatus,
        lead: wikiMetas.get(f.id)!.lead,
        sourceIds: wikiKind === "topic" ? topicSourceIds(f.id) : NO_SOURCE_IDS,
        // topic の「生成元」列はメンバー知見数（derivedFromClaims）を出す —
        // 他 kind の「派生元ノート数」とは意味が違うが、同じ列を流用する（新規列を増やさない）。
        // 新形式トピック（derivedFromClaims が未設定/空で derivedFromNotes に資料 id を持つ）は
        // 0 件と誤表示しないよう、derivedFromClaims が空なら資料数にフォールバックする。
        // 洞察も同じ — もとは知見（derivedFromClaims）で、生成元のノートは持たない。ノート数だけを
        // 見ると全行が空になり、開くと知見を何件も引いているのに一覧では数が見えなくなる。
        sources:
          wikiKind === "topic" || wikiKind === "atom"
            ? ((wikiMetas.get(f.id)!.derivedFromClaims?.length ?? 0) || (sourcesCountById.get(f.id) ?? 0))
            : (sourcesCountById.get(f.id) ?? 0),
        incoming: linkCountsOf(linkCounts, f.id).incoming,
        outgoing: linkCountsOf(linkCounts, f.id).outgoing,
        // このページをもとに作られたページの数（知見なら、それを引いている洞察など）
        derived: linkCountsOf(linkCounts, f.id).derived,
        // 世界モデル照合 verdict（Phase 2 / PR 2A） — summary 以外で意味を持つ
        worldGrounding: wikiMetas.get(f.id)!.groundingValidity,
        // 出典照合 verdict（Source check, v1.1） — claim/topic のみ意味を持つ
        sourceCheck: wikiMetas.get(f.id)!.sourceCheckVerdict,
      }));
    return real;
  }, [wikiFiles, wikiMetas, wikiKind, sourcesCountById, linkCounts, createdAtById, topicSourceIds]);

  // Type 列フィルタの選択肢を、現在の wikiEntries から動的に集計する。
  // claim → claimRole（複数可）, atom → atomType, synthesis → synthesisMode。
  // summary は意味的に 1 値しか取らないので filter は出さない。
  const typeFilterOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, number>();
    for (const e of wikiEntries) {
      if (wikiKind === "claim") {
        for (const role of e.claimRole ?? []) {
          counts.set(role, (counts.get(role) ?? 0) + 1);
        }
      } else if (wikiKind === "atom" && e.atomType) {
        counts.set(e.atomType, (counts.get(e.atomType) ?? 0) + 1);
      } else if (wikiKind === "synthesis" && e.synthesisMode) {
        counts.set(e.synthesisMode, (counts.get(e.synthesisMode) ?? 0) + 1);
      } else if (wikiKind === "topic") {
        // 未分類も選べるようにする（"unset"）。種類を付ける対象を探すときに要る
        const key = e.topicType ?? "unset";
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    const tNs =
      wikiKind === "claim"
        ? "wikiTypes.claimRole"
        : wikiKind === "atom"
          ? "wikiTypes.atomType"
          : wikiKind === "synthesis"
            ? "wikiTypes.synthesisMode"
            : wikiKind === "topic"
              ? "wikiTypes.topicType"
              : null;
    if (!tNs) return [];
    return Array.from(counts.entries())
      .map(([value, count]) => ({
        value,
        label: t(`${tNs}.${value}` as never),
        count,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, collation));
  }, [wikiEntries, wikiKind, t, collation]);

  // wikiKind が変わったら typeFilter をリセット（別 kind の選択肢は意味が違う）
  const lastWikiKindRef = useRef(wikiKind);
  if (lastWikiKindRef.current !== wikiKind) {
    lastWikiKindRef.current = wikiKind;
    if (typeFilter.length > 0) setTypeFilter([]);
    if (typeFilterOpen) setTypeFilterOpen(false);
    if (sourceCheckNeedsReviewOnly) setSourceCheckNeedsReviewOnly(false);
  }

  // 更新関数の中で別の setState を呼ばない。StrictMode（dev）は更新関数を 2 回呼ぶので、
  // 中で向きを反転すると 2 回反転して元に戻る（同じ見出しを 2 回押しても向きが変わらない）
  const handleSort = useCallback((key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "title" ? "asc" : "desc");
  }, [sortKey]);

  const sortedEntries = useMemo(() => {
    let result = wikiEntries;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter((e) => e.title.toLowerCase().includes(q) || !!e.lead?.normalize("NFKC").toLowerCase().includes(q.normalize("NFKC")));
    }
    if (typeFilter.length > 0) {
      const set = new Set(typeFilter);
      result = result.filter((e) => {
        if (wikiKind === "claim") {
          return (e.claimRole ?? []).some((r) => set.has(r));
        }
        if (wikiKind === "atom") {
          return e.atomType ? set.has(e.atomType) : false;
        }
        if (wikiKind === "synthesis") {
          return e.synthesisMode ? set.has(e.synthesisMode) : false;
        }
        if (wikiKind === "topic") {
          return set.has(e.topicType ?? "unset");
        }
        return true;
      });
    }
    if (sourceCheckNeedsReviewOnly && (wikiKind === "claim" || wikiKind === "topic")) {
      result = result.filter((e) => isNeedsReviewVerdict(e.sourceCheck));
    }
    // リアクションの絞り込み（既存のフィルタと AND）
    result = filterByReactions(result, (e) => reactionTargetForWiki(e.id), reactionsForFilter, reactionFilter);
    // 種別はセルに出しているラベルで比べる（wiki-list-kind-sort.ts）。種類の無い行は向きに関係なく最後
    if (sortKey === "kind") {
      const tr = t as unknown as (key: string) => string;
      const labels = new Map(result.map((e) => [e.id, kindSortLabel(e, e.kind, tr)]));
      return [...result].sort((a, b) =>
        compareKindLabels(labels.get(a.id), labels.get(b.id), sortDir, collation),
      );
    }
    const sorted = [...result].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "title":
          cmp = a.title.localeCompare(b.title, collation);
          break;
        case "modifiedAt":
          cmp = new Date(a.modifiedAt).getTime() - new Date(b.modifiedAt).getTime();
          break;
        case "createdAt":
          cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        case "sources":
          // トピックは行に出している「もと」の件数で比べる
          cmp = (a.sourceIds.length || a.sources) - (b.sourceIds.length || b.sources);
          break;
        case "derived":
          cmp = a.derived - b.derived;
          break;
        case "incoming":
          cmp = a.incoming - b.incoming;
          break;
        case "outgoing":
          cmp = a.outgoing - b.outgoing;
          break;
        case "verdict":
          cmp = verdictRank(a.worldGrounding?.verdict) - verdictRank(b.worldGrounding?.verdict);
          break;
        case "sourceVerdict":
          cmp = sourceVerdictRank(a.sourceCheck?.verdict) - sourceVerdictRank(b.sourceCheck?.verdict);
          break;
        case "model":
          cmp = (a.model ?? "").localeCompare(b.model ?? "", "en");
          break;
      }
      return sortDir === "desc" ? -cmp : cmp;
    });
    return sorted;
  }, [wikiEntries, searchQuery, sortKey, sortDir, typeFilter, wikiKind, sourceCheckNeedsReviewOnly, reactionFilter, reactionsForFilter, collation, t]);

  // トピックは種類ごとに節で分ける。範囲選択・全選択も画面の並びで動くよう、ここで並べ直す
  const isTopic = wikiKind === "topic";
  const filtered = useMemo(
    () => (isTopic ? groupTopicsByType(sortedEntries).flatMap((g) => g.entries) : sortedEntries),
    [isTopic, sortedEntries],
  );

  // ドラッグ範囲選択（チェックボックス列）
  const orderedIds = useMemo(() => filtered.map((e) => e.id), [filtered]);
  // 行はスクロールに合わせて少しずつ描く（DOM を小さく保つ。理由は use-incremental-rows.ts）。
  // 描き直しの起点は利用者が変えた条件だけ — 保存などで中身が更新されても、読んでいる位置は保つ
  const rowWindow = useIncrementalRows(
    filtered.length,
    `${wikiKind}|${searchQuery}|${sortKey}|${sortDir}|${typeFilter.join(",")}|${sourceCheckNeedsReviewOnly}|${reactionFilter.join(",")}`,
  );
  const range = useRangeSelect(orderedIds, selectedIds, setSelectedIds);
  // この種類の一覧に無いものは選択から外す。種類（トピック・知見など）を切り替えても同じ部品が
  // 使い回されるので、外さないと、見えていない別の種類のページまで削除・統合の対象に残る
  // 外すものがあるときだけ書く（空振りの更新でも描き直しが入り、Shift+クリックの起点が消える）
  useEffect(() => {
    const kept = keepListed(selectedIds, wikiEntries.map((e) => e.id));
    if (kept !== selectedIds) setSelectedIds(kept);
  }, [wikiEntries, selectedIds]);

  // 行に渡すハンドラの束。親（note-app）の再描画のたびに onOpenWiki などの関数が作り直されても、
  // 束の参照は変えない（中身は ref から最新のものを読む）。参照が変わると memo した行が
  // 親の再描画のたびに全部描き直される
  const rowHandlerSourceRef = useRef({ range, onOpenWiki, onOpenWikiFull, handleDelete });
  useLayoutEffect(() => {
    rowHandlerSourceRef.current = { range, onOpenWiki, onOpenWikiFull, handleDelete };
  });
  const rowHandlers = useMemo<WikiListRowHandlers>(() => ({
    onRowMouseDown: (e, index) => rowHandlerSourceRef.current.range.onRowMouseDown(e, index),
    onRowMouseEnter: (index) => rowHandlerSourceRef.current.range.onRowMouseEnter(index),
    onCheckboxMouseDown: (e, index) => rowHandlerSourceRef.current.range.onCheckboxMouseDown(e, index),
    onOpen: (id) => {
      const { range: r, onOpenWiki: open } = rowHandlerSourceRef.current;
      if (r.shouldSuppressClick()) return;
      open(id);
    },
    onOpenFull: (id) => rowHandlerSourceRef.current.onOpenWikiFull?.(id),
    onDelete: (id) => void rowHandlerSourceRef.current.handleDelete([id]),
  }), []);

  // 表を包む枠が狭いとき、補助の列（モデル → 作成日 → 世界照合 → 参照先 → 被参照 → 出典数）から隠す。タイトル・種別・状態などの
  // 中身を識別する列は残す。列が出る条件は th / td の描画条件と同じ
  const showWorldVerdict =
    wikiKind !== "summary" && wikiKind !== "topic" && wikiKind !== "answer" && worldGroundingEnabled;
  // 出典照合も、値のある行が 1 件も無ければ出さない（全行「—」の列になる）。その列で並べ替え・
  // 絞り込みをしている間は残す（効いている条件が画面から消えないように）
  const showSourceVerdict =
    (wikiKind === "claim" || wikiKind === "topic") &&
    (wikiEntries.some((e) => !!e.sourceCheck) || sortKey === "sourceVerdict" || sourceCheckNeedsReviewOnly);
  // 派生・参照先・被参照は、その種類に値が 1 件でもあるときだけ列を出す。洞察と要約はほぼ全行が
  // 空で、「—」だけの列が 2 本並ぶと、数字の入っている生成元の列まで読み飛ばされる。
  // 絞り込みや検索で列が出入りしないよう、絞り込む前の全件（wikiEntries）で決める。
  // 索引がまだ無い間は決められないので出しておく（読み込み後に列が増えて表が動くのを避ける）
  const showDerived = !noteIndex || wikiEntries.some((e) => e.derived > 0);
  const showOutgoing = !noteIndex || wikiEntries.some((e) => e.outgoing > 0);
  const showIncoming = !noteIndex || wikiEntries.some((e) => e.incoming > 0);
  const columnPlan = buildWikiListColumnPlan({
    hasWorldVerdict: showWorldVerdict,
    hasSourceVerdict: showSourceVerdict,
    hasDerived: showDerived,
    hasOutgoing: showOutgoing,
    hasIncoming: showIncoming,
    hasReactions: showReactions,
  });
  const cols = useResponsiveColumns(columnPlan);
  const hide = cols.hidden;
  // ナレッジ一覧には並べ替えのメニューが無く、基準は列ヘッダにしか出ない。その列が隠れたときは
  // ツールバーに基準を出す（既定の作成日順のまま作成日もモデルも隠れると、何で並んでいるか
  // 画面のどこにも出なくなる）。並べ替えの基準を隠さない（pinned にする）と、既定が作成日順の
  // ため狭い枠で作成日が常に残り、Windows 既定の幅に収まらなくなるので、この形にしている
  const hiddenSortLabel = useMemo(() => {
    const byKey: Partial<Record<SortKey, [WikiListHideableColumn, string]>> = {
      model: ["model", t("wikiList.colModel")],
      createdAt: ["createdAt", t("wikiList.colCreated")],
      verdict: ["worldVerdict", t("wikiList.colWorldVerdict")],
      sources: ["sources", t("wikiList.colSources")],
      outgoing: ["outgoing", t("wikiList.colOutgoing")],
      incoming: ["incoming", t("wikiList.colIncoming")],
    };
    if (sortKey === "derived" && !showDerived) return t("wikiList.colDerived");
    if (sortKey === "outgoing" && !showOutgoing) return t("wikiList.colOutgoing");
    if (sortKey === "incoming" && !showIncoming) return t("wikiList.colIncoming");
    const hit = byKey[sortKey];
    return hit && hide.has(hit[0]) ? hit[1] : null;
  }, [sortKey, hide, showDerived, showOutgoing, showIncoming, t]);

  const selectableEntries = filtered;
  const toggleSelectAll = useCallback(() => {
    const ids = selectableEntries.map((e) => e.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedIds.has(id));
    setSelectedIds(allSelected ? new Set() : new Set(ids));
  }, [selectableEntries, selectedIds]);

  const openTypeFilter = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    setTypeFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
    setTypeFilterOpen((v) => !v);
  };
  const openReactionFilter = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    setReactionFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
    setReactionFilterOpen((v) => !v);
  };

  const allSelected = selectableEntries.length > 0 && selectableEntries.every((e) => selectedIds.has(e.id));
  const someSelected = selectedIds.size > 0;

  // ゴミ箱に移すだけで戻せるので、確かめずに実行する。
  // 行の操作の定義より後ろで宣言するので、function 宣言にして先に参照できるようにする
  async function handleDelete(ids: string[]) {
    if (deletingRef.current) return;
    deletingRef.current = true;
    try {
      await onDeleteWikis(ids);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    } finally {
      deletingRef.current = false;
    }
  }

  const mergeCandidates = useMemo(() => {
    if (!mergeTarget) return [];
    return mergeTarget
      .map((id) => wikiEntries.find((e) => e.id === id))
      .filter((e): e is (typeof wikiEntries)[number] => !!e)
      .map((e) => ({ id: e.id, title: e.title, sources: e.sources }));
  }, [mergeTarget, wikiEntries]);

  const mergeDefaultKeepId = useMemo(() => {
    if (mergeCandidates.length === 0) return "";
    // 既定は最も知見数（sources）が多いもの。同数なら最初の候補。
    return mergeCandidates.reduce((best, c) => (c.sources > best.sources ? c : best), mergeCandidates[0]).id;
  }, [mergeCandidates]);

  const handleMergeConfirm = useCallback(async (keepId: string) => {
    if (!mergeTarget || !onMergeTopics) return;
    const mergeIds = mergeTarget.filter((id) => id !== keepId);
    if (mergeIds.length === 0) {
      setMergeTarget(null);
      return;
    }
    setMerging(true);
    try {
      await onMergeTopics(keepId, mergeIds);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of mergeTarget) next.delete(id);
        return next;
      });
    } finally {
      setMerging(false);
      setMergeTarget(null);
    }
  }, [mergeTarget, onMergeTopics]);

  const kindLabel =
    wikiKind === "summary" ? t("wikiList.kindSummary")
    : wikiKind === "synthesis" ? t("wikiList.kindSynthesis")
    : wikiKind === "atom" ? t("wikiList.kindAtom")
    : wikiKind === "topic" ? t("wikiList.kindTopic")
    : wikiKind === "answer" ? t("wikiList.kindAnswer")
    : t("wikiList.kindClaim");

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {/* ヘッダー */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border">
        <ListBackTitle onBack={onBack} />
        <Breadcrumb items={[
          { label: t("wikiList.crumbWiki") },
          { label: kindLabel },
        ]} />
        <span className="text-xs text-muted-foreground">
          {t("wikiList.count", { filtered: String(filtered.length), total: String(wikiEntries.length) })}
        </span>
        {/* 有効性を検証中の機能（知見・洞察）には件数の後ろに「実験的」の印（Storybook Atoms/ExperimentalBadge の見本どおり） */}
        {(wikiKind === "claim" || wikiKind === "atom") && <ExperimentalMark />}
        {/* 右端は「…」。選択時の一括操作はノート・素材一覧と同じくヘッダーの下の専用の行（BulkActionBar） */}
        <div className="ml-auto flex items-center gap-2">
          {wikiKind === "claim" && (
            <WikiListMenu
              onFrameBackfill={onFrameBackfill}
              frameBackfillBusy={frameBackfillBusy}
              onShowLastBackfillResult={onShowLastBackfillResult}
              onAsterismExport={asterismEnabled ? onAsterismExport : undefined}
            />
          )}
        </div>
      </div>

      {someSelected && (
        <BulkActionBar
          count={selectedIds.size}
          onClear={() => setSelectedIds(new Set())}
          primary={[
            ...(onShareSelected ? [{
              id: "share",
              label: t("bulk.share"),
              icon: <Share2 size={12} />,
              tooltip: t("share.bulk.title"),
              onClick: () => {
                const ids = [...selectedIds];
                setSelectedIds(new Set());
                onShareSelected(ids);
              },
            } satisfies BulkAction] : []),
            ...(onWorldCheckWiki && wikiKind !== "summary" && wikiKind !== "topic" && wikiKind !== "answer" ? [{
              id: "world-check",
              label: t("bulk.worldCheck"),
              icon: <Globe2 size={12} />,
              tooltip: t("wikiList.worldCheckSelectedTitle"),
              onClick: () => {
                // 一括世界照合（Phase 2 / PR 2A）— 蒸留 KB のみで照合するため fire-and-forget OK
                for (const id of selectedIds) {
                  void onWorldCheckWiki(id);
                }
                setSelectedIds(new Set());
              },
            } satisfies BulkAction] : []),
            // summary は新規生成パイプラインが撤退済み（PR3）。一括再生成は出さない
            ...(onRegenerateWiki && wikiKind !== "summary" ? [{
              id: "regenerate",
              label: t("bulk.regenerate"),
              icon: <RefreshCw size={12} />,
              tooltip: t("wikiList.regenerateSelectedTitle"),
              onClick: () => {
                // regenerate は内部で toast キューに積む fire-and-forget を許容
                for (const id of selectedIds) {
                  void onRegenerateWiki(id);
                }
                setSelectedIds(new Set());
              },
            } satisfies BulkAction] : []),
            ...(onMergeTopics && wikiKind === "topic" && selectedIds.size >= 2 ? [{
              id: "merge",
              label: t("wikiList.mergeTopics"),
              icon: <Merge size={12} />,
              tooltip: t("wikiList.mergeTopicsTitle"),
              onClick: () => setMergeTarget([...selectedIds]),
            } satisfies BulkAction] : []),
          ]}
          more={[
            ...(onClearWorldValidity && wikiKind !== "summary" && wikiKind !== "topic" && wikiKind !== "answer" ? [{
              id: "clear-world",
              label: t("bulk.clearWorld"),
              icon: <Eraser size={12} />,
              tooltip: t("wikiList.clearWorldSelectedTitle"),
              onClick: async () => {
                // ノート側 grounding.validity のみ剥がす（KB は触らない）。保存は savingRef で
                // 直列化されるため、await で順に流して並行 fire による取りこぼしを防ぐ
                for (const id of selectedIds) {
                  await onClearWorldValidity(id);
                }
                setSelectedIds(new Set());
              },
            } satisfies BulkAction] : []),
          ]}
          onDelete={() => void handleDelete([...selectedIds])}
          deleteLabel={t("wikiList.deleteSelected", { count: String(selectedIds.size) })}
        />
      )}

      {/* ツールバー（検索） */}
      <div className={cn("flex items-center gap-2 px-6 py-2 border-b border-border/50", isTopic && "flex-wrap")}>
        {isTopic && (
          <TopicIndexTools
            allSelected={allSelected}
            onToggleSelectAll={toggleSelectAll}
            typeFilterCount={typeFilter.length}
            onOpenTypeFilter={typeFilterOptions.length > 0 ? openTypeFilter : undefined}
            reactionFilterCount={reactionFilter.length}
            onOpenReactionFilter={showReactions ? openReactionFilter : undefined}
            sortKey={sortKey}
            sortDir={sortDir}
            sortKeys={[
              "modifiedAt", "createdAt", "title", "sources",
              ...(showDerived || sortKey === "derived" ? ["derived" as const] : []),
              ...(showOutgoing || sortKey === "outgoing" ? ["outgoing" as const] : []),
              ...(showIncoming || sortKey === "incoming" ? ["incoming" as const] : []),
              ...(showSourceVerdict ? ["sourceVerdict" as const] : []),
              "model",
            ]}
            onSort={handleSort}
          />
        )}
        {(wikiKind === "claim" || wikiKind === "topic") && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sourceCheckNeedsReviewOnly}
              onChange={(e) => setSourceCheckNeedsReviewOnly(e.target.checked)}
              className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
            />
            {t("wikiList.filterSourceCheckNeedsReviewOnly")}
          </label>
        )}
        <div className="flex-1" />
        {hiddenSortLabel && !isTopic && (
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {t("wikiList.sortedBy", { column: hiddenSortLabel, arrow: sortDir === "desc" ? "↓" : "↑" })}
          </span>
        )}
        <div className="relative">
          <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            {...listSearchInputProps}
            placeholder={t(isTopic ? "topicIndex.search" : "wikiList.search")}
            className={cn(
              "pl-7 pr-2.5 py-1 text-xs rounded border border-border bg-background text-foreground placeholder:text-text-tertiary focus:outline-none focus:ring-1 focus:ring-primary/40",
              isTopic ? "w-60 max-w-full" : "w-48",
            )}
          />
        </div>
      </div>

      {/* テーブル */}
      <div ref={(el) => { rowWindow.rootRef.current = el; }} className="flex-1 overflow-auto px-6">
        {wikiMetas.size === 0 && wikiFiles.length > 0 ? (
          <div className="flex items-center justify-center py-16">
            <p className="text-sm text-muted-foreground">{t("wikiList.loading")}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Bot size={24} className="opacity-30" />
            <p className="text-sm text-muted-foreground">
              {searchQuery ? t("wikiList.noMatching") : t("wikiList.noWikisYet", { kind: kindLabel })}
            </p>
          </div>
        ) : isTopic ? (
          <TopicIndexList
            entries={filtered}
            visible={rowWindow.visible}
            selectedIds={selectedIds}
            sharedIds={sharedIds}
            sourceNameOf={sourceNameOf}
            sortKey={sortKey}
            showReactions={showReactions}
            handlers={rowHandlers}
            more={rowWindow.hasMore ? <div ref={rowWindow.sentinelRef} aria-hidden data-testid="wiki-list-more-rows" className="py-3 text-center text-xs text-text-tertiary">…</div> : null}
          />
        ) : (
          <table ref={cols.tableRef} className="w-full text-sm" style={{ minWidth: tableMinWidth(columnPlan, cols.allHidden) }}>
            <thead>
              <tr className="text-left text-xs font-semibold bg-secondary text-secondary-foreground border-b border-border">
                <th className="py-2 px-2 w-[36px]">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
                    data-tooltip={allSelected ? t("wikiList.deselectAll") : t("wikiList.selectAll")}
                    aria-label={allSelected ? t("wikiList.deselectAll") : t("wikiList.selectAll")}
                  />
                </th>
                <th
                  className="py-2 px-3 cursor-pointer hover:text-foreground"
                  style={{
                    minWidth: cols.allHidden ? WIKI_LIST_TITLE_COMPACT_MIN_WIDTH : WIKI_LIST_TITLE_MIN_WIDTH,
                  }}
                  onClick={() => handleSort("title")}
                >
                  {t("wikiList.colTitle")}{sortKey === "title" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                <th className="py-2 px-3 w-[140px]">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      className="hover:text-foreground"
                      onClick={() => handleSort("kind")}
                    >
                      {t("wikiList.colType")}{sortKey === "kind" && (sortDir === "desc" ? " ↓" : " ↑")}
                    </button>
                    {wikiKind !== "summary" && typeFilterOptions.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => openTypeFilter(e.currentTarget)}
                        className={cn(
                          "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                          typeFilter.length > 0
                            ? "text-primary bg-primary/10 hover:bg-primary/15"
                            : "text-text-tertiary hover:text-foreground hover:bg-muted",
                        )}
                        aria-label={t("wikiList.filterType")}
                        data-tooltip={t("wikiList.filterType")}
                      >
                        <Filter size={12} strokeWidth={2.25} />
                      </button>
                    )}
                    {typeFilter.length > 0 && (
                      <span className="text-[10px] tabular-nums text-primary">
                        ({typeFilter.length})
                      </span>
                    )}
                  </div>
                </th>
                <th
                  className={cn(
                    "py-2 pl-3 w-[80px] cursor-pointer hover:text-foreground tabular-nums",
                    hide.has("sources") && "hidden",
                  )}
                  onClick={() => handleSort("sources")}
                  data-tooltip={
                    wikiKind === "atom" ? t("wikiList.colSourcesTooltipAtom")
                    : t("wikiList.colSourcesTooltip")
                  }
                >
                  {t("wikiList.colSources")}{sortKey === "sources" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {showDerived && (
                  <th
                    className="py-2 pl-3 w-[76px] whitespace-nowrap cursor-pointer hover:text-foreground tabular-nums"
                    onClick={() => handleSort("derived")}
                    data-tooltip={t("wikiList.colDerivedTooltip")}
                  >
                    {t("wikiList.colDerived")}{sortKey === "derived" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                {showOutgoing && (
                  <th
                    className={cn(
                      "py-2 pl-3 w-[76px] whitespace-nowrap cursor-pointer hover:text-foreground tabular-nums",
                      hide.has("outgoing") && "hidden",
                    )}
                    onClick={() => handleSort("outgoing")}
                    data-tooltip={t("wikiList.colOutgoingTooltip")}
                  >
                    {t("wikiList.colOutgoing")}{sortKey === "outgoing" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                {showIncoming && (
                  <th
                    className={cn(
                      "py-2 pl-3 w-[76px] whitespace-nowrap cursor-pointer hover:text-foreground tabular-nums",
                      hide.has("incoming") && "hidden",
                    )}
                    onClick={() => handleSort("incoming")}
                    data-tooltip={t("wikiList.colIncomingTooltip")}
                  >
                    {t("wikiList.colIncoming")}{sortKey === "incoming" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                {showWorldVerdict && (
                  <th
                    className={cn(
                      "py-2 pl-3 w-[110px] cursor-pointer hover:text-foreground",
                      hide.has("worldVerdict") && "hidden",
                    )}
                    onClick={() => handleSort("verdict")}
                    data-tooltip={t("wikiList.colWorldVerdictTooltip")}
                  >
                    {t("wikiList.colWorldVerdict")}{sortKey === "verdict" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                {/* 出典照合 verdict — claim/topic のみ意味を持つ（世界照合列とは逆に、topic では出す）。
                    stale（本文変更）は本文を読まないと判定できないため一覧では出さない
                    （仕様 2-c の明示的な決定。SourceCheckBadge 側の stale 表示はバナー/詳細欄だけ）。 */}
                {showSourceVerdict && (
                  <th
                    className="py-2 pl-3 w-[120px] cursor-pointer hover:text-foreground"
                    onClick={() => handleSort("sourceVerdict")}
                    data-tooltip={t("wikiList.colSourceVerdictTooltip")}
                  >
                    {t("wikiList.colSourceVerdict")}
                    {sortKey === "sourceVerdict" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                <th
                  className={cn(
                    "py-2 px-2 w-[122px] cursor-pointer hover:text-foreground",
                    hide.has("model") && "hidden",
                  )}
                  onClick={() => handleSort("model")}
                >
                  {t("wikiList.colModel")}{sortKey === "model" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                <th
                  className={cn(
                    "py-2 pl-3 w-[126px] whitespace-nowrap cursor-pointer hover:text-foreground",
                    hide.has("createdAt") && "hidden",
                  )}
                  onClick={() => handleSort("createdAt")}
                >
                  {t("wikiList.colCreated")}{sortKey === "createdAt" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                <th
                  className="py-2 pl-3 w-[126px] whitespace-nowrap cursor-pointer hover:text-foreground"
                  onClick={() => handleSort("modifiedAt")}
                >
                  {t("wikiList.colModified")}{sortKey === "modifiedAt" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {showReactions && (
                  <th className="py-2 px-2 w-[112px]">
                    <div className="inline-flex items-center gap-1">
                      <span className="whitespace-nowrap">{t("wikiList.colReactions")}</span>
                      <button
                        type="button"
                        onClick={(e) => openReactionFilter(e.currentTarget)}
                        className={cn(
                          "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                          reactionFilter.length > 0
                            ? "text-primary bg-primary/10 hover:bg-primary/15"
                            : "text-text-tertiary hover:text-foreground hover:bg-muted",
                        )}
                        aria-label={t("wikiList.filterReactions")}
                        data-tooltip={t("wikiList.filterReactions")}
                      >
                        <Filter size={12} strokeWidth={2.25} />
                      </button>
                    </div>
                  </th>
                )}
                <th className="py-2 px-2 w-[40px]" />
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, rowWindow.visible).map((entry, index) => (
                <WikiListRow
                  key={entry.id}
                  entry={entry}
                  index={index}
                  selected={selectedIds.has(entry.id)}
                  shared={sharedIds.has(entry.id)}
                  hide={hide}
                  showDerived={showDerived}
                  showOutgoing={showOutgoing}
                  showIncoming={showIncoming}
                  showWorldVerdict={showWorldVerdict}
                  showSourceVerdict={showSourceVerdict}
                  showReactions={showReactions}
                  handlers={rowHandlers}
                />
              ))}
              {rowWindow.hasMore && (
                // 続きを描く目印。スクロール枠の下端に近づくと次の行を足す
                <tr ref={rowWindow.sentinelRef} aria-hidden data-testid="wiki-list-more-rows">
                  <td colSpan={99} className="py-3 text-center text-xs text-text-tertiary">…</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {reactionFilterOpen && showReactions && (
        <FilterPopup
          position={reactionFilterPos}
          onClose={() => setReactionFilterOpen(false)}
          title={t("wikiList.filterReactions")}
          options={reactionFilterOptions}
          selected={reactionFilter}
          onChange={setReactionFilter}
          searchable={false}
          clearLabel={t("nav.clearFilter")}
          emptyText={t("wikiList.filterEmpty")}
          noMatchText={t("wikiList.noMatching")}
          minWidth={180}
        />
      )}

      {typeFilterOpen && wikiKind !== "summary" && (
        <FilterPopup
          position={typeFilterPos}
          onClose={() => setTypeFilterOpen(false)}
          title={t("wikiList.filterType")}
          options={typeFilterOptions}
          selected={typeFilter}
          onChange={setTypeFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          emptyText={t("wikiList.filterEmpty")}
          noMatchText={t("wikiList.noMatching")}
          minWidth={220}
        />
      )}


      {mergeTarget && mergeCandidates.length >= 2 && (
        <MergeTopicsDialog
          candidates={mergeCandidates}
          defaultKeepId={mergeDefaultKeepId}
          onConfirm={handleMergeConfirm}
          onCancel={() => setMergeTarget(null)}
          merging={merging}
        />
      )}
    </div>
  );
}

// 世界モデル照合 verdict のセル（Phase 2 / PR 2A）。
// - verdict あり: 色付き verdict ラベル + Globe アイコン
// - 照合済 / マッチなし: 薄い ◯ + "—"
// - 未照合: 薄い "—"（自動照合がまだ走っていない）
function WorldVerdictCell({
  grounding,
}: {
  grounding?: { verdict?: GroundingValidityVerdict; checkedAt?: string; fromModelKnowledge?: boolean };
}) {
  const t = useT();
  const verdict = grounding?.verdict;
  if (verdict) {
    const palette: Record<GroundingValidityVerdict, { fg: string; bg: string }> = {
      established: { fg: "text-emerald-700 dark:text-emerald-400", bg: "bg-emerald-500/10" },
      supported: { fg: "text-emerald-600 dark:text-emerald-500", bg: "bg-emerald-500/5" },
      weak: { fg: "text-amber-700 dark:text-amber-400", bg: "bg-amber-500/10" },
      contested: { fg: "text-rose-700 dark:text-rose-400", bg: "bg-rose-500/10" },
    };
    const p = ownGet(palette, verdict);
    // 定義に無い verdict（ファイルを直接書いた値など）は出さない
    if (!p) return <span className="text-muted-foreground/40">—</span>;
    return (
      <span
        className="inline-flex flex-col items-start gap-0.5"
        data-tooltip={[
          `${t("wikiBanner.worldVerdictLabel")}: ${t(`wikiBanner.worldVerdict.${verdict}` as any)}`,
          ...(grounding?.fromModelKnowledge ? [t("wikiBanner.worldModelKnowledgeHint")] : []),
        ].join("\n")}
      >
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium ${p.bg} ${p.fg}`}
        >
          <Globe2 size={10} />
          {t(`wikiBanner.worldVerdict.${verdict}` as any)}
        </span>
        {grounding?.fromModelKnowledge && (
          <span className="px-1.5 text-[11px] text-muted-foreground">{t("wikiList.worldModelKnowledge")}</span>
        )}
      </span>
    );
  }
  if (grounding?.checkedAt) {
    return (
      <span
        className="inline-flex items-center gap-1 text-text-tertiary text-[11px]"
        data-tooltip={t("wikiBanner.worldNoMatchHint")}
      >
        <Globe2 size={10} />
        {t("wikiList.colWorldVerdictNoMatch")}
      </span>
    );
  }
  return <span className="text-muted-foreground/40">—</span>;
}


/** 一覧の 1 行の値（WikiListView の wikiEntries の要素） */
export type WikiListEntry = {
  id: string;
  title: string;
  modifiedAt: string;
  createdAt: string;
  kind: WikiKind;
  level: WikiMetaSummary["level"];
  status: WikiMetaSummary["status"];
  model: WikiMetaSummary["model"];
  claimRole: WikiMetaSummary["claimRole"];
  atomType: WikiMetaSummary["atomType"];
  synthesisMode: WikiMetaSummary["synthesisMode"];
  topicType: WikiMetaSummary["topicType"];
  hypothesisStatus: WikiMetaSummary["hypothesisStatus"];
  /** 一覧に出す 1 文（トピックだけ） */
  lead: WikiMetaSummary["lead"];
  /** もとになったノート・素材の id（トピックだけ。重複なし） */
  sourceIds: readonly string[];
  sources: number;
  incoming: number;
  outgoing: number;
  derived: number;
  worldGrounding: WikiMetaSummary["groundingValidity"];
  sourceCheck: WikiMetaSummary["sourceCheckVerdict"];
};

/** 一覧の 1 行が受け取るハンドラ（WikiListView が参照を固定して渡す） */
export type WikiListRowHandlers = {
  onRowMouseDown: (e: ReactMouseEvent, index: number) => void;
  onRowMouseEnter: (index: number) => void;
  onCheckboxMouseDown: (e: ReactMouseEvent, index: number) => void;
  onOpen: (id: string) => void;
  onOpenFull: (id: string) => void;
  onDelete: (id: string) => void;
};

type WikiListRowProps = {
  entry: WikiListEntry;
  index: number;
  selected: boolean;
  shared: boolean;
  hide: ReadonlySet<WikiListHideableColumn>;
  showDerived: boolean;
  showOutgoing: boolean;
  showIncoming: boolean;
  showWorldVerdict: boolean;
  showSourceVerdict: boolean;
  showReactions: boolean;
  handlers: WikiListRowHandlers;
};

/**
 * 一覧の 1 行。memo して、props が変わった行だけを描き直す
 * （親の note-app はページを開く・閉じるなどで何度も描き直されるため）
 */
const WikiListRow = memo(function WikiListRow({
  entry,
  index,
  selected,
  shared,
  hide,
  showDerived,
  showOutgoing,
  showIncoming,
  showWorldVerdict,
  showSourceVerdict,
  showReactions,
  handlers,
}: WikiListRowProps) {
  const t = useT();
  return (
      <tr
        key={entry.id}
        className={`border-b border-border/50 hover:bg-muted/50 transition-colors cursor-pointer group ${
          selected ? "bg-primary/5" : ""
        }`}
        onMouseDown={(e) => handlers.onRowMouseDown(e, index)}
        onMouseEnter={() => handlers.onRowMouseEnter(index)}
        onClick={() => handlers.onOpen(entry.id)}
        onDoubleClick={() => handlers.onOpenFull(entry.id)}
      >
        <td
          className="py-2 px-2 cursor-pointer"
          data-tooltip={t("wikiList.dragToRangeSelect")}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => handlers.onCheckboxMouseDown(e, index)}
        >
          <input
            type="checkbox"
            checked={selected}
            readOnly
            tabIndex={-1}
            className="w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none"
          />
        </td>
        <td className="py-2 px-3">
          <span className="inline-flex items-center gap-2">
            <Bot size={14} className="text-primary shrink-0" />
            <span className="text-foreground hover:text-primary transition-colors">
              {entry.title}
            </span>
            {shared && (
              // 開いたページの「共有済み」と同じ印と色（ノートの一覧と揃える）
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
          </span>
        </td>
        <td className="py-2 px-3 text-xs">
          <TypeBadge
            kind={entry.kind}
            claimRole={entry.claimRole}
            atomType={entry.atomType}
            synthesisMode={entry.synthesisMode}
            topicType={entry.topicType}
          />
        </td>
        <td className={cn("py-2 pl-3 text-xs text-muted-foreground tabular-nums", hide.has("sources") && "hidden")}>
          {entry.sources > 0 ? entry.sources : <span className="text-muted-foreground/40">—</span>}
        </td>
        {showDerived && (
          <td className="py-2 pl-3 text-xs text-muted-foreground tabular-nums">
            {entry.derived > 0 ? entry.derived : <span className="text-muted-foreground/40">—</span>}
          </td>
        )}
        {showOutgoing && (
          <td className={cn("py-2 pl-1.5 text-xs text-muted-foreground tabular-nums", hide.has("outgoing") && "hidden")}>
            {entry.outgoing > 0
              ? <LinkCountBadge direction="outgoing" count={entry.outgoing} />
              : <span className="pl-1.5 text-muted-foreground/40">—</span>}
          </td>
        )}
        {showIncoming && (
          <td className={cn("py-2 pl-1.5 text-xs text-muted-foreground tabular-nums", hide.has("incoming") && "hidden")}>
            {entry.incoming > 0
              ? <LinkCountBadge direction="incoming" count={entry.incoming} />
              : <span className="pl-1.5 text-muted-foreground/40">—</span>}
          </td>
        )}
        {showWorldVerdict && (
          <td className={cn("py-2 pl-3 text-xs", hide.has("worldVerdict") && "hidden")}>
            <WorldVerdictCell grounding={entry.worldGrounding} />
          </td>
        )}
        {showSourceVerdict && (
          <td className="py-2 pl-3 text-xs">
            <SourceVerdictCell sourceCheck={entry.sourceCheck} />
          </td>
        )}
        <td
          className={cn(
            "py-2 px-2 text-xs text-muted-foreground truncate",
            hide.has("model") && "hidden",
          )}
          title={entry.model ?? ""}
        >
          {entry.model ? (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block text-xs font-medium rounded px-1 py-0.5 bg-muted"><Bot size={12} aria-hidden /></span>
              <span className="truncate">{entry.model}</span>
            </span>
          ) : (
            <span className="text-muted-foreground/40">—</span>
          )}
        </td>
        <td
          className={cn(
            "py-2 pl-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap",
            hide.has("createdAt") && "hidden",
          )}
        >
          {formatDateTime(entry.createdAt)}
        </td>
        <td className="py-2 pl-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
          {formatDateTime(entry.modifiedAt)}
        </td>
        {showReactions && (
          <td className="py-1 px-2" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
            <WikiRowReactions noteId={entry.id} />
          </td>
        )}
        <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => handlers.onDelete(entry.id)}
            className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all p-1"
            data-tooltip={t("wikiList.deleteRowTitle")}
            aria-label={t("wikiList.deleteRowTitle")}
          >
            <Trash2 size={14} />
          </button>
        </td>
      </tr>
  );
});
