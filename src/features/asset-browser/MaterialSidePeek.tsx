// 素材サイドピーク（material as note）
// 軽量の右側スライドインビュー。
// 構成: ヘッダー（共通） + viewer + Metadata（共通、Name 編集可）+ Asset graph
//
// Asset graph も含めるのは discoverability のため：素材ノードをグラフ経由で
// 辿れる価値が Full view まで上げないと気づけないという問題があったので、
// SidePeek 段階でも折り畳みセクションとして見えるようにしている（default open）。

import { ConnectedToMemo } from "../memo-connections/MemoConnectionsSection";
import { useMemoConnectSources } from "../memo-connections/connect-sources";
import { MemoOrigin } from "../mobile-capture/MemoOrigin";
import { memoSources } from "../mobile-capture/memo-source";
import { MaterialPeekShortcuts } from "./MaterialPeekShortcuts";
import type { MaterialFullTab } from "./MaterialFullView";
import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useT } from "../../i18n";
import { SIDE_PEEK_DEFAULT_WIDTH_CAPPED, SIDE_PEEK_INLINE_MIN_WIDTH, useSidePeekWidth } from "../../hooks/use-resizable-width";
import { ResizeHandle } from "../../components/ResizeHandle";
import { useIsDesktop } from "../../hooks/use-media-query";
import {
  buildMemoPeekEntry,
  memoIdOfPeekEntry,
  type EditMediaContexts,
  type MediaIndex,
  type MediaIndexEntry,
  type MediaSharedRef,
} from "./media-index";
import type { NoteFolderLookup } from "./asset-folders";
import type { ContextSuggestion } from "../note-context/ContextTagPicker";
import { MediaPreview, MemoPreviewCard } from "./media-preview";
import type { EditMemoHandler } from "./MemoEditor";
import { FindInMaterial, isFindableMaterial } from "./FindInMaterial";
import type { CitationSource } from "./SelectionPill";
import type { MaterialFocus } from "./pdf-quote-anchor";
import {
  AssetGraphPanel,
  shouldShowAssetGraph,
  type KnowledgeKindLookup,
} from "./asset-graph-panel";
import { MaterialDetailHeader } from "./material-detail-header";
import { AssetMemoButton } from "./AssetMemoPopover";
import { filterMemosByAsset } from "./AssetMemosSection";
import { MaterialVersionsSection } from "./MaterialVersionsSection";
import { MaterialStepsSection, useMaterialSteps, type MaterialStepSource } from "./MaterialStepsSection";
import type { CaptureIndex } from "../mobile-capture";
import type { ExcelToCalcResult } from "../excel-calc/types";

// SidePeek 用の Asset graph 折り畳みセクション。
// 親 SidePeek の縦スタックの一段として収まる想定（高さ固定 + 内部 grid）。
function GraphSection({
  entry,
  mediaIndex,
  getKnowledgeKind,
  onNavigateNote,
  onOpenNoteSidePeek,
  onSwitchAsset,
  startOpen,
}: {
  entry: MediaIndexEntry;
  mediaIndex?: MediaIndex | null;
  getKnowledgeKind?: KnowledgeKindLookup;
  onNavigateNote: (noteId: string) => void;
  onOpenNoteSidePeek?: (noteId: string) => void;
  onSwitchAsset?: (entry: MediaIndexEntry) => void;
  /** 押すまでの開き方。上にステップの一覧が出る素材では、場所を譲って畳んでおく */
  startOpen: boolean;
}) {
  const t = useT();
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = chosen ?? startOpen;
  if (!shouldShowAssetGraph(entry, mediaIndex)) return null;

  return (
    <div
      style={{
        borderTop: "1px solid var(--color-border-subtle)",
        background: "var(--color-card)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
        height: open ? 240 : 32,
        transition: "height 0.2s ease-out",
        overflow: "hidden",
      }}
    >
      <button
        onClick={() => setOpen(!open)}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "8px 12px",
          color: "var(--color-text-secondary)",
          fontSize: 11,
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: 0.4,
          textAlign: "left",
          flexShrink: 0,
        }}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {t("asset.rightPanel.graph")}
      </button>
      {open && (
        <div style={{ flex: 1, minHeight: 0 }}>
          <AssetGraphPanel
            entry={entry}
            mediaIndex={mediaIndex}
            getKnowledgeKind={getKnowledgeKind}
            onNavigateNote={onNavigateNote}
            onOpenNoteSidePeek={onOpenNoteSidePeek}
            onSwitchAsset={onSwitchAsset}
            showLegend={false}
          />
        </div>
      )}
    </div>
  );
}

