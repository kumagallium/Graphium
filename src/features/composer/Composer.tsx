// Cmd+K Composer — 「ノートを探す」「AI に質問する」を 1 つの入力欄に統合した
// Spotlight 風 UI（unified palette）。タブ分割せず、入力に応じて結果が並ぶ。
//
// 検索（Phase 1）:
//   - fm.noteIndex に対するタイトル / 見出し / ラベル / 作者の即時フィルタ
//   - `#xxx` でラベル絞り込み、`@xxx` で作者絞り込み
//   - 入力空のときは直近更新のノート・ナレッジを「最近のノート」「最近のナレッジ」として提示
//   - 一致 0 件のときは AI 質問アクションのみ提示
//   - BM25 / embedding / graph 近傍は別タスク（G-BM25 / G-GRAPHRAG）で hybrid 化
//
// 共有ライブラリ:
//   - 共有ルートに置かれたまま（fork していない）エントリを、題名 / 作者 / 本文で検索
//   - デスクトップ + 共有ルート設定済み + 設定の「AI と検索の対象に含める」が ON のときだけ
//   - 選ぶと Library の該当エントリを開く。エディタが出ていれば引用カードも挿せる
//
// メモ:
//   - captureIndex のメモを本文とフォルダ名で検索（索引は通さず、その場で照合）
//   - ナレッジの下に「メモ」セクションとして並べ、選ぶとメモのピークが開く
//   - 空入力・`#ラベル` / `@作者` 付きのクエリでは出さない
//
// 画像:
//   - fm.mediaIndex に対して、ファイル名 + OCR で読み取った画像内の文字で検索
//   - ノートの下に「画像」セクションとして並べ、選ぶと素材サイドピークが開く
//   - 空入力・`#ラベル` / `@作者` 付きのクエリでは出さない（ノートを探す文脈なので）
//
// AI 質問:
//   - 候補リスト最下段の「AI に聞く」アクション行を選んで Enter（または ⌘+Enter）
//   - 一致が無いときの素の Enter は AI に送らない。「記録で探す」行が先に光り、それも無ければ何もしない
//   - ノート行を選んで Enter ならジャンプ。ジャンプ用のハンドラがなければ AI に倒れる
//   - 渡す範囲の「このノート」は、ノートを開いているとき（hasOpenNote）だけ出す
//   - ただしエディタが出ているとき（onNoteOpenInPeek / onMediaOpenInPeek あり）は、ノート・素材行の
//     Enter・クリックで今のノートを開いたままサイドピークに開く（リンクの無いものを隣に置く。線は張らない）。
//     そこへ移る（ノートは全画面・素材はギャラリー）のは行の右端のボタンか ⇧+Enter
//   - `canAskAi=false`（ノートの編集面が出ていないところから開いたとき）は
//     AI 行を出さず検索専用にする。
//     送信先がその時開いているノートに紐づくため、質問だけは成立しない
//
// compose / insert-prov / insert-media の実装は呼び出し側（note-app.tsx）の
// composerSubmitRef に残しており、将来スラッシュメニューや別ショートカットから再利用できる。

import { hiddenKnowledgeKinds } from "../settings/store";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { History, Image as ImageIcon, LayoutGrid, Maximize2, Quote, Search, Sparkles, StickyNote } from "lucide-react";
import { useT } from "@/i18n";
import { KindIcon, MediaTypeIcon } from "../asset-browser/media-type-icon";
import type { ComposerMode, ComposerSubmission } from "./types";
import { DEFAULT_GROUNDING_SCOPE, type GroundingScope } from "../../lib/grounding-scope";
import { GroundingScopeChip } from "./GroundingScopeChip";
import { WebSearchMissingHint } from "./WebSearchMissingHint";
import { useWebSearchAvailability } from "./use-web-search-availability";
import type { GraphiumIndex } from "../navigation/index-file";
import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import { getActiveProvider } from "../../lib/storage/registry";
import {
  searchNotes,
  searchMedia,
  searchShared,
  searchMemos,
  sharedEntryTitle,
  parseQuery,
  type SearchHit,
  type MediaHit,
  type SharedHit,
  type MemoHit,
} from "./search";
import type { CaptureEntry } from "../mobile-capture/capture-store";
import { collectLexicalHits } from "./lexical-hits";
import {
  SECTION_LIMITS,
  RECENT_SECTION_LIMITS,
  SEARCH_FETCH_LIMIT,
  sliceSection,
  type SectionKey,
} from "./sections";
import { useLexicalStatus } from "../lexical-search";
// 共有ライブラリは重い SharedLibraryView を巻き込まないよう、バレルではなくストアを直接引く
import { getSharedNoteContexts, useSharedLibrary } from "../sharing/shared-library-store";
import { getSharedRoot, getSharedAiEnabled } from "../../lib/storage/shared/config";
import { isTauri } from "../../lib/platform";
import type { SharedEntry } from "../../lib/storage/shared";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { formatShortcut } from "../../lib/shortcut-label";
import { VoiceInputButton } from "../voice-input/VoiceInputButton";
import { appendVoiceText } from "../voice-input/clean-text";

