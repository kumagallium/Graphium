// ノート一覧ビュー（メインエディタ領域に表示）
// 全ノートをテーブル形式で表示し、ソート・フィルタ・検索・削除に対応

import { folderKey } from "../../lib/folder-path";
import { useGoneSharedIds } from "../sharing/shared-library-store";
import { labelInk } from "../../lib/label-ink";
import type { DropdownPosition } from "@/ui/dropdown";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
// 一覧は数だけ使う。画面の部品（エディタ一式）は読み込まない
import { MAX_COMPARE_NOTES } from "../compare/compare-notes";
import { BookOpen, Filter, Archive, Image as ImageIcon, FileText, Share2, Plus, FolderInput, Import, Download, Folder, Bot, Table2, Sparkles, Trash2 } from "lucide-react";
import { BulkActionBar, type BulkAction } from "@/ui/bulk-action-bar";
import { FilterPopup, type FilterOption } from "@/ui/filter-popup";
import {
  IndexFileNoteListSource,
  type NoteListEntry,
} from "./note-list-source";
import type { GraphiumIndex } from "./index-file";
import { NOTE_LIST_SORT_KEYS, NoteListToolbar, type SortKey, type SortDirection } from "./NoteListToolbar";
import { IntakeReceptacle, type IntakeFile, type IntakeSelectionExtra, type IntakeSource } from "../intake";
import { useLocale, useT, getDisplayLabelName } from "../../i18n";
import { useTrustBulkAction } from "../source-trust/use-trust-bulk-action";
import { NoteTrustMark } from "../source-trust/ItemTrustMark";
import { listCollationLocale } from "../../lib/locale-format";
import { Breadcrumb } from "../../components/Breadcrumb";
import { ListBackTitle } from "../../components/ListBackTitle";
import { bestHitsBySource, phraseHitsBySource, useLexicalStatus } from "../lexical-search";
import { keepListed, useRangeSelect } from "../../hooks/use-range-select";
import { useListPeekKeys } from "../../hooks/use-list-peek-keys";
import { useResponsiveColumns } from "../../hooks/use-responsive-columns";
import { useIsDesktop } from "../../hooks/use-media-query";
import { LinkCountBadge } from "./LinkCountBadge";
import {
  NOTE_LIST_TITLE_COMPACT_MIN_WIDTH,
  NOTE_LIST_TITLE_MIN_WIDTH,
  buildNoteListColumnPlan,
  type NoteListHideableColumn,
} from "./note-list-columns";
import { formatDate, formatDateTime } from "../../lib/format-datetime";
import { sourceDateSortKey } from "../../lib/source-date";
import { cn } from "../../lib/utils";
import { ContextBadge } from "../note-context/ContextBadge";
import { ContextTagPicker } from "../note-context/ContextTagPicker";
import { UNFILED_PATH, splitFolderPath } from "../note-context/folder-tree-model";
import { FOLDER_DRAG_MIME } from "../note-context/folder-drop";
import { useTouchFolderDrag } from "../note-context/touch-folder-drag";
import { useFolderDefinitions } from "../note-context/folder-store";
import { REMOVAL_DELAY_MS } from "../mobile-capture/inbox/delayed-removal";
import { PlanNoteMark } from "../../components/plan-note-mark";
import { sanitizeAltText, sanitizeOcrText } from "../../lib/ocr-text";
import {
  aggregateNoteContexts,
  folderSuggestions,
  addNoteContext,
  removeNoteContext,
  replaceNoteContext,
  noteContextHue,
} from "../note-context/context-tags";
import { ownTable } from "../../lib/own-table";

// ラベル色マッピング（design.md PROV-DM ラベル色準拠）
// ノート内の SideMenu バッジと同じゴーストスタイル: 薄い背景 + ラベル色テキスト + 薄いボーダー
const LABEL_HEX: Record<string, string> = ownTable({
  procedure: "#5b8fb9",
  material: "#4B7A52",
  tool: "#c08b3e",
  attribute: "#c08b3e",
  // Output Entity は v3→v4 で "result" から改名。新キーが無いと色を失う
  output: "#c26356",
  result: "#c26356",
});

/**
 * ラベル列に出す札を 1 つ選ぶ。並ぶ組はどのノートもほぼ同じなので、ステップの有無が分かればよい。
 * 絞り込み中は、選んだラベルを出す（なぜ残っているかが分かるように）
 */
function pickShownLabel(labels: readonly string[], filter: readonly string[]): string | undefined {
  return labels.find((l) => filter.includes(l)) ?? labels.find((l) => l === "procedure") ?? labels[0];
}

function LabelBadge({ label }: { label: string }) {
  const color = LABEL_HEX[label] ?? "#8fa394";
  return (
    <span
      className="inline-block text-xs font-semibold rounded-full whitespace-nowrap"
      style={{
        padding: "0px 6px",
        backgroundColor: color + "18",
        color: labelInk(color),
        border: `1px solid ${color}38`,
        lineHeight: 1.6,
      }}
    >
      {getDisplayLabelName(label)}
    </span>
  );
}

