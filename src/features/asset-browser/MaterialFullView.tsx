// 素材全画面ビュー（material as note の Full mode）
//
// レイアウト方針 (2026-05-22 議論):
//   - 左ナビゲーションサイドバーをオーバーレイしない。AssetGalleryView と同じく
//     `<main>` の中で flex-1 で描画する（fixed/portal は使わない）。
//   - 構成は Note のフル画面に揃える:
//       上: タイトルバー（filename + chip + meta + Minimize + 3-dot menu）
//       中: viewer（中央、大きく）
//       右: アイコンレール（w-10）+ 選択時のみ展開する右パネル（asset graph / metadata）
//   - X 閉じるは存在しない（ESC または Minimize でサイドピークに戻る）
//   - 削除や Knowledge / PROV / Extract / Share は 3-dot メニューの中に集約
//   - Asset graph は full mode の **デフォルトで開く**（利用可能なら）
//   - Metadata は右パネルのタブとして提供（Graph と相互排他）

import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Network, Info, StickyNote, Bot, ScanText } from "lucide-react";
import { cn } from "../../lib/utils";
import { useT } from "../../i18n";
import type { EditMediaContexts, MediaIndex, MediaIndexEntry, MediaSharedRef } from "./media-index";
import type { NoteFolderLookup } from "./asset-folders";
import type { ContextSuggestion } from "../note-context/ContextTagPicker";
import { MediaPreview } from "./media-preview";
import { FindInMaterial, isFindableMaterial } from "./FindInMaterial";
import type { CitationSource } from "./SelectionPill";
import { MaterialStepsSection, useMaterialSteps, type MaterialStepSource } from "./MaterialStepsSection";
import { AssetGraphPanel, shouldShowAssetGraph, type KnowledgeKindLookup } from "./asset-graph-panel";
import { MaterialDetailHeader } from "./material-detail-header";
import { MaterialMetadataSection } from "./material-metadata-section";
import { MaterialVersionsSection } from "./MaterialVersionsSection";
import { BookletPageText } from "../booklet/BookletPageText";
import { ResizeHandle } from "../../components/ResizeHandle";
import {
  RIGHT_PANEL_DEFAULT_WIDTH_CAPPED,
  RIGHT_PANEL_FLEX_MIN_WIDTH,
  useRightPanelWidth,
} from "../../hooks/use-resizable-width";
import { AssetMemosSection } from "./AssetMemosSection";
import type { EditMemoHandler } from "./MemoEditor";
import type { CaptureIndex } from "../mobile-capture";
import { AiAssistantPanel, type AttachedNote } from "../ai-assistant/panel";
import { useAiAssistant, aiErrorInfoOf } from "../ai-assistant/store";
import { useAppDataChatPersistence } from "../ai-assistant/use-app-data-chat-persistence";
import { assetChatsKey } from "./asset-chat-store";
import { assembleCitedAssetContext } from "../ai-assistant/cited-document-context";
import { passageQueryOf } from "../ai-assistant/select-passages";
import { isPlaceUrl } from "../linked-files/link-url";
import { loadUrlText } from "../ai-assistant/url-text-loader";
import { runAgent } from "../ai-assistant/api";
import { ensureAiGate, isExcludedFromAi } from "../source-trust/ai-gate";
import { isAgentConfigured, getChatSynthesisModelName } from "../settings";
import { getActiveProvider } from "../../lib/storage/registry";
import { getGenerationLanguage } from "../../i18n";
import { localizeAiError } from "../../lib/ai-error";
import { isAbortError } from "../../lib/abort-error";
import { DEFAULT_GROUNDING_SCOPE } from "../../lib/grounding-scope";
import type { ExcelToCalcResult } from "../excel-calc/types";

/** 全画面の右パネルの面（素材ピークの印から、どの面で開くかを指すのにも使う） */
export type MaterialFullTab = "graph" | "metadata" | "pageText" | "memos" | "chat";
type RightTab = MaterialFullTab | null;