type ComposerProps = {
  open: boolean;
  /** 現状は常に "ask"。将来 UI 復活時のために型は残してある。 */
  mode: ComposerMode;
  prompt: string;
  onPromptChange: (value: string) => void;
  /** 将来用。現在の UI には呼び出す箇所がない。 */
  onModeChange?: (mode: ComposerMode) => void;
  onSubmit: (submission: ComposerSubmission) => void;
  onClose: () => void;
  /** ノート一覧（検索ソース） */
  noteIndex?: GraphiumIndex | null;
  /** ノート行を選んだときのジャンプハンドラ。未指定時は検索 UI を出さない */
  onNoteSelect?: (noteId: string, source: "human" | "ai" | "skill" | undefined) => void;
  /** 素材一覧（素材検索のソース）。ファイル名・OCR テキスト・索引済みテキスト（URL 抜粋 / PDF）で探す */
  mediaIndex?: MediaIndex | null;
  /** 素材行を選んだときのハンドラ。未指定時は素材セクションを出さない */
  onMediaSelect?: (entry: MediaIndexEntry) => void;
  /** 素材行を今のノートの横の素材サイドピークで開くハンドラ。
   *  指定すると素材行の既定（Enter・クリック）がこれになり、onMediaSelect は右端のボタンと ⇧+Enter に移る */
  onMediaOpenInPeek?: (entry: MediaIndexEntry) => void;
  /** メモ一覧（メモ検索のソース）。本文とフォルダ名で探す。アーカイブ・ゴミ箱は検索側で除く */
  captures?: readonly CaptureEntry[] | null;
  /** メモ行を選んだときのハンドラ（メモのピークを開く）。未指定時はメモセクションを出さない */
  onMemoSelect?: (entry: CaptureEntry) => void;
  /** 共有エントリ行を選んだときのハンドラ（Library の該当エントリを開く）。
   *  未指定時は共有セクションを出さない */
  onSharedSelect?: (entry: SharedEntry) => void;
  /** 共有エントリの引用カードを今開いているノートに挿すハンドラ。
   *  canInsertCitation が true のときだけ行の右端にボタンを出す */
  onSharedInsertCitation?: (entry: SharedEntry) => void;
  /** エディタの編集面が出ていて引用カードを挿せる状態か（既定 false）。
   *  ⌘K を開いた時点で呼び出し側が判定して渡す（canAskAi と同じ流儀）。 */
  canInsertCitation?: boolean;
  /** ノート行を今のノートの横のサイドピークで開くハンドラ（リンクは記録しない）。
   *  指定するとノート行の既定（Enter・クリック）がこれになり、ジャンプは右端のボタンと ⇧+Enter に移る。
   *  未指定時はこれまでどおり既定がジャンプで、ボタンも出さない */
  onNoteOpenInPeek?: (noteId: string, source: "human" | "ai" | "skill" | undefined) => void;
  /** その行をサイドピークで開けるか。今開いているノート自身は false にする
   *  （同じノートを 2 つのエディタで開くと保存が競合する）。未指定時はすべて開ける */
  canOpenNoteInPeek?: (noteId: string) => boolean;
  /**
   * AI に質問できる状態か（既定 true）。
   * ノートの編集面が出ていないところから開いたときは false で、
   * AI 行を出さず検索専用にする。
   * 送信先（composerSubmitRef）が開いているノートに紐づくため。
   */
  canAskAi?: boolean;
  /** AI に添えられるノートを開いているか（箱を開いた時点の値）。
   *  false なら渡す範囲に「このノート」を出さず、内部参照で送る */
  hasOpenNote?: boolean;
  /**
   * いまの言葉で「記録」の画面を開く（残した順に並ぶ一覧の中で見る）。
   * ここは行き先へ飛ぶための場所、記録の画面は振り返るための場所で、役割を分けている。
   * 渡らなければ行を出さない。
   */
  onSeeInRecords?: (query: string) => void;
};

type ResultRow =
  | { kind: "note"; hit: SearchHit }
  | { kind: "knowledge"; hit: SearchHit }
  | { kind: "more"; section: SectionKey; count: number }
  | { kind: "memo"; hit: MemoHit }
  | { kind: "shared"; hit: SharedHit }
  | { kind: "media"; hit: MediaHit }
  | { kind: "records" }
  | { kind: "ask-ai" };

/** 行の見分け。候補が増減しても、選んだ行を追えるように番号の代わりに使う */
function rowKey(row: ResultRow): string {
  switch (row.kind) {
    case "note":
    case "knowledge":
      return `${row.kind}:${row.hit.entry.noteId}`;
    case "memo":
    case "shared":
      return `${row.kind}:${row.hit.entry.id}`;
    case "media":
      return `media:${row.hit.entry.fileId}`;
    case "more":
      return `more:${row.section}`;
    default:
      return row.kind;
  }
}

// 各段の表示件数・展開後の上限は sections.ts。検索は大きめの limit で呼び、ここで切る
// （総数が分からないと「さらに N 件」が出せない）