export type MaterialSidePeekProps = {
  entry: MediaIndexEntry;
  onClose: () => void;
  /**
   * Full view へ昇格 — 渡された場合のみ Maximize2 ボタンを表示。
   * tab を渡すと、全画面がその面を右に開いた状態で出る（ピークの印から来たとき）
   */
  onToggleFull?: (tab?: MaterialFullTab) => void;
  /** 削除 */
  onDelete?: (entry: MediaIndexEntry) => void;
  /** 使用ノートへ遷移 */
  onNavigateNote?: (noteId: string) => void;
  /** 指定時：アセットグラフの利用ノードクリックで離脱せず右に SidePeek で開く */
  onOpenNoteInSidePeek?: (noteId: string) => void;
  /** AI との会話の画面: ノートの題を引く（索引に無い・ゴミ箱は undefined） */
  noteTitleOf?: (noteId: string) => string | undefined;
  /** 素材を置いたステップと条件の一覧（省略時は出さない） */
  stepSource?: MaterialStepSource;
  /** タイトル / Metadata Name 編集 */
  onRename?: (entry: MediaIndexEntry, newName: string) => Promise<void>;
  /** Knowledge 化（URL / PDF 限定） */
  onIngest?: (entry: MediaIndexEntry) => void;
  /** PROV ラベル付きノート生成（URL / PDF 限定） */
  onCreateProvNote?: (entry: MediaIndexEntry) => void;
  /**
   * 未登録 URL（transient エントリ）を素材として登録する。
   * 呼び出し側が「未登録の URL エントリのとき」だけ渡す（登録済みでは undefined）。
   */
  onRegisterAsset?: (entry: MediaIndexEntry) => void;
  /** PDF を原文構成のまま UI 言語へ全文翻訳して 1 ノート化（PDF 限定） */
  onTranslatePdf?: (entry: MediaIndexEntry) => void;
  /** PDF 各ページを画像として抽出 */
  onExtractPdfPages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number }>;
  /** Word (.docx) 素材の埋め込み画像を子素材として抽出 */
  onExtractDocxImages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number }>;
  /** PowerPoint (.pptx) / Excel (.xlsx) 素材を展開する（未展開のときだけメニューに出す） */
  /** Excel 素材の式を読み、表と計算の規則のノートを作る（「計算をノートにする」） */
  onExcelToCalcNote?: (entry: MediaIndexEntry) => Promise<ExcelToCalcResult>;
  /** 動画から写真を取り出すダイアログを開く（動画の素材だけ） */
  onTakeVideoPhotos?: (entry: MediaIndexEntry) => void;
  onExpandOffice?: (
    entry: MediaIndexEntry,
    onProgress?: (done: number, total: number) => void,
  ) => Promise<{ derived: number; skipped: number }>;
  /** team-shared storage 共有成功時 */
  onSharedRefUpdated?: (entry: MediaIndexEntry, sharedRef: MediaSharedRef) => Promise<void> | void;
  /** 既存 Knowledge wiki の ID（あれば「In Knowledge」表示） */
  knowledgeWikiNoteId?: string;
  /** Asset graph のためのインデックス（Full view 側で使う、ここでは未使用だが prop は受けて pass-through 想定） */
  mediaIndex?: MediaIndex | null;
  /** Wiki kind ルックアップ（Full view 側で使う） */
  getKnowledgeKind?: KnowledgeKindLookup;
  /** Full view 側で使う */
  onSwitchAsset?: (entry: MediaIndexEntry) => void;
  /** PDF 内テキストの選択を新規メモとして保存 */
  onSaveSelectionAsMemo?: (source: CitationSource) => void;
  /** 開いたときに見せる場所（引用ブロックの「出典を開く」から。PDF ならそのページの文へ） */
  focus?: MaterialFocus;
  /** URL Reader で表示中の記事画像を Graphium の画像アセットとして保存 */
  onSaveImageAsAsset?: (imageUrl: string, sourceEntry: MediaIndexEntry) => Promise<void>;
  /**
   * inline=true: 親 flex に flex item として組み込まれる（ノートのサイドピーク同等）
   * inline=false（デフォルト）: 画面右端から portal で fixed 表示
   */
  inline?: boolean;
  /**
   * inline=true のうち、本文の隣に並べず重ねて（position: fixed）出す。本文・ピーク・右パネルが
   * 並ばない幅（shouldOverlaySidePeek）で note-app が立てる。portal にしないのは、inline ↔
   * portal の切り替えで React が部品ごと作り直し、編集中の本文・保存状態が失われるため
   * （見た目だけ overlay の fixed 配置に切り替え、DOM の位置と部品の同一性は変えない）。
   */
  floating?: boolean;
  /**
   * 本体 viewer の差し替え（optional）。渡すと MediaPreview の代わりにこれを描画する。
   * モバイル受信箱プレビューのように「バイト列がまだストレージプロバイダに無い」
   * transient エントリで、読み込み中スピナー・読み込み失敗を出すための口。
   * 未指定なら従来どおり MediaPreview を描画する（既存の素材ピークは無変更）。
   */
  previewOverride?: React.ReactNode;
  /**
   * viewer の下に差し込む追加セクション（optional）。素材ピーク本来の構成には無い
   * 付加情報（受信箱プレビューのファイル情報 +「取り込み」ボタン等）を置く。
   * 未指定なら何も描画しない。
   */
  footer?: React.ReactNode;
  /** ノート id → フォルダ。素材のフォルダ導出に使う（詳細ヘッダへそのまま渡す） */
  noteFolderLookup?: NoteFolderLookup;
  /** 素材のフォルダを付け外しする（詳細ヘッダのフォルダ行へそのまま渡す） */
  onEditFolders?: EditMediaContexts;
  /** フォルダ付け外しのピッカー候補（省略時は詳細ヘッダが素材とノートから集める） */
  folderSuggestions?: ContextSuggestion[];
  /**
   * メモの集合（素材の「メモ」タブと同じもの）。渡したときだけ、ヘッダーの操作の並びに
   * メモの印つきの入口（押すと素材のメモの小窓）を出す。メモのピーク・未登録 URL には出さない
   */
  captureIndex?: CaptureIndex | null;
  /** AI が使えるか。使えるとき、PDF・文書・URL の印の列に「AI に聞く」を出す */
  aiAvailable?: boolean;
  /** 小窓からメモを書く（親が sourceAsset を付けて保存する。失敗したら reject する）。無ければ読むだけ */
  onCreateMemo?: (entry: MediaIndexEntry, text: string) => MemoCreateResult;
  /** 小窓の項目を押したとき（メモのピークを開く） */
  onOpenMemo?: (memoId: string) => void;
  /** メモのピークでの書き直し（オプション）。captureIndex と揃うと編集ボタンが出る。失敗したら reject する */
  onEditMemo?: EditMemoHandler;
};