/** ラベル列の中身。札 1 つと「+N」で 1 行に収め、「+N」に乗せると残りの名前が、押すと全部の札が出る（もう一度押すと畳む） */
function LabelCell({ labels, filter }: { labels: readonly string[]; filter: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const shown = pickShownLabel(labels, filter);
  if (shown === undefined) return null;
  const rest = labels.filter((l) => l !== shown);
  const restNames = rest.map((l) => getDisplayLabelName(l)).join(" · ");
  return (
    <div className={cn("flex items-center gap-1", open && "flex-wrap")}>
      <LabelBadge label={shown} />
      {open && rest.map((l) => <LabelBadge key={l} label={l} />)}
      {rest.length > 0 && (
        <button
          type="button"
          className="px-1 text-[11px] text-muted-foreground hover:text-foreground"
          onClick={(e) => {
            // 行を押したときの「ノートを開く」に渡さない
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-label={restNames}
          data-tooltip={open ? undefined : restNames}
        >
          {open ? "−" : `+${rest.length}`}
        </button>
      )}
    </div>
  );
}

// FilterPopup の左側に置く小さな色チップ
function LabelDot({ color }: { color: string }) {
  return (
    <span
      className="block w-2.5 h-2.5 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}


export function NoteListView({
  noteIndex,
  onOpenNote,
  onOpenNoteFull,
  activeNoteId = null,
  onStepNote,
  onBack,
  onDeleteNotes,
  onArchiveNotes,
  onNoteArchived,
  onUnarchiveNote,
  onExportNotes,
  onGenerateTitles,
  onOpenWikiPeek,
  onIngestNotes,
  onSetNoteContexts,
  onShareSelected,
  onCompareNotes,
  renderFolderShare,
  contextFilter: controlledContextFilter,
  onContextFilterChange,
  selectedFolder,
  childFolders,
  onSelectFolder,
  onClearFolder,
  onNewNoteInFolder,
  onDragNotesToFolder,
  onDraggingNotesChange,
  onOpenIntake,
  onIntakeFiles,
}: {
  noteIndex: GraphiumIndex | null;
  /** クリック時のコールバック（サイドピーク表示用） */
  /** query は一覧の検索欄の語（開いた先でその場所へ移るのに使う） */
  onOpenNote: (noteId: string, query?: string) => void;
  /** ダブルクリック or フルで開くコールバック（Enter でも呼ぶ） */
  onOpenNoteFull?: (noteId: string, query?: string) => void;
  /** 今サイドピークで開いているノート。その行に印を付け、↑↓ の起点にする */
  activeNoteId?: string | null;
  /**
   * ↑↓ で送った先をピークで開く。行クリック（onOpenNote）と分けてあるのは、
   * 送った分まで履歴に積むと「戻る」を件数ぶん押すことになるため。無ければ onOpenNote
   */
  onStepNote?: (noteId: string, query?: string) => void;
  onBack: () => void;
  /** ゴミ箱に移す。参照の警告でやめたときは false を返す（選択を残す） */
  onDeleteNotes?: (noteIds: string[]) => Promise<unknown>;
  /** 選択ノートをアーカイブ（削除ではなく退避。参照・引用は保持） */
  onArchiveNotes?: (noteIds: string[]) => Promise<void>;
  /** 行のボタンで 1 件だけアーカイブした。「元に戻す」を出すのに使う */
  onNoteArchived?: (noteId: string) => void;
  /**
   * 行のボタンでのアーカイブを戻す。渡すと、行がその場で「アーカイブしました　元に戻す」に
   * 数秒置き換わる（右下の知らせは出さない）
   */
  onUnarchiveNote?: (noteId: string) => Promise<unknown>;
  /**
   * 選んだノートの書き出しを始める（中身を選ぶ画面を開く。Markdown・来歴・素材を 1 つの ZIP に）。
   * 書き出してもノートは変わらないので、選択は残す（書き出してからアーカイブする、のように続けられる）
   */
  onExportNotes?: (noteIds: string[]) => void;
  /** 選んだノートに AI でタイトルを付ける（確かめる画面を開く）。AI を使わないときは渡さない */
  onGenerateTitles?: (noteIds: string[]) => void;
  /** Knowledge アイコン押下で対応 wiki エントリをサイドピークで開くコールバック */
  onOpenWikiPeek?: (wikiNoteId: string) => void;
  /** 選択中ノートを Knowledge 化（既存トーストキューに登録） */
  onIngestNotes?: (noteIds: string[]) => Promise<void>;
  /**
   * ノートの文脈ラベル（noteContexts）を更新して保存する。
   * 一覧の行内付与・一括付与から呼ぶ。渡されなければ文脈列は読み取り専用になる。
   */
  onSetNoteContexts?: (noteId: string, contexts: string[]) => Promise<void> | void;
  /**
   * 文脈フィルタの外部制御（サイドバーのフォルダ選択と連動させる用）。
   * 渡されたら内部 state ではなくこちらを使い、列ヘッダのフィルタ操作は
   * onContextFilterChange 経由で通知する。UNFILED_PATH は「文脈なし」を意味する。
   */
  contextFilter?: string[];
  onContextFilterChange?: (next: string[]) => void;
  /**
   * 開いているフォルダの path（未分類は UNFILED_PATH、非選択は null）。
   * パンくずと「このフォルダに新規ノート」に使う。
   */
  selectedFolder?: string | null;
  /**
   * 開いているフォルダの直下の子フォルダ。親の一覧に子の中身は混ぜない（エクスプローラーと同じ）。
   * 子フォルダは左のナビに並ぶので、一覧には行として出さない（同じものが 2 か所に出て場所も取るため）。
   * 直下にノートが無く子フォルダだけのとき、「一致するノートがありません」の代わりに左のナビへ案内する。
   */
  childFolders?: readonly { name: string; path: string; totalCount: number }[];
  /** パンくずの親フォルダをクリックしたとき（そのフォルダを開く） */
  onSelectFolder?: (path: string) => void;
  /** パンくずの「すべてのノート」をクリックしたとき（フォルダ絞り込みを解除） */
  onClearFolder?: () => void;
  /**
   * 開いているフォルダの中に新規ノートを作る。渡されたときだけボタンを出す。
   * 作成側で選択中フォルダを自動で付与する。
   */
  onNewNoteInFolder?: (folderPath: string) => void;
  /**
   * ノートをサイドバーのフォルダへドラッグできるようにする（渡されたときだけ有効）。
   * 実際のドロップ処理はサイドバー側なので、ここはドラッグの開始だけを担う。
   */
  onDragNotesToFolder?: boolean;
  /** ドラッグ中の件数を外へ伝える（サイドバーのドロップ先ハイライト用。0 で解除） */
  onDraggingNotesChange?: (count: number) => void;
  /**
   * 一括チーム共有（任意）— 提供時のみアクションバーに表示。
   * 選択 id を渡すだけで、実行と進捗表示は呼び出し側（BulkShareModal）が担う。
   * デスクトップ + shared root + identity が揃っている場合にのみ渡される。
   */
  onShareSelected?: (noteIds: string[]) => void;
  /** 選んだノートを並べて比べる画面を開く */
  onCompareNotes?: (noteIds: string[]) => void;
  /** 開いているフォルダの「共有」ボタン（共有先を設定しているときだけ渡される）。見出しの右側に置く */
  renderFolderShare?: (folderPath: string) => ReactNode;
  /** 投入口（既存資料の一括持ち込み）を開く。ヘッダのアイコンボタンは渡されたときだけ表示。 */
  onOpenIntake?: () => void;
  /**
   * 投入口の受け皿から直接渡されたファイル群を取り込む（一覧が空のときの受け皿用）。
   * 渡されたときだけ、空状態を受け皿に差し替える。
   */
  onIntakeFiles?: (files: IntakeFile[], source: IntakeSource, extra?: IntakeSelectionExtra) => void;
}) {
  const [entries, setEntries] = useState<NoteListEntry[]>([]);
  const [loading, setLoading] = useState(true);
  // 共有をやめて写しがどこにも無いノートには印を付けない（ノート右上の共有ボタンと同じ判定）
  const sharedEntryIds = useMemo(() => entries.flatMap((e) => (e.sharedId ? [e.sharedId] : [])), [entries]);
  const goneSharedIds = useGoneSharedIds(sharedEntryIds);
  // ドラッグ中の件数はサイドバー側のドロップ先ハイライトに使うので、そのまま外へ渡す
  const setDraggingNoteCount = useCallback(
    (count: number) => onDraggingNotesChange?.(count),
    [onDraggingNotesChange],
  );
  // 行のボタンでアーカイブした直後の行。索引からはもう消えているので、押した時点の
  // 写しを元の場所に差し戻して「アーカイブしました　元に戻す」を出す
  type ArchivedRow = {
    entry: NoteListEntry;
    /** 押した時点で前にあったノート（差し戻す場所） */
    before: string[];
    /** 押した時点の検索語。アーカイブすると本文の索引から落ちても行が消えないように */
    query: string;
    /** アーカイブの保存。戻すのはこれが済んでから */
    saved: Promise<unknown>;
    /** 元に戻した（行は通常の表示。索引に戻ったら写しを捨てる） */
    undone: boolean;
    restored: boolean;
  };
  const [archivedRows, setArchivedRows] = useState<ReadonlyMap<string, ArchivedRow>>(new Map());
  const archiveTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const dropArchivedRow = useCallback((noteId: string) => {
    clearTimeout(archiveTimersRef.current.get(noteId));
    archiveTimersRef.current.delete(noteId);
    setArchivedRows((prev) => {
      if (!prev.has(noteId)) return prev;
      const next = new Map(prev);
      next.delete(noteId);
      return next;
    });
  }, []);
  // 画面を離れたら待つのをやめる（アーカイブは押した時点で保存済み）
  useEffect(() => {
    const timers = archiveTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  // 一覧に出すもの。アーカイブ直後の行は、写しを元の場所に差し込む
  const listEntries = useMemo(() => {
    if (archivedRows.size === 0) return entries;
    const result = entries.filter((e) => !archivedRows.has(e.noteId));
    for (const [noteId, row] of archivedRows) {
      const current = row.undone ? entries.find((e) => e.noteId === noteId) : undefined;
      let at = 0;
      for (let i = row.before.length - 1; i >= 0; i--) {
        const found = result.findIndex((e) => e.noteId === row.before[i]);
        if (found >= 0) {
          at = found + 1;
          break;
        }
      }
      result.splice(at, 0, current ?? row.entry);
    }
    return result;
  }, [entries, archivedRows]);
  // 戻したノートが索引に戻ってきたら写しは要らない
  useEffect(() => {
    for (const [noteId, row] of archivedRows) {
      if (row.restored && entries.some((e) => e.noteId === noteId)) dropArchivedRow(noteId);
    }
  }, [entries, archivedRows, dropArchivedRow]);
  /** 「アーカイブしました　元に戻す」の行か */
  const isArchivedRow = useCallback(
    (noteId: string) => archivedRows.get(noteId)?.undone === false,
    [archivedRows],
  );

  // 既定は作成日の新しい順（ツールバーで並べ替え可能）
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [authorFilter, setAuthorFilter] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  // 列ヘッダから開く filter popup の表示状態と位置
  const [labelFilterOpen, setLabelFilterOpen] = useState(false);
  const [labelFilterPos, setLabelFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const labelFilterBtnRef = useRef<HTMLButtonElement>(null);
  const [authorFilterOpen, setAuthorFilterOpen] = useState(false);
  const [authorFilterPos, setAuthorFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const authorFilterBtnRef = useRef<HTMLButtonElement>(null);
  // 文脈フィルタ（列ヘッダから絞り込み）。外部制御（サイドバーのフォルダ選択）が
  // 渡されたらそちらを正とし、列ヘッダの操作は通知だけする（制御/非制御ハイブリッド）
  const [internalContextFilter, setInternalContextFilter] = useState<string[]>([]);
  const contextFilter = controlledContextFilter ?? internalContextFilter;
  const setContextFilter = useCallback(
    (next: string[]) => {
      onContextFilterChange?.(next);
      if (controlledContextFilter === undefined) setInternalContextFilter(next);
    },
    [onContextFilterChange, controlledContextFilter],
  );
  const [contextFilterOpen, setContextFilterOpen] = useState(false);
  const [contextFilterPos, setContextFilterPos] = useState<DropdownPosition>({ top: 0, left: 0 });
  const contextFilterBtnRef = useRef<HTMLButtonElement>(null);
  // 文脈付与ピッカー（行内=single / 一括バー=bulk）。ids は付与対象ノート ID 群。
  const [contextPicker, setContextPicker] = useState<
    { ids: string[]; mode: "single" | "bulk"; pos: DropdownPosition } | null
  >(null);
  // 一括付与でこのセッション中に足した文脈（ピッカーのチェック表示用フィードバック）
  const [bulkApplied, setBulkApplied] = useState<string[]>([]);
  // 選択状態
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // 複数選択のバーの「AI の扱い…」（選んだノートに「信頼できる／参照しない」をまとめて付ける）
  const selectedIdList = useMemo(() => [...selectedIds], [selectedIds]);
  const trustBulk = useTrustBulkAction(selectedIdList, "notes");
  // 削除確認ダイアログ
  const deletingRef = useRef(false);
  const t = useT();
  const collation = listCollationLocale(useLocale().locale);

  // インデックスからノート一覧を構築
  useEffect(() => {
    if (!noteIndex) {
      setLoading(true);
      return;
    }
    let cancelled = false;
    // 「読み込み中」は索引がまだ無いとき（上の分岐と初期値）だけ出す。索引の更新
    // （ピークでの保存など）のたびに出すと表が作り直されてスクロールが先頭に戻り、
    // ↑↓ で送っていた行を見失う。更新中は古い一覧を出したまま差し替える
    (async () => {
      const source = new IndexFileNoteListSource(noteIndex);
      const result = await source.loadNoteList();
      if (!cancelled) {
        setEntries(result);
        // 一覧から無くなったノート（ゴミ箱へ送った・索引から消えた）は選択からも外す。検索や
        // 絞り込みで隠れているだけのものは残す（条件を変えながら選び足せるように）
        setSelectedIds((prev) => keepListed(prev, result.map((e) => e.noteId)));
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [noteIndex]);

  // ソート切り替え
  // 更新関数の中で別の setState を呼ばない。StrictMode（dev）は更新関数を 2 回呼ぶので、
  // 中で向きを反転すると 2 回反転して元に戻る（同じ見出しを 2 回押しても向きが変わらない）
  const handleSort = useCallback((key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      return;
    }
    // 新しいキーの場合はデフォルト方向
    setSortKey(key);
    setSortDir(key === "title" ? "asc" : "desc");
  }, [sortKey]);

  // 本文（語彙インデックス）のヒット — noteId → 最良チャンク。索引が未ロードなら空。
  // 索引が育つ / 作り直されると status が変わるので、それも依存に入れて取り直す
  const lexicalStatus = useLexicalStatus();
  const lexicalRevision = `${lexicalStatus.generation}:${lexicalStatus.documents}:${lexicalStatus.state}`;
  const bodyHits = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return new Map<string, { snippet: { text: string } }>();
    // 語のどれか 1 つで当たる広い探し方は点数順の 200 件まで。それだけだと、よく出る語では
    // 「入れた言葉がそのまま入っている」ノートまで黙って漏れるので、そちらは全部足す。
    // ナレッジはこの一覧に出ないので探さない（枠だけを使う）
    const hits = bestHitsBySource(q, ["note"], { limit: 200 });
    for (const [id, hit] of phraseHitsBySource(q, ["note"], { limit: Infinity })) hits.set(id, hit);
    return hits;
    // lexicalRevision は索引の変化を拾うための依存
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, lexicalRevision]);

  // フィルタ + ソート適用
  const filtered = useMemo(() => {
    let result = listEntries;

    // テキスト検索（タイトル + OCR 画像テキスト + 本文（語彙インデックス））
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          (sanitizeOcrText(e.ocrText)?.toLowerCase().includes(q) ?? false) ||
          // 別の読み（検索用だけ。表示はしない）
          (sanitizeAltText(e.ocrAltText)?.toLowerCase().includes(q) ?? false) ||
          // 画像・チャートの注釈の文字（検索用だけ。表示はしない）
          (sanitizeOcrText(e.annotationText)?.toLowerCase().includes(q) ?? false) ||
          bodyHits.has(e.noteId) ||
          archivedRows.get(e.noteId)?.query === searchQuery
      );
    }

    // ラベルフィルタ（AND） — 列ヘッダから絞り込み
    if (labelFilter.length > 0) {
      result = result.filter((e) =>
        labelFilter.every((label) => e.labels.includes(label))
      );
    }

    // 著者フィルタ（OR） — 列ヘッダから絞り込み
    if (authorFilter.length > 0) {
      const set = new Set(authorFilter);
      result = result.filter((e) => set.has(e.author ?? ""));
    }

    // 文脈フィルタ（OR） — 列ヘッダから絞り込み。小文字比較で名寄せする。
    // UNFILED_PATH は「文脈なしのノート」を意味する特殊値（サイドバーの未分類フォルダから来る）。
    if (contextFilter.length > 0) {
      const hasUnfiled = contextFilter.includes(UNFILED_PATH);
      const set = new Set(
        contextFilter.filter((c) => c !== UNFILED_PATH).map(folderKey),
      );
      result = result.filter(
        (e) =>
          (hasUnfiled && e.noteContexts.length === 0) ||
          e.noteContexts.some((c) => set.has(folderKey(c))),
      );
    }

    // ソート
    const sorted = [...result].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "outgoingLinkCount":
          cmp = a.outgoingLinkCount - b.outgoingLinkCount;
          break;
        case "incomingLinkCount":
          cmp = a.incomingLinkCount - b.incomingLinkCount;
          break;
        case "modifiedAt":
          cmp = new Date(a.modifiedAt).getTime() - new Date(b.modifiedAt).getTime();
          break;
        case "createdAt":
          cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        case "sourceDate":
          // 資料の日付（無ければ作成日で補う）。どちらも YYYY-MM-DD で始まる文字列なので、
          // 文字列のまま比べると時系列の順になる（年だけの資料はその年の頭に並ぶ）
          cmp = sourceDateSortKey(a).localeCompare(sourceDateSortKey(b));
          break;
        case "title":
          cmp = a.title.localeCompare(b.title, collation);
          break;
        case "labels":
          // 先頭ラベルで比較（ラベル無しは最後）
          cmp = (a.labels[0] ?? "￿").localeCompare(b.labels[0] ?? "￿", collation);
          break;
        case "noteContexts":
          // 先頭文脈で比較（文脈無しは最後）
          cmp = (a.noteContexts[0] ?? "￿").localeCompare(b.noteContexts[0] ?? "￿", collation);
          break;
        case "knowledgeCount":
          cmp = a.knowledgeCount - b.knowledgeCount;
          break;
        case "author":
          cmp = (a.author ?? "￿").localeCompare(b.author ?? "￿", collation);
          break;
      }
      return sortDir === "desc" ? -cmp : cmp;
    });

    return sorted;
  }, [listEntries, archivedRows, searchQuery, bodyHits, labelFilter, authorFilter, contextFilter, sortKey, sortDir, collation]);

  // 列ヘッダ filter の選択肢を entries から動的に集計
  const labelFilterOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      for (const label of e.labels) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([value, count]) => ({
        value,
        label: getDisplayLabelName(value),
        count,
        icon: <LabelDot color={LABEL_HEX[value] ?? "#8fa394"} />,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, collation));
  }, [entries, collation]);

  const authorFilterOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      const a = e.author ?? "";
      if (!a) continue;
      counts.set(a, (counts.get(a) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([value, count]) => ({ value, label: value, count }))
      .sort((a, b) => a.label.localeCompare(b.label, collation));
  }, [entries, collation]);

  // 直下にノートが無く子フォルダだけのフォルダか（検索中は対象外 — 検索の結果はノートの集合）
  const onlyChildFolders = (childFolders?.length ?? 0) > 0 && !searchQuery.trim();

  // パンくずのフォルダ部分。"親/子" は 2 段に割り、親はクリックで開き直せる。
  // 未分類は階層を持たないので 1 段だけ。
  const folderTrail = useMemo<{ label: string; onClick?: () => void }[]>(() => {
    if (!selectedFolder) return [];
    if (selectedFolder === UNFILED_PATH) return [{ label: t("nav.unfiled") }];
    const { parent, leaf } = splitFolderPath(selectedFolder);
    if (!parent) return [{ label: leaf }];
    return [
      { label: parent, onClick: onSelectFolder ? () => onSelectFolder(parent) : undefined },
      { label: leaf },
    ];
  }, [selectedFolder, onSelectFolder, t]);

  // 文脈ラベルの集計（サジェスト候補 + 列ヘッダフィルタの選択肢の共通ソース）
  const contextAggregate = useMemo(() => aggregateNoteContexts(entries), [entries]);
  // 付けるときの候補には、中身がまだ無いフォルダも出す（列の絞り込みには出さない）
  const folderDefinitions = useFolderDefinitions();
  const contextFilterOptions = useMemo<FilterOption[]>(
    () =>
      contextAggregate.map(({ value, count }) => ({
        value,
        label: value,
        count,
        icon: <LabelDot color={`hsl(${noteContextHue(value)} 45% 45%)`} />,
      })),
    [contextAggregate],
  );

  // 表を包む枠が狭いとき、優先度の低い列（作者 → 作成日 → フォルダ → ラベル → 本アイコン）から隠す。
  // 絞り込みが掛かっている列は隠さない（絞り込みの操作は列ヘッダにしか無く、隠すと
  // 「なぜ少ないのか」が見えなくなる）。ただしフォルダはサイドバーで開いたフォルダなら
  // パンくずに出ているので隠してよい。並べ替えも同じで、ツールバーに無い基準（作者・ラベル・
  // フォルダ・本アイコン）は列ヘッダからしか選べないので、その列で並べているうちは隠さない。
  // 作成日はツールバーの並べ替えに出るので、既定の並びでも隠してよい。
  // 作成日・資料の日付は、列が隠れても並べ替えに使っている方だけ題の右に小さく残す（inlineDateFor）。
  const pinnedColumns = useMemo(() => {
    const pinned = new Set<NoteListHideableColumn>();
    if (authorFilter.length > 0) pinned.add("author");
    if (labelFilter.length > 0) pinned.add("labels");
    if (contextFilter.length > 0 && !selectedFolder) pinned.add("folder");
    if (sortKey === "author") pinned.add("author");
    if (sortKey === "labels") pinned.add("labels");
    if (sortKey === "noteContexts") pinned.add("folder");
    if (sortKey === "knowledgeCount") pinned.add("knowledge");
    return pinned;
  }, [authorFilter, labelFilter, contextFilter, selectedFolder, sortKey]);
  const hasLabelColumn = labelFilterOptions.length > 0;
  // 資料の日付の列も、どのノートにも付いていないときは列ごと出さない（資料の日付を使わない人の表を広げない）
  const hasSourceDateColumn = listEntries.some((e) => !!e.sourceDate);
  // 参照先・被参照も、どのノートにも値が無いときは列ごと出さない（ナレッジ一覧と同じ規則）。
  // 絞り込む前の全件で決め、読み込み前（0 件）は出しておく（読み込み後に表が動くのを避ける）
  // スマホ幅では列をやめ、1 件を「題」と「並べ替えに使っている値・フォルダ」の 2 行で見せる
  // （並べ替えはツールバー、操作はチェックして上の一括の行から）。
  // 列の見出しからしか外せない絞り込み・並べ替えが残っている間（画面を回したときなど）は、
  // 外せなくならないように表のまま出し、題と更新日が切れないよう参照の列と行の操作ボタンだけ省く
  const isDesktop = useIsDesktop();
  const twoLineRows = !isDesktop && pinnedColumns.size === 0;
  const showOutgoing =
    (listEntries.length === 0 || listEntries.some((e) => e.outgoingLinkCount > 0)) &&
    (isDesktop || sortKey === "outgoingLinkCount");
  const showIncoming =
    (listEntries.length === 0 || listEntries.some((e) => e.incomingLinkCount > 0)) &&
    (isDesktop || sortKey === "incomingLinkCount");
  // チェック列が無いときは一括の操作も使えないので、行のボタンは残す
  const showRowActions = !!(onDeleteNotes || onArchiveNotes) && (isDesktop || !onDeleteNotes);
  const columnPlan = buildNoteListColumnPlan({
    hasOutgoing: showOutgoing,
    hasIncoming: showIncoming,
    hasCheckbox: !!onDeleteNotes,
    hasActions: showRowActions,
    hasLabels: hasLabelColumn,
    hasSourceDate: hasSourceDateColumn,
    pinned: pinnedColumns,
    sortedLinkColumn:
      sortKey === "outgoingLinkCount" ? "outgoing" : sortKey === "incomingLinkCount" ? "incoming" : undefined,
  });
  const cols = useResponsiveColumns(columnPlan);
  const hide = cols.hidden;
  // 狭くて日付の列が隠れたとき、並べ替えに使っている日付だけを題の右に小さく出す。
  // 列があれば列で見えるので出さない。資料の日付順は「資料の日付が無ければ作成日」で並ぶので、
  // 資料の日付が無いノートは作成日を出す（並びの理由が見えるように）
  const inlineDateFor = (entry: { sourceDate?: string; createdAt: string }): string | null => {
    if (sortKey === "sourceDate" && (!hasSourceDateColumn || hide.has("sourceDate"))) {
      return entry.sourceDate
        ? `${t("sourceDate.short")} ${entry.sourceDate}`
        : `${t("sourceDate.created")} ${formatDate(entry.createdAt)}`;
    }
    if (sortKey === "createdAt" && hide.has("createdAt")) {
      return `${t("sourceDate.created")} ${formatDate(entry.createdAt)}`;
    }
    return null;
  };

  // スマホ幅の 2 行目。並べ替えに使っている値（題の順なら更新日）と、フォルダ
  const secondLineFor = (entry: (typeof entries)[number]): string => {
    const value =
      sortKey === "outgoingLinkCount"
        ? `${t("nav.outgoing")} ${entry.outgoingLinkCount}`
        : sortKey === "incomingLinkCount"
          ? `${t("nav.incoming")} ${entry.incomingLinkCount}`
          : sortKey === "sourceDate" && entry.sourceDate
            ? `${t("sourceDate.short")} ${entry.sourceDate}`
            : sortKey === "sourceDate" || sortKey === "createdAt"
              ? `${t("sourceDate.created")} ${formatDate(entry.createdAt)}`
              : `${t("sourceDate.modified")} ${formatDateTime(entry.modifiedAt)}`;
    // 開いているフォルダの名前は、どの行にも同じ文字が並ぶだけなので出さない
    return [value, ...entry.noteContexts.filter((c) => !selectedFolder || folderKey(c) !== folderKey(selectedFolder))].join(" · ");
  };

  // 文脈ラベルの更新（楽観的にローカル entries を先に書き換え、保存を後追いさせる）
  const applyLocalContexts = useCallback((noteId: string, contexts: string[]) => {
    setEntries((prev) =>
      prev.map((e) => (e.noteId === noteId ? { ...e, noteContexts: contexts } : e)),
    );
  }, []);

  const setNoteContexts = useCallback(
    (noteId: string, contexts: string[]) => {
      applyLocalContexts(noteId, contexts);
      void onSetNoteContexts?.(noteId, contexts);
    },
    [applyLocalContexts, onSetNoteContexts],
  );

  // ドラッグ範囲選択（チェックボックス列）
  // 検索語がタイトルではなく画像内テキスト（OCR）にヒットした行。
  // 「なぜこのノートが出てきたのか」が分からないと検索結果が不気味になるため、
  // その行にだけ「画像テキスト」の印を出す。
  const ocrMatchedIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = new Set<string>();
    if (!q) return matched;
    for (const e of entries) {
      if (
        !e.title.toLowerCase().includes(q) &&
        (sanitizeOcrText(e.ocrText)?.toLowerCase().includes(q) || sanitizeAltText(e.ocrAltText)?.toLowerCase().includes(q))
      ) {
        matched.add(e.noteId);
      }
    }
    return matched;
  }, [entries, searchQuery]);

  // 画像・チャートの注釈の文字だけで当たった行にも、なぜ出たかの印（「注釈」）を出す
  const annotationMatchedIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = new Set<string>();
    if (!q) return matched;
    for (const e of entries) {
      if (e.title.toLowerCase().includes(q)) continue;
      if (sanitizeOcrText(e.ocrText)?.toLowerCase().includes(q) || sanitizeAltText(e.ocrAltText)?.toLowerCase().includes(q)) continue;
      if (sanitizeOcrText(e.annotationText)?.toLowerCase().includes(q)) matched.add(e.noteId);
    }
    return matched;
  }, [entries, searchQuery]);

  // 同じ理由で、タイトルにも画像テキストにも無く本文だけで当たった行には「本文」の印を出す
  // （title 属性に当たった箇所の抜粋）
  const bodyOnlyMatched = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = new Map<string, string>();
    if (!q) return matched;
    for (const e of entries) {
      if (e.title.toLowerCase().includes(q)) continue;
      if (sanitizeOcrText(e.ocrText)?.toLowerCase().includes(q) || sanitizeAltText(e.ocrAltText)?.toLowerCase().includes(q)) continue;
      if (sanitizeOcrText(e.annotationText)?.toLowerCase().includes(q)) continue;
      const hit = bodyHits.get(e.noteId);
      if (hit) matched.set(e.noteId, hit.snippet.text);
    }
    return matched;
  }, [entries, searchQuery, bodyHits]);

  const orderedIds = useMemo(
    () => filtered.filter((e) => !isArchivedRow(e.noteId)).map((e) => e.noteId),
    [filtered, isArchivedRow],
  );
  const orderIndex = useMemo(() => new Map(orderedIds.map((id, i) => [id, i])), [orderedIds]);
  const range = useRangeSelect(orderedIds, selectedIds, setSelectedIds);
  // ↑↓ でピークを送る。一覧の上にダイアログやポップアップが出ている間は拾わない
  const peekKeys = useListPeekKeys({
    orderedIds,
    activeId: activeNoteId,
    onStep: (id) => (onStepNote ?? onOpenNote)(id, searchQuery),
    onOpen: (id) => onOpenNote(id, searchQuery),
    onOpenFull: onOpenNoteFull ? (id) => onOpenNoteFull(id, searchQuery) : undefined,
    onToggleSelect: onDeleteNotes
      ? (id) =>
          setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
      : undefined,
    enabled:
      contextPicker === null &&
      !labelFilterOpen &&
      !authorFilterOpen &&
      !contextFilterOpen,
  });

  // 全選択 / 全解除（フィルタ後のリストに対して）
  const toggleSelectAll = useCallback(() => {
    const allSelected = orderedIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(orderedIds));
    }
  }, [orderedIds, selectedIds]);

  const allSelected = orderedIds.length > 0 && orderedIds.every((id) => selectedIds.has(id));
  const selectAllCheckbox = (
    <input
      type="checkbox"
      checked={allSelected}
      onChange={toggleSelectAll}
      className="w-3.5 h-3.5 rounded border-border accent-primary cursor-pointer"
      data-tooltip={allSelected ? t("nav.deselectAll") : t("nav.selectAll")}
      aria-label={allSelected ? t("nav.deselectAll") : t("nav.selectAll")}
    />
  );
  const someSelected = selectedIds.size > 0;
  // 「このフォルダに新規ノート」を出す条件。未分類は付けるタグが無い（作った直後に
  // 一覧から消える）ので除く
  const showNewNoteInFolder =
    !!onNewNoteInFolder && !!selectedFolder && selectedFolder !== UNFILED_PATH && !someSelected;

  // ゴミ箱に移す。戻せる操作なのでここでは確かめない（参照されているノートの警告は呼び出し側が出す）
  const handleDelete = useCallback(async (ids: string[]) => {
    if (!onDeleteNotes || deletingRef.current) return;
    deletingRef.current = true;
    try {
      // false は「警告でやめた」。選択はそのまま残す
      if ((await onDeleteNotes(ids)) === false) return;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    } finally {
      deletingRef.current = false;
    }
  }, [onDeleteNotes]);



  // 行のボタンのアーカイブ。保存は押した時点で行い、行は数秒だけ「元に戻す」にする
  const archiveRow = useCallback((noteId: string) => {
    if (!onArchiveNotes) return;
    if (!onUnarchiveNote) {
      void onArchiveNotes([noteId]).then(() => onNoteArchived?.(noteId));
      return;
    }
    const at = listEntries.findIndex((e) => e.noteId === noteId);
    const entry = listEntries[at];
    if (!entry) return;
    const saved = onArchiveNotes([noteId]);
    const row: ArchivedRow = {
      entry,
      before: listEntries.slice(0, at).map((e) => e.noteId),
      query: searchQuery,
      saved,
      undone: false,
      restored: false,
    };
    setArchivedRows((prev) => new Map(prev).set(noteId, row));
    setSelectedIds((prev) => {
      if (!prev.has(noteId)) return prev;
      const next = new Set(prev);
      next.delete(noteId);
      return next;
    });
    clearTimeout(archiveTimersRef.current.get(noteId));
    archiveTimersRef.current.set(noteId, setTimeout(() => dropArchivedRow(noteId), REMOVAL_DELAY_MS));
    saved.catch(() => dropArchivedRow(noteId));
  }, [onArchiveNotes, onUnarchiveNote, onNoteArchived, listEntries, searchQuery, dropArchivedRow]);

  const undoArchiveRow = useCallback((noteId: string) => {
    const row = archivedRows.get(noteId);
    if (!row || !onUnarchiveNote) return;
    clearTimeout(archiveTimersRef.current.get(noteId));
    const patch = (change: Partial<ArchivedRow>) =>
      setArchivedRows((prev) => {
        const current = prev.get(noteId);
        return current ? new Map(prev).set(noteId, { ...current, ...change }) : prev;
      });
    patch({ undone: true });
    void row.saved.then(() => onUnarchiveNote(noteId)).then(
      () => patch({ restored: true }),
      () => dropArchivedRow(noteId),
    );
  }, [archivedRows, onUnarchiveNote, dropArchivedRow]);

  // 指・ペンの長押しで行を掴み、左のフォルダへ落とす（マウスは下の題の draggable のまま）
  const touchDrag = useTouchFolderDrag({
    enabled: !!onDragNotesToFolder,
    getIds: (noteId) => (selectedIds.has(noteId) ? [...selectedIds] : [noteId]),
    label: (count) =>
      t(count === 1 ? "customBlockShelf.versionUsed.one" : "customBlockShelf.versionUsed", { n: String(count) }),
    onDraggingChange: setDraggingNoteCount,
  });

  // 見えている列の数（「元に戻す」の行を 1 マスにまとめる）
  const columnCount =
    (onDeleteNotes ? 1 : 0) +
    1 +
    (twoLineRows
      ? 0
      : [
          showOutgoing && !hide.has("outgoing"),
          showIncoming && !hide.has("incoming"),
          hasLabelColumn && !hide.has("labels"),
          !hide.has("folder"),
          !hide.has("knowledge"),
          !hide.has("author"),
          hasSourceDateColumn && !hide.has("sourceDate"),
          !hide.has("createdAt"),
          true,
        ].filter(Boolean).length) +
    (showRowActions ? 1 : 0);

  // 「並べて比べる」は、2 件以上選んだときに表に出す（ステップが無くても本文を並べられる）。
  // 表に並べるのは 3 つまでなので、そのあいだ「ナレッジ化」は「その他」へ回す
  const canCompare = !!onCompareNotes && selectedIds.size >= 2;
  const knowledgeAction: BulkAction[] = onIngestNotes ? [{
    id: "knowledge",
    label: t("bulk.knowledge"),
    icon: <Bot size={12} />,
    tooltip: t("noteList.ingestTooltip"),
    onClick: async () => {
      const ids = [...selectedIds];
      await onIngestNotes(ids);
      setSelectedIds(new Set());
    },
  }] : [];

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {/* ヘッダー */}
      {/* 狭い幅（スマホ）では、入りきらないボタンを次の行へ送る。1 行に詰めるとパンくずが 1 文字ずつ折れる */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border max-sm:flex-wrap max-sm:px-4">
        {/* フォルダを開いているときは、パンくずに「すべてのノート > 親 > 子」と出す。
            エクスプローラーで「今どこにいるか」を示すのと同じ役割で、途中をクリックすれば
            そこへ戻れる（すべてのノート = 絞り込み解除）。 */}
        {folderTrail.length > 0 ? (
          <>
            <ListBackTitle onBack={onBack} />
            <Breadcrumb items={[{ label: t("nav.noteList"), onClick: onClearFolder }, ...folderTrail]} />
          </>
        ) : (
          <ListBackTitle onBack={onBack} title={t("nav.noteList")} />
        )}
        <span className="text-xs text-muted-foreground max-sm:whitespace-nowrap">
          {loading ? t("nav.loadingNotes") : t("nav.noteCount", { filtered: String(orderedIds.length), total: String(entries.length) })}
        </span>
        {/* このフォルダに新規ノート — エクスプローラーの「フォルダの中で新規作成」に当たる操作。
            未分類は「フォルダ」ではないので出さない（付けるタグが無く、作った直後に
            一覧から消えることになるため）。 */}
        {showNewNoteInFolder && (
          <button
            onClick={() => onNewNoteInFolder(selectedFolder)}
            className="ml-auto inline-flex shrink-0 items-center gap-1.5 px-2.5 h-8 rounded-md border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            data-tooltip={t("nav.newNoteInFolderTooltip", { value: folderTrail[folderTrail.length - 1]?.label ?? selectedFolder })}
          >
            <Plus size={14} />
            <span>{t("nav.newNoteInFolder")}</span>
          </button>
        )}
        {showNewNoteInFolder && renderFolderShare?.(selectedFolder)}
        {/* 投入口ボタン（選択中でなければ表示） */}
        {!someSelected && onOpenIntake && (
          <button
            onClick={onOpenIntake}
            // 右端寄せは「この行で最初に現れる右側ボタン」が担う。フォルダを開いていると
            // その役は新規ノートボタンなので、ここでは付けない（2 つ付くと間が空く）
            className={`${showNewNoteInFolder ? "" : "ml-auto "}inline-flex shrink-0 items-center justify-center w-8 h-8 rounded-md border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50`}
            data-tooltip={t("sidebar.intake")}
            aria-label={t("sidebar.intake")}
          >
            <Import size={14} />
          </button>
        )}
      </div>

      {/* 一括操作（複数選択時）— パンくずの行に詰めると 150% でパンくずもボタンも改行するので、
          素材・メモ一覧と同じく専用の行に出す。件数は左に 1 回、ボタンは動詞だけ（BulkActionBar） */}
      {someSelected && (
        <BulkActionBar
          count={selectedIds.size}
          onClear={() => setSelectedIds(new Set())}
          primary={[
            ...(canCompare ? [{
              id: "compare",
              label: t("compare.title"),
              icon: <Table2 size={12} />,
              tooltip: t("compare.tooltip", { max: String(MAX_COMPARE_NOTES) }),
              disabled: selectedIds.size > MAX_COMPARE_NOTES,
              onClick: () => onCompareNotes?.([...selectedIds]),
            } satisfies BulkAction] : []),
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
            ...(onSetNoteContexts ? [{
              id: "folders",
              label: t("bulk.folders"),
              icon: <Folder size={12} />,
              tooltip: t("nav.applyContextsTooltip"),
              onClick: (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setBulkApplied([]);
                setContextPicker({
                  ids: [...selectedIds],
                  mode: "bulk",
                  pos: { top: rect.bottom + 4, left: Math.max(8, rect.right - 240), anchorRect: { top: rect.top, bottom: rect.bottom, left: Math.max(8, rect.right - 240), right: Math.max(8, rect.right - 240) } },
                });
              },
            } satisfies BulkAction] : []),
            ...(canCompare ? [] : knowledgeAction),
          ]}
          more={[
            ...(canCompare ? knowledgeAction : []),
            ...(onGenerateTitles ? [{
              id: "ai-title",
              label: t("noteTitle.bulk.menu"),
              icon: <Sparkles size={12} />,
              tooltip: t("noteTitle.bulk.tooltip"),
              onClick: () => onGenerateTitles([...selectedIds]),
            } satisfies BulkAction] : []),
            ...(onExportNotes ? [{
              id: "export",
              label: t("bulk.export"),
              icon: <Download size={12} />,
              tooltip: t("nav.exportTooltip"),
              onClick: () => onExportNotes([...selectedIds]),
            } satisfies BulkAction] : []),
            trustBulk.action,
            ...(onArchiveNotes ? [{
              id: "archive",
              label: t("bulk.archive"),
              icon: <Archive size={12} />,
              tooltip: t("nav.archiveTooltip"),
              onClick: async () => {
                const ids = [...selectedIds];
                await onArchiveNotes(ids);
                setSelectedIds(new Set());
                // 行のボタンを出さない幅では、ここが 1 件アーカイブの入口なので「元に戻す」を出す
                if (!showRowActions && ids.length === 1) onNoteArchived?.(ids[0]);
              },
            } satisfies BulkAction] : []),
          ]}
          onDelete={onDeleteNotes ? () => void handleDelete([...selectedIds]) : undefined}
          deleteLabel={t("nav.deleteSelected", { count: String(selectedIds.size) })}
        />
      )}
      {trustBulk.menu}

      {/* ツールバー */}
      <NoteListToolbar
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={handleSort}
        sortOptions={hasSourceDateColumn ? NOTE_LIST_SORT_KEYS : NOTE_LIST_SORT_KEYS.filter((o) => o.key !== "sourceDate")}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        // 行のチェックと縦にそろえる（行のセルの左余白 px-2 と同じだけ寄せる）
        leading={
          twoLineRows && onDeleteNotes && filtered.length > 0 ? (
            <span className="inline-flex pl-2">{selectAllCheckbox}</span>
          ) : undefined
        }
      />

      {/* テーブル（↑↓ / Enter はこの器にフォーカスがあるときだけ効く） */}
      <div
        ref={peekKeys.containerRef}
        tabIndex={-1}
        onKeyDown={peekKeys.onKeyDown}
        className="flex-1 overflow-auto px-6 outline-none"
      >
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <p className="text-sm text-muted-foreground">{t("nav.loadingNotes")}</p>
          </div>
        ) : filtered.length === 0 && entries.length > 0 && onlyChildFolders ? (
          // 直下にノートが無く子フォルダだけのフォルダ。「一致するノートがありません」ではなく左のナビへ案内する
          <div className="flex items-center justify-center py-16">
            <p className="text-sm text-muted-foreground">{t("nav.onlySubfoldersHint")}</p>
          </div>
        ) : filtered.length === 0 ? (
          !loading && entries.length === 0 && onIntakeFiles ? (
            <div className="py-10 max-w-[560px] mx-auto">
              <IntakeReceptacle lead={t("intake.emptyNotesLead")} onFilesSelected={onIntakeFiles} />
            </div>
          ) : (
            <div className="flex items-center justify-center py-16">
              <p className="text-sm text-muted-foreground">
                {entries.length === 0 ? t("nav.noNotes") : t("nav.noMatchingNotes")}
              </p>
            </div>
          )
        ) : (
          <table ref={cols.tableRef} className="w-full text-sm" style={{ minWidth: twoLineRows ? undefined : cols.minWidth }}>
            {!twoLineRows && (<thead>
              <tr className="text-left text-xs font-semibold bg-secondary text-secondary-foreground border-b border-border">
                {/* チェックボックス列 */}
                {onDeleteNotes && (
                  <th className="py-2 px-2 w-[36px]">
                    {selectAllCheckbox}
                  </th>
                )}
                <th
                  className="py-2 px-3 cursor-pointer hover:text-foreground"
                  style={{
                    minWidth: cols.allHidden ? NOTE_LIST_TITLE_COMPACT_MIN_WIDTH : NOTE_LIST_TITLE_MIN_WIDTH,
                  }}
                  onClick={() => handleSort("title")}
                >
                  {t("nav.noteColumn")}{sortKey === "title" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {showOutgoing && (
                  <th
                    className={cn("py-2 px-2 w-[72px] whitespace-nowrap cursor-pointer hover:text-foreground text-center", hide.has("outgoing") && "hidden")}
                    onClick={() => handleSort("outgoingLinkCount")}
                    data-tooltip={t("nav.outgoingTooltip")}
                  >
                    {t("nav.outgoing")}{sortKey === "outgoingLinkCount" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                {showIncoming && (
                  <th
                    className={cn("py-2 px-2 w-[72px] whitespace-nowrap cursor-pointer hover:text-foreground text-center", hide.has("incoming") && "hidden")}
                    onClick={() => handleSort("incomingLinkCount")}
                    data-tooltip={t("nav.incomingTooltip")}
                  >
                    {t("nav.incoming")}{sortKey === "incomingLinkCount" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                {/* PROV ラベル列: どのノートにもラベルが無い時は列ごと隠す */}
                {labelFilterOptions.length > 0 && (
                  <th className={cn("py-2 px-3 w-[140px]", hide.has("labels") && "hidden")}>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        className="hover:text-foreground"
                        onClick={() => handleSort("labels")}
                      >
                        {t("nav.labels")}{sortKey === "labels" && (sortDir === "desc" ? " ↓" : " ↑")}
                      </button>
                      <button
                        ref={labelFilterBtnRef}
                        type="button"
                        onClick={() => {
                          if (labelFilterBtnRef.current) {
                            const rect = labelFilterBtnRef.current.getBoundingClientRect();
                            setLabelFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                          }
                          setLabelFilterOpen((v) => !v);
                        }}
                        className={cn(
                          "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                          labelFilter.length > 0
                            ? "text-primary bg-primary/10 hover:bg-primary/15"
                            : "text-text-tertiary hover:text-foreground hover:bg-muted",
                        )}
                        aria-label={t("nav.filterLabels")}
                        data-tooltip={t("nav.filterLabels")}
                      >
                        <Filter size={12} strokeWidth={2.25} />
                      </button>
                      {labelFilter.length > 0 && (
                        <span className="text-[10px] tabular-nums text-primary">
                          ({labelFilter.length})
                        </span>
                      )}
                    </div>
                  </th>
                )}
                {/* 文脈ラベル列（ユーザーが手で付ける分類軸） */}
                <th className={cn("py-2 px-3 w-[150px]", hide.has("folder") && "hidden")} data-tooltip={t("nav.noteContextsTooltip")}>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      className="hover:text-foreground"
                      onClick={() => handleSort("noteContexts")}
                    >
                      {t("nav.noteContexts")}{sortKey === "noteContexts" && (sortDir === "desc" ? " ↓" : " ↑")}
                    </button>
                    {contextFilterOptions.length > 0 && (
                      <button
                        ref={contextFilterBtnRef}
                        type="button"
                        onClick={() => {
                          if (contextFilterBtnRef.current) {
                            const rect = contextFilterBtnRef.current.getBoundingClientRect();
                            setContextFilterPos({ top: rect.bottom + 4, left: rect.left, anchorRect: rect });
                          }
                          setContextFilterOpen((v) => !v);
                        }}
                        className={cn(
                          "inline-flex items-center justify-center w-5 h-5 rounded transition-colors",
                          contextFilter.length > 0
                            ? "text-primary bg-primary/10 hover:bg-primary/15"
                            : "text-text-tertiary hover:text-foreground hover:bg-muted",
                        )}
                        aria-label={t("nav.filterContexts")}
                        data-tooltip={t("nav.filterContexts")}
                      >
                        <Filter size={12} strokeWidth={2.25} />
                      </button>
                    )}
                    {contextFilter.length > 0 && (
                      <span className="text-[10px] tabular-nums text-primary">
                        ({contextFilter.length})
                      </span>
                    )}
                  </div>
                </th>
                <th
                  className={cn(
                    "py-2 px-2 w-[56px] text-center cursor-pointer hover:text-foreground",
                    hide.has("knowledge") && "hidden",
                  )}
                  onClick={() => handleSort("knowledgeCount")}
                  data-tooltip={t("nav.knowledgeColumnTooltip")}
                >
                  <span className="inline-flex items-center justify-center" aria-label={t("nav.knowledgeColumn")}>
                    <BookOpen size={14} />
                  </span>
                  {sortKey === "knowledgeCount" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                <th className={cn("py-2 px-2 w-[96px]", hide.has("author") && "hidden")} data-tooltip={t("nav.authorTooltip")}>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      className="hover:text-foreground"
                      onClick={() => handleSort("author")}
                    >
                      {t("nav.author")}{sortKey === "author" && (sortDir === "desc" ? " ↓" : " ↑")}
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
                      <span className="text-[10px] tabular-nums text-primary">
                        ({authorFilter.length})
                      </span>
                    )}
                  </div>
                </th>
                {hasSourceDateColumn && (
                  <th
                    className={cn(
                      "py-2 pl-3 w-[104px] whitespace-nowrap cursor-pointer hover:text-foreground",
                      hide.has("sourceDate") && "hidden",
                    )}
                    onClick={() => handleSort("sourceDate")}
                    data-tooltip={t("sourceDate.tooltip")}
                  >
                    {t("nav.sourceDate")}{sortKey === "sourceDate" && (sortDir === "desc" ? " ↓" : " ↑")}
                  </th>
                )}
                <th
                  className={cn(
                    "py-2 pl-3 w-[126px] whitespace-nowrap cursor-pointer hover:text-foreground",
                    hide.has("createdAt") && "hidden",
                  )}
                  onClick={() => handleSort("createdAt")}
                >
                  {t("nav.createdDate")}{sortKey === "createdAt" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                <th
                  className="py-2 pl-3 w-[126px] whitespace-nowrap cursor-pointer hover:text-foreground"
                  onClick={() => handleSort("modifiedAt")}
                >
                  {t("nav.modifiedDate")}{sortKey === "modifiedAt" && (sortDir === "desc" ? " ↓" : " ↑")}
                </th>
                {/* アクション列（アーカイブ / 削除） */}
                {showRowActions && <th className="py-2 px-2 w-[72px]" />}
              </tr>
            </thead>)}
            <tbody>
              {filtered.map((entry) => {
                if (isArchivedRow(entry.noteId)) {
                  return (
                    <tr key={entry.noteId} className="border-b border-border/50 bg-muted/30" data-testid="note-list-archived-row">
                      <td colSpan={columnCount} className="py-2 px-3">
                        <div role="status" className="flex items-center gap-3">
                          <span className="text-xs text-muted-foreground">{t("common.archived")}</span>
                          <button
                            type="button"
                            onClick={() => undoArchiveRow(entry.noteId)}
                            className="-my-1 shrink-0 rounded px-3 py-1 text-xs font-medium text-primary hover:bg-muted active:bg-muted"
                          >
                            {t("common.undo")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }
                const index = orderIndex.get(entry.noteId) ?? 0;
                return (
                <tr
                  key={entry.noteId}
                  data-list-row-id={entry.noteId}
                  onPointerDown={(e) => touchDrag.onPointerDown(e, entry.noteId)}
                  aria-current={peekKeys.cursorId === entry.noteId ? "true" : undefined}
                  aria-selected={selectedIds.has(entry.noteId)}
                  // Tab で入るのは 1 行だけ。行の中の移動は ↑↓
                  tabIndex={peekKeys.tabStopId === entry.noteId ? 0 : -1}
                  onFocus={(e) => { if (e.target === e.currentTarget) peekKeys.onRowFocus(entry.noteId); }}
                  className={cn(
                    "border-b border-border/50 transition-colors cursor-pointer group",
                    "focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
                    // ピークで開いている行は、チェックの選択（bg-primary/5）より濃い面と
                    // 左端の帯で示す。tr の box-shadow は描かないブラウザがあるので先頭セルに付ける
                    peekKeys.cursorId === entry.noteId
                      ? "bg-primary/10 [&>td:first-child]:shadow-[inset_3px_0_0_var(--color-primary)]"
                      : cn("hover:bg-muted/50", selectedIds.has(entry.noteId) && "bg-primary/5"),
                  )}
                  onMouseDown={(e) => range.onRowMouseDown(e, index)}
                  onMouseEnter={() => range.onRowMouseEnter(index)}
                  onClick={() => {
                    if (range.shouldSuppressClick()) return;
                    // 行の mousedown は use-range-select が preventDefault するのでフォーカスが
                    // 動かない。器へ移して、続く ↑↓ を一覧が受け取れるようにする
                    peekKeys.focusList();
                    peekKeys.onRowFocus(entry.noteId);
                    onOpenNote(entry.noteId, searchQuery);
                  }}
                  onDoubleClick={() => onOpenNoteFull?.(entry.noteId, searchQuery)}
                >
                  {/* チェックボックス（クリックでトグル / 行ドラッグで範囲選択） */}
                  {onDeleteNotes && (
                    <td
                      className="py-2 px-2 cursor-pointer"
                      data-tooltip={t("nav.dragToRangeSelect")}
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => range.onCheckboxMouseDown(e, index)}
                    >
                      <input
                        type="checkbox"
                        checked={selectedIds.has(entry.noteId)}
                        readOnly
                        tabIndex={-1}
                        className="w-3.5 h-3.5 rounded border-border accent-primary pointer-events-none"
                      />
                    </td>
                  )}
                  <td className={cn("py-2 px-3", twoLineRows && "max-w-0 w-full break-words")}>
                    {/* タイトルの文字はサイドバーのフォルダへドラッグできる（Finder と同じく
                        「名前を掴めば移動、余白からなら範囲選択」）。掴めるのを文字だけにして、
                        セルの残りの余白からは範囲選択を始められるようにしている。
                        data-no-drag が要るのは use-range-select が行の mousedown で
                        preventDefault しており、それがネイティブ D&D を止めてしまうため。
                        この属性が付いた要素では range-select 側が早期 return する。 */}
                    <span
                      className="text-foreground hover:text-primary transition-colors"
                      data-no-drag={onDragNotesToFolder ? "" : undefined}
                      draggable={!!onDragNotesToFolder}
                      onDragStart={(e) => {
                        if (!onDragNotesToFolder) return;
                        // 選択済みの行を掴んだらその選択全体を、そうでなければその 1 件を運ぶ
                        const ids = selectedIds.has(entry.noteId)
                          ? [...selectedIds]
                          : [entry.noteId];
                        e.dataTransfer.setData(FOLDER_DRAG_MIME, JSON.stringify(ids));
                        e.dataTransfer.effectAllowed = "copyMove";
                        setDraggingNoteCount(ids.length);
                      }}
                      onDragEnd={() => setDraggingNoteCount(0)}
                    >
                      {entry.title}
                    </span>
                    {/* 「AI の扱い」の印（信頼できる／参照しない。フォルダから効いている分は薄く） */}
                    <NoteTrustMark entry={entry} className="ml-1.5 align-middle" />
                    {/* 計画のノート。開いたノートのヘッダーの札と同じアイコンと色 */}
                    {entry.plan && <PlanNoteMark />}
                    {entry.shared && !goneSharedIds.has(entry.sharedId ?? "") && (
                      // 共有フォルダに共有しているノート。開いたノートの「共有済み」と同じ印と色
                      <span
                        className="ml-1.5 inline-flex align-middle text-primary"
                        data-tooltip={t("share.badgeTooltip")}
                        aria-label={t("share.badge")}
                        role="img"
                        data-testid="note-list-shared-mark"
                      >
                        <Share2 size={12} aria-hidden />
                      </span>
                    )}
                    {(() => {
                      const d = twoLineRows ? null : inlineDateFor(entry);
                      return d ? (
                        <span
                          className="ml-2 text-[11px] text-muted-foreground tabular-nums whitespace-nowrap"
                          data-testid="note-list-inline-date"
                        >
                          {d}
                        </span>
                      ) : null;
                    })()}
                    {ocrMatchedIds.has(entry.noteId) && (
                      <span
                        className="ml-2 inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground align-middle"
                        title={sanitizeOcrText(entry.ocrText)}
                      >
                        <ImageIcon size={10} />
                        {t("ocr.matchBadge")}
                      </span>
                    )}
                    {annotationMatchedIds.has(entry.noteId) && (
                      <span className="ml-2 inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground align-middle">
                        <ImageIcon size={10} />
                        {t("annotation.matchBadge")}
                      </span>
                    )}
                    {bodyOnlyMatched.has(entry.noteId) && (
                      <span
                        className="ml-2 inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground align-middle"
                        title={bodyOnlyMatched.get(entry.noteId)}
                      >
                        <FileText size={10} />
                        {t("search.bodyMatchBadge")}
                      </span>
                    )}
                    {twoLineRows && (
                      <div
                        className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums"
                        data-testid="note-list-second-line"
                      >
                        {secondLineFor(entry)}
                      </div>
                    )}
                  </td>
                  {!twoLineRows && (<>
                  {showOutgoing && (
                    <td className={cn("py-2 px-2 text-center", hide.has("outgoing") && "hidden")}>
                      <LinkCountBadge direction="outgoing" count={entry.outgoingLinkCount} />
                    </td>
                  )}
                  {showIncoming && (
                    <td className={cn("py-2 px-2 text-center", hide.has("incoming") && "hidden")}>
                      <LinkCountBadge direction="incoming" count={entry.incomingLinkCount} />
                    </td>
                  )}
                  {/* PROV ラベル列: ヘッダと揃えて、ラベルが全体で 0 件なら列ごと隠す */}
                  {labelFilterOptions.length > 0 && (
                    <td className={cn("py-2 px-3", hide.has("labels") && "hidden")}>
                      <LabelCell labels={entry.labels} filter={labelFilter} />
                    </td>
                  )}
                  {/* 文脈ラベル列: 設定済みはピル（最大2個+「+N」）、未設定は hover で「+文脈」 */}
                  <td
                    className={cn("py-2 px-3", hide.has("folder") && "hidden")}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {entry.noteContexts.length > 0 ? (
                      <button
                        type="button"
                        disabled={!onSetNoteContexts}
                        onClick={(e) => {
                          if (!onSetNoteContexts) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          setContextPicker({
                            ids: [entry.noteId],
                            mode: "single",
                            pos: { top: rect.bottom + 4, left: rect.left, anchorRect: rect },
                          });
                        }}
                        className="inline-flex flex-wrap items-center gap-1 text-left disabled:cursor-default"
                        data-tooltip={onSetNoteContexts ? t("nav.editContexts") : entry.noteContexts.join(", ")}
                      >
                        {entry.noteContexts.slice(0, 2).map((c) => (
                          <ContextBadge key={c} value={c} />
                        ))}
                        {entry.noteContexts.length > 2 && (
                          <span className="text-[11px] text-muted-foreground">
                            +{entry.noteContexts.length - 2}
                          </span>
                        )}
                      </button>
                    ) : onSetNoteContexts ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setContextPicker({
                            ids: [entry.noteId],
                            mode: "single",
                            pos: { top: rect.bottom + 4, left: rect.left, anchorRect: rect },
                          });
                        }}
                        className="gph-touch-show opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-all"
                        data-tooltip={t("nav.addContext")}
                      >
                        ＋ {t("nav.noteContexts")}
                      </button>
                    ) : (
                      <span className="text-muted-foreground/30 text-xs">—</span>
                    )}
                  </td>
                  <td
                    className={cn("py-2 px-2 text-center", hide.has("knowledge") && "hidden")}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {entry.knowledgeCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.primaryKnowledgeWikiId && onOpenWikiPeek) {
                            onOpenWikiPeek(`wiki:${entry.primaryKnowledgeWikiId}`);
                          }
                        }}
                        disabled={!onOpenWikiPeek}
                        data-tooltip={
                          entry.knowledgeCount === 1
                            ? t("knowledge.inKnowledge")
                            : t("knowledge.inKnowledgeCount", { count: String(entry.knowledgeCount) })
                        }
                        aria-label={
                          entry.knowledgeCount === 1
                            ? t("knowledge.inKnowledge")
                            : t("knowledge.inKnowledgeCount", { count: String(entry.knowledgeCount) })
                        }
                        className="inline-flex items-center justify-center text-primary hover:text-primary/80 transition-colors disabled:cursor-default"
                      >
                        <BookOpen size={14} />
                        {entry.knowledgeCount > 1 && (
                          <span className="ml-0.5 text-[10px] font-semibold">{entry.knowledgeCount}</span>
                        )}
                      </button>
                    ) : (
                      <span className="text-muted-foreground/30 text-xs">—</span>
                    )}
                  </td>
                  <td
                    className={cn(
                      "py-2 px-2 text-xs text-muted-foreground truncate",
                      hide.has("author") && "hidden",
                    )}
                    title={entry.model ? `${entry.author ?? ""} / ${entry.model}` : entry.author ?? ""}
                  >
                    {entry.author ? (
                      <span className="inline-flex items-center gap-1">
                        {entry.model && (
                          <span
                            className="inline-block text-xs font-medium rounded px-1 py-0.5 bg-muted text-muted-foreground"
                            data-tooltip={entry.model}
                          >
                            <Bot size={12} aria-hidden />
                          </span>
                        )}
                        <span className="truncate">{entry.author}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground/40">—</span>
                    )}
                  </td>
                  {hasSourceDateColumn && (
                    <td
                      className={cn(
                        "py-2 pl-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap",
                        hide.has("sourceDate") && "hidden",
                      )}
                    >
                      {entry.sourceDate ?? ""}
                    </td>
                  )}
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
                  </>)}
                  {/* 個別アクション（ホバーで表示: アーカイブ / 削除） */}
                  {showRowActions && (
                    <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
                      <div className="gph-touch-actions flex items-center justify-end gap-1">
                        {onArchiveNotes && (
                          <button
                            onClick={() => archiveRow(entry.noteId)}
                            className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-primary transition-all p-1"
                            data-tooltip={t("nav.archive")}
                            aria-label={t("nav.archive")}
                          >
                            <Archive size={13} />
                          </button>
                        )}
                        {onDeleteNotes && (
                          <button
                            onClick={() => void handleDelete([entry.noteId])}
                            className="gph-touch-show gph-touch-target opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all p-1"
                            data-tooltip={t("nav.delete")}
                            aria-label={t("nav.delete")}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 列ヘッダ filter popup（portal で描画されるのでテーブル外でも OK） */}
      {labelFilterOpen && (
        <FilterPopup
          position={labelFilterPos}
          onClose={() => setLabelFilterOpen(false)}
          title={t("nav.filterLabels")}
          options={labelFilterOptions}
          selected={labelFilter}
          onChange={setLabelFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          noMatchText={t("nav.noMatchingNotes")}
          minWidth={220}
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
          noMatchText={t("nav.noMatchingNotes")}
          minWidth={220}
        />
      )}
      {contextFilterOpen && (
        <FilterPopup
          position={contextFilterPos}
          onClose={() => setContextFilterOpen(false)}
          title={t("nav.filterContexts")}
          options={contextFilterOptions}
          selected={contextFilter}
          onChange={setContextFilter}
          searchPlaceholder={t("common.search")}
          clearLabel={t("nav.clearFilter")}
          noMatchText={t("nav.noMatchingNotes")}
          minWidth={220}
        />
      )}
      {/* 文脈付与ピッカー（行内 single / 一括 bulk 共通） */}
      {contextPicker && (() => {
        const singleId = contextPicker.mode === "single" ? contextPicker.ids[0] : null;
        // 最新の entries から現在値を読む（楽観更新後の再描画で追従）
        const contextsOf = (id: string) =>
          entries.find((e) => e.noteId === id)?.noteContexts ?? [];
        const selected = singleId ? contextsOf(singleId) : bulkApplied;
        return (
          <ContextTagPicker
            position={contextPicker.pos}
            onClose={() => setContextPicker(null)}
            title={
              contextPicker.mode === "bulk"
                ? t("nav.applyContexts", { count: String(contextPicker.ids.length) })
                : t("nav.noteContexts")
            }
            selected={selected}
            suggestions={folderSuggestions(entries, folderDefinitions)}
            placeholder={t("nav.contextPlaceholder")}
            createLabel={(v) => t("nav.createContext", { value: v })}
            clearLabel={t("nav.clearContexts")}
            emptyText={t("nav.contextEmpty")}
            onAdd={(v) => {
              if (contextPicker.mode === "bulk") {
                for (const id of contextPicker.ids) {
                  setNoteContexts(id, addNoteContext(contextsOf(id), v) ?? []);
                }
                setBulkApplied((s) => addNoteContext(s, v) ?? []);
              } else if (singleId) {
                setNoteContexts(singleId, addNoteContext(contextsOf(singleId), v) ?? []);
              }
            }}
            onRemove={(v) => {
              if (contextPicker.mode === "bulk") {
                for (const id of contextPicker.ids) {
                  setNoteContexts(id, removeNoteContext(contextsOf(id), v) ?? []);
                }
                setBulkApplied((s) => removeNoteContext(s, v) ?? []);
              } else if (singleId) {
                setNoteContexts(singleId, removeNoteContext(contextsOf(singleId), v) ?? []);
              }
            }}
            onReplace={(from, to) => {
              if (contextPicker.mode === "bulk") {
                for (const id of contextPicker.ids) {
                  setNoteContexts(id, replaceNoteContext(contextsOf(id), from, to) ?? []);
                }
                setBulkApplied((s) => replaceNoteContext(s, from, to) ?? []);
              } else if (singleId) {
                setNoteContexts(singleId, replaceNoteContext(contextsOf(singleId), from, to) ?? []);
              }
            }}
            onClear={
              contextPicker.mode === "single" && singleId
                ? () => setNoteContexts(singleId, [])
                : undefined
            }
          />
        );
      })()}

      {/* 削除確認ダイアログ */}
    </div>
  );
}