export function Composer(props: ComposerProps) {
  const {
    open,
    mode,
    prompt,
    onPromptChange,
    onSubmit,
    onClose,
    noteIndex,
    onNoteSelect,
    mediaIndex,
    onMediaSelect,
    onMediaOpenInPeek,
    captures,
    onMemoSelect,
    onSharedSelect,
    onSharedInsertCitation,
    canInsertCitation = false,
    onNoteOpenInPeek,
    canOpenNoteInPeek,
    canAskAi = true,
    hasOpenNote = false,
    onSeeInRecords,
  } = props;

  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  // IME 確定 Enter 判定（WebKit のイベント順対応。lib/ime-enter.ts 参照）
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  // 選んだ行（rowKey）。null は「まだ選んでいない」= 既定の行。番号で覚えると、候補が減ったときに
  // 同じ番号が AI の行に替わり、素の Enter で送ってしまう
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // キー操作で activeIndex が動いたときだけアクティブ行へスクロールする印
  // （マウスホバー由来で結果が跳ねないように）。結果領域の DOM はダイアログ ref から引く
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrollToActiveRef = useRef(false);
  // 「さらに N 件を表示」で展開した段。入力が変わる / 閉じるとリセットする
  const [expanded, setExpanded] = useState<ReadonlySet<SectionKey>>(() => new Set());
  // grounding スコープ（外部参照/内部参照/ノート内参照）。AI 送信時に何を根拠として渡すかを切り替える。
  const [pickedScope, setScope] = useState<GroundingScope>(DEFAULT_GROUNDING_SCOPE);
  // 選んだ値は残したまま、ノートが無いあいだだけ内部参照にする（次にノートから開けば戻る）
  const scope: GroundingScope = !hasOpenNote && pickedScope === "notes" ? "internal" : pickedScope;
  // 外部参照を選んだのに Web 検索手段（サブスクモデル/検索 MCP）が無い構成なら警告を出す。
  // × で閉じたらこのマウント中は再表示しない（構成を直せば条件ごと消える）。
  const webSearch = useWebSearchAvailability(scope === "external");
  const [webSearchHintDismissed, setWebSearchHintDismissed] = useState(false);

  // 語彙インデックス（BM25）の状態。索引が育つ / 作り直されると documents・generation が
  // 変わるので、それを依存に入れて本文ヒットを取り直す（打鍵していなくても結果が追いつく）
  const lexicalStatus = useLexicalStatus();
  const lexicalRevision = `${lexicalStatus.generation}:${lexicalStatus.documents}:${lexicalStatus.state}`;

  // 本文のヒット — noteId → 最良チャンク。ノートとナレッジは別々に引く
  // （片方の件数が多くても、もう片方の上位 200 件を押し出さないため）
  const noteBodyHits = useMemo(() => {
    if (!noteIndex || !onNoteSelect) return new Map();
    return collectLexicalHits(prompt, ["note"], { limit: SEARCH_FETCH_LIMIT });
    // lexicalRevision は索引の変化を拾うための依存
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt, noteIndex, onNoteSelect, lexicalRevision]);
  const wikiBodyHits = useMemo(() => {
    if (!noteIndex || !onNoteSelect) return new Map();
    return collectLexicalHits(prompt, ["wiki"], { limit: SEARCH_FETCH_LIMIT });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt, noteIndex, onNoteSelect, lexicalRevision]);

  // 素材テキスト（画像 OCR / URL 抜粋 / PDF）のヒット — fileId → 最良チャンク
  const assetHits = useMemo(() => {
    if (!mediaIndex || !onMediaSelect) return new Map();
    return collectLexicalHits(prompt, ["asset"], { limit: SEARCH_FETCH_LIMIT });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt, mediaIndex, onMediaSelect, lexicalRevision]);

  // 検索結果（純関数なので useMemo で十分）。
  // 自分のノート（human）とナレッジ等 AI のページ（ai）は別段に検索する。
  // 同じ枠で競わせると、数の多いトピックにノートが押し出されるため
  const allNoteHits = useMemo(() => {
    if (!noteIndex || !onNoteSelect) return [];
    return searchNotes(prompt, noteIndex.notes, {
      limit: SEARCH_FETCH_LIMIT,
      bodyHits: noteBodyHits,
      includeSources: ["human"],
    });
  }, [prompt, noteIndex, onNoteSelect, noteBodyHits]);
  const allKnowledgeHits = useMemo(() => {
    if (!noteIndex || !onNoteSelect) return [];
    // 使わない設定の種別（知見・洞察）は結果に並べない
    const hiddenKinds = hiddenKnowledgeKinds();
    const pages = noteIndex.notes.filter((n) => !n.wikiKind || !hiddenKinds.has(n.wikiKind));
    return searchNotes(prompt, pages, {
      limit: SEARCH_FETCH_LIMIT,
      bodyHits: wikiBodyHits,
      includeSources: ["ai"],
    });
  }, [prompt, noteIndex, onNoteSelect, wikiBodyHits]);

  // 共有ライブラリ — デスクトップ + 共有ルート設定済み + 設定 ON のときだけ出す。
  // localStorage を読むので、開いた瞬間に評価し直す（設定変更が次に開いたときに効く）。
  const sharedEnabled = useMemo(
    () => open && !!onSharedSelect && isTauri() && !!getSharedRoot() && getSharedAiEnabled(),
    [open, onSharedSelect],
  );
  const sharedLibrary = useSharedLibrary();

  // 共有エントリ本文のヒット — 共有エントリ id → 最良チャンク
  const sharedTextHits = useMemo(() => {
    if (!sharedEnabled) return new Map();
    return collectLexicalHits(prompt, ["shared"], { limit: SEARCH_FETCH_LIMIT });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt, sharedEnabled, lexicalRevision]);

  const allSharedHits = useMemo(() => {
    if (!sharedEnabled) return [];
    return searchShared(prompt, sharedLibrary.entries, {
      limit: SEARCH_FETCH_LIMIT,
      sharedHits: sharedTextHits,
      // 共有時点のフォルダ名でも当てる（手元のノートと同じ理由 "folder"）
      noteContextsOf: (entry) => getSharedNoteContexts(entry, sharedLibrary),
    });
  }, [prompt, sharedEnabled, sharedLibrary, sharedTextHits]);

  // 素材（ファイル名 + OCR で読み取った画像内の文字 + 索引済みテキスト）
  const allMediaHits = useMemo(() => {
    if (!mediaIndex || !onMediaSelect) return [];
    return searchMedia(prompt, mediaIndex.media, { limit: SEARCH_FETCH_LIMIT, assetHits });
  }, [prompt, mediaIndex, onMediaSelect, assetHits]);

  // メモ（本文 + フォルダ名）。短い文なので索引は通さず、その場で照合する
  const allMemoHits = useMemo(() => {
    if (!captures || !onMemoSelect) return [];
    return searchMemos(prompt, captures, { limit: SEARCH_FETCH_LIMIT });
  }, [prompt, captures, onMemoSelect]);

  const trimmed = prompt.trim();
  const isEmptyQuery = trimmed.length === 0;

  // 探している種類に、まだ一度も本文を読んでいない資料が残っているか。残っているあいだは
  // 結果の下に「増えることがある」と 1 行出し、0 件とは言い切らない。
  // `#ラベル` だけのように本文を探さない言葉では出さない
  const preparing =
    !!noteIndex &&
    !!onNoteSelect &&
    parseQuery(prompt).text.trim().length > 0 &&
    lexicalStatus.awaitingKinds.some((kind) => (kind === "asset" ? !!mediaIndex && !!onMediaSelect : kind !== "shared" || sharedEnabled));

  // 段ごとに表示件数で切る（残りは「さらに N 件を表示」）
  const limits = isEmptyQuery ? RECENT_SECTION_LIMITS : SECTION_LIMITS;
  const noteSlice = useMemo(
    () => sliceSection(allNoteHits, limits.notes, expanded.has("notes")),
    [allNoteHits, limits, expanded],
  );
  const knowledgeSlice = useMemo(
    () => sliceSection(allKnowledgeHits, limits.knowledge, expanded.has("knowledge")),
    [allKnowledgeHits, limits, expanded],
  );
  const memoSlice = useMemo(
    () => sliceSection(allMemoHits, limits.memos, expanded.has("memos")),
    [allMemoHits, limits, expanded],
  );
  const sharedSlice = useMemo(
    () => sliceSection(allSharedHits, limits.shared, expanded.has("shared")),
    [allSharedHits, limits, expanded],
  );
  const mediaSlice = useMemo(
    () => sliceSection(allMediaHits, limits.media, expanded.has("media")),
    [allMediaHits, limits, expanded],
  );
  const hits = noteSlice.visible;
  const knowledgeHits = knowledgeSlice.visible;
  const memoHits = memoSlice.visible;
  const sharedHits = sharedSlice.visible;
  const mediaHits = mediaSlice.visible;

  // 結果行を組み立てる: ノート一覧 + 画像 + 末尾のアクション（記録で探す・AI に聞く）
  const rows = useMemo<ResultRow[]>(() => {
    // 並び順は描画順と一致させる: ノート → ナレッジ → メモ → 共有 → 素材（各段の末尾に「さらに」）
    const list: ResultRow[] = hits.map((hit) => ({ kind: "note", hit }));
    if (noteSlice.more > 0) list.push({ kind: "more", section: "notes", count: noteSlice.more });
    for (const hit of knowledgeHits) {
      list.push({ kind: "knowledge", hit });
    }
    if (knowledgeSlice.more > 0) list.push({ kind: "more", section: "knowledge", count: knowledgeSlice.more });
    // メモは自分で書いたものなので、共有物・素材より先に見せる
    for (const hit of memoHits) {
      list.push({ kind: "memo", hit });
    }
    if (memoSlice.more > 0) list.push({ kind: "more", section: "memos", count: memoSlice.more });
    // 手元のノート・ナレッジの後、素材の前（他人の共有物より自分のノートを先に見せる）
    for (const hit of sharedHits) {
      list.push({ kind: "shared", hit });
    }
    if (sharedSlice.more > 0) list.push({ kind: "more", section: "shared", count: sharedSlice.more });
    for (const hit of mediaHits) {
      list.push({ kind: "media", hit });
    }
    if (mediaSlice.more > 0) list.push({ kind: "more", section: "media", count: mediaSlice.more });
    // 同じ言葉で記録の画面を開く行。AI の行より前に置く。一致が無いときの Enter は
    // 「もっと探す」に倒し、AI には送らない（探したかったのに AI に聞いてしまう取り違えを防ぐ。
    // 描画の順もこれに合わせる）
    if (!isEmptyQuery && onSeeInRecords) {
      list.push({ kind: "records" });
    }
    // 入力が非空のときだけ AI アクションを末尾に出す（空入力は履歴ビューとして純粋に保つ）
    if (!isEmptyQuery && canAskAi) {
      list.push({ kind: "ask-ai" });
    }
    return list;
  }, [
    hits, knowledgeHits, memoHits, sharedHits, mediaHits,
    noteSlice.more, knowledgeSlice.more, memoSlice.more, sharedSlice.more, mediaSlice.more,
    isEmptyQuery, canAskAi, onSeeInRecords,
  ]);

  // 入力が変わるたびに、AI の行を除いた先頭にハイライトを戻す。AI の行しか無いときは
  // どこも光らせない（素の Enter で AI に送らない。AI へは ↓ で選ぶか ⌘+Enter）
  const defaultIndex = rows.findIndex((r) => r.kind !== "ask-ai");
  useEffect(() => {
    setActiveKey(null);
  }, [prompt, open]);
  // 選んだ行が消えたときも既定の行に戻す
  const pickedIndex = activeKey === null ? -1 : rows.findIndex((r) => rowKey(r) === activeKey);
  const activeIndex = pickedIndex >= 0 ? pickedIndex : defaultIndex;
  const setActiveIndex = (i: number) => setActiveKey(rows[i] ? rowKey(rows[i]) : null);

  // キー操作でアクティブ行が動いたら、結果領域の見える範囲に入れる
  useEffect(() => {
    if (!scrollToActiveRef.current) return;
    scrollToActiveRef.current = false;
    dialogRef.current
      ?.querySelector<HTMLElement>('[data-composer-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, rows]);

  // 展開状態は入力が変わったら・閉じたらリセット
  useEffect(() => {
    setExpanded((prev) => (prev.size === 0 ? prev : new Set()));
  }, [prompt, open]);

  // 開いた瞬間にフォーカスし、残っている前の言葉は全部選ぶ（打てば置き換わり、Enter や矢印で前の結果も使える）
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [open]);

  // Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const handler = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  const submitAi = () => {
    if (!canAskAi) return;
    if (trimmed.length === 0) return;
    // 選んだ範囲（既定は DEFAULT_GROUNDING_SCOPE）で送る
    onSubmit({ mode, prompt: trimmed, scope });
  };
  // ノート・ナレッジ・素材行をサイドピークで開けるときだけ、開く関数を返す（その行の既定の動きになる）
  const peekActionFor = (row: ResultRow | undefined): (() => void) | undefined => {
    if (row?.kind === "media") {
      const entry = row.hit.entry;
      return onMediaOpenInPeek ? () => onMediaOpenInPeek(entry) : undefined;
    }
    if (!row || (row.kind !== "note" && row.kind !== "knowledge")) return undefined;
    if (!onNoteOpenInPeek) return undefined;
    const { noteId, source } = row.hit.entry;
    if (canOpenNoteInPeek && !canOpenNoteInPeek(noteId)) return undefined;
    return () => onNoteOpenInPeek(noteId, source);
  };

  /** 「さらに N 件を表示」で最初に見えるようになる行 */
  const firstHiddenRow = (section: SectionKey): ResultRow | undefined => {
    const pick = <T,>(all: readonly T[], shown: readonly T[], toRow: (hit: T) => ResultRow) =>
      all.length > shown.length ? toRow(all[shown.length]) : undefined;
    switch (section) {
      case "notes":
        return pick(allNoteHits, hits, (hit) => ({ kind: "note", hit }));
      case "knowledge":
        return pick(allKnowledgeHits, knowledgeHits, (hit) => ({ kind: "knowledge", hit }));
      case "memos":
        return pick(allMemoHits, memoHits, (hit) => ({ kind: "memo", hit }));
      case "shared":
        return pick(allSharedHits, sharedHits, (hit) => ({ kind: "shared", hit }));
      case "media":
        return pick(allMediaHits, mediaHits, (hit) => ({ kind: "media", hit }));
    }
  };

  const activateRow = (row: ResultRow) => {
    if (row.kind === "records") {
      onSeeInRecords?.(trimmed);
      return;
    }
    if (row.kind === "ask-ai") {
      submitAi();
      return;
    }
    const peek = peekActionFor(row);
    if (peek) {
      peek();
      return;
    }
    if (row.kind === "more") {
      // その段だけ展開し、新しく見えた先頭の行に移る
      scrollToActiveRef.current = true;
      const next = firstHiddenRow(row.section);
      setActiveKey(next ? rowKey(next) : null);
      setExpanded((prev) => new Set(prev).add(row.section));
      return;
    }
    if (row.kind === "memo") {
      onMemoSelect?.(row.hit.entry);
      return;
    }
    if (row.kind === "shared") {
      onSharedSelect?.(row.hit.entry);
      return;
    }
    if (row.kind === "media") {
      onMediaSelect?.(row.hit.entry);
      return;
    }
    if (onNoteSelect) {
      onNoteSelect(row.hit.entry.noteId, row.hit.entry.source);
    }
  };

  // 既定がサイドピークの行だけ、そこへ移る動き（ノートは全画面・素材はギャラリー）を別に返す
  //（右端のボタンと ⇧+Enter）
  const fullActionFor = (row: ResultRow | undefined): (() => void) | undefined => {
    if (!row || !peekActionFor(row)) return undefined;
    if (row.kind === "media") {
      const entry = row.hit.entry;
      return onMediaSelect ? () => onMediaSelect(entry) : undefined;
    }
    if (!onNoteSelect) return undefined;
    if (row.kind !== "note" && row.kind !== "knowledge") return undefined;
    const { noteId, source } = row.hit.entry;
    return () => onNoteSelect(noteId, source);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 日本語 IME 変換中は無視。
    // WebKit（Tauri）では確定 Enter が compositionend の後に keydown(13,
    // isComposing=false) として飛ぶため、共通ガード（composition 追跡 +
    // compositionend からの経過時間）で判定する。
    if (isImeKey(e)) return;

    if (e.key === "ArrowDown") {
      if (rows.length === 0) return;
      e.preventDefault();
      scrollToActiveRef.current = true;
      setActiveIndex(Math.min(rows.length - 1, activeIndex + 1));
    } else if (e.key === "ArrowUp") {
      if (rows.length === 0) return;
      e.preventDefault();
      scrollToActiveRef.current = true;
      setActiveIndex(Math.max(0, activeIndex - 1));
    } else if (e.key === "Enter") {
      // ⌘+Enter は常に AI 送信（従来動作の保持）
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault();
        submitAi();
        return;
      }
      // ⇧+Enter は既定がサイドピークの行を全画面で開く。それ以外の行は通常の Enter と同じ
      const full = e.shiftKey ? fullActionFor(rows[activeIndex]) : undefined;
      if (full) {
        e.preventDefault();
        full();
        return;
      }
      // 通常 Enter は選択行のアクション。選んでいる行が無ければ何もしない
      //（AI には倒さない。AI へは AI の行を選ぶか ⌘+Enter）
      e.preventDefault();
      const row = rows[activeIndex];
      if (row) activateRow(row);
    }
  };

  if (!open) return null;

  const sectionHeading = isEmptyQuery
    ? t("composer.search.recentHeading")
    : t("composer.search.notesHeading");
  const knowledgeHeading = isEmptyQuery
    ? t("composer.search.recentKnowledgeHeading")
    : t("composer.search.knowledgeHeading");
  const renderMoreRow = (section: SectionKey) => {
    const i = rows.findIndex((r) => r.kind === "more" && r.section === section);
    if (i < 0) return null;
    const row = rows[i];
    if (row.kind !== "more") return null;
    return (
      <MoreRow
        key={`more-${section}`}
        label={t("composer.search.showMore", { count: String(row.count) })}
        active={i === activeIndex}
        onMouseMove={() => setActiveIndex(i)}
        onClick={() => activateRow(row)}
      />
    );
  };

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-label={canAskAi ? t("composer.aria.dialog") : t("composer.aria.dialogSearchOnly")}
      aria-modal="true"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: "14vh",
      }}
    >
      {/* オーバーレイ */}
      <div
        onClick={onClose}
        style={{
          position: "absolute",
          inset: 0,
          background: "oklch(0.22 0.01 85 / 0.35)",
          backdropFilter: "blur(2px)",
        }}
      />

      {/* 本体 */}
      <div
        style={{
          position: "relative",
          width: "min(640px, calc(100vw - 32px))",
          background: "var(--paper)",
          border: "1px solid var(--rule)",
          borderRadius: "var(--r-3)",
          boxShadow: "var(--shadow-2)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          maxHeight: "70vh",
        }}
      >
        {/* 上段 — プロンプト入力（1 行 input。検索 UX では textarea より input が自然） */}
        <div
          style={{
            padding: "14px 16px 10px",
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              color: "var(--forest)",
              userSelect: "none",
            }}
            aria-hidden
          >
            {/* 検索の箱として見せる。AI が使えるときも AI のアイコンにはしない
                （AI の箱に見えて「トークンが切れると何もできない」と受け取られるのを避ける） */}
            <Search size={14} />
            <span
              style={{
                fontFamily: "ui-monospace, 'SF Mono', monospace",
                fontSize: 13,
              }}
            >
              »
            </span>
          </span>
          <input
            ref={inputRef}
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            {...compositionHandlers}
            onKeyDown={handleKeyDown}
            placeholder={t("composer.placeholderSearchOnly")}
            type="text"
            autoComplete="off"
            spellCheck={false}
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              outline: "none",
              background: "transparent",
              fontSize: 15,
              color: "var(--ink)",
              fontFamily: "inherit",
            }}
          />
          <VoiceInputButton
            onText={(text) => {
              onPromptChange(appendVoiceText(prompt, text));
              requestAnimationFrame(() => {
                const el = inputRef.current;
                if (!el) return;
                el.focus();
                el.setSelectionRange(el.value.length, el.value.length);
              });
            }}
            className="shrink-0"
          />
        </div>

        {/* 外部参照選択時、Web 検索手段が無い構成への警告（設定への導線つき・× で閉じられる） */}
        {canAskAi && scope === "external" && webSearch === "missing" && !webSearchHintDismissed && (
          <div style={{ padding: "0 16px 10px" }}>
            <WebSearchMissingHint onDismiss={() => setWebSearchHintDismissed(true)} />
          </div>
        )}

        {/* 結果リスト（onNoteSelect 未配線のときは出さない） */}
        {onNoteSelect && (hits.length > 0 || knowledgeHits.length > 0 || !isEmptyQuery) && (
          <div
            style={{
              borderTop: "1px solid var(--rule-2)",
              overflowY: "auto",
              flex: 1,
            }}
          >
            {/* 「ノート」セクション */}
            {hits.length > 0 && (
              <SectionHeading>{sectionHeading}</SectionHeading>
            )}
            {rows.map((row, i) => {
              if (row.kind === "note") {
                return (
                  <NoteRow
                    key={row.hit.entry.noteId}
                    hit={row.hit}
                    active={i === activeIndex}
                    onMouseMove={() => setActiveIndex(i)}
                    onClick={() => activateRow(row)}
                    onOpenFull={fullActionFor(row)}
                  />
                );
              }
              // ask-ai 行
              return null;
            })}
            {renderMoreRow("notes")}
            {noteSlice.hidden && expanded.has("notes") && <MoreHiddenNote />}

            {/* 「ナレッジ」セクション — AI が育てたページ（トピック等）。ノートとは別枠で数える */}
            {knowledgeHits.length > 0 && <SectionHeading>{knowledgeHeading}</SectionHeading>}
            {rows.map((row, i) => {
              if (row.kind !== "knowledge") return null;
              return (
                <NoteRow
                  key={row.hit.entry.noteId}
                  hit={row.hit}
                  active={i === activeIndex}
                  onMouseMove={() => setActiveIndex(i)}
                  onClick={() => activateRow(row)}
                  onOpenFull={fullActionFor(row)}
                />
              );
            })}
            {renderMoreRow("knowledge")}
            {knowledgeSlice.hidden && expanded.has("knowledge") && <MoreHiddenNote />}

            {/* 「メモ」セクション — 本文とフォルダ名で当たる。選ぶとメモのピークが開く */}
            {memoHits.length > 0 && (
              <SectionHeading>{t("composer.search.memosHeading")}</SectionHeading>
            )}
            {rows.map((row, i) => {
              if (row.kind !== "memo") return null;
              return (
                <MemoRow
                  key={row.hit.entry.id}
                  hit={row.hit}
                  active={i === activeIndex}
                  onMouseMove={() => setActiveIndex(i)}
                  onClick={() => activateRow(row)}
                />
              );
            })}
            {renderMoreRow("memos")}
            {memoSlice.hidden && expanded.has("memos") && <MoreHiddenNote />}

            {/* 「共有」セクション — 共有ルートに置かれたままのエントリ（fork 不要で開ける） */}
            {sharedHits.length > 0 && (
              <SectionHeading>{t("composer.search.sharedHeading")}</SectionHeading>
            )}
            {rows.map((row, i) => {
              if (row.kind !== "shared") return null;
              return (
                <SharedRow
                  key={row.hit.entry.id}
                  hit={row.hit}
                  active={i === activeIndex}
                  onMouseMove={() => setActiveIndex(i)}
                  onClick={() => activateRow(row)}
                  onInsertCitation={
                    canInsertCitation && onSharedInsertCitation
                      ? () => onSharedInsertCitation(row.hit.entry)
                      : undefined
                  }
                />
              );
            })}
            {renderMoreRow("shared")}
            {sharedSlice.hidden && expanded.has("shared") && <MoreHiddenNote />}

            {/* 「素材」セクション — ファイル名、OCR で読み取った画像内の文字、URL 抜粋 / PDF 本文で当たる */}
            {mediaHits.length > 0 && (
              <SectionHeading>{t("composer.search.assetsHeading")}</SectionHeading>
            )}
            {rows.map((row, i) => {
              if (row.kind !== "media") return null;
              return (
                <MediaRow
                  key={row.hit.entry.fileId}
                  hit={row.hit}
                  active={i === activeIndex}
                  onMouseMove={() => setActiveIndex(i)}
                  onClick={() => activateRow(row)}
                  onOpenInGallery={fullActionFor(row)}
                />
              );
            })}
            {renderMoreRow("media")}
            {mediaSlice.hidden && expanded.has("media") && <MoreHiddenNote />}

            {/* 一致 0 件 */}
            {!isEmptyQuery && !preparing && hits.length === 0 && knowledgeHits.length === 0 && memoHits.length === 0 && sharedHits.length === 0 && mediaHits.length === 0 && (
              <div
                style={{
                  padding: "10px 16px",
                  fontSize: 12,
                  color: "var(--ink-3)",
                }}
              >
                {t("composer.search.empty")}
              </div>
            )}

            {/* 「アクション」セクション（記録で探す）。AI の行は下端に固定して別に置く */}
            {!isEmptyQuery && onSeeInRecords && (
              <>
                <SectionHeading>{t("composer.search.actionsHeading")}</SectionHeading>
                {(() => {
                  const recordsIndex = rows.findIndex((r) => r.kind === "records");
                  if (recordsIndex < 0) return null;
                  return (
                    <RecordsRow
                      label={t("records.seeInRecords", { query: trimmed })}
                      active={recordsIndex === activeIndex}
                      onMouseMove={() => setActiveIndex(recordsIndex)}
                      onClick={() => onSeeInRecords(trimmed)}
                    />
                  );
                })()}
              </>
            )}
          </div>
        )}

        {/* 準備中の案内。結果の行ではない（↑↓・Enter の対象にしない）。結果の下に固定するので、
            消えても行の位置は動かない。読み上げの枠は出しっぱなしにして、出たときに 1 回だけ読ませる */}
        {onNoteSelect && !isEmptyQuery && (
          <div role="status" data-testid="composer-preparing" style={{ flexShrink: 0 }}>
            {preparing && (
              <div
                style={{
                  borderTop: "1px solid var(--rule-2)",
                  padding: "8px 16px",
                  fontSize: 12,
                  color: "var(--ink-3)",
                }}
              >
                {t("composer.search.preparing")}
              </div>
            )}
          </div>
        )}

        {/* AI に聞く: 結果が多くても流れないよう、箱の下端に固定する（↑↓ の順は rows の末尾のまま） */}
        {onNoteSelect && !isEmptyQuery && (() => {
          const askIndex = rows.findIndex((r) => r.kind === "ask-ai");
          if (askIndex < 0) return null;
          return (
            <div data-testid="composer-ask-ai-footer" style={{ flexShrink: 0, borderTop: "1px solid var(--rule-2)" }}>
              <AskAiRow
                query={trimmed}
                label={t("composer.search.askAi", { query: trimmed })}
                active={askIndex === activeIndex}
                onMouseMove={() => setActiveIndex(askIndex)}
                onClick={submitAi}
              />
              {/* 送る前に決める範囲（Web かナレッジか）。AI の行のすぐ下・右寄せ（行の外の別要素） */}
              <div
                data-testid="composer-ask-ai-scope"
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  padding: "0 16px 6px",
                }}
              >
                <GroundingScopeChip
                  value={scope}
                  onChange={setScope}
                  scopes={hasOpenNote ? undefined : ["external", "internal"]}
                  notesHintKey="composer.scope.attachedHint"
                />
              </div>
            </div>
          );
        })()}
      </div>
    </div>,
    document.body,
  );
}

