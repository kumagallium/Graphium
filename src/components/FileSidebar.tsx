// ファイル一覧サイドバー

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AppWindow, Calculator, Terminal, Image, FileText, Table, Video, Volume2, Link, StickyNote, Bot, History, Scissors, Wrench, PanelLeftClose, RefreshCw, Sparkles, Trash2, Settings as SettingsIcon, CircleHelp, MessageSquareHeart, Library, FilePlus, ArrowRight, Waypoints, FolderInput, Plus, LayoutTemplate, Search, Smartphone, MessageSquare, ListOrdered, House, MessagesSquare, Spline, Tag, Folder } from "lucide-react";
import { MeetingRecorderSidebar } from "../features/meeting-recorder/MeetingRecorderSidebar";
import { VoiceWritingSidebar } from "../features/voice-writing/VoiceWritingSidebar";
import { isVoiceWritingActive, useVoiceWriting } from "../features/voice-writing/store";
import { useMeetingRecorder } from "../features/meeting-recorder/use-meeting-recorder";
import { NewNoteSplitButton } from "./NewNoteSplitButton";
import { AiUpgradeNotice } from "./AiUpgradeNotice";
import { BackendStartingNotice, BackendUnavailableNotice } from "./BackendStatusNotice";
import { CollapsibleSection } from "./CollapsibleSection";

/** 共有フォルダの画面の種類（features/sharing の SharedLibraryTab と同じ並び。components から features を引かないために写す） */
type SharedNavTab = "note" | "knowledge" | "asset" | "labels" | "process" | "template" | "proposal";
/** 共有フォルダの画面のいまの状態（features/sharing の SharedLibraryNavState と同じ形） */
type SharedNavState = {
  tab: SharedNavTab;
  counts: Record<SharedNavTab, number>;
  scope: string | null;
  folders: { root: string; label: string }[];
  folder: string | null;
  innerFolders: { root: string; folders: { value: string; count: number }[] }[];
};
import { FolderTree } from "../features/note-context/FolderTree";
import { useTrustFile } from "../features/source-trust/trust-store";
import { folderMarksOf } from "../features/source-trust/trust-resolve";
import { buildFolderTree, collectFolderSource } from "../features/note-context/folder-tree-model";
import { useGoneSharedIds } from "../features/sharing/shared-library-store";
import { isTauri } from "../lib/platform";
import type { WikiKind } from "../lib/document-types";
import { type RecentNote } from "../features/navigation";
import { useT, getDisplayLabelName } from "../i18n";
import { ExperimentalMark } from "../ui/experimental-mark";
import { BrandLockup } from "../ui/brand-lockup";
import type { MediaIndex, MediaType } from "../features/asset-browser";
import { countByType } from "../features/asset-browser";
import { displayTypeOf } from "../features/linked-files/display-type";
import { blockLabelsForNames, type GraphiumIndex } from "../features/navigation/index-file";
import { NavBackButton } from "./NavBackButton";
import { PendingOfferCount } from "../features/material-offer/PendingOfferCount";
import { useScrollMoreBelow } from "./use-scroll-more-below";
import { formatShortcut, sidebarToggleShortcutParams } from "../lib/shortcut-label";
import { ownTable } from "../lib/own-table";

export type FileSidebarProps = {
  activeFileId: string | null;
  onSelect: (fileId: string) => void;
  onNewNote: () => void;
  /** 音声ノート（新規ノートを作って録音を始める）。デスクトップ版だけ渡す。渡すと「+ ノート」が分割ボタンになる */
  onNewVoiceNote?: () => void;
  /** 「テンプレートから…」（選んだテンプレートの中身で新規ノートを作る）。渡すと ▾ に並ぶ */
  onNewNoteFromTemplate?: () => void;
  /** Quick Memo ダイアログを開く（思いつきを 1 行で書き留める入口） */
  onNewMemo?: () => void;
  /** 投入口（手元のファイルの一括取り込み）を開く */
  onOpenIntake?: () => void;
  /**
   * 動詞列の配置。"twins"（採用）= メモとノートを横並び + 投入口は軽い 1 行。
   * "stacked" = 旧配置（3 本を同じ見た目で縦並び）。比較ストーリー用に残す
   */
  intakePlacement?: "twins" | "stacked";
  /**
   * ヘッダーの入口の並べ方（タブ表示のときだけ効く）。
   * - "stacked"（旧配置・比較用）: 検索、ノート、取り込み、ホームを縦に 1 行ずつ
   * - "paired"（見送った案 A・比較用）: 意味で 2 段にまとめる。1 段目は行き先（ホーム｜検索）、2 段目は入れる（ノート｜取り込み）
   * - "pairedWideNote"（既定・採用 2026-11-17）: 1 段目だけまとめる。ノートはいちばん大事なので幅いっぱいのまま、
   *   取り込みとモバイル受信箱はその下の軽い 1 行（現状と同じ）
   * 比較は FileSidebar.ia.stories.tsx の HeaderComparison
   */
  headerLayout?: "stacked" | "paired" | "pairedWideNote";
  /** 録音中の表示の差し替え（Storybook 用）。録音中はロゴの代わりに出る（ヘッダーは常に固定なので、止めるボタンが隠れない） */
  recorderSlot?: ReactNode;
  /** ヘッダーの「戻る」操作（履歴を 1 段戻す）。canGoBack が false のときは非表示。 */
  onBack?: () => void;
  /** 戻れる履歴があるか。 */
  canGoBack?: boolean;
  /** 一覧の再読み込み。Promise を返すと、終わるまでボタンのアイコンが回る。 */
  onRefresh: () => void | Promise<void>;
  onShowReleaseNotes: () => void;
  onShowSettings: () => void;
  /** 「使い方を聞く」。Graphium の使い方を聞くチャット（範囲が「使い方」の新しいチャット）を開く */
  onAskHowTo?: () => void;
  agentConfigured: boolean;
  recentNotes: RecentNote[];
  onShowNoteList: () => void;
  /** ノート一覧画面がアクティブか（ハイライト用） */
  noteListActive?: boolean;
  /**
   * フォルダ（noteContexts のフォルダ見せ）— 選択中のフォルダ path。
   * 未分類は UNFILED_PATH（folder-tree-model）。null は非選択。
   */
  selectedFolder?: string | null;
  /**
   * フォルダクリック。contextValues はノート一覧の文脈フィルタにそのまま渡せる
   * 展開済みの値（親フォルダなら子フォルダの path も含む）。
   * 未指定ならフォルダセクション自体を表示しない。
   */
  onSelectFolder?: (path: string, contextValues: string[]) => void;
  /** 未分類（文脈なしノート）フォルダのクリック */
  onSelectUnfiledFolder?: () => void;
  /** ノート 0 件の空フォルダ定義（appdata 由来）。タグ由来のフォルダと名寄せで和集合表示 */
  emptyFolders?: readonly string[];
  /** 「＋ 新しいフォルダ」の確定。未指定なら作成行を出さない */
  onCreateFolder?: (path: string) => void;
  /** フォルダの右クリック（名前の変更・削除メニュー） */
  onFolderContextMenu?: (
    folder: { path: string; name: string; noteCount: number },
    position: { top: number; left: number },
  ) => void;
  /** フォルダのその場での名前変更（鉛筆・ダブルクリック・Enter で確定） */
  onRenameFolder?: (from: string, to: string) => void;
  /** ノートがフォルダへドロップされたとき（copy=true は Ctrl / Cmd 押下） */
  onDropNotesToFolder?: (folderPath: string, noteIds: string[], copy: boolean) => void;
  mediaIndex: MediaIndex | null;
  onShowAssetGallery: (type: MediaType) => void;
  noteIndex: GraphiumIndex | null;
  /** 全ノードグラフ（全画面オーバーレイ）を開く */
  onShowGlobalGraph?: () => void;
  /** 全ノードグラフがアクティブか（ハイライト用） */
  globalGraphActive?: boolean;
  onShowLabelGallery: (label: string) => void;
  /** 現在アクティブなメディアタイプ（ハイライト用） */
  activeAssetType: MediaType | null;
  /** プロセス一覧を開く。手順を持つノートが 1 件以上あるときだけ渡す */
  onShowProcessGallery?: () => void;
  /** プロセス一覧を表示中か（ハイライト用） */
  processGalleryActive?: boolean;
  /** 手順を持つノートの件数 */
  processCount?: number;
  /** 現在アクティブなラベル（ハイライト用） */
  activeLabel: string | null;
  /** ファイル一覧の読み込み中フラグ */
  filesLoading?: boolean;
  /** メモの件数 */
  memoCount?: number;
  /** メモセクションクリック時 */
  onShowMemos?: () => void;
  /** メモセクションがアクティブか */
  memosActive?: boolean;
  /** 残したつながりの数。1 件以上で「メモ」の下に行を出す */
  memoConnectionCount?: number;
  onShowMemoConnections?: () => void;
  memoConnectionsActive?: boolean;
  /** 記録の画面（残したものを残した順に見る）を開く。渡らなければ行を出さない */
  onShowRecords?: () => void;
  /** 記録の画面がアクティブか */
  recordsActive?: boolean;
  /** 外の AI から届き、承認を待っている素材の数（取り込みの行に添える） */
  intakePendingCount?: number;
  /** モバイル受信箱の未処理件数（<root>/Inbox/ にある未取り込みファイルの数） */
  mobileCount?: number;
  /** モバイル受信箱クリック時。未指定なら見出しごと非表示（web モード） */
  onShowMobile?: () => void;
  /** モバイル受信箱ビューがアクティブか */
  mobileActive?: boolean;
  /** Wiki カテゴリ別カウント */
  wikiCounts?: { summary: number; claim: number; atom: number; synthesis: number; topic?: number; answer?: number };
  /**
   * Atom（洞察）レイヤをサイドバーに表示するか（既定 true）。
   * 設定の features.insights（「洞察を使う」トグル）に従う。OFF のときは
   * サイドバーの Atom 行・件数を隠す（作成済みデータは消さない）。
   */
  showAtomLayer?: boolean;
  /**
   * 知見（Claims）が設定で有効かどうか（既定 true）。
   * 設定の features.claims（「知見を使う」トグル）に従う。OFF でも既存の知見
   * ページが 1 件以上残っていれば Claim 行は表示し続け（閲覧を維持）、0 件なら隠す
   * （2026-09-17 決定。show*Layer 系との違いは「件数があれば OFF でも見える」点）。
   */
  claimsEnabled?: boolean;
  /** Wiki リスト表示 */
  onShowWikiList?: (kind: WikiKind) => void;
  /** 現在アクティブな Wiki カテゴリ（ハイライト用） */
  activeWikiKind?: WikiKind | null;
  /**
   * AI バックエンドが利用可能か。
   * `null` = まだ判定中（デスクトップ版の sidecar 起動待ち）。判定中と到達不可を
   * 区別しないと、起動直後の数秒だけ web 版向けの「デスクトップ版を入手」が
   * 出てしまう（2026-08-26）。false なら AI セクションの中身を案内に差し替える。
   */
  aiAvailable?: boolean | null;
  /** Wiki ログ表示 */
  onShowWikiLog?: () => void;
  /** Wiki ヘルスチェック表示 */
  onShowWikiLint?: () => void;
  /** Log/Lint がアクティブか */
  activeWikiView?: "log" | "lint" | null;
  /**
   * 点検の「見てほしいことがある」印。undefined = 何も出さない（0 件、または
   * 前回の点検結果を既に開いて確認済み）。hasError のときだけ強めのセマンティック色を使う。
   */
  wikiLintBadge?: { count: number; hasError: boolean };
  /** Skill 件数 */
  skillCount?: number;
  /** Skill リスト表示 */
  onShowSkillList?: () => void;
  /** Skill セクションがアクティブか */
  skillActive?: boolean;
  /** テンプレート一覧を開く */
  onShowTemplateList?: () => void;
  /** テンプレート一覧がアクティブか */
  templateActive?: boolean;
  /** 保存した Python コードの一覧を開く（素材のタブ） */
  onShowSavedPython?: () => void;
  savedPythonActive?: boolean;
  /** 保存したコードの数（0 のときは件数を出さない） */
  savedPythonCount?: number;
  /** 保存した計算の式の一覧を開く（素材のタブ） */
  onShowSavedFormulas?: () => void;
  savedFormulasActive?: boolean;
  /** 保存した式の数（0 のときは件数を出さない） */
  savedFormulaCount?: number;
  /** カスタムブロックの一覧を開く（素材のタブ） */
  onShowCustomBlockShelf?: () => void;
  /** 棚がアクティブか */
  customBlockShelfActive?: boolean;
  /** 棚のまとまりの数（0 のときは件数を出さない） */
  customBlockCount?: number;
  /**
   * デスクトップでサイドバーを折り畳むハンドラ。
   * 渡されると右上に折り畳みボタンが表示される。モバイル Sheet では undefined のまま。
   */
  onCollapse?: () => void;
  /**
   * デスクトップでドラッグして変えた幅（useLeftSidebarWidth の widthStyle）。
   * undefined なら既定の md:w-64（256px）。モバイル Sheet では渡さない
   */
  widthStyle?: string;
  /** 右端に重ねる幅のドラッグハンドル（デスクトップだけ） */
  resizeHandle?: ReactNode;
  /** ゴミ箱を開く */
  onShowTrash?: () => void;
  /** ゴミ箱がアクティブか */
  trashActive?: boolean;
  /** ゴミ箱内のノート数 */
  trashCount?: number;
  /**
   * Library > Shared を開く（Phase 2c）。
   * shared root が未設定なら呼び出し側で undefined を渡し、項目自体を非表示にする。
   */
  /** 共有フォルダの画面を開く。tab は種類、scope は共有先（null は全部）、folder は中のフォルダ（null で外す）。省いたものは変えない */
  onShowSharedLibrary?: (tab?: SharedNavTab, scope?: string | null, folder?: string | null, keepNavOpen?: boolean) => void;
  /** 共有フォルダの画面のいまの状態（「共有」の側の行の選択・件数・共有先に使う。開くまでは無い） */
  sharedLibraryNav?: SharedNavState;
  /** Shared Library がアクティブか */
  sharedLibraryActive?: boolean;
  /** ノートに紐づかないチャットの一覧を開く。渡らなければ項目自体を出さない */
  onShowChatList?: () => void;
  /** チャット節（一覧 / 個別会話）がアクティブか */
  chatActive?: boolean;
  /** チャット件数 */
  chatCount?: number;
  /**
   * チャットのタブの中身（会話一覧 StandaloneChatNav）。渡すと「ノート / ナレッジ / 素材 / チャット」
   * の 4 つ目のタブになり、上段のチャットの行は出さない（チャット画面を開くとタブも追従する）。
   * 渡さないとき（モバイルの Sheet など）は従来どおり上段の行。タブ表示のときだけ効く
   */
  chatNav?: ReactNode;
  /** 検索（コマンドパレット）を開く。渡されたときだけヘッダーに検索ボタンを出す */
  onOpenSearch?: () => void;
  /**
   * 本文の組み方。"tabs"（採用）= 見に行く場所を ノート / ナレッジ / 素材 の 3 タブに分け、
   * チャットとモバイルはヘッダーの動詞列へ移す。"sections" = 旧来の節の縦並び。
   * 比較ストーリー用に残す（intakePlacement と同じ考え方）
   */
  layout?: "tabs" | "sections";
  /**
   * ノートのタブの並び（タブ表示のときだけ効く）。"notes-first"（採用・2026-12-06）= すべてのノートを
   * 先頭のふつうの行にし、開閉するのは見出し（ラベル・フォルダ）だけにする。プロセスとテンプレートは
   * メモの下の行（ノートのタブの中のまま。下段は増やさない）。"tools-first"（以前）= メモ → テンプレート・
   * プロセス → ラベル → すべてのノート（見出し兼フォルダの開閉）。比較ストーリー用に残す
   */
  notesOrder?: "tools-first" | "notes-first";
  /**
   * ラベルの節を左ナビに出さず、ステップの画面のタブに畳む（採用・2026-12-08）。
   * 中身はステップとその中身（インプット・ツール・パラメータ・アウトプット）だけで、
   * 「ステップ」が 2 か所に出ていたため。notes-first のときだけ効く。false は比較ストーリー用
   */
  labelsInSteps?: boolean;
  /** 初期タブ。保存値より優先する（ストーリー・テスト用） */
  defaultTab?: SidebarTab;
};