export type MaterialFullViewProps = {
  entry: MediaIndexEntry;
  /**
   * 開いたときに右パネルで出す面（素材ピークの印から来たとき）。
   * その面がこの素材で出せないときは既定（グラフ → メタデータ）に戻す
   */
  initialRightTab?: MaterialFullTab;
  /** ノート id → フォルダ。素材のフォルダ導出に使う（そのまま詳細ヘッダへ渡す） */
  noteFolderLookup?: NoteFolderLookup;
  /** 素材のフォルダを付け外しする（詳細ヘッダのフォルダ行へそのまま渡す） */
  onEditFolders?: EditMediaContexts;
  /** フォルダ付け外しのピッカー候補（省略時は詳細ヘッダが素材とノートから集める） */
  folderSuggestions?: ContextSuggestion[];
  onClose: () => void;
  onToggleFull?: () => void;
  onDelete?: (entry: MediaIndexEntry) => void;
  onNavigateNote?: (noteId: string) => void;
  /** 指定時：アセットグラフの利用ノードクリックで離脱せず右に SidePeek で開く */
  onOpenNoteInSidePeek?: (noteId: string) => void;
  /** AI との会話の画面: ノートの題を引く（索引に無い・ゴミ箱は undefined） */
  noteTitleOf?: (noteId: string) => string | undefined;
  /** 素材を置いたステップと条件の一覧（省略時は出さない） */
  stepSource?: MaterialStepSource;
  /** PDF ビューアと右パネルの間に差し込むノートサイドピーク（翻訳ノート等） */
  noteSidePeek?: ReactNode;
  onRename?: (entry: MediaIndexEntry, newName: string) => Promise<void>;
  onIngest?: (entry: MediaIndexEntry) => void;
  onCreateProvNote?: (entry: MediaIndexEntry) => void;
  onTranslatePdf?: (entry: MediaIndexEntry) => void;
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
  onSharedRefUpdated?: (entry: MediaIndexEntry, sharedRef: MediaSharedRef) => Promise<void> | void;
  knowledgeWikiNoteId?: string;
  mediaIndex?: MediaIndex | null;
  getKnowledgeKind?: KnowledgeKindLookup;
  onSwitchAsset?: (entry: MediaIndexEntry) => void;
  /** PDF 内テキストの選択を新規メモとして保存 */
  onSaveSelectionAsMemo?: (source: CitationSource) => void;
  /** URL Reader で表示中の記事画像を Graphium の画像アセットとして保存 */
  onSaveImageAsAsset?: (imageUrl: string, sourceEntry: MediaIndexEntry) => Promise<void>;
  /** Memos タブ用のキャプチャインデックス。未指定なら Memos タブを出さない */
  captureIndex?: CaptureIndex | null;
  /** Memos タブからメモを削除する */
  onDeleteMemo?: (memoId: string) => void;
  /** メモの書き直し（オプション）。失敗したら reject する */
  onEditMemo?: EditMemoHandler;
  /**
   * Memos タブの入力欄から新規メモを追加する。
   * 親側で sourceAsset の付与・トースト等を行う想定。
   */
  onCreateMemo?: (text: string) => MemoCreateResult;
};