// ── 内部コンポーネント ──

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        padding: "8px 16px 4px",
        fontSize: 10,
        color: "var(--ink-3)",
        fontFamily: "var(--mono)",
        textTransform: "uppercase",
        letterSpacing: "0.04em",
      }}
    >
      {children}
    </div>
  );
}

/** 展開しても出し切れない一致があるときの、選べない 1 行の注記 */
function MoreHiddenNote() {
  const t = useT();
  return (
    <div style={{ padding: "6px 16px", fontSize: 11, color: "var(--ink-3)" }}>
      {t("composer.search.moreHidden")}
    </div>
  );
}

/** 段の末尾の「さらに N 件を表示」行。選ぶとその段だけ展開する */
function MoreRow({
  label,
  active,
  onMouseMove,
  onClick,
}: {
  label: string;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseMove={onMouseMove}
      data-composer-active={active ? "true" : undefined}
      // ボタンにフォーカスを奪わせない（入力欄のキー操作を保つ。Windows WebView2 対策）
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        textAlign: "left",
        padding: "6px 16px",
        background: active ? "var(--paper-2)" : "transparent",
        border: "none",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
        cursor: "pointer",
        font: "inherit",
        fontSize: 12,
        color: "var(--ink-3)",
      }}
    >
      <span aria-hidden>…</span>
      <span>{label}</span>
    </button>
  );
}