export function MaterialSidePeek({
  entry: openedEntry,
  noteFolderLookup,
  onEditFolders,
  folderSuggestions,
  onClose,
  onToggleFull,
  onDelete,
  onNavigateNote,
  onRename,
  onIngest,
  onCreateProvNote,
  onRegisterAsset,
  onTranslatePdf,
  onOpenNoteInSidePeek,
  noteTitleOf,
  stepSource,
  onExtractPdfPages,
  onExtractDocxImages,
  onExpandOffice,
  onExcelToCalcNote,
  onTakeVideoPhotos,
  onSharedRefUpdated,
  knowledgeWikiNoteId,
  mediaIndex,
  getKnowledgeKind,
  onSwitchAsset,
  onSaveSelectionAsMemo,
  focus,
  onSaveImageAsAsset,
  inline = false,
  floating = false,
  previewOverride,
  footer,
  captureIndex,
  aiAvailable = false,
  onCreateMemo,
  onOpenMemo,
  onEditMemo,
}: MaterialSidePeekProps) {
  const t = useT();
  // ドラッグリサイズ（デスクトップのみ）。ノートのサイドピークと幅設定を共有する。
  // inline / overlay のどちらもデスクトップなら対象。
  const peekResize = useSidePeekWidth();
  const isDesktop = useIsDesktop();
  // メモピーク（buildMemoPeekEntry の transient エントリ）は素材ではない。
  // 素材系の操作・Asset graph を出さず、本文プレビューに徹する。
  const isMemoEntry = openedEntry.type === "memo";
  // メモの仮エントリは開いた時点の写し。書き直しがすぐ映るよう、索引にあればいまの本文で作り直す
  const liveMemo = useMemo(() => {
    if (!isMemoEntry) return undefined;
    const id = memoIdOfPeekEntry(openedEntry);
    return captureIndex?.captures.find((c) => c.id === id && !c.deletedAt);
  }, [isMemoEntry, openedEntry, captureIndex]);
  const entry = useMemo(
    () => (liveMemo ? buildMemoPeekEntry(liveMemo) : openedEntry),
    [liveMemo, openedEntry],
  );

  // メモの出どころ。名前引きが差し込まれていない場所（別ウィンドウなど）では出さない
  const connectSources = useMemoConnectSources();
  const memoOrigin =
    liveMemo && connectSources?.originLookup ? (
      <MemoOrigin
        memo={liveMemo}
        sources={memoSources(liveMemo, connectSources.originLookup)}
        onOpen={connectSources.openOrigin}
      />
    ) : null;

  const steps = useMaterialSteps(entry, mediaIndex, stepSource);

  // ESC で閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 先に閉じるもの（開いているメニューなど）が使った Esc では閉じない
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // 後ろのノートの横パネルまで同じ Esc で閉じないよう、使った印を付ける
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const containerStyle: React.CSSProperties = inline && !floating
    ? {
        position: "relative",
        height: "100%",
        // 本文（下限 360px）と右パネルが並んで幅が足りないときは、ピークも縮んで分け合う
        // 下限は SIDE_PEEK_INLINE_MIN_WIDTH（shouldOverlaySidePeek の前提。ノートのピークと同じ）
        flexShrink: 1,
        minWidth: SIDE_PEEK_INLINE_MIN_WIDTH,
        // 幅を保存していないときは、ノートのサイドピークと同じ 320〜480px の伸縮式に
        // 親コンテナ幅 − 360px の上限を足す（固定 480px だと 853px 幅で素材一覧が
        // 117px に潰れ、「アップロード」がピークの下に隠れて押せなかった）。
        // ドラッグで決めた幅（peekResize.widthStyle）の挙動は変えない
        width: peekResize.widthStyle ?? SIDE_PEEK_DEFAULT_WIDTH_CAPPED,
        background: "var(--color-card)",
        borderLeft: "1px solid var(--color-border-subtle)",
        display: "flex",
        flexDirection: "column",
        animation: "sidePeekSlideIn 0.2s ease-out",
      }
    : {
        // overlay: デスクトップでリサイズ済みならその幅を優先（モバイルはハンドル自体を出さない）
        position: "fixed",
        top: 0,
        right: 0,
        bottom: 0,
        width: (isDesktop ? peekResize.widthStyle : undefined) ?? "55%",
        minWidth: isDesktop && peekResize.width != null ? "min(320px, 90vw)" : 400,
        maxWidth: 800,
        background: "var(--color-card)",
        borderLeft: "1px solid var(--color-border-subtle)",
        boxShadow: "-4px 0 24px rgba(0,0,0,0.08)",
        zIndex: 100,
        display: "flex",
        flexDirection: "column",
        animation: "sidePeekSlideIn 0.2s ease-out",
      };

  const body = (
    <div
      data-side-peek
      data-side-peek-floating={inline && floating ? "" : undefined}
      style={containerStyle}
    >
      {/* 左端のドラッグリサイズハンドル（デスクトップのみ。inline / overlay 共通） */}
      {isDesktop && (
        <ResizeHandle
          handleProps={peekResize.handleProps}
          isResizing={peekResize.isResizing}
          label={t("sidePeek.resizeHandle")}
        />
      )}
      <MaterialDetailHeader
        entry={entry}
        noteFolderLookup={noteFolderLookup}
        // 素材として実体の無いもの（メモのピーク・未登録 URL）はフォルダを付けられない
        onEditFolders={isMemoEntry || onRegisterAsset ? undefined : onEditFolders}
        folderSuggestions={folderSuggestions}
        onClose={onClose}
        // メモピーク（transient エントリ）は素材ではないため、素材系の操作
        // （リネーム・Knowledge 化・PROV・抽出・共有・削除・Full 昇格）を出さない。
        onRename={isMemoEntry ? undefined : onRename}
        onIngest={isMemoEntry ? undefined : onIngest}
        onCreateProvNote={isMemoEntry ? undefined : onCreateProvNote}
        onRegisterAsset={isMemoEntry ? undefined : onRegisterAsset}
        onTranslatePdf={isMemoEntry ? undefined : onTranslatePdf}
        onExtractPdfPages={isMemoEntry ? undefined : onExtractPdfPages}
        onExtractDocxImages={isMemoEntry ? undefined : onExtractDocxImages}
        onExpandOffice={isMemoEntry ? undefined : onExpandOffice}
        onExcelToCalcNote={isMemoEntry ? undefined : onExcelToCalcNote}
        onTakeVideoPhotos={isMemoEntry ? undefined : onTakeVideoPhotos}
        mediaIndex={mediaIndex}
        onSharedRefUpdated={isMemoEntry ? undefined : onSharedRefUpdated}
        onNavigateNote={onNavigateNote}
        knowledgeWikiNoteId={knowledgeWikiNoteId}
        onToggleFull={isMemoEntry || !onToggleFull ? undefined : () => onToggleFull()}
        fullMode={false}
        onDelete={isMemoEntry ? undefined : onDelete}
      />

      {/* この素材に付いているもの（メモ・AI との会話・画像の文字）の印。
          メモは小窓、ほかは全画面のその面へ。素材として実体の無いもの（メモのピーク・未登録 URL）には出さない */}
      {!isMemoEntry && !onRegisterAsset && (
        <MaterialPeekShortcuts
          entry={entry}
          onOpenFullAt={onToggleFull ? (tab) => onToggleFull(tab) : undefined}
          aiAvailable={aiAvailable}
          memo={
            // 読むだけ（書けない）で 0 件なら、メモの印は出さない
            captureIndex !== undefined && (onCreateMemo || filterMemosByAsset(captureIndex, entry).length > 0) ? (
              <AssetMemoButton
                entry={entry}
                captureIndex={captureIndex}
                onCreateMemo={onCreateMemo}
                onOpenFull={onToggleFull ? () => onToggleFull("memos") : undefined}
                onOpenMemo={onOpenMemo}
                labelled
              />
            ) : undefined
          }
        />
      )}

      {/* 本体 viewer */}
      <FindInMaterial
        enabled={previewOverride == null && isFindableMaterial(entry.type)}
        materialKey={entry.fileId}
        hasToolbar={entry.type === "url"}
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
          background: "var(--color-surface)",
          overflow: "auto",
          minHeight: 0,
        }}
      >
        {previewOverride ?? (liveMemo ? (
          // メモを替えたら書き直しの状態も作り直す（前のメモの書きかけを次のメモに保存しない）
          <MemoPreviewCard
            key={entry.fileId}
            entry={entry}
            onEditMemo={onEditMemo}
            below={
              <>
                {memoOrigin}
                <ConnectedToMemo memo={liveMemo} captureIndex={captureIndex} />
              </>
            }
          />
        ) : (
          <MediaPreview
            entry={entry}
            onSaveSelectionAsMemo={onSaveSelectionAsMemo}
            onSaveImageAsAsset={onSaveImageAsAsset}
            focus={focus}
            onOpenNote={onOpenNoteInSidePeek ?? onNavigateNote}
            noteTitleOf={noteTitleOf}
          />
        ))}
      </FindInMaterial>

      {/* 素材を置いたステップと、そこへ至る条件 */}
      {stepSource && (
        <MaterialStepsSection
          entry={entry}
          steps={steps}
          onOpenStep={stepSource.onOpenStep}
          className="max-h-[50%] shrink-0 border-t border-border-subtle"
        />
      )}

      {/* 呼び出し側の追加セクション（受信箱プレビューのファイル情報 + 取り込みボタン等） */}
      {footer}

      {/* Metadata は SidePeek では非表示（面積圧迫のため）— Full view の右パネルから確認 */}

      {/* 版の並び（版が 2 つ以上ある素材だけ）。素材として実体の無いもの（メモのピーク・未登録 URL）には出さない */}
      {!isMemoEntry && !onRegisterAsset && (
        <MaterialVersionsSection entry={entry} mediaIndex={mediaIndex} onSwitchAsset={onSwitchAsset} />
      )}

      {/* Asset graph（関連ノート + 派生）— default open で discoverability 確保 */}
      {onNavigateNote && !isMemoEntry && (
        <GraphSection
          entry={entry}
          mediaIndex={mediaIndex}
          getKnowledgeKind={getKnowledgeKind}
          onNavigateNote={onNavigateNote}
          onOpenNoteSidePeek={onOpenNoteInSidePeek}
          onSwitchAsset={onSwitchAsset}
          startOpen={steps?.notes.length === 0}
        />
      )}
    </div>
  );

  if (inline) return body;
  return createPortal(body, document.body);
}