export type SidebarTab = "notes" | "knowledge" | "materials" | "chat";

/** 選択中タブを覚える localStorage キー */
const TAB_STORAGE_KEY = "graphium-sidebar-tab";

function readSavedTab(): SidebarTab | null {
  try {
    const v = localStorage.getItem(TAB_STORAGE_KEY);
    return v === "notes" || v === "knowledge" || v === "materials" || v === "chat" ? v : null;
  } catch {
    return null;
  }
}

/** 最後にタブが追従した画面の署名（セッション内。再マウントをまたいで手動のタブを守る） */
const SIGNATURE_STORAGE_KEY = "graphium-sidebar-tab-signature";

function readSavedSignature(): string | null {
  try {
    return sessionStorage.getItem(SIGNATURE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSavedSignature(sig: string): void {
  try {
    sessionStorage.setItem(SIGNATURE_STORAGE_KEY, sig);
  } catch {
    /* ignore */
  }
}

function writeSavedTab(tab: SidebarTab): void {
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tab);
  } catch {
    /* ignore */
  }
}

/**
 * セクションのまとまりを示す小さな見出し（IA 第 2 ラウンド E 案）。
 * セクション見出しよりさらに小さく薄い — ここは「どこにあるか」を示すだけで、
 * 押す場所ではないため。区切り線と一体にして、divider を別に置かない。
 */
function GroupLabel({ text, first = false }: { text: string; first?: boolean }) {
  return (
    <div className={first ? "px-4 pt-2 pb-1" : "px-4 pt-3 pb-1"}>
      <div className={first ? "" : "border-t border-sidebar-border/50 pt-2"}>
        <span className="text-[10px] text-sidebar-foreground/35">{text}</span>
      </div>
    </div>
  );
}
// ラベル色マッピング（NoteListView と同じ）
const LABEL_HEX: Record<string, string> = ownTable({
  procedure: "#5b8fb9",
  material: "#4B7A52",
  tool: "#c08b3e",
  attribute: "#c08b3e",
  // Output Entity は v3→v4 で "result" から改名。新キーが無いと色を失う
  output: "#c26356",
  result: "#c26356",
});

// メディアタイプ別のアイコンと表示順
// PDF は Documents タブに統合（FileText アイコンで表示）。PDF/Word/Excel 等を
// 「原本ファイル」として一括で扱うため、サイドバーに単独タブは置かない。
const MEDIA_NAV_ITEMS: { type: MediaType; icon: ReactNode }[] = [
  { type: "image", icon: <Image size={14} /> },
  { type: "document", icon: <FileText size={14} /> },
  // 装置の生データ（.csv / .dat 等）。読む物ではなく表にする物なので
  // Documents とは別の棚に置く
  { type: "data", icon: <Table size={14} /> },
  { type: "video", icon: <Video size={14} /> },
  { type: "audio", icon: <Volume2 size={14} /> },
  { type: "url", icon: <Link size={14} /> },
];

/** AI との会話。使う人が限られるので、素材のタブのいちばん下に置く */
const CONVERSATION_NAV_ITEM: (typeof MEDIA_NAV_ITEMS)[number] = { type: "conversation", icon: <MessagesSquare size={14} /> };

/** クイックメモのショートカット（判定は note-app.tsx の ⌘⇧M ハンドラ） */
const MEMO_SHORTCUT = ["mod", "shift", "M"];

// 左ナビ下端のアイコンの帯のボタン（設定・ゴミ箱・使い方・リリースノート）
function footerIconClass(active: boolean): string {
  return `relative flex-1 flex items-center justify-center h-7 rounded-md transition-colors ${
    active
      ? "text-primary bg-sidebar-accent/40"
      : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50"
  }`;
}
// 設定のアイコンの右上に付ける AI の接続の点
const footerDotClass = "absolute top-[calc(50%-10px)] left-1/2 ml-1 w-1.5 h-1.5 rounded-full";

export function FileSidebar({
  activeFileId,
  onSelect,
  onNewNote,
  onNewVoiceNote,
  onNewNoteFromTemplate,
  onNewMemo,
  onOpenIntake,
  intakePlacement = "twins",
  headerLayout = "pairedWideNote",
  recorderSlot,
  onBack,
  canGoBack,
  onRefresh,
  onShowReleaseNotes,
  onShowSettings,
  onAskHowTo,
  agentConfigured,
  recentNotes,
  onShowNoteList,
  noteListActive = false,
  selectedFolder = null,
  onSelectFolder,
  onSelectUnfiledFolder,
  emptyFolders,
  onCreateFolder,
  onFolderContextMenu,
  onRenameFolder,
  onDropNotesToFolder,
  mediaIndex,
  onShowAssetGallery,
  noteIndex,
  onShowGlobalGraph,
  globalGraphActive = false,
  onShowLabelGallery,
  activeAssetType,
  activeLabel,
  filesLoading = false,
  memoCount = 0,
  onShowMemos,
  memosActive = false,
  memoConnectionCount = 0,
  onShowMemoConnections,
  memoConnectionsActive = false,
  onShowRecords,
  recordsActive = false,
  mobileCount = 0,
  intakePendingCount = 0,
  onShowMobile,
  mobileActive = false,
  wikiCounts,
  // Atom（洞察）レイヤの表示可否。設定の features.insights（「洞察を使う」）に従う。
  // 既定は表示（design revision 2026-05-27 で default 昇格済み）。
  showAtomLayer = true,
  // 知見（Claims）が設定で有効かどうか。既定は有効（新規ユーザー以外は基本 true）。
  claimsEnabled = true,
  onShowWikiList,
  activeWikiKind,
  aiAvailable = true,
  onShowWikiLog,
  onShowWikiLint,
  wikiLintBadge,
  onShowProcessGallery,
  processGalleryActive,
  processCount = 0,
  activeWikiView,
  skillCount = 0,
  onShowSkillList,
  skillActive = false,
  onShowTemplateList,
  templateActive = false,
  onShowCustomBlockShelf,
  customBlockShelfActive = false,
  customBlockCount = 0,
  onShowSavedPython,
  savedPythonActive = false,
  savedPythonCount = 0,
  onShowSavedFormulas,
  savedFormulasActive = false,
  savedFormulaCount = 0,
  onCollapse,
  widthStyle,
  resizeHandle,
  onShowTrash,
  trashActive = false,
  trashCount = 0,
  onShowSharedLibrary,
  sharedLibraryActive = false,
  sharedLibraryNav,
  onShowChatList,
  chatActive = false,
  chatCount = 0,
  chatNav,
  onOpenSearch,
  layout = "tabs",
  notesOrder = "notes-first",
  labelsInSteps = true,
  defaultTab,
}: FileSidebarProps) {
  const meeting = useMeetingRecorder();
  const recording = meeting.phase === "recording" || meeting.phase === "stopping";
  // 声で書いている間も、同じ場所に同じ部品で出す（録音を優先）
  const voiceWriting = isVoiceWritingActive(useVoiceWriting());
  // 音声ノートはデスクトップ版だけ
  const voiceNoteHandler = isTauri() ? onNewVoiceNote : undefined;
  const t = useT();
  // mac は ⌘ ⇧ M に分離、Windows / Linux は Ctrl+Shift+M を 1 キャップ（横並び配置では出さない）
  const mediaCounts = mediaIndex ? countByType(mediaIndex, displayTypeOf) : null;

  // セクション右上に出す件数バッジの集計（メモは独立セクションに移したので含めない）
  const dataCount = useMemo(() => {
    if (!mediaCounts) return 0;
    return (mediaCounts.image ?? 0) + (mediaCounts.pdf ?? 0) + (mediaCounts.video ?? 0)
      + (mediaCounts.audio ?? 0) + (mediaCounts.url ?? 0);
  }, [mediaCounts]);

  // ノート見出し横に出す件数バッジ（人間が書いた active ノートのみ）
  // wiki/skill 派生は別カテゴリ、archive/trash は除外。
  const noteCount = useMemo(() => {
    if (!noteIndex) return 0;
    let n = 0;
    for (const note of noteIndex.notes) {
      if (note.wikiKind) continue;
      if (note.source === "skill") continue;
      if (note.deletedAt) continue;
      if (note.archivedAt) continue;
      n++;
    }
    return n;
  }, [noteIndex]);

  // フォルダ（noteContexts のフォルダ見せ）。集計規則は folder-tree-model に 1 本化してあり、
  // ノート一覧側（パンくずの親たどり）も同じものを使う
  // フォルダの「AI の扱い」の印（木の行に出す）
  const trustFile = useTrustFile();
  const folderTrustMarks = useMemo(() => folderMarksOf(trustFile), [trustFile]);
  const sharedEntryIds = useMemo(
    () => (noteIndex?.notes ?? []).flatMap((n) => (n.sharedEntryId ? [n.sharedEntryId] : [])),
    [noteIndex],
  );
  const goneSharedIds = useGoneSharedIds(sharedEntryIds);
  const folderData = useMemo(
    () => collectFolderSource(noteIndex?.notes ?? [], goneSharedIds),
    [noteIndex, goneSharedIds],
  );
  // 親フォルダ選択時に子を含めた文脈フィルタへ展開するためのツリー
  // （FolderTree も内部で組むが軽い計算なので二重でよしとする）
  const folderTree = useMemo(
    () => buildFolderTree(folderData.folders, emptyFolders ?? []),
    [folderData.folders, emptyFolders],
  );
  // セクションヘッダの件数はフォルダ数（ラベルセクションが「種類数」を出す慣例に合わせる）
  const folderCount = useMemo(
    () => folderTree.reduce((sum, n) => sum + 1 + n.children.length, 0),
    [folderTree],
  );

  // 知見（Claims）行の表示可否。features.claims が OFF なら、既存のページがあっても隠す
  // （2026-12-17 決定。件数が一番多く、使わない人には並ぶだけになるため。データは消えない）。
  const showClaimLayer = claimsEnabled;

  // Skill はフッターに移したのでカウントには含めない。
  // synthesis（発想）はサイドバーに表示しないため total にも含めない（design revision 2026-05-27）。
  // showAtomLayer が false（features.insights OFF）のときは atom 件数も除く。
  // showClaimLayer が false（features.claims OFF）のときは claim 件数も除く。
  const aiTotalCount = useMemo(() => {
    const w = wikiCounts;
    return (
      (w?.topic ?? 0) + (w?.answer ?? 0) + (w?.summary ?? 0) + (showClaimLayer ? (w?.claim ?? 0) : 0) + (showAtomLayer ? (w?.atom ?? 0) : 0)
    );
  }, [wikiCounts, showAtomLayer, showClaimLayer]);

  // ラベルカウント（ギャラリーの行数 = 同ラベル内のユニーク preview / text 数）
  // Phase D-3-α: インライン由来のハイライト text もユニーク集計に合流する。
  //   block-level: preview 文字列単位
  //   インライン: ハイライト text 単位（複数ノートにまたがる同一 text は 1 行に集約される）
  const labelCounts = useMemo(() => {
    if (!noteIndex) return new Map<string, number>();
    const keySets = new Map<string, Set<string>>();
    const ensure = (label: string): Set<string> => {
      let s = keySets.get(label);
      if (!s) { s = new Set(); keySets.set(label, s); }
      return s;
    };
    for (const note of noteIndex.notes) {
      for (const l of blockLabelsForNames(note)) {
        ensure(l.label).add(`block::${l.preview}`);
      }
      if (note.inlineLabels) {
        for (const il of note.inlineLabels) {
          ensure(il.label).add(`inline::${il.text}`);
        }
      }
      // step コンテナも「ステップ」ラベルとして一覧に出す。
      // ハイライトラベルだけ並んで工程が並ばないと、同じ来歴系の入口なのに
      // 片方しか辿れない非対称になる（v6 で procedure block ラベルは
      // step ブロックに変換され labels には現れない）。
      for (const s of note.steps ?? []) {
        ensure("procedure").add(`step::${s.text}`);
      }
    }
    const counts = new Map<string, number>();
    for (const [label, keys] of keySets) {
      counts.set(label, keys.size);
    }
    return counts;
  }, [noteIndex]);
  const isTabs = layout === "tabs";
  const notesFirst = isTabs && notesOrder === "notes-first";
  // ヘッダーの入口を 2 段にまとめるか（提案の並び）。タブ表示のときだけ
  const pairedHeader = isTabs && headerLayout !== "stacked";
  // ノートを幅いっぱいに保つ並び（提案 B）
  const wideNote = headerLayout === "pairedWideNote";

  // ナレッジの節（タブ）を出す条件。従来ナレッジの節を出していた 3 つの場合の OR:
  // 起動待ち（デスクトップのみ）/ 到達不可が確定 / AI が使える（モデル登録済み or 既存データあり）。
  // タブにするときも、使えない人に空のタブを見せない
  const knowledgeAvailable =
    !!onShowWikiList &&
    ((aiAvailable === null && isTauri()) ||
      aiAvailable === false ||
      (!!aiAvailable && (agentConfigured || aiTotalCount > 0)));

  // 選択中のタブ。初期値は defaultTab → 保存値 → ノート
  const [tab, setTab] = useState<SidebarTab>(() => defaultTab ?? readSavedTab() ?? "notes");
  const uid = useId();
  const tabDomId = (id: SidebarTab) => `${uid}-tab-${id}`;
  const panelDomId = `${uid}-panel`;
  const chooseTab = useCallback((next: SidebarTab) => {
    setTab(next);
    writeSavedTab(next);
  }, []);
  // 誰のものを見るか（自分／共有）。共有フォルダを設定している端末のタブ表示でだけ切り替えを出す。
  // 保存しない: アプリを開き直したら「自分」から始める（共有のまま忘れて、自分のノートが無いと思わないように）
  const scopeAvailable = isTabs && !!onShowSharedLibrary;
  const [scope, setScope] = useState<"own" | "shared">("own");
  const inShared = scopeAvailable && scope === "shared";
  // チャットのタブを出すか（会話一覧が渡されているときだけ。モバイルの Sheet では出さない）。
  // 自分の側でも共有の側でも同じに出す: チャットは自分の記録と共有フォルダの両方を探すので、
  // どちらを眺めていても入口は同じ場所にある（共有の側で消すと、上段の行に跳んで形が変わる）
  const chatTabAvailable = isTabs && !!chatNav;
  // 出ないタブが選ばれているときは、ノートに落とす（保存値は触らない）
  const activeTab: SidebarTab =
    (tab === "knowledge" && !knowledgeAvailable) || (tab === "chat" && !chatTabAvailable) ? "notes" : tab;
  const sharedTargetOf = (id: SidebarTab): SharedNavTab =>
    id === "knowledge" ? "knowledge" : id === "materials" ? "asset" : "note";
  // 共有の側の行。自分の側と同じ棚分け: ノートのタブにノートとその道具、ナレッジ・素材はそれぞれのタブ
  // lineBefore: その行の上に細い線を引く（書いたものと、その道具を分ける）
  const sharedRowsOf = (id: SidebarTab): { tab: SharedNavTab; icon: ReactNode; lineBefore?: boolean }[] =>
    id === "knowledge"
      ? [{ tab: "knowledge", icon: <Sparkles size={14} /> }]
      : id === "materials"
        ? [{ tab: "asset", icon: <Image size={14} /> }]
        : notesFirst
          ? // 自分の側と同じ順（2026-12-06 見直し）: 主役のノートが先頭。提案は人が書いたものなので、
            // 自分の側のメモと同じ位置（ノートのすぐ下）。線の下は道具（プロセス → テンプレート → ラベル）
            [
              { tab: "note", icon: <FileText size={14} /> },
              { tab: "proposal", icon: <MessageSquare size={14} /> },
              { tab: "process", icon: <ListOrdered size={14} />, lineBefore: true },
              { tab: "template", icon: <LayoutTemplate size={14} /> },
              // ラベルはステップの画面のタブに畳んだ（共有ライブラリも同じ形）
              ...(labelsInSteps ? [] : [{ tab: "labels" as const, icon: <Tag size={14} /> }]),
            ]
          : // 以前の順（比較用。テンプレート → プロセス → ラベル → ノート）。提案は共有にしか無いので最後
            [
              { tab: "template", icon: <LayoutTemplate size={14} /> },
              { tab: "process", icon: <ListOrdered size={14} /> },
              { tab: "labels", icon: <Tag size={14} /> },
              { tab: "note", icon: <FileText size={14} /> },
              { tab: "proposal", icon: <MessageSquare size={14} /> },
            ];
  const sharedLibraryTab: SharedNavTab = sharedLibraryNav?.tab ?? "note";
  // 共有の側のフォルダの節。自分の側の「すべてのノート ▸ フォルダ」と同じ位置に置く。
  // - 共有先（共有フォルダ）が 2 件以上なら、共有先の行を並べる（どの種類にも効く）
  // - ノートのタブでは、その下に「中のフォルダ」（共有した人がノートに付けていたフォルダ）を並べる。
  //   共有先が 1 件だけなら、中のフォルダだけを並べる
  // 中のフォルダは共有先ごとに 8 件まで。残りは「残り n 件を表示」で開く
  const [sharedFoldersOpen, setSharedFoldersOpen] = useState<ReadonlySet<string>>(() => new Set());
  // 描くときに呼ぶ（下で定義する行の見た目 noteRowClass を使うため、ここでは組み立てない）
  const renderSharedFoldersSection = () => {
    const nav = sharedLibraryNav;
    if (!nav) return null;
    const multi = nav.folders.length > 1;
    const showInner = activeTab === "notes";
    const inner = nav.innerFolders ?? [];
    const innerOf = (root: string | null) =>
      root === null
        ? inner.flatMap((g) => g.folders)
        : (inner.find((g) => g.root === root)?.folders ?? []);
    const innerRows = (root: string | null, indent: boolean) => {
      const all = innerOf(root);
      const key = root ?? "__single";
      const open = sharedFoldersOpen.has(key);
      const shown = open ? all : all.slice(0, 8);
      return (
        <>
          {shown.map(({ value, count }) => {
            const active = sharedLibraryActive && nav.folder === value && (!multi || nav.scope === root);
            return (
              <button
                key={`${key}/${value}`}
                // もう一度押すと、フォルダの絞り込みを外す
                onClick={() => onShowSharedLibrary?.("note", multi ? root : undefined, active ? null : value)}
                className={`${noteRowClass(active)} ${indent ? "pl-7" : ""}`}
              >
                <span className="text-muted-foreground shrink-0"><Folder size={14} /></span>
                <span className="flex-1 text-left truncate">{value}</span>
                <span className="text-xs text-muted-foreground">{count}</span>
              </button>
            );
          })}
          {all.length > 8 && (
            <button
              onClick={() =>
                setSharedFoldersOpen((cur) => {
                  const next = new Set(cur);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  return next;
                })
              }
              className={`w-full rounded px-2 py-1 text-left text-xs text-sidebar-foreground/60 hover:text-sidebar-foreground ${indent ? "pl-7" : ""}`}
            >
              {open ? t("nav.foldersShowLess") : t("nav.foldersShowMore", { count: String(all.length - 8) })}
            </button>
          )}
        </>
      );
    };
    if (!multi) {
      if (!showInner || innerOf(null).length === 0) return null;
      return (
        <CollapsibleSection storageKey="shared-inner-folders" title={t("nav.folders")} defaultOpen={true}>
          {innerRows(null, false)}
        </CollapsibleSection>
      );
    }
    return (
      <CollapsibleSection storageKey="shared-scope" title={t("sidebar.shared")} defaultOpen={true}>
        {[null, ...nav.folders].map((f) => {
          const root = f?.root ?? null;
          return (
            <div key={root ?? "__all"}>
              <button
                // 共有先を選び直したら、中のフォルダの絞り込みは外す
                onClick={() => onShowSharedLibrary?.(undefined, root, null)}
                // 中のフォルダで絞っている間は、その行のほうを選択中にする（中のフォルダが並ばないタブでは、共有先を選択中に見せる）
                className={noteRowClass(sharedLibraryActive && (nav.scope ?? null) === root && (nav.folder === null || !showInner))}
              >
                <span className="text-muted-foreground shrink-0"><Library size={14} /></span>
                <span className="flex-1 text-left truncate">{f ? f.label : t("library.scope.all")}</span>
              </button>
              {showInner && root !== null && innerRows(root, true)}
            </div>
          );
        })}
      </CollapsibleSection>
    );
  };
  // 右の画面の側で種類が替わったら（共有の記録を直接開いたときなど）、左のタブも合わせる
  useEffect(() => {
    if (!inShared || !sharedLibraryActive) return;
    const want: SidebarTab = sharedLibraryTab === "knowledge" ? "knowledge" : sharedLibraryTab === "asset" ? "materials" : "notes";
    if (want !== activeTab) chooseTab(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedLibraryTab, inShared, sharedLibraryActive]);

  // 開いている画面に合わせてタブを切り替える。右の画面から「今どの棚にいるか」を導き、
  // 別の棚の画面を開いたとき（検索・リンク・戻る等）にサイドバーが追従する。
  // 依存を「画面を決める値の署名」にしているのは、画面はそのままで利用者が手でタブを
  // 切り替えたときに、effect が走って戻されないようにするため。
  // selectedFolder は判定にも署名にも使わない: 一覧を離れても null に戻らないため、
  // 一度フォルダを選ぶとチャットなど棚の無い画面でもノートのタブへ戻されてしまう。
  // フォルダを選べば noteListActive が立つので、それで足りる。
  // sharedLibraryActive も使わない: 共有フォルダの画面はどのタブからも開くので、
  // 「開いたらノートのタブへ」が残ると、ナレッジのタブで開いた直後にノートへ飛ばされる。
  // （共有の側のタブは、下の effect が右の画面の種類に合わせる）
  // どの棚でもない画面（ノートを開いている・チャット等）は何もせず、最後のタブのまま。
  const derivedTab: SidebarTab | null =
    chatActive && chatTabAvailable
      ? "chat"
      : activeWikiKind != null || activeWikiView != null
      ? "knowledge"
      : activeAssetType != null || savedFormulasActive || savedPythonActive || customBlockShelfActive
        ? "materials"
        : noteListActive || templateActive || processGalleryActive || activeLabel != null || memosActive || memoConnectionsActive
          ? "notes"
          : null;
  const screenSignature = [
    !!chatActive,
    activeWikiKind ?? "",
    activeWikiView ?? "",
    activeAssetType ?? "",
    memosActive,
    memoConnectionsActive,
    noteListActive,
    templateActive,
    customBlockShelfActive,
    savedFormulasActive,
    savedPythonActive,
    !!processGalleryActive,
    activeLabel ?? "",
  ].join("|");
  const lastSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    // 署名は sessionStorage に持つ。サイドバーは畳む・開く、モバイルの Sheet の開閉で
    // アンマウントされるので、ref だけだと再マウントのたびに手で選んだタブが上書きされる。
    // sessionStorage が使えないときだけ ref を控えにする
    const last = readSavedSignature() ?? lastSignatureRef.current;
    if (last === screenSignature) return;
    const first = last === null;
    lastSignatureRef.current = screenSignature;
    writeSavedSignature(screenSignature);
    // 初回は defaultTab（ストーリー・テストの指定）を上書きしない
    if (first && defaultTab) return;
    if (derivedTab) chooseTab(derivedTab);
    // derivedTab / defaultTab は署名から決まる（または初回だけ見る）値
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenSignature]);
  // 右の画面に合わせて、自分／共有も切り替える: 共有フォルダの画面を開いたら「共有」、
  // 自分の棚（ノート・ナレッジ・素材・チャット）を開いたら「自分」
  useEffect(() => {
    if (sharedLibraryActive) setScope("shared");
    else if (derivedTab) setScope("own");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedLibraryActive, screenSignature]);

  // 再読み込みは一瞬で終わることが多く、押せたのか分からない。
  // 終わるまで回し、早く終わっても 1 回転（animate-spin の 1 周 = 1 秒）は見せる。
  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    const minSpin = new Promise<void>((resolve) => setTimeout(resolve, 1000));
    try {
      await Promise.all([Promise.resolve(onRefresh()), minSpin]);
    } catch (e) {
      console.warn("sidebar refresh failed:", e);
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh, refreshing]);
  // 低い画面（下の 5 項目が中段と一緒にスクロールする）で、下にまだ項目があることを示すフェード用。
  // 一致する条件は下の入れ物の [@media(max-height:620px)] と、app.css の .gph-touch-short-scroll の条件にそろえる
  const { ref: sidebarScrollRef, moreBelow: sidebarMoreBelow } =
    useScrollMoreBelow("(max-height: 620px), (pointer: coarse) and (max-width: 767px) and (max-height: 820px)");
  // 取り込みの行。枠線を外した軽い 1 行（採用）/ 旧配置（比較用）。
  // タブ表示ではモバイルと同じ行に並ぶので flex-1 にする
  const intakeWidth = isTabs ? "flex-1 min-w-0" : "w-full";
  const intakeButton = onOpenIntake ? (
    intakePlacement === "twins" ? (
      // 枠線を外した軽い 1 行。存在は保ちつつ、視覚的な主張を「作る」より下げる
      <button
        onClick={onOpenIntake}
        data-tooltip={t("sidebar.intakeTooltip")}
        className={`${intakeWidth} flex items-center gap-2 rounded-lg px-3 py-1 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors`}
      >
        <FolderInput size={14} />
        <span>{t("sidebar.intake")}</span>
        {intakePendingCount > 0 && (
          <span className="ml-auto">
            <PendingOfferCount count={intakePendingCount} />
          </span>
        )}
      </button>
    ) : (
      // 旧配置（比較用）: 3 本目として同じ見た目のボタン
      <button
        onClick={onOpenIntake}
        data-tooltip={t("sidebar.intakeTooltip")}
        className={`${intakeWidth} text-left rounded-lg px-3 py-1.5 text-sm font-medium border border-sidebar-border text-sidebar-foreground/85 bg-transparent hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors`}
      >
        {t("sidebar.intake")}
      </button>
    )
  ) : null;

  // モバイル受信箱（タブ表示では取り込みの行の右端）。件数は未処理がある間だけ
  const mobileButton = onShowMobile ? (
    <button
      onClick={onShowMobile}
      aria-label={t("mobile.title")}
      data-tooltip={t("mobile.title")}
      className={`gph-touch-icon ml-auto shrink-0 flex items-center gap-1 rounded-lg px-2 py-1 text-sm transition-colors hover:bg-sidebar-accent ${
        mobileActive ? "text-primary" : "text-sidebar-foreground/70 hover:text-sidebar-foreground"
      }`}
    >
      <Smartphone size={14} />
      {mobileCount > 0 && <span className="text-xs tabular-nums">{mobileCount}</span>}
    </button>
  ) : null;

  // ホーム（ヘッダー）。ノート・素材・メモ・AI のページを、種類をまたいで残した順に見る入口。
  // 「記録」は Graphium の中身ぜんぶを指す言葉なので、ナビの名前は「ホーム」にした（画面の中の見出しは「記録」）。
  // 取り込みと同じ軽い 1 行にする
  const recordsRow = onShowRecords ? (
    <button
      onClick={onShowRecords}
      data-tooltip={t("records.navHint")}
      className={`w-full flex items-center gap-2 rounded-lg px-3 py-1 text-sm transition-colors ${
        recordsActive
          ? "bg-primary/10 text-primary font-semibold"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
      }`}
    >
      <House size={14} />
      <span className="flex-1 text-left">{t("records.nav")}</span>
    </button>
  ) : null;

  // チャット（タブ表示ではヘッダー）。ノートに紐づかない会話の入口で、取り込みと同じ軽い 1 行
  // チャットのタブがあるときは出さない（会話一覧はタブの中）
  const chatRow = onShowChatList && !chatTabAvailable ? (
    <button
      onClick={onShowChatList}
      data-tooltip={t("sidebar.chatHint")}
      className={`w-full flex items-center gap-2 rounded-lg px-3 py-1 text-sm transition-colors ${
        chatActive
          ? "bg-primary/10 text-primary font-semibold"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
      }`}
    >
      <MessageSquare size={14} />
      <span className="flex-1 text-left">{t("sidebar.chat")}</span>
      {chatCount > 0 && (
        <span className="text-xs text-muted-foreground tabular-nums">{chatCount}</span>
      )}
    </button>
  ) : null;

  // ── 本文のまとまり（tabs / sections の両方から組み立てる） ──
  // 見た目と DOM は sections で従来と同じ。tabs では bare（見出し無し）で中身だけ出す
  const foldersBlock = (
    <>
        {onSelectFolder ? (
          <CollapsibleSection
            storageKey="folders"
            title={<span data-tooltip={t("nav.foldersTooltip")}>{t("nav.noteList")}</span>}
            defaultOpen={false}
            count={noteCount}
            onTitleClick={onShowNoteList}
            titleActive={noteListActive}
          >
            <FolderTree
              folders={folderData.folders}
              sharedFolders={folderData.sharedFolders}
              emptyFolders={emptyFolders}
              trustMarks={folderTrustMarks}
              unfiledCount={folderData.unfiledCount}
              selected={selectedFolder}
              // 一覧は開いたフォルダ自身のノートだけ（子フォルダは一覧の先頭に行として出す）
              onSelectFolder={(path) => onSelectFolder(path, [path])}
              onSelectUnfiled={onSelectUnfiledFolder}
              onCreateFolder={onCreateFolder}
              onFolderContextMenu={onFolderContextMenu}
              onRenameFolder={onRenameFolder}
              onDropNotes={onDropNotesToFolder}
              // 20 個を超えるようなフォルダ数でも他の棚（ラベル等）が押し出されないよう、
              // タブ表示では最上位 8 件で止めて「残りを表示」にする
              maxTopLevel={isTabs ? 8 : undefined}
            />
          </CollapsibleSection>
        ) : (
        <button
          onClick={onShowNoteList}
          className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 text-xs font-semibold transition-colors ${
            noteListActive
              ? "text-primary"
              : "text-sidebar-foreground/75 hover:text-sidebar-foreground"
          }`}
        >
          <span className="shrink-0 -ml-0.5" aria-hidden>
            <ArrowRight size={12} />
          </span>
          {/* 「ノート」でなく「すべてのノート」— 直下にフォルダが並ぶと、
              「ノート」ではフォルダとの包含関係（フォルダの中身もノート）が読めない。
              遷移先の一覧ヘッダのパンくずと同じ nav.noteList を使い、名前を一致させる。
              プロセス・メモは下にフォルダを持たないのでこの問題が無く、揃えない
              （見方の重複は左ナビ IA 第 2 ラウンドで扱う / design.md 2026-08-31） */}
          <span className="flex-1 text-left">{t("nav.noteList")}</span>
          {noteCount > 0 && (
            <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">{noteCount}</span>
          )}
        </button>

        )}
    </>
  );

  const chatLinkBlock = (
    <>
        {/* ①'' チャット（見出し風リンク） — ノートに紐づかない会話。すべてのノートと
            ナレッジの間に置く（ノートの一覧・AI が編む知識、どちらとも違う「対話」の置き場）。 */}
        {onShowChatList && (
          <button
            onClick={onShowChatList}
            data-tooltip={t("sidebar.chatHint")}
            className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 text-xs font-semibold transition-colors ${
              chatActive
                ? "text-primary"
                : "text-sidebar-foreground/40 hover:text-sidebar-foreground/70"
            }`}
          >
            <span className="shrink-0 -ml-0.5" aria-hidden>
              <ArrowRight size={12} />
            </span>
            <span className="flex-1 text-left">{t("sidebar.chat")}</span>
            {chatCount > 0 && (
              <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">{chatCount}</span>
            )}
          </button>
        )}
    </>
  );

  const templateLinkBlock = (
    <>
        {/* ①''' テンプレート（見出し風リンク） — 自分・共有・公式のテンプレートをまとめて見る一覧。
            チャットと同じ見出し風の並びで、矢印の代わりにテンプレートのアイコンを置く */}
        {onShowTemplateList && (
          <button
            onClick={onShowTemplateList}
            data-tooltip={t("sidebar.templatesHint")}
            className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 text-xs font-semibold transition-colors ${
              templateActive
                ? "text-primary"
                : "text-sidebar-foreground/40 hover:text-sidebar-foreground/70"
            }`}
          >
            <span className="shrink-0 -ml-0.5" aria-hidden>
              <LayoutTemplate size={12} />
            </span>
            <span className="flex-1 text-left">{t("sidebar.templates")}</span>
          </button>
        )}
    </>
  );

  const knowledgeBlock = (
    <>
        {/* ② ナレッジ（AI が編む脳）— Notes 直下に配置 */}
        {/* 到達性が未判定（null）の間は「起動中」だけを示す。ここで web 版向けの
            AiUpgradeNotice を出すと、デスクトップ版の起動直後の数秒間だけ
            「デスクトップ版を入手」が出るという矛盾した表示になる（2026-08-26）。
            節そのものは出しておくので、判定が付いても場所が動かない。
            web に待つバックエンドは無いので、この表示はデスクトップ版だけ。 */}
        {onShowWikiList && aiAvailable === null && isTauri() && (
          <CollapsibleSection
            storageKey="ai"
            bare={isTabs}
            title={(
              <span className="flex items-center gap-1">
                {t("sidebar.knowledge")}
                <Sparkles size={11} className="text-muted-foreground/60" />
              </span>
            )}
            defaultOpen={false}
          >
            <BackendStartingNotice />
          </CollapsibleSection>
        )}
        {/* 到達不可が確定。web はデスクトップ版への導線、デスクトップは
            バックエンドが起動しなかったということなので再起動の導線を出す。 */}
        {onShowWikiList && aiAvailable === false && (
          <CollapsibleSection
            storageKey="ai"
            bare={isTabs}
            title={(
              <span className="flex items-center gap-1">
                {t("sidebar.knowledge")}
                <Sparkles size={11} className="text-muted-foreground/60" />
              </span>
            )}
            defaultOpen={false}
          >
            {isTauri() ? <BackendUnavailableNotice /> : <AiUpgradeNotice variant="card" />}
          </CollapsibleSection>
        )}
        {/* AI モデル未登録（agentConfigured=false）ならナレッジセクション自体を隠す。
            ただし既存のナレッジデータが残っている場合は閲覧用に表示を維持する
            （モデルを消しただけで既存データへの導線が消えるとデータ喪失に見えるため）。 */}
        {onShowWikiList && aiAvailable && (agentConfigured || aiTotalCount > 0) && (
          <CollapsibleSection
            storageKey="ai"
            bare={isTabs}
            // 見出しに title ツールチップを付けて「ナレッジ」が何かを補足する。
            title={<span data-tooltip={t("sidebar.knowledgeHint")}>{t("sidebar.knowledge")}</span>}
            // 初見ユーザーには閉じた状態で出す（気軽さ優先 / サイドバーの圧迫を減らす）。
            // 既に開閉した既存ユーザーは localStorage("ai") の値が優先されるので影響を受けない。
            defaultOpen={false}
            count={aiTotalCount}
          >
            {(() => {
                // 話題 / 知見 / 洞察（Atom）の 3 種類を default 表示する。
                // 2026-05-27 の design revision で synthesis（発想）レイヤはサイドバーから
                // 非表示化（Cmd-K Composer 経由で再構築する想定）。既存 synthesis ファイルの
                // 物理データは保持されるが、ここからの動線は提供しない。
                // showAtomLayer が false（features.insights OFF）のときは atom 行も隠す。
                // showClaimLayer が false（features.claims OFF）のときは claim 行も隠す。
                // 要約（summary）の新規生成は停止済み（PR3。話題(topic)が役割を引き継ぐ）。
                // 新規ユーザーの導線には出さず、既存ファイルが 1 件以上残っているときだけ
                // 末尾に「以前の要約」として表示する（データが消えたように見えないため）。
                const kinds: WikiKind[] = ["topic" as WikiKind, "answer" as WikiKind]
                  .concat(showClaimLayer ? ["claim" as WikiKind] : [])
                  .concat(showAtomLayer ? ["atom" as WikiKind] : []);
                const summaryCount = wikiCounts?.summary ?? 0;
                if (summaryCount > 0) kinds.push("summary");
                return kinds.map((kind) => {
                  const count = kind === "summary" ? summaryCount : (wikiCounts?.[kind] ?? 0);
                  const label =
                    kind === "topic" ? t("wikiList.kindTopic")
                    : kind === "answer" ? t("wikiList.kindAnswer")
                    : kind === "summary" ? t("wikiList.kindSummary")
                    : kind === "claim" ? t("wikiList.kindClaim")
                    : t("wikiList.kindAtom");
                  // 各 kind の意味を title ツールチップで補足する（初見ユーザー向け）。
                  const hint =
                    kind === "topic" ? t("wikiList.kindTopicHint")
                    : kind === "answer" ? t("wikiList.kindAnswerHint")
                    : kind === "summary" ? t("wikiList.kindSummaryHint")
                    : kind === "claim" ? t("wikiList.kindClaimHint")
                    : t("wikiList.kindAtomHint");
                  return (
                    <button
                      key={kind}
                      onClick={() => onShowWikiList(kind)}
                      data-tooltip={hint}
                      className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                        activeWikiKind === kind
                          ? "bg-primary/10 text-primary font-semibold"
                          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                      }`}
                    >
                      <span className="text-muted-foreground shrink-0"><Bot size={14} /></span>
                      <span className="flex-1 text-left flex items-center gap-1.5">
                        {label}
                        {/* 有効性を検証中の機能（知見・洞察）には「実験的」の印（旧 "exp" バッジを置き換え） */}
                        {(kind === "claim" || kind === "atom") && <ExperimentalMark size="xs" />}
                      </span>
                      {count > 0 && (
                        <span className="text-xs text-muted-foreground">{count}</span>
                      )}
                    </button>
                  );
                });
              })()}
            {(onShowWikiLog || onShowWikiLint) && (
              <div className="flex items-center gap-1 px-2 pt-1">
                {onShowWikiLog && (
                  <button
                    onClick={onShowWikiLog}
                    data-tooltip={t("sidebar.wikiLogHint")}
                    aria-label={t("sidebar.wikiLog")}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-xs transition-colors ${
                      activeWikiView === "log"
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    }`}
                  >
                    <History size={12} />
                    <span>{t("sidebar.wikiLog")}</span>
                  </button>
                )}
                {onShowWikiLint && (
                  <button
                    onClick={onShowWikiLint}
                    data-tooltip={
                      wikiLintBadge
                        ? t("sidebar.wikiLintNeedsAttention", { count: String(wikiLintBadge.count) })
                        : t("sidebar.wikiLintHint")
                    }
                    aria-label={t("sidebar.wikiLint")}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-xs transition-colors ${
                      activeWikiView === "lint"
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    }`}
                  >
                    <Scissors size={12} />
                    <span>{t("sidebar.wikiLint")}</span>
                    {wikiLintBadge && wikiLintBadge.count > 0 && (
                      <span className={`text-xs ${wikiLintBadge.hasError ? "text-error" : "text-muted-foreground"}`}>
                        {wikiLintBadge.count}
                      </span>
                    )}
                  </button>
                )}
              </div>
            )}
          </CollapsibleSection>
        )}
    </>
  );

  const externalBlock = (
    <>
        {/* ── グループ見出し ──
            モバイルも共有ストレージも設定されていなければ、見出しごと出さない。
            中身が 1 つも無いグループだけが残ると、設定していない機能の存在を
            見出しだけで匂わせることになるため。 */}
        {(onShowMobile || onShowSharedLibrary) && (
          <GroupLabel text={t("sidebar.groupExternal")} />
        )}

        {/* ②'' モバイル（見出し風リンク） — メモと対の独立見出し。
            同期フォルダ <root>/Inbox/ の受信箱（未取り込みファイル）ビューへ遷移する。
            件数は「未処理件数」= これから捌く数。取り込むと素材になり、ここからは消える。
            受信箱は Tauri 専用なので、web では onShowMobile が渡らず見出しごと消える。
            mb-1.5 でナレッジ節との間隔を確保する（この見出しが節の最後）。 */}
        {onShowMobile && (
          <button
            onClick={onShowMobile}
            className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 mb-1.5 text-xs font-semibold transition-colors ${
              mobileActive
                ? "text-primary"
                : "text-sidebar-foreground/75 hover:text-sidebar-foreground"
            }`}
          >
            <span className="shrink-0 -ml-0.5" aria-hidden>
              <ArrowRight size={12} />
            </span>
            <span className="flex-1 text-left">{t("mobile.title")}</span>
            {mobileCount > 0 && (
              <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">{mobileCount}</span>
            )}
          </button>
        )}

        {/* Library セクション（Phase 2c — Shared root が設定されていれば表示） */}
        {onShowSharedLibrary && (
          <CollapsibleSection
            storageKey="library"
            title={<span data-tooltip={t("sidebar.libraryHint")}>{t("sidebar.library")}</span>}
            defaultOpen={false}
          >
            <button
              // クリックイベントを tab 引数として渡さないよう、引数無しで呼ぶ
              onClick={() => onShowSharedLibrary()}
              className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                sharedLibraryActive
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
              }`}
            >
              <span className="text-muted-foreground shrink-0"><Library size={14} /></span>
              <span className="flex-1 text-left">{t("sidebar.shared")}</span>
            </button>
          </CollapsibleSection>
        )}
    </>
  );

  const memoRows = (
    <>
            {/* メモは自分の言葉なので、タブ表示ではノートの側に置く（2026-12-05）。1 列の並びでは素材の中のまま（E 案） */}
            {onShowMemos && (
              // 行全体が「メモ一覧を開く」ボタン。作成の ＋ は入れ子ボタンを避けて兄弟の絶対配置にする。
              // hover と選択中に出し、hover の無い端末（モバイル）では常に出す。0 件でも行は消さない。
              // 件数と ＋ は同じ右端に来る。hover で出るときは件数と入れ替え、出しっぱなしのとき
              // （選択中・モバイル）は行の右に ＋ の分を空けて件数をその左に置く（重ねると字が崩れる）
              <div className="group relative">
                <button
                  onClick={onShowMemos}
                  className={`w-full flex items-center gap-2 pl-2 py-1 rounded text-sm transition-colors ${
                    onNewMemo ? "gph-touch-room-row " : ""
                  }${
                    !onNewMemo ? "pr-2" : memosActive ? "pr-7" : "pr-7 md:pr-2 md:[@media(hover:none)]:pr-7"
                  } ${
                    memosActive
                      ? "bg-primary/10 text-primary font-semibold"
                      : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  }`}
                >
                  <span className="text-muted-foreground shrink-0"><StickyNote size={14} /></span>
                  <span className="flex-1 text-left">{t("memo.title")}</span>
                  {memoCount > 0 && (
                    <span
                      className={`text-xs text-muted-foreground ${onNewMemo && !memosActive ? "md:group-hover:invisible" : ""}`}
                    >
                      {memoCount}
                    </span>
                  )}
                </button>
                {onNewMemo && (
                  <button
                    type="button"
                    onClick={onNewMemo}
                    aria-label={t("sidebar.newMemoTooltip", { shortcut: formatShortcut(MEMO_SHORTCUT, { macSeparator: "+" }) })}
                    data-tooltip={t("sidebar.newMemoTooltip", { shortcut: formatShortcut(MEMO_SHORTCUT, { macSeparator: "+" }) })}
                    className={`gph-touch-action gph-touch-target absolute right-1 top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-opacity ${
                      memosActive
                        ? "opacity-100"
                        : "gph-touch-show opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
                    }`}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </div>
            )}
            {/* 残したつながり。メモのすぐ下に、同じ並びで置く（字下げしない）。1 件残すまでは出さない */}
            {onShowMemos && onShowMemoConnections && memoConnectionCount > 0 && (
              <button
                onClick={onShowMemoConnections}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                  memoConnectionsActive
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                }`}
              >
                <span className="text-muted-foreground shrink-0"><Spline size={14} /></span>
                <span className="flex-1 text-left">{t("memoConnection.nav")}</span>
                <span className="text-xs text-muted-foreground">{memoConnectionCount}</span>
              </button>
            )}
    </>
  );

  // 使い回すために作ったもの（計算の式・Python コード・カスタムブロック）の行。素材の種類の並びの続きに、見出しを付けずに出す。
  // 種類の行と同じく、0 件でも行は出し、件数だけ出さない
  const materialRowClass = (active: boolean) =>
    `w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
      active
        ? "bg-primary/10 text-primary font-semibold"
        : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
    }`;
  const madeRows = (
    <>
      {onShowSavedFormulas && (
        <button onClick={onShowSavedFormulas} data-tooltip={t("sidebar.savedFormulasHint")} className={materialRowClass(savedFormulasActive)}>
          <span className="text-muted-foreground shrink-0"><Calculator size={14} /></span>
          <span className="flex-1 text-left">{t("savedFormulas.title")}</span>
          {savedFormulaCount > 0 && <span className="text-xs text-muted-foreground">{savedFormulaCount}</span>}
        </button>
      )}
      {onShowSavedPython && (
        <button onClick={onShowSavedPython} data-tooltip={t("sidebar.savedPythonHint")} className={materialRowClass(savedPythonActive)}>
          <span className="text-muted-foreground shrink-0"><Terminal size={14} /></span>
          <span className="flex-1 text-left">{t("savedPython.title")}</span>
          {savedPythonCount > 0 && <span className="text-xs text-muted-foreground">{savedPythonCount}</span>}
        </button>
      )}
      {onShowCustomBlockShelf && (
        <button onClick={onShowCustomBlockShelf} data-tooltip={t("sidebar.customBlocksHint")} className={materialRowClass(customBlockShelfActive)}>
          <span className="text-muted-foreground shrink-0"><AppWindow size={14} /></span>
          <span className="flex-1 text-left">{t("sidebar.customBlocks")}</span>
          {customBlockCount > 0 && <span className="text-xs text-muted-foreground">{customBlockCount}</span>}
        </button>
      )}
    </>
  );

  const mediaRow = ({ type, icon }: (typeof MEDIA_NAV_ITEMS)[number]) => {
    // Documents タブには PDF も含まれる（mediaType の内部区別は維持しつつ UI 上で統合）
    const count = type === "document"
      ? (mediaCounts?.document ?? 0) + (mediaCounts?.pdf ?? 0)
      : mediaCounts?.[type] ?? 0;
    // カウント 0 でも表示（将来のアップロードに備える）
    return (
      <button
        key={type}
        onClick={() => onShowAssetGallery(type)}
        className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
          activeAssetType === type
            ? "bg-primary/10 text-primary font-semibold"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
        }`}
      >
        <span className="text-muted-foreground shrink-0">{icon}</span>
        <span className="flex-1 text-left">{t(`asset.type.${type}`)}</span>
        {count > 0 && (
          <span className="text-xs text-muted-foreground">{count}</span>
        )}
      </button>
    );
  };

  const materialsBlock = (
    <>
        {/* ③ 素材（旧: データ） */}
        <CollapsibleSection
          storageKey="data"
          bare={isTabs}
          // 「素材」は名前だけでは中身が分かりにくいので説明を添える（design.md「ヒントの 3 種類」）
          title={<span data-tooltip={t("sidebar.materialsHint")}>{t("asset.dataSection")}</span>}
          defaultOpen={true}
          count={dataCount}
        >
            {/* メモとつながり: 1 列の並びでは素材の中。タブ表示ではノートのタブの先頭に置く */}
            {!isTabs && memoRows}
          {MEDIA_NAV_ITEMS.map(mediaRow)}
          {madeRows}
          {mediaRow(CONVERSATION_NAV_ITEM)}
        </CollapsibleSection>
    </>
  );

  const processLinkBlock = (
    <>
        {/* ①' プロセス（見出し風リンク） — ノートの別の見方なので隣に置く。
            手順を書いたノートが 1 件も無いうちは出さない（progressive disclosure）。 */}
        {onShowProcessGallery && processCount > 0 && (
          <button
            onClick={onShowProcessGallery}
            className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 text-xs font-semibold transition-colors ${
              processGalleryActive
                ? "text-primary"
                : "text-sidebar-foreground/75 hover:text-sidebar-foreground"
            }`}
          >
            <span className="shrink-0 -ml-0.5" aria-hidden>
              <ArrowRight size={12} />
            </span>
            <span className="flex-1 text-left">{t("process.title")}</span>
            <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">
              {processCount}
            </span>
          </button>
        )}
    </>
  );

  const labelsBlock = (
    <>
        {/* ④ ラベル: 1 件以上付与されてから表示（progressive disclosure） */}
        {labelCounts.size > 0 && (
        <CollapsibleSection
          storageKey="labels"
          title={t("label.section")}
          // 最初は畳む（ノートのタブが長くなるので。開いた・畳んだは端末が覚える）
          defaultOpen={false}
          count={labelCounts.size}
        >
          {[...labelCounts.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([label, count]) => {
                const color = LABEL_HEX[label] ?? "#8fa394";
                return (
                  <button
                    key={label}
                    onClick={() => onShowLabelGallery(label)}
                    className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                      activeLabel === label
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    }`}
                  >
                    <span
                      className="inline-block w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="flex-1 text-left truncate">{getDisplayLabelName(label)}</span>
                    <span className="text-xs text-muted-foreground">{count}</span>
                  </button>
                );
              })}
        </CollapsibleSection>
        )}
    </>
  );

  // タブの「ノート」先頭の 2 行（素材タブの行と同じ見た目）。2 つとも出ないときは入れ物ごと出さない
  const noteRowClass = (active: boolean) =>
    `w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
      active
        ? "bg-primary/10 text-primary font-semibold"
        : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
    }`;
  // ラベルをステップの画面に畳んだので、手順が無くてもラベルがあれば入口を出す
  // （ラベルだけ付けたノートの一覧に辿り着けなくならないように）
  const labelsFolded = notesFirst && labelsInSteps;
  const showProcessRow =
    !!onShowProcessGallery && (processCount > 0 || (labelsFolded && labelCounts.size > 0));
  // ステップの画面はラベルの種類（#labels/<種類>）を開いているときも同じ行を選択中に見せる
  const stepsActive = !!processGalleryActive || (labelsFolded && activeLabel != null);
  // 共有フォルダの行（ボタン）。押したタブと同じ種類の共有分を開く。
  // 配置のルール: 共有フォルダは「長くなる一覧（フォルダ・ラベル）より上」に置く。
  // ノートのタブは下にフォルダとラベルが伸びて押し出されて見えなくなるので、テンプレート・
  // プロセスの次（3 行目）に並べる。ナレッジ・素材のタブは一覧の長さが決まっていて押し出されない
  // ので、区切り線の下の一番下（sharedRow）に置き、「上は自分のもの、下はチームのもの」にそろえる
  const sharedButton = (target: "note" | "knowledge" | "asset") =>
    onShowSharedLibrary ? (
      <button
        onClick={() => onShowSharedLibrary(target)}
        data-tooltip={t("sidebar.libraryHint")}
        className={noteRowClass(sharedLibraryActive)}
      >
        <span className="text-muted-foreground shrink-0"><Library size={14} /></span>
        <span className="flex-1 text-left">{t("sidebar.shared")}</span>
      </button>
    ) : null;
  const noteLinksBlock =
    onShowTemplateList || showProcessRow || onShowSharedLibrary ? (
      <CollapsibleSection storageKey="note-links" title="" bare>
        {onShowTemplateList && (
          <button
            onClick={onShowTemplateList}
            data-tooltip={t("sidebar.templatesHint")}
            className={noteRowClass(templateActive)}
          >
            <span className="text-muted-foreground shrink-0"><LayoutTemplate size={14} /></span>
            <span className="flex-1 text-left">{t("sidebar.templates")}</span>
          </button>
        )}
        {showProcessRow && (
          <button onClick={onShowProcessGallery} className={noteRowClass(!!processGalleryActive)}>
            <span className="text-muted-foreground shrink-0"><ListOrdered size={14} /></span>
            <span className="flex-1 text-left">{t("process.title")}</span>
            <span className="text-xs text-muted-foreground">{processCount}</span>
          </button>
        )}
        {!scopeAvailable && sharedButton("note")}
      </CollapsibleSection>
    ) : null;

  // ── notes-first（提案）の部品 ──
  // 先頭のまとまり: すべてのノート（主役・ふつうの行）→ メモ・つながり → 共有フォルダ。
  // 「すべてのノート」は行き先だけを持ち、フォルダの開閉は下の「フォルダ」の見出しが持つ
  // （1 つの行が行き先と見出しを兼ねると、主役が見出しの姿で一番下に来る）
  const notesFirstTopBlock = (
    <CollapsibleSection storageKey="notes-first-top" title="" bare>
      <button
        onClick={onShowNoteList}
        // フォルダを開いているあいだは、フォルダの行のほうを選択中に見せる
        className={noteRowClass(noteListActive && selectedFolder == null)}
      >
        <span className="text-muted-foreground shrink-0"><FileText size={14} /></span>
        <span className="flex-1 text-left">{t("nav.noteList")}</span>
        {noteCount > 0 && <span className="text-xs text-muted-foreground">{noteCount}</span>}
      </button>
      {memoRows}
      {/* 線の上は書いたもの、下はノートの見方（プロセス）と型（テンプレート）。どれも押すと画面が開く行。
          下段へ移す案は、下段が混み合うので取り下げた（下段は全部のタブをまたぐものだけ） */}
      {(showProcessRow || onShowTemplateList || (!scopeAvailable && onShowSharedLibrary)) && (
        <div className="!my-1.5 border-t border-sidebar-border/50" aria-hidden />
      )}
      {showProcessRow && (
        <button onClick={onShowProcessGallery} className={noteRowClass(stepsActive)}>
          <span className="text-muted-foreground shrink-0"><ListOrdered size={14} /></span>
          <span className="flex-1 text-left">{t("process.title")}</span>
          <span className="text-xs text-muted-foreground">{processCount}</span>
        </button>
      )}
      {onShowTemplateList && (
        <button
          onClick={onShowTemplateList}
          data-tooltip={t("sidebar.templatesHint")}
          className={noteRowClass(!!templateActive)}
        >
          <span className="text-muted-foreground shrink-0"><LayoutTemplate size={14} /></span>
          <span className="flex-1 text-left">{t("sidebar.templates")}</span>
        </button>
      )}
      {!scopeAvailable && sharedButton("note")}
    </CollapsibleSection>
  );
  // フォルダは開閉するだけの見出し（押しても画面は変わらない）。主な中身なので最初は開いておく
  const foldersOnlyBlock = onSelectFolder ? (
    <CollapsibleSection
      storageKey="folders"
      title={<span data-tooltip={t("nav.foldersTooltip")}>{t("nav.folders")}</span>}
      defaultOpen={true}
    >
      <FolderTree
        folders={folderData.folders}
        sharedFolders={folderData.sharedFolders}
        emptyFolders={emptyFolders}
        trustMarks={folderTrustMarks}
        unfiledCount={folderData.unfiledCount}
        selected={selectedFolder}
        onSelectFolder={(path) => onSelectFolder(path, [path])}
        onSelectUnfiled={onSelectUnfiledFolder}
        onCreateFolder={onCreateFolder}
        onFolderContextMenu={onFolderContextMenu}
        onRenameFolder={onRenameFolder}
        onDropNotes={onDropNotesToFolder}
        maxTopLevel={8}
      />
    </CollapsibleSection>
  ) : null;
  // ナレッジ・素材のタブの一番下の共有フォルダ。上の「自分のもの」と分ける細い線
  // （GroupLabel の線と同じ薄さ）つき。ナレッジの起動待ち・到達不可の案内の下でも出す
  const sharedRow = (target: "knowledge" | "asset") =>
    onShowSharedLibrary && !scopeAvailable ? (
      <>
        <div className="mx-4 mt-2 border-t border-sidebar-border/50" aria-hidden />
        <CollapsibleSection storageKey={`shared-link-${target}`} title="" bare>
          {sharedButton(target)}
        </CollapsibleSection>
      </>
    ) : null;

  // タブの列。ヘッダーの直下・スクロールする入れ物の外に置くので、中身をスクロールしても動かない。
  // タブを押しても右の画面は切り替えない（どの棚を眺めるかを選ぶだけ）
  const tabItems: { id: SidebarTab; label: string }[] = [
    { id: "notes", label: t("sidebar.tabNotes") },
    ...(knowledgeAvailable ? [{ id: "knowledge" as const, label: t("sidebar.knowledge") }] : []),
    { id: "materials", label: t("asset.dataSection") },
    ...(chatTabAvailable ? [{ id: "chat" as const, label: t("sidebar.chat") }] : []),
  ];

  return (
    <aside
      className="gph-touch relative w-full md:w-64 shrink-0 border-r border-sidebar-border bg-sidebar-background flex flex-col h-full"
      style={widthStyle ? { width: widthStyle } : undefined}
    >
      {/* 右端の幅のドラッグハンドル（デスクトップだけ）。aside の直下に置く（フックが親の実寸を読む） */}
      {resizeHandle}
      {/* ヘッダー */}
      <div className="p-4 border-b border-sidebar-border">
        <div className="flex items-center justify-between mb-3">
          {/* ロゴを押すとホームへ戻る（入口はホームのボタンが主で、こちらは作法としての近道） */}
          {recorderSlot || recording || voiceWriting ? (
            (recorderSlot ?? (recording ? <MeetingRecorderSidebar variant="inline" /> : <VoiceWritingSidebar variant="inline" />))
          ) : onShowRecords ? (
            <button onClick={onShowRecords} aria-label={t("records.nav")} className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              <BrandLockup className="h-7" />
            </button>
          ) : (
            <BrandLockup className="h-7" />
          )}
          <div className="gph-touch-icons flex items-center gap-2">
            {pairedHeader && !wideNote && mobileButton}
            {onBack && (
              <NavBackButton onBack={onBack} canGoBack={canGoBack ?? false} className="gph-touch-icon" />
            )}
            <button
              onClick={handleRefresh}
              aria-busy={refreshing}
              aria-label={t("sidebar.refresh")}
              data-tooltip={t("sidebar.refresh")}
              className="gph-touch-icon text-muted-foreground hover:text-foreground transition-colors"
            >
              <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
            </button>
            {onCollapse && (
              <button
                onClick={onCollapse}
                aria-label={t("tooltip.sidebarCollapse")}
                data-tooltip={t("tooltip.sidebarCollapse")}
                data-tooltip-usage={t("tooltip.sidebarShortcut", sidebarToggleShortcutParams())}
                className="gph-touch-icon text-muted-foreground hover:text-foreground transition-colors"
              >
                <PanelLeftClose size={14} />
              </button>
            )}
          </div>
        </div>
        {pairedHeader && (
          <>
            {/* 1 段目: 行き先。ホーム（残したものを振り返る）と検索（行き先へ飛ぶ）を対にして並べる。
                検索は入力欄ではなく ⌘K を開くボタンなので、幅いっぱいでなくてよい */}
            <div className="flex gap-1 mb-1">
              {onShowRecords && (
                <button
                  onClick={onShowRecords}
                  data-tooltip={t("records.navHint")}
                  aria-current={recordsActive ? "page" : undefined}
                  className={`shrink-0 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors ${
                    recordsActive
                      ? "border-primary/30 bg-primary/10 text-primary font-semibold"
                      : "border-sidebar-border text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  }`}
                >
                  <House size={14} className="shrink-0" />
                  <span>{t("records.nav")}</span>
                </button>
              )}
              {onOpenSearch && (
                <button
                  onClick={onOpenSearch}
                  className="flex-1 min-w-0 flex items-center gap-2 rounded-lg border border-sidebar-border px-2.5 py-1.5 text-sm text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
                >
                  <Search size={14} className="shrink-0" />
                  <span className="flex-1 min-w-0 truncate text-left">{t("sidebar.search")}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatShortcut(["mod", "K"])}</span>
                </button>
              )}
            </div>
            {wideNote ? (
              <>
                {/* 提案 B: ノートは幅いっぱい（いちばん大事な操作なので小さくしない）。
                    取り込みとモバイル受信箱は、その下の軽い 1 行 */}
                <NewNoteSplitButton
                  onNewNote={onNewNote}
                  onNewVoiceNote={voiceNoteHandler}
                  onNewNoteFromTemplate={onNewNoteFromTemplate}
                  recording={recording}
                  className="mb-1 w-full"
                />
                {(onOpenIntake || onShowMobile) && (
                  <div className="flex items-center gap-1">
                    {intakeButton}
                    {mobileButton}
                  </div>
                )}
              </>
            ) : (
              <>
            {/* 2 段目: 入れる。書く（ノート）と持ち込む（取り込み）を並べる。
                モバイル受信箱はここに置かない — ノートの分割ボタンと取り込みで幅を使い切り、
                3 つ並べると ▾ が取り込みに重なる。受信箱は「届いているものの知らせ」なので、
                ロゴの行の右（戻る・更新と同じ並び）に置く */}
            <div className="flex items-center gap-1">
              <NewNoteSplitButton
                onNewNote={onNewNote}
                onNewVoiceNote={voiceNoteHandler}
                onNewNoteFromTemplate={onNewNoteFromTemplate}
                recording={recording}
                className="flex-1 min-w-0"
              />
              {onOpenIntake && (
                <button
                  onClick={onOpenIntake}
                  data-tooltip={t("sidebar.intakeTooltip")}
                  aria-label={t("sidebar.intake")}
                  className="shrink-0 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
                >
                  <FolderInput size={14} className="shrink-0" />
                  <span>{t("sidebar.intakeShort")}</span>
                  <PendingOfferCount count={intakePendingCount} />
                </button>
              )}
            </div>
              </>
            )}
            {chatRow}
          </>
        )}
        {!pairedHeader && (
          <>
        {/* 検索: 「＋ ノート」の上。検索欄に見えるボタンで、押すとコマンドパレットが開く（⌘K）。
            探す入口を一番上に置くと、タブの中身（一覧）を辿らずに目的のノートへ行ける */}
        {isTabs && onOpenSearch && (
          <button
            onClick={onOpenSearch}
            className="w-full mb-1 flex items-center gap-2 rounded-lg border border-sidebar-border px-3 py-1.5 text-sm text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
          >
            <Search size={14} className="shrink-0" />
            <span className="flex-1 text-left">{t("sidebar.search")}</span>
            <span className="text-[10px] text-muted-foreground">{formatShortcut(["mod", "K"])}</span>
          </button>
        )}
        {/* 入口の列（design.md 決定事項ログ 2026-09-05 → 2026-10-20 で更新）:
            1 行目は「作る」= ノートの分割ボタン（本体は白紙ノート、▾ で白紙 / 音声ノート）。
            以前はメモとノートの双子ボタンだったが、ノートを作るボタンと素材（メモ）を作るボタンが
            混在し、▾ が増えてメモの文字が潰れたので、メモは素材の節の「メモ」行の ＋ に降格した。
            ⌘⇧M のショートカットは残す（判定は note-app.tsx。metaKey/ctrlKey 両対応）。
            ノートに ⌘⇧N を割り当てないのは、ブラウザの「新規シークレットウィンドウ」と衝突して
            preventDefault が効かないため。期待を裏切るより、サイドバーボタン経由に一本化する。
            2 行目は「持ち込む」の投入口。手元のファイルを入れる動詞で、ゼロから書くのではなく
            過去資産の再利用から始めるのが初回の推奨導線なので常設にする。ただし「作る」とは種類が
            違うので、枠線を外した軽い 1 行にしてアイコンで区別する。
            以前は 3 本を同じ見た目で縦に並べていたが場所を取りすぎるため、双子を横並びにした
            （比較は FileSidebar.ia.stories.tsx の IntakePlacementComparison。旧配置は
            intakePlacement="stacked" で比較用に残す）。
            パディングは py-1.5 で抑えて、ロゴが視覚的なトップにくるようにヒエラルキーを保つ。 */}
        {intakePlacement === "twins" ? (
          // メモのボタンは上段から外した（2026-10-20）。メモは素材の節の「メモ」行の ＋ から作る。
          // ⌘⇧M のショートカットは残る。
          <div className="flex gap-1 mb-1">
            <NewNoteSplitButton
              onNewNote={onNewNote}
              onNewVoiceNote={voiceNoteHandler}
              onNewNoteFromTemplate={onNewNoteFromTemplate}
              recording={recording}
              className="w-full"
            />
          </div>
        ) : (
          // 旧配置（比較用）: 双子を縦に並べる
          <>
            <NewNoteSplitButton
              onNewNote={onNewNote}
              onNewVoiceNote={voiceNoteHandler}
              onNewNoteFromTemplate={onNewNoteFromTemplate}
              recording={recording}
              className="mb-1 w-full"
            />
          </>
        )}
        {isTabs ? (
          // タブ表示: 取り込みの右端にモバイル。会話一覧を渡されていればチャットは 4 つ目のタブ
          // （design.md 2026-11-09）、渡されていなければ（モバイルの Sheet）その下にチャットの行
          <>
            {(onOpenIntake || onShowMobile) && (
              <div className="flex items-center gap-1">
                {intakeButton}
                {mobileButton}
              </div>
            )}
            {recordsRow}
            {chatRow}
          </>
        ) : (
          <>
            {intakeButton}
            {recordsRow}
          </>
        )}
          </>
        )}
      </div>

      {scopeAvailable && (
        <div
          role="radiogroup"
          aria-label={t("sidebar.scopeLabel")}
          className="shrink-0 mx-4 mt-2 flex rounded-md bg-sidebar-accent p-0.5"
        >
          {(["own", "shared"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={scope === id}
              onClick={() => {
                setScope(id);
                // 共有を選んだら、いまのタブと同じ種類の共有分を右に開く。
                // チャットのタブからは共有のノートへ（会話に共有分は無いので、タブもノートに移す）
                if (id === "shared") {
                  if (activeTab === "chat") chooseTab("notes");
                  onShowSharedLibrary?.(sharedTargetOf(activeTab === "chat" ? "notes" : activeTab), undefined, undefined, true);
                }
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-xs transition-colors ${
                scope === id
                  ? "bg-sidebar-background text-sidebar-foreground font-semibold shadow-sm"
                  : "text-sidebar-foreground/70 hover:text-sidebar-foreground"
              }`}
            >
              {id === "shared" && <Library size={12} className="shrink-0" />}
              {t(id === "own" ? "sidebar.scopeOwn" : "sidebar.scopeShared")}
            </button>
          ))}
        </div>
      )}
      {isTabs && (
        <div
          role="tablist"
          aria-label={t("sidebar.tabsLabel")}
          className="shrink-0 flex gap-0.5 px-4 pt-2 pb-1"
        >
          {tabItems.map(({ id, label }, index) => (
            <button
              key={id}
              id={tabDomId(id)}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              aria-controls={panelDomId}
              tabIndex={activeTab === id ? 0 : -1}
              onClick={() => {
                chooseTab(id);
                // 共有の側では、タブがそのまま共有フォルダの種類の切り替えになる。
                // チャットのタブだけは別: 会話一覧を出すだけで、右の画面は変えない
                if (inShared && id !== "chat") onShowSharedLibrary?.(sharedTargetOf(id), undefined, undefined, true);
              }}
              onKeyDown={(e) => {
                // ← → は端で折り返し、Home / End は先頭・末尾。選択とフォーカスを一緒に移す
                const n = tabItems.length;
                let to = -1;
                if (e.key === "ArrowRight") to = (index + 1) % n;
                else if (e.key === "ArrowLeft") to = (index - 1 + n) % n;
                else if (e.key === "Home") to = 0;
                else if (e.key === "End") to = n - 1;
                if (to < 0) return;
                e.preventDefault();
                const next = tabItems[to].id;
                chooseTab(next);
                document.getElementById(tabDomId(next))?.focus();
              }}
              // 幅は文字の長さに合わせて配り、余りを均等に足す（4 等分や広い余白だと英語の "Knowledge" が切れる。2026-11-09）
              className={`flex-auto min-w-0 truncate rounded-md px-0.5 py-1 text-xs transition-colors ${
                activeTab === id
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-sidebar-foreground/70 hover:bg-sidebar-accent"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* セクション一覧 — IA 第 2 ラウンド E 案（design.md 2026-09-03）。
          並べる軸は「何であるか（種類）」ではなく「どこにあるか（在り処）」:
            記録と知識: すべてのノート（中にフォルダ）→ ナレッジ
            外部連携:   モバイル → ライブラリ
            保管庫:     素材（中にメモ）→ プロセス → ラベル
          プロセスとラベルは将来その場でも作れるようにする方針なので、画像などと同じ
          「取っておいて使い回す部品」として素材と対等に並べる（素材の中に入れない）。
          見出し風リンク（→）は中身を持たない節で、シェブロンは出さない。 */}
      {/* 中段とフッターを 1 つの入れ物にまとめる。高い画面では今まで通り、中段だけが
          縮んでスクロールし、フッターは下に固定。高さが低い画面（max-height:620px。
          Windows 既定の 150% 表示は 660 でここに入らない）では入れ物のほうがスクロールし、
          フッター（2 行とアイコンの帯）が中段の末尾に付いてくる（固定のままだと中段が 3 行ほどしか
          見えなくなる）。DOM は 1 か所のまま CSS だけで切り替えるので、フォーカス順も
          読み上げも変わらない。ヘッダーは常に上に固定。
          スクロールできる間（下にまだ項目があるとき）だけ、入れ物の下端に薄いフェードを出す。
          macOS のオーバーレイ式スクロールバーは止まっていると消えるので、設定などが下にあることに
          気づけない。一番下までスクロールすると消える。高い画面（固定のとき）では出さない。 */}
      <div
        ref={sidebarScrollRef}
        className="gph-touch-short-scroll flex-1 min-h-0 flex flex-col [@media(max-height:620px)]:overflow-y-auto"
      >
      <div role={isTabs ? "tabpanel" : undefined} id={isTabs ? panelDomId : undefined} aria-labelledby={isTabs ? tabDomId(activeTab) : undefined} className="gph-touch-short-list flex-1 overflow-y-auto pb-2 [@media(max-height:620px)]:flex-none [@media(max-height:620px)]:overflow-y-visible">
        {isTabs && activeTab === "chat" ? (
          // チャットのタブ: 会話一覧（会話を押すとチャット画面で開く）。自分の側でも共有の側でも同じ
          chatNav
        ) : inShared ? (
          // 共有の側: 一覧は右の画面に出す。左は、いま何を見ているかの説明だけ
          <>
            <div className="px-4 pt-2 pb-1 space-y-0.5">
              {sharedRowsOf(activeTab).map(({ tab: target, icon, lineBefore }) => (
                <Fragment key={target}>
                  {lineBefore && <div className="!my-1.5 border-t border-sidebar-border/50" aria-hidden />}
                  <button
                    onClick={() => onShowSharedLibrary?.(target)}
                    className={noteRowClass(sharedLibraryActive && sharedLibraryTab === target)}
                  >
                    <span className="text-muted-foreground shrink-0">{icon}</span>
                    <span className="flex-1 text-left">{t(`library.tab.${target}`)}</span>
                    {(sharedLibraryNav?.counts[target] ?? 0) > 0 && (
                      <span className="text-xs text-muted-foreground">{sharedLibraryNav?.counts[target]}</span>
                    )}
                  </button>
                </Fragment>
              ))}
            </div>
            {renderSharedFoldersSection()}
            <p className="m-0 mx-4 mt-2 border-t border-sidebar-border/50 pt-2 text-xs leading-relaxed text-sidebar-foreground/60">
              {t("sidebar.sharedScopeNewNote")}
            </p>
          </>
        ) : isTabs ? (
          // タブ表示: 見出し（GroupLabel）は出さない。タブの名前が「どこにあるか」を示す
          activeTab === "notes" && notesFirst ? (
            // 提案: 主役（すべてのノート）が先頭。その下は開閉する見出しだけ（ラベルは畳んで 1 行、
            // フォルダは最上位 8 件で止まる）。行（押すと画面）が先、開閉する見出しが後
            <>
              {notesFirstTopBlock}
              {!labelsInSteps && labelsBlock}
              {foldersOnlyBlock}
            </>
          ) : activeTab === "notes" ? (
            // 並びは「長さの決まっているものが先、伸びる一覧が最後」。ラベルは多くても数行だが、
            // フォルダは増えるほど伸びるので、ラベルをフォルダの下に置くと押し出されて
            // スクロールしないと見えなくなる（共有フォルダを上へ移したのと同じ理由）。
            // ラベルの節は畳めるので、使わない人は 1 行にしておける
            <>
              {/* 上は自分の言葉（メモ・つながり）、区切り線の下はノートとその道具 */}
              {onShowMemos && (
                <>
                  <div className="px-4 pt-2 pb-1 space-y-0.5">{memoRows}</div>
                  <div className="mx-4 border-t border-sidebar-border/50" aria-hidden />
                </>
              )}
              {noteLinksBlock}
              {labelsBlock}
              {foldersBlock}
            </>
          ) : activeTab === "knowledge" ? (
            <>
              {knowledgeBlock}
              {sharedRow("knowledge")}
            </>
          ) : (
            <>
              {materialsBlock}
              {sharedRow("asset")}
            </>
          )
        ) : (
          <>
            {/* ── グループ見出し ── */}
            <GroupLabel text={t("sidebar.groupRecords")} first />
            {foldersBlock}
            {chatLinkBlock}
            {templateLinkBlock}
            {knowledgeBlock}
            {externalBlock}
            <GroupLabel text={t("sidebar.groupRepository")} />
            {materialsBlock}
            {processLinkBlock}
            {labelsBlock}
          </>
        )}
      </div>

      {/* フッター（メタ群: スキル・全体グラフの行と、設定・ゴミ箱・使い方・Release Notes のアイコンの帯） */}
      <div className="p-2 border-t border-sidebar-border space-y-0.5 shrink-0">
        {/* スキルは AI チャット / ingest への注入専用なので、AI が使えない
            （バックエンド未到達 or モデル未登録）ときは項目ごと隠す。
            データ自体は残るのでモデル再登録で復活する。 */}
        {onShowSkillList && aiAvailable && agentConfigured && (
          <button
            onClick={onShowSkillList}
            data-tooltip={t("sidebar.skillHint")}
            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors ${
              skillActive
                ? "text-primary font-semibold bg-sidebar-accent/40"
                : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50"
            }`}
          >
            <Wrench size={12} className="shrink-0" />
            <span className="flex-1 text-left">{t("sidebar.skill")}</span>
            {skillCount > 0 && (
              <span className="text-xs">{skillCount}</span>
            )}
          </button>
        )}
        {onShowGlobalGraph && (
          <button
            onClick={onShowGlobalGraph}
            data-tooltip={t("sidebar.globalGraphHint")}
            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors ${
              globalGraphActive
                ? "text-primary font-semibold bg-sidebar-accent/40"
                : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50"
            }`}
          >
            <Waypoints size={12} className="shrink-0" />
            <span className="flex-1 text-left">{t("sidebar.globalGraph")}</span>
          </button>
        )}
        {/* 設定・ゴミ箱・使い方・リリースノートはアイコンの帯 1 行にまとめる（2026-11-24 利用者の選択）。
            行が 6 つ並んで下段が長くなったため。名前はヒント（data-tooltip）と aria-label で出す。
            上の行（スキル・全体グラフ）があるときだけ細い線で分ける */}
        <div
          className={`flex items-center gap-0.5 ${
            (onShowSkillList && aiAvailable && agentConfigured) || onShowGlobalGraph
              ? "mt-1 pt-1 border-t border-sidebar-border/60"
              : ""
          }`}
        >
          <button
            onClick={onShowSettings}
            aria-label={t("common.settings")}
            data-tooltip={t("common.settings")}
            data-tooltip-usage={
              aiAvailable === null && isTauri()
                ? t("sidebar.backendStarting")
                : aiAvailable
                  ? agentConfigured ? t("sidebar.aiConnected") : t("sidebar.aiNotConfigured")
                  : undefined
            }
            className={footerIconClass(false)}
          >
            <SettingsIcon size={14} />
            {/* デスクトップ版の起動待ちの間も点の場所を確保しておく。判定が付いた
                瞬間に点が生えるより、灰色が色付く方が落ち着いて見える。 */}
            {aiAvailable === null && isTauri() && (
              <span aria-hidden className={`${footerDotClass} bg-muted-foreground/40 animate-pulse`} />
            )}
            {aiAvailable && (
              <span aria-hidden className={`${footerDotClass} ${agentConfigured ? "bg-emerald-500" : "bg-orange-400"}`} />
            )}
          </button>
          {onShowTrash && (
            <button
              onClick={onShowTrash}
              aria-label={trashCount > 0 ? `${t("nav.trashAndArchive")} (${trashCount})` : t("nav.trashAndArchive")}
              aria-current={trashActive ? "page" : undefined}
              data-tooltip={t("nav.trashAndArchive")}
              className={footerIconClass(trashActive)}
            >
              <Trash2 size={14} />
              {trashCount > 0 && (
                <span aria-hidden className="absolute top-[calc(50%-14px)] left-1/2 ml-1.5 min-w-3.5 px-0.5 rounded-full bg-sidebar-accent text-[10px] leading-3.5 text-center text-muted-foreground">
                  {trashCount > 99 ? "99+" : trashCount}
                </span>
              )}
            </button>
          )}
          {onAskHowTo && (
            <button
              onClick={onAskHowTo}
              aria-label={t("sidebar.askHowTo")}
              data-tooltip={t("sidebar.askHowTo")}
              data-tooltip-usage={t("sidebar.askHowToHint")}
              className={footerIconClass(false)}
            >
              <CircleHelp size={14} />
            </button>
          )}
          {/* ご意見を送る。「困ったら聞く」の隣に置き、いつでも見える場所から気軽に送れるようにする。
              アプリは何も送らず、版と OS を入れたフォームをブラウザで開くだけ */}
          <button
            onClick={() => void import("../features/app-help/feedback-url").then((m) => m.openFeedbackForm())}
            aria-label={t("sidebar.sendFeedback")}
            data-tooltip={t("sidebar.sendFeedback")}
            data-tooltip-usage={t("sidebar.sendFeedbackHint")}
            className={footerIconClass(false)}
          >
            <MessageSquareHeart size={14} />
          </button>
          <button
            onClick={onShowReleaseNotes}
            aria-label={t("sidebar.releaseNotes")}
            data-tooltip={t("sidebar.releaseNotes")}
            className={footerIconClass(false)}
          >
            <History size={14} />
          </button>
        </div>
      </div>
      {sidebarMoreBelow && (
        // 高さ 0 の sticky を入れ物の末尾に置き、その上端に向けてフェードを描く（スクロールしても
        // 入れ物の下端に居続ける）。クリックは通す
        <div aria-hidden className="pointer-events-none sticky bottom-0 h-0 shrink-0">
          <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-sidebar-background to-transparent" />
        </div>
      )}
      </div>
    </aside>
  );
}