type NoteRowProps = {
  hit: SearchHit;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
  /** 全画面へジャンプする。行の既定がサイドピークのときだけ渡す（undefined＝ボタンを出さない） */
  onOpenFull?: () => void;
};

/**
 * 「なぜこの行が出たか」の理由バッジ。今はフォルダ名で当たったときだけ出す
 * （題名にも本文にも見えない場所で当たっているので、印が無いと結果が不気味になる）。
 */
function FolderReasonBadge() {
  const t = useT();
  return (
    <span
      style={{
        fontSize: 10,
        color: "var(--ink-3)",
        flexShrink: 0,
        padding: "1px 5px",
        borderRadius: "var(--r-1)",
        border: "1px solid var(--rule-2)",
      }}
    >
      {t("nav.noteContexts")}
    </span>
  );
}

/**
 * ノート・ナレッジ 1 件の行。選ぶとそのノートへ移る（エディタが出ていればサイドピークで開く）。
 * 既定がサイドピークのときは右端に全画面ボタンを並べる（共有行と同じく、ボタンの入れ子を
 * 避けるため外枠は div にする）
 */
function NoteRow({ hit, active, onMouseMove, onClick, onOpenFull }: NoteRowProps) {
  const t = useT();
  const { entry, titleMatches, bodySnippet } = hit;
  const isWiki = entry.source === "ai";

  return (
    <div
      onMouseMove={onMouseMove}
      data-composer-active={active ? "true" : undefined}
      style={{
        display: "flex",
        alignItems: "center",
        background: active ? "var(--paper-2)" : "transparent",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
      }}
    >
      <button
        type="button"
        onClick={onClick}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          padding: bodySnippet
            ? `6px ${onOpenFull ? 8 : 16}px 6px 16px`
            : `8px ${onOpenFull ? 8 : 16}px 8px 16px`,
          background: "transparent",
          border: "none",
          cursor: "pointer",
          font: "inherit",
          color: "var(--ink)",
        }}
      >
        <span style={{ display: "inline-flex", flexShrink: 0, color: "var(--ink-3)" }}>
          <KindIcon kind={isWiki || entry.model ? "knowledge" : "note"} size={14} />
        </span>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: 1,
          }}
        >
          <span
            style={{
              fontSize: 13,
              lineHeight: 1.4,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            <HighlightedTitle title={entry.title} ranges={titleMatches} />
          </span>
          {/* 本文（語彙インデックス）で当たった箇所の抜粋 — 素材行の OCR 抜粋と同じ見た目 */}
          {bodySnippet && (
            <span
              style={{
                fontSize: 11,
                color: "var(--ink-3)",
                lineHeight: 1.4,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              <HighlightedTitle title={bodySnippet.text} ranges={bodySnippet.ranges} />
            </span>
          )}
        </span>
        {hit.reasons.includes("folder") && <FolderReasonBadge />}
        {entry.author && (
          <span
            style={{
              fontSize: 10,
              color: "var(--ink-3)",
              fontFamily: "var(--mono)",
              flexShrink: 0,
            }}
          >
            @{entry.author}
          </span>
        )}
        {/* 選択中の行だけに添える操作のヒント（横に開ける構成なら ⇧↵ の移動も案内） */}
        {active && (
          <span
            data-testid="composer-note-key-hint"
            style={{
              fontSize: 10,
              color: "var(--ink-4)",
              flexShrink: 0,
              whiteSpace: "nowrap",
            }}
          >
            {onOpenFull ? t("composer.note.keyHintPeek") : t("composer.note.keyHintOpen")}
          </span>
        )}
      </button>
      {onOpenFull && (
        <RowSideButton label={t("composer.note.openFull")} onClick={onOpenFull}>
          <Maximize2 size={13} aria-hidden />
        </RowSideButton>
      )}
    </div>
  );
}

/**
 * 行の右端に並べる小さな操作ボタン（ノート行の「全画面で開く」・素材行の「ギャラリーで開く」）。
 * 既定がサイドピークの行で、そこへ移るほうの動きを受け持つので ⇧+Enter を添えて案内する
 */
function RowSideButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-tooltip={`${label} (${formatShortcut(["shift", "Enter"], { macSeparator: "+" })})`}
      aria-label={label}
      style={{
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 28,
        height: 28,
        marginRight: 10,
        background: "transparent",
        border: "1px solid var(--rule-2)",
        borderRadius: "var(--r-1)",
        cursor: "pointer",
        color: "var(--ink-3)",
      }}
    >
      {children}
    </button>
  );
}