export function MaterialFullView({
  entry,
  initialRightTab,
  noteFolderLookup,
  onEditFolders,
  folderSuggestions,
  onClose,
  onToggleFull,
  onDelete,
  onNavigateNote,
  onOpenNoteInSidePeek,
  stepSource,
  noteTitleOf,
  noteSidePeek,
  onRename,
  onIngest,
  onCreateProvNote,
  onTranslatePdf,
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
  onSaveImageAsAsset,
  captureIndex,
  onDeleteMemo,
  onEditMemo,
  onCreateMemo,
}: MaterialFullViewProps) {
  const t = useT();
  // 右パネルの幅はノートの右パネルと同じ記憶を使う（どちらで変えても両方そろう）
  const rightPanelResize = useRightPanelWidth();
  const aiAssistant = useAiAssistant();
  const steps = useMaterialSteps(entry, mediaIndex, stepSource);
  const graphAvailable = shouldShowAssetGraph(entry, mediaIndex);

  // 素材をチャットに添付する参照（AiAssistantPanel の pendingAttachment 経由で自動添付）。
  const assetAttachment = useMemo<AttachedNote>(
    () => ({ id: entry.fileId, title: entry.name, kind: "asset", assetType: entry.type }),
    [entry.fileId, entry.name, entry.type],
  );

  // 素材特化の AI チャット送信。ノート編集の重い handleAiChatSubmit（chatRunManager 経由）とは
  // 別に、その素材の本文（PDF・Office の全文 / URL の本文）だけを文脈に載せる軽量版。会話は既存の aiAssistant
  // ストアを共有する（履歴一覧の新規チャットで park すれば分離できる）。
  const chatAbortRef = useRef<AbortController | null>(null);
  const handleAssetChatStop = useCallback(() => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
  }, []);
  const handleAssetChatSubmit = useCallback(
    async (question: string, rewindIndex?: number) => {
      if (!isAgentConfigured()) {
        aiAssistant.setError(t("settings.aiNotConfigured"), { code: "NO_MODEL_REGISTERED" });
        return;
      }
      const chatId = aiAssistant.activeChatId ?? crypto.randomUUID();
      // ここまでのやり取り。サーバーは会話を覚えないので、毎回こちらから渡す。
      // 送り直しのときは、捨てる分を含めない
      const baseMessages =
        rewindIndex !== undefined ? aiAssistant.messages.slice(0, rewindIndex) : aiAssistant.messages;
      const userMessage = { role: "user" as const, content: question, timestamp: new Date().toISOString() };
      // 送り直し・再生成は、その位置から先を捨てて置き換える（足すと同じ質問が二重になる）
      if (rewindIndex !== undefined) aiAssistant.rewriteFrom(rewindIndex, userMessage, chatId);
      else aiAssistant.addMessage(userMessage, chatId);
      // setError は loading も落とす。順序を逆にすると、待っている印も停止ボタンも出ない
      aiAssistant.setError(null);
      aiAssistant.setLoading(true);
      const controller = new AbortController();
      chatAbortRef.current = controller;
      try {
        // 「参照しない」の素材は AI に渡さない（印を読めないときも送らない）
        let blocked: string | null = null;
        try {
          await ensureAiGate();
          if (isExcludedFromAi(entry.fileId)) blocked = t("trust.materialBlocked");
        } catch {
          blocked = t("trust.loadFailed");
        }
        if (blocked) {
          aiAssistant.setError(blocked);
          return;
        }
        const assetCtx = await assembleCitedAssetContext(
          {
            fileId: entry.fileId,
            name: entry.name,
            type: entry.type,
            sourceUrl: entry.type === "url" ? entry.url : undefined,
            excerpt: entry.urlMeta?.excerpt,
            placeName: entry.urlMeta?.domain,
          },
          {
            captureIndex: captureIndex ?? null,
            provider: getActiveProvider(),
            scope: DEFAULT_GROUNDING_SCOPE,
            passageQuery: passageQueryOf(question, baseMessages),
            // URL 素材の本文取得。これが無いと excerpt（取り込み時の抜粋）どまりになり、
            // PDF を指す URL（arXiv 等）では文脈が空になって AI が中身に答えられない。
            loadUrlText,
          },
        );
        const message = assetCtx
          ? [
              question,
              "",
              "---",
              "以下は質問対象の素材です。この内容を踏まえて回答してください:",
              "",
              assetCtx,
              "---",
            ].join("\n")
          : question;
        // 素材ビューのチャットもチャットモデルを使う（未設定ならデフォルトモデルにフォールバック）。
        const selectedModel = getChatSynthesisModelName();
        const response = await runAgent({
          message,
          // 素材の本文はいまの質問にだけ付ける（過去の質問に積むと、会話が伸びるほど同じ本文が重なる）
          messages: [
            ...baseMessages.map((m) => ({ role: m.role, content: m.content })),
            { role: "user", content: message },
          ],
          language: getGenerationLanguage(),
          options: { max_turns: 5, ...(selectedModel ? { model: selectedModel } : {}) },
        }, controller.signal);
        const { appendToolChanges } = await import("../ai-assistant/citation-normalize");
        aiAssistant.addMessage(
          {
            role: "assistant",
            // 前回から中身が変わった MCP の道具があれば、そのことを末尾に出す
            content: appendToolChanges(response.message, response.tool_changes, t("toolApproval.changedBanner")),
            timestamp: new Date().toISOString(),
          },
          chatId,
        );
      } catch (err) {
        // 停止は「やめた」であってエラーではない（文言を出さない）
        if (!isAbortError(err)) aiAssistant.setError(localizeAiError(err), aiErrorInfoOf(err));
      } finally {
        if (chatAbortRef.current === controller) chatAbortRef.current = null;
        aiAssistant.setLoading(false);
      }
    },
    [entry, captureIndex, aiAssistant, t],
  );

  // ── 素材チャット履歴の永続化 ──
  //
  // ノートと違って明示的な「保存」操作が無いビューなので、ストアの変化そのものを
  // 保存トリガーにする（送信・分岐・編集&再実行のどの経路でも取りこぼさない）。
  // 素材を切り替えると AiAssistantProvider ごと作り直される（AssetGalleryView が
  // fileId を key にしている）ため、読込・保存・flush は 1 素材の中で完結する。
  // 中身は共有ライブラリの全画面チャットと共通（ai-assistant の appData 永続化）。
  useAppDataChatPersistence({
    provider: getActiveProvider,
    key: assetChatsKey(entry.fileId),
  });

  // デフォルト rightTab: Graph が使えるなら graph、ダメなら metadata
  const chatAvailable =
    aiAssistant.aiAvailable &&
    (entry.type === "pdf" || entry.type === "document" || (entry.type === "url" && !isPlaceUrl(entry.url)));
  const [rightTab, setRightTab] = useState<RightTab>(() => {
    if (initialRightTab === "chat" && chatAvailable) return "chat";
    if (initialRightTab === "memos" && captureIndex) return "memos";
    if (initialRightTab === "pageText" && entry.booklet) return "pageText";
    if (initialRightTab === "metadata") return "metadata";
    return graphAvailable ? "graph" : "metadata";
  });

  // 左の PDF でいま見ているページ（右パネルの「ページの文字」に出す）
  const [pdfPage, setPdfPage] = useState(1);

  const toggleRight = (tab: RightTab) => {
    setRightTab((cur) => (cur === tab ? null : tab));
  };

  // entry / mediaIndex が変わって graph 可能性が変化したとき、整合させる
  useEffect(() => {
    if ((rightTab === "graph" && !graphAvailable) || (rightTab === "pageText" && !entry.booklet)) {
      setRightTab("metadata");
    }
  }, [graphAvailable, rightTab, entry.booklet]);

  // Quote→Memo の保存をラップする。保存ハンドラを呼んだ直後に右パネルを
  // Memos へ切り替えて、ユーザーが「保存されたメモが今ここに並んだ」ことを
  // すぐ確認できるようにする。Memos タブは captureIndex が渡されているとき
  // のみ存在するため、それ以外では切り替えない。
  const handleSaveSelectionAsMemo = useCallback(
    (source: CitationSource) => {
      onSaveSelectionAsMemo?.(source);
      if (captureIndex) {
        setRightTab("memos");
      }
    },
    [onSaveSelectionAsMemo, captureIndex],
  );

  // ESC キーで閉じる（呼び出し側で fullMode → false に戻す想定）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-material-full-view
      className="flex-1 flex flex-col overflow-hidden bg-background min-w-0"
    >
      <MaterialDetailHeader
        entry={entry}
        noteFolderLookup={noteFolderLookup}
        onEditFolders={onEditFolders}
        folderSuggestions={folderSuggestions}
        onClose={onClose}
        onRename={onRename}
        onIngest={onIngest}
        onCreateProvNote={onCreateProvNote}
        onTranslatePdf={onTranslatePdf}
        onExtractPdfPages={onExtractPdfPages}
        onExtractDocxImages={onExtractDocxImages}
        onExpandOffice={onExpandOffice}
        onExcelToCalcNote={onExcelToCalcNote}
        onTakeVideoPhotos={onTakeVideoPhotos}
        mediaIndex={mediaIndex}
        onSharedRefUpdated={onSharedRefUpdated}
        onNavigateNote={onNavigateNote}
        knowledgeWikiNoteId={knowledgeWikiNoteId}
        onToggleFull={onToggleFull}
        fullMode
        onDelete={onDelete}
        variant="titleBar"
      />

      {/* コンテンツ行: 中央 viewer + 右パネル + 右レール */}
      <div className="flex flex-1 min-h-0">
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <FindInMaterial
            enabled={isFindableMaterial(entry.type)}
            materialKey={entry.fileId}
            hasToolbar={entry.type === "url"}
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
              overflow: "auto",
              minHeight: 0,
            }}
          >
            <MediaPreview
              entry={entry}
              onSaveSelectionAsMemo={
                onSaveSelectionAsMemo ? handleSaveSelectionAsMemo : undefined
              }
              onSaveImageAsAsset={onSaveImageAsAsset}
              onPageChange={setPdfPage}
              onOpenNote={onOpenNoteInSidePeek ?? onNavigateNote}
            noteTitleOf={noteTitleOf}
            />
          </FindInMaterial>
        </div>

        {/* ノートサイドピーク（翻訳ノート等）— PDF と右パネルの間に inline で並べる */}
        {noteSidePeek}

        {rightTab && (
          <div
            // overflow-hidden は内側の枠に掛ける（ここに掛けるとドラッグハンドルの当たり判定が切れる）
            className="border-l border-border bg-muted flex flex-col relative z-10"
            style={{
              width: rightPanelResize.widthStyle ?? RIGHT_PANEL_DEFAULT_WIDTH_CAPPED,
              minWidth: RIGHT_PANEL_FLEX_MIN_WIDTH,
            }}
          >
            {/* 左端のドラッグハンドル。左へドラッグで広げる・ダブルクリックで既定の幅 */}
            <ResizeHandle
              handleProps={rightPanelResize.handleProps}
              isResizing={rightPanelResize.isResizing}
              label={t("sidePeek.resizeHandle")}
            />
            <div className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-border flex items-center gap-2">
              <span className="text-xs font-bold tracking-wide text-foreground">
                {rightTab === "graph"
                  ? t("asset.rightPanel.graph")
                  : rightTab === "metadata"
                  ? t("asset.rightPanel.metadata")
                  : rightTab === "chat"
                  ? t("asset.askAi")
                  : rightTab === "pageText"
                  ? t("booklet.pageText")
                  : t("asset.rightPanel.memos")}
              </span>
            </div>
            <div className={cn("flex-1", rightTab === "chat" ? "min-h-0 flex flex-col" : "overflow-auto")}>
              {rightTab === "chat" && (
                <AiAssistantPanel
                  onSubmit={(q, _attached, _scope, rewindIndex) => handleAssetChatSubmit(q, rewindIndex)}
                  onStop={handleAssetChatStop}
                  pendingAttachment={assetAttachment}
                  noteIndex={null}
                  // このチャットが読むのは素材の文字だけ。画像と範囲の切り替えは使わないので出さない
                  acceptsImages={false}
                  showScope={false}
                />
              )}
              {rightTab === "graph" && onNavigateNote && (
                <div className="flex h-full flex-col">
                  {stepSource && (
                    <MaterialStepsSection
                      entry={entry}
                      steps={steps}
                      onOpenStep={stepSource.onOpenStep}
                      className="max-h-[60%] shrink-0 border-b border-border"
                    />
                  )}
                  <div className="min-h-0 flex-1">
                    <AssetGraphPanel
                      entry={entry}
                      mediaIndex={mediaIndex}
                      getKnowledgeKind={getKnowledgeKind}
                      onNavigateNote={onNavigateNote}
                      onOpenNoteSidePeek={onOpenNoteInSidePeek}
                      onSwitchAsset={onSwitchAsset}
                      showLegend
                    />
                  </div>
                </div>
              )}
              {rightTab === "pageText" && entry.booklet && (
                <BookletPageText entry={{ ...entry, booklet: entry.booklet }} page={pdfPage} />
              )}
              {rightTab === "metadata" && (
                <MaterialVersionsSection entry={entry} mediaIndex={mediaIndex} onSwitchAsset={onSwitchAsset} variant="plain" />
              )}
              {rightTab === "metadata" && (
                <MaterialMetadataSection
                  entry={entry}
                  onNavigateNote={onNavigateNote}
                  onRename={onRename}
                  variant="plain"
                  mediaIndex={mediaIndex}
                  onSwitchAsset={onSwitchAsset}
                  onOpenPageText={() => setRightTab("pageText")}
                />
              )}
              {rightTab === "memos" && (
                <AssetMemosSection
                  entry={entry}
                  captureIndex={captureIndex}
                  onDeleteMemo={onDeleteMemo}
                  onEditMemo={onEditMemo}
                  onCreateMemo={onCreateMemo}
                />
              )}
            </div>
            </div>
          </div>
        )}

        {/* 右アイコンレール（Note の右レールと同じパターン） */}
        <div
          className={cn(
            "shrink-0 border-border bg-muted/50 flex items-center gap-1 relative z-10",
            "w-10 border-l flex-col py-2",
          )}
        >
          {graphAvailable && onNavigateNote && (
            <button
              onClick={() => toggleRight("graph")}
              data-tooltip={t("asset.rightPanel.graph")}
              aria-label={t("asset.rightPanel.graph")}
              className={cn(
                "flex items-center justify-center rounded-md transition-colors w-8 h-8",
                rightTab === "graph"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-background/50",
              )}
            >
              <Network size={18} />
            </button>
          )}
          <button
            onClick={() => toggleRight("metadata")}
            data-tooltip={t("asset.rightPanel.metadata")}
            aria-label={t("asset.rightPanel.metadata")}
            className={cn(
              "flex items-center justify-center rounded-md transition-colors w-8 h-8",
              rightTab === "metadata"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-background/50",
            )}
          >
            <Info size={18} />
          </button>
          {entry.booklet && (
            <button
              onClick={() => toggleRight("pageText")}
              data-tooltip={t("booklet.pageText")}
              aria-label={t("booklet.pageText")}
              className={cn(
                "flex items-center justify-center rounded-md transition-colors w-8 h-8",
                rightTab === "pageText"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-background/50",
              )}
            >
              <ScanText size={18} />
            </button>
          )}
          {captureIndex && (
            <button
              onClick={() => toggleRight("memos")}
              data-tooltip={t("asset.rightPanel.memos")}
              aria-label={t("asset.rightPanel.memos")}
              className={cn(
                "flex items-center justify-center rounded-md transition-colors w-8 h-8",
                rightTab === "memos"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-background/50",
              )}
            >
              <StickyNote size={18} />
            </button>
          )}
          {/* AI が使えない（バックエンド未到達 or モデル未登録）ときは
              「AI に聞く」タブごと隠す。Provider の aiAvailable が実体
              （AssetGalleryView → note-app の aiUiEnabled）。 */}
          {/* リンクした素材（置き場のファイル）は中身を読んでいないので「AI に聞く」は出さない */}
          {chatAvailable && (
            <button
              onClick={() => toggleRight("chat")}
              data-tooltip={t("asset.askAi")}
              aria-label={t("asset.askAi")}
              className={cn(
                "flex items-center justify-center rounded-md transition-colors w-8 h-8",
                rightTab === "chat"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-background/50",
              )}
            >
              <Bot size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