type SharedRowProps = {
  hit: SharedHit;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
  /** 引用カードを挿入する（エディタが出ていないときは undefined＝ボタンを出さない） */
  onInsertCitation?: () => void;
};

/** 行頭アイコン。共有 Library の種別タブと同じ見立て（ノート / ナレッジ / 素材） */
function sharedKind(entry: SharedEntry): string {
  if (entry.type === "knowledge") return "knowledge";
  if (entry.type === "reference") return "url";
  if (entry.type === "data-manifest") return "file";
  return "note";
}

/**
 * 種別バッジの i18n キー。Library の詳細パネル（SharedLibraryView）と同じ決め方で、
 * note / knowledge はタブ名、素材は media_type ごとの素材種別名を使う。
 */
function sharedTypeLabelKey(entry: SharedEntry): string {
  if (entry.type === "note") return "library.tab.note";
  if (entry.type === "knowledge") return "library.tab.knowledge";
  if (entry.type === "reference") return "asset.type.url";
  const mediaType = (entry.extra as Record<string, unknown> | undefined)?.media_type;
  return `asset.type.${typeof mediaType === "string" ? mediaType : "other"}`;
}

/**
 * 共有エントリ 1 件の行。選ぶと Library の該当エントリが開く（fork はしない）。
 * ノート・素材の行と違い、行そのもののボタンと引用挿入ボタンを横に並べるため、
 * 外枠は div にしてボタンの入れ子を避けている。
 */
function SharedRow({ hit, active, onMouseMove, onClick, onInsertCitation }: SharedRowProps) {
  const t = useT();
  const { entry, titleMatches, bodySnippet } = hit;
  const title = sharedEntryTitle(entry);
  const authorName = entry.author?.name ?? "";

  return (
    <div
      onMouseMove={onMouseMove}
      data-composer-active={active ? "true" : undefined}
      style={{
        display: "flex",
        alignItems: "center",
        background: active ? "var(--paper-2)" : "transparent",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
      }}
    >
      <button
        type="button"
        onClick={onClick}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          padding: bodySnippet ? "6px 8px 6px 16px" : "8px 8px 8px 16px",
          background: "transparent",
          border: "none",
          cursor: "pointer",
          font: "inherit",
          color: "var(--ink)",
        }}
      >
        <span style={{ display: "inline-flex", flexShrink: 0, color: "var(--ink-3)" }}>
          <KindIcon kind={sharedKind(entry)} size={14} />
        </span>
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
          <span
            style={{
              fontSize: 13,
              lineHeight: 1.4,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            <HighlightedTitle title={title || t("library.untitled")} ranges={titleMatches} />
          </span>
          {bodySnippet && (
            <span
              style={{
                fontSize: 11,
                color: "var(--ink-3)",
                lineHeight: 1.4,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              <HighlightedTitle title={bodySnippet.text} ranges={bodySnippet.ranges} />
            </span>
          )}
        </span>
        {hit.reasons.includes("folder") && <FolderReasonBadge />}
        {authorName && (
          <span
            style={{
              fontSize: 10,
              color: "var(--ink-3)",
              fontFamily: "var(--mono)",
              flexShrink: 0,
            }}
          >
            @{authorName}
          </span>
        )}
        <span
          style={{
            fontSize: 10,
            color: "var(--ink-3)",
            flexShrink: 0,
            padding: "1px 5px",
            borderRadius: "var(--r-1)",
            border: "1px solid var(--rule-2)",
          }}
        >
          {t(sharedTypeLabelKey(entry))}
        </span>
      </button>
      {onInsertCitation && (
        <button
          type="button"
          onClick={onInsertCitation}
          data-tooltip={t("composer.shared.insertCitation")}
          aria-label={t("composer.shared.insertCitation")}
          style={{
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            marginRight: 10,
            background: "transparent",
            border: "1px solid var(--rule-2)",
            borderRadius: "var(--r-1)",
            cursor: "pointer",
            color: "var(--ink-3)",
          }}
        >
          <Quote size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}

type MemoRowProps = {
  hit: MemoHit;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
};

/**
 * メモ 1 件の行。メモは題名を持たないので、当たった箇所の抜粋をそのまま 1 行で出す。
 * 選ぶとメモのピークが開く（エディタが出ていればノートの横、そうでなければ一覧側のピーク）
 */
function MemoRow({ hit, active, onMouseMove, onClick }: MemoRowProps) {
  const { snippet, reasons } = hit;
  return (
    <button
      type="button"
      onMouseMove={onMouseMove}
      onClick={onClick}
      data-composer-active={active ? "true" : undefined}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        textAlign: "left",
        padding: "8px 16px",
        background: active ? "var(--paper-2)" : "transparent",
        border: "none",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
        cursor: "pointer",
        font: "inherit",
        color: "var(--ink)",
      }}
    >
      <StickyNote size={14} aria-hidden style={{ flexShrink: 0, color: "var(--ink-3)" }} />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 13,
          lineHeight: 1.4,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        <HighlightedTitle title={snippet.text} ranges={snippet.ranges} />
      </span>
      {reasons.includes("folder") && <FolderReasonBadge />}
    </button>
  );
}

type MediaRowProps = {
  hit: MediaHit;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
  /** 素材ギャラリーで開く。行の既定がサイドピークのときだけ渡す（undefined＝ボタンを出さない） */
  onOpenInGallery?: () => void;
};

/**
 * 素材 1 件の行。ファイル名の下に、OCR で当たった箇所の抜粋を添える。
 * 選ぶと素材サイドピークが開く（エディタが出ていればノートの横、そうでなければ素材ギャラリーの中）。
 * ノートの横に開くときは右端にギャラリーへ移るボタンを並べる（外枠は div にしてボタンの入れ子を避ける）
 */
function MediaRow({ hit, active, onMouseMove, onClick, onOpenInGallery }: MediaRowProps) {
  const t = useT();
  const { entry, nameMatches, ocrSnippet, textSnippet } = hit;
  // 表示する抜粋: 画像は OCR の部分一致を優先、無ければ語彙インデックスの抜粋
  const snippet = ocrSnippet
    ? { text: ocrSnippet.text, ranges: [{ start: ocrSnippet.start, end: ocrSnippet.end }] }
    : textSnippet;

  return (
    <div
      onMouseMove={onMouseMove}
      data-composer-active={active ? "true" : undefined}
      style={{
        display: "flex",
        alignItems: "center",
        background: active ? "var(--paper-2)" : "transparent",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
      }}
    >
      <button
        type="button"
        onClick={onClick}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          padding: `6px ${onOpenInGallery ? 8 : 16}px 6px 16px`,
          background: "transparent",
          border: "none",
          cursor: "pointer",
          font: "inherit",
          color: "var(--ink)",
        }}
      >
        {entry.type === "image" ? <MediaThumb entry={entry} /> : <MediaTypeIcon type={entry.type} />}
        <span
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: 1,
          }}
        >
          <span
            style={{
              fontSize: 13,
              lineHeight: 1.4,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            <HighlightedTitle title={entry.name} ranges={nameMatches} />
          </span>
          {snippet && (
            <span
              style={{
                fontSize: 11,
                color: "var(--ink-3)",
                lineHeight: 1.4,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              <HighlightedTitle title={snippet.text} ranges={snippet.ranges} />
            </span>
          )}
        </span>
      </button>
      {onOpenInGallery && (
        <RowSideButton label={t("composer.media.openInGallery")} onClick={onOpenInGallery}>
          <LayoutGrid size={13} aria-hidden />
        </RowSideButton>
      )}
    </div>
  );
}

/**
 * 行頭のサムネイル。素材の url はプロバイダ内部スキーム（local-media:// 等）のことが
 * あるので、<img src> に入れる前に blob URL へ解決する。
 * 解決の流儀は素材ギャラリーの ImageThumbnail と同じ（外部 URL はそのまま使う）。
 */
function MediaThumb({ entry }: { entry: MediaIndexEntry }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const raw = entry.thumbnailUrl || entry.url;
    if (!raw) return;
    // すでに実体を指している URL はそのまま使う
    if (/^(blob|data):/i.test(raw)) {
      setSrc(raw);
      return;
    }
    let provider: ReturnType<typeof getActiveProvider>;
    try {
      provider = getActiveProvider();
    } catch {
      // プロバイダ未初期化（Storybook 等）— URL をそのまま試す
      setSrc(raw);
      return;
    }
    const fileId = provider.extractFileId(raw);
    if (!fileId) {
      // Google Drive 等: CDN URL をそのまま使う
      setSrc(raw);
      return;
    }
    let cancelled = false;
    provider
      .getMediaBlobUrl(fileId)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        /* 読めなければアイコンのまま */
      });
    return () => {
      cancelled = true;
    };
  }, [entry.thumbnailUrl, entry.url]);

  return (
    <span
      style={{
        width: 32,
        height: 32,
        flexShrink: 0,
        borderRadius: "var(--r-1)",
        overflow: "hidden",
        background: "var(--paper-2)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {src ? (
        // 裸の <img> だと preflight の max-width が効いて潰れるので必ず wrapper 内に置く
        <img
          src={src}
          alt=""
          loading="lazy"
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <ImageIcon size={14} style={{ color: "var(--ink-3)" }} aria-hidden />
      )}
    </span>
  );
}

function HighlightedTitle({
  title,
  ranges,
}: {
  title: string;
  ranges: { start: number; end: number }[];
}) {
  if (ranges.length === 0) return <>{title}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (cursor < r.start) parts.push(title.slice(cursor, r.start));
    parts.push(
      <strong key={r.start} style={{ color: "var(--forest)", fontWeight: 600 }}>
        {title.slice(r.start, r.end)}
      </strong>,
    );
    cursor = r.end;
  }
  if (cursor < title.length) parts.push(title.slice(cursor));
  return <>{parts}</>;
}

type AskAiRowProps = {
  query: string;
  label: string;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
};

/** いまの言葉で記録の画面を開く行（「AI に聞く」と同じ並びのアクション） */
function RecordsRow({
  label,
  active,
  onMouseMove,
  onClick,
}: {
  label: string;
  active: boolean;
  onMouseMove: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseMove={onMouseMove}
      data-composer-active={active ? "true" : undefined}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        textAlign: "left",
        padding: "8px 16px",
        background: active ? "var(--paper-2)" : "transparent",
        border: "none",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
        cursor: "pointer",
        font: "inherit",
        color: "var(--ink)",
      }}
    >
      <History size={14} style={{ flexShrink: 0, color: "var(--ink-3)" }} aria-hidden />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 13,
          lineHeight: 1.4,
          color: "var(--ink-2)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {label}
      </span>
    </button>
  );
}

function AskAiRow({ label, active, onMouseMove, onClick }: AskAiRowProps) {
  return (
    <button
      type="button"
      onMouseMove={onMouseMove}
      data-composer-active={active ? "true" : undefined}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        textAlign: "left",
        padding: "8px 16px",
        background: active ? "var(--paper-2)" : "transparent",
        border: "none",
        borderLeft: active ? "2px solid var(--forest)" : "2px solid transparent",
        cursor: "pointer",
        font: "inherit",
        color: "var(--ink)",
      }}
    >
      <Sparkles size={14} aria-hidden data-testid="composer-ask-ai-icon" style={{ flexShrink: 0, color: "var(--ink-3)" }} />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 13,
          lineHeight: 1.4,
          color: "var(--ink-2)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {label}
      </span>
      <span
        style={{
          fontSize: 10,
          color: "var(--ink-3)",
          fontFamily: "var(--mono)",
          flexShrink: 0,
        }}
      >
        ↵
      </span>
    </button>
  );
}
