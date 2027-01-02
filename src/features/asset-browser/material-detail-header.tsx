// 素材詳細ビューの共通ヘッダー
// MaterialSidePeek と MaterialFullView から共有して使う。
//
// variant ごとに構成が変わる:
//
//   "sidePeek": サイドピーク用のコンパクトな inline-style ヘッダー
//     [X 閉じる] [Maximize] [type] [名前] [meta] [Knowledge済みバッジ(状態)] [3-dot menu]
//     アクション系（Knowledge化 / 手順抽出 / PDF画像抽出 / Share / Delete）は
//     3-dot メニュー内に集約。peek/full でメニュー位置を揃え、混雑と
//     "peek→full でボタンが消える" 感覚を解消する。
//
//   "titleBar": フル画面用、Note の title bar と同じ Tailwind クラス
//     [type] [filename (編集可)] [meta] ………… [Minimize] [3-dot menu]
//     3-dot メニュー内に Knowledge / PROV / Extract / Share / Delete を集約。
//     X 閉じるは無し（フル画面は左ナビをオーバーレイしない inline 描画なので、
//     ESC や Minimize 経由 / サイドバーで遷移する）。
//
// どちらの variant も、見出し行の下にフォルダ行を置く（ノートのタイトル下と同じ形）:
//     [(フォルダ ×)] [(ノート由来のフォルダ)] [＋ フォルダ]

import type { DropdownPosition } from "@/ui/dropdown";
import { useCallback, useEffect, useState } from "react";
import {
  X,
  Maximize2,
  Minimize2,
  Image as ImageIcon,
  Video,
  Volume2,
  FileText,
  Files,
  Paperclip,
  Link as LinkIcon,
  Bot,
  StickyNote,
  Plus,
  Loader2,
  Table,
  MessagesSquare,
} from "lucide-react";
import { OpenInAppButton } from "./OpenInAppButton";
import { materialKindLabel } from "./material-kind-label";
import { useT } from "../../i18n";
import { ContextBadge } from "../note-context/ContextBadge";
import { ContextTagPicker, type ContextSuggestion } from "../note-context/ContextTagPicker";
import {
  addNoteContext,
  folderSuggestions as buildFolderSuggestions,
  removeNoteContext,
  replaceNoteContext,
} from "../note-context/context-tags";
import { resolveAssetFolders, type NoteFolderLookup } from "./asset-folders";
import { useFolderDefinitions } from "../note-context/folder-store";

/** 参照表が渡らない文脈用（自分で付けたフォルダだけになる） */
const EMPTY_LOOKUP: NoteFolderLookup = new Map();
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import type {
  EditMediaContexts,
  MediaContextsEdit,
  MediaIndex,
  MediaIndexEntry,
  MediaSharedRef,
  MediaType,
} from "./media-index";
import { SharedBadge } from "./share-media-dialog";
import { useSharedCopyGone } from "../sharing/shared-library-store";
import { MaterialActionsMenu } from "./material-actions-menu";
import { MEMO_QUOTE_COLOR } from "../memo-quote/memo-quote";
import type { ExcelToCalcResult } from "../excel-calc/types";
import { ownTable } from "../../lib/own-table";

const TYPE_HEX: Record<MediaType, string> = ownTable({
  image: "#5b8fb9",
  video: "#5b8fb9",
  audio: "#c08b3e",
  pdf: "#c26356",
  url: "#4B7A52",
  document: "#6f5b8b",
  data: "#3f7c85",
  memo: MEMO_QUOTE_COLOR,
  // AI との会話。色は取り込みの画面を作るときに決める（それまでは other と同じ）
  conversation: "#7a7a7a",
  other: "#7a7a7a",
});

function TypeIcon({ type, size = 14 }: { type: MediaType; size?: number }) {
  switch (type) {
    case "image":
      return <ImageIcon size={size} />;
    case "video":
      return <Video size={size} />;
    case "audio":
      return <Volume2 size={size} />;
    case "pdf":
      return <FileText size={size} />;
    case "url":
      return <LinkIcon size={size} />;
    case "document":
      return <Files size={size} />;
    case "data":
      return <Table size={size} />;
    case "memo":
      return <StickyNote size={size} />;
    case "conversation":
      return <MessagesSquare size={size} />;
    default:
      return <Paperclip size={size} />;
  }
}

export type MaterialDetailHeaderProps = {
  /** ノート id → フォルダ。使われているノートのフォルダを導出するために使う */
  noteFolderLookup?: NoteFolderLookup;
  /**
   * 素材のフォルダを付け外しする。渡されたときだけフォルダ行に「＋ フォルダ」と × を出す
   * （未登録 URL やメモのピークのように、素材として実体が無いものには渡さない）。
   */
  onEditFolders?: EditMediaContexts;
  /** 「＋ フォルダ」のピッカーの候補。省略時は素材とノートのフォルダから集める */
  folderSuggestions?: ContextSuggestion[];
  entry: MediaIndexEntry;
  onClose: () => void;
  onRename?: (entry: MediaIndexEntry, newName: string) => Promise<void>;
  onIngest?: (entry: MediaIndexEntry) => void;
  onCreateProvNote?: (entry: MediaIndexEntry) => void;
  onTranslatePdf?: (entry: MediaIndexEntry) => void;
  onExtractPdfPages?: (
    entry: MediaIndexEntry,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ extracted: number }>;
  /** Word (.docx) 素材の埋め込み画像を子素材として抽出する */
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
  /** onExpandOffice の展開済み判定に使う */
  mediaIndex?: MediaIndex | null;
  onSharedRefUpdated?: (entry: MediaIndexEntry, sharedRef: MediaSharedRef) => Promise<void> | void;
  onNavigateNote?: (noteId: string) => void;
  knowledgeWikiNoteId?: string;
  /** Full view と SidePeek の切替トグル */
  onToggleFull?: () => void;
  fullMode?: boolean;
  /** 削除 */
  onDelete?: (entry: MediaIndexEntry) => void;
  /**
   * 未登録 URL（transient エントリ）を素材として登録する。
   * 渡された場合のみ「素材に登録」ボタンを表示する（呼び出し側が未登録判定を行う）。
   */
  onRegisterAsset?: (entry: MediaIndexEntry) => void;
  /**
   * 操作の並びに差し込む、メモの印つきの入口（素材のメモの小窓を開く）。
   * サイドピークの variant にだけ出す。呼び出し側が出す条件（素材として実体があるか等）を決める
   */
  memoAction?: React.ReactNode;
  variant?: "sidePeek" | "titleBar";
};

export function MaterialDetailHeader({
  entry,
  noteFolderLookup,
  onEditFolders,
  folderSuggestions,
  onClose,
  onRename,
  onIngest,
  onCreateProvNote,
  onTranslatePdf,
  onExtractPdfPages,
  onExtractDocxImages,
  onExpandOffice,
  onExcelToCalcNote,
  onTakeVideoPhotos,
  mediaIndex,
  onSharedRefUpdated,
  onNavigateNote,
  knowledgeWikiNoteId,
  onToggleFull,
  fullMode = false,
  onDelete,
  onRegisterAsset,
  memoAction,
  variant = "sidePeek",
}: MaterialDetailHeaderProps) {
  const t = useT();
  const titleBarMode = variant === "titleBar";
  const folderDefinitions = useFolderDefinitions();

  // ── 素材登録（未登録 URL の transient エントリ用） ──
  // 登録はメタデータ取得（最大 5 秒）を挟むため、完了までスピナー表示にする。
  // 完了は「呼び出し側が entry を実エントリへ差し替える / onRegisterAsset が
  // undefined になる」ことで現れるため、ここでは完了通知を受け取らない。
  const [registering, setRegistering] = useState(false);
  useEffect(() => {
    setRegistering(false);
  }, [entry.fileId]);

  // ── 名前編集 ──
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(entry.name);
  const [renaming, setRenaming] = useState(false);
  // IME 確定 Enter 判定（WebKit のイベント順対応。lib/ime-enter.ts 参照）
  const { compositionHandlers, isImeKey } = useImeEnterGuard();

  useEffect(() => {
    if (!editing) setEditName(entry.name);
  }, [entry.name, editing]);

  const handleRename = useCallback(async () => {
    const trimmed = editName.trim();
    if (!trimmed || trimmed === entry.name || !onRename) {
      setEditing(false);
      setEditName(entry.name);
      return;
    }
    setRenaming(true);
    try {
      await onRename(entry, trimmed);
      setEditing(false);
    } catch {
      setEditName(entry.name);
      setEditing(false);
    } finally {
      setRenaming(false);
    }
  }, [editName, entry, onRename]);

  const sharedCopyGone = useSharedCopyGone(entry.sharedRef?.id);
  const isShared = !!entry.sharedRef && !sharedCopyGone;
  const usageNoteCount = new Set(entry.usedIn.map((u) => u.noteId)).size;
  // 属するフォルダ（自分で付けたもの + 使われているノートのフォルダ）。
  // 呼び出し側は開いた時点の entry を握っているので、フォルダは最新のインデックスから読む
  // （付け外しした直後にバッジが追従するように）
  const liveEntry = mediaIndex?.media.find((m) => m.fileId === entry.fileId) ?? entry;
  const folders = resolveAssetFolders(liveEntry, noteFolderLookup ?? EMPTY_LOOKUP);

  // ── フォルダの付け外し ──
  const [folderPickerPos, setFolderPickerPos] = useState<DropdownPosition | null>(
    null,
  );
  useEffect(() => {
    setFolderPickerPos(null);
  }, [entry.fileId]);
  const editFolders = (edit: MediaContextsEdit) => {
    void onEditFolders?.([entry.fileId], edit);
  };

  // 名前 + メタチップを共通レンダリング
  const renderNameBlock = () => (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
      {editing ? (
        <input
          type="text"
          value={editName}
          onChange={(e) => setEditName(e.target.value)}
          onBlur={handleRename}
          {...compositionHandlers}
          onKeyDown={(e) => {
            // IME 変換確定の Enter では確定しない（WKWebView の
            // compositionend → keydown(13) 順対応。lib/ime-enter.ts 参照）
            if (e.key === "Enter" && !isImeKey(e)) handleRename();
            if (e.key === "Escape") {
              setEditing(false);
              setEditName(entry.name);
            }
          }}
          disabled={renaming}
          autoFocus
          className="text-sm font-semibold text-foreground bg-transparent border-b-2 border-primary outline-none min-w-[120px] flex-1"
        />
      ) : (
        <span
          className={`text-sm font-medium truncate ${titleBarMode ? "text-muted-foreground" : "text-foreground"} ${onRename ? "cursor-pointer hover:text-primary transition-colors" : ""}`}
          data-tooltip={onRename ? t("asset.clickToRename") : undefined}
          title={onRename ? undefined : entry.name}
          onClick={() => { if (onRename) setEditing(true); }}
        >
          {entry.name}
        </span>
      )}
      <span className="text-[10px] text-muted-foreground shrink-0">
        {entry.type === "url" ? entry.urlMeta?.domain ?? "" : materialKindLabel(entry)}
      </span>
      {usageNoteCount > 0 && (
        <span className="text-[10px] text-muted-foreground shrink-0">
          {t("asset.usedInCount", { count: String(usageNoteCount) })}
        </span>
      )}
      {isShared && <SharedBadge />}
    </div>
  );

  // フォルダ行（見出しの下）。ノートのタイトル下のフォルダ行と同じ形にそろえる。
  // 自分で付けたフォルダは × で出せる。ノート由来は薄く出して × を付けない
  // （出すならノートのほう、という違いを見せる）。
  const renderFolderRow = () => {
    if (!onEditFolders && folders.length === 0) return null;
    return (
      <div
        data-material-folder-row
        className={`flex flex-wrap items-center gap-1.5 ${titleBarMode ? "px-3 md:px-4 pb-2" : ""}`}
        style={titleBarMode ? undefined : { padding: "0 12px 8px" }}
      >
        {folders.map((f) =>
          f.derived ? (
            <span key={f.value} className="inline-flex" data-tooltip={t("asset.folderFromNote")}>
              <ContextBadge value={f.value} className="opacity-60" />
            </span>
          ) : (
            <ContextBadge
              key={f.value}
              value={f.value}
              onRemove={
                onEditFolders
                  ? () => editFolders((prev) => removeNoteContext(prev, f.value))
                  : undefined
              }
            />
          ),
        )}
        {onEditFolders && (
          <button
            type="button"
            onClick={(e) => {
              if (folderPickerPos) {
                setFolderPickerPos(null);
                return;
              }
              const r = e.currentTarget.getBoundingClientRect();
              setFolderPickerPos({ top: r.bottom + 4, left: r.left, anchorRect: r });
            }}
            className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
            data-tooltip={folders.length > 0 ? t("nav.addContext") : t("asset.foldersTooltip")}
          >
            ＋ {t("nav.noteContexts")}
          </button>
        )}
        {onEditFolders && folderPickerPos && (
          <ContextTagPicker
            position={folderPickerPos}
            onClose={() => setFolderPickerPos(null)}
            title={t("nav.noteContexts")}
            // チェックを付け外しできるのは自分で付けた分だけ
            selected={folders.filter((f) => !f.derived).map((f) => f.value)}
            suggestions={
              folderSuggestions ??
              buildFolderSuggestions(
                [
                  ...(mediaIndex?.media ?? []),
                  ...[...(noteFolderLookup ?? EMPTY_LOOKUP).values()].map((v) => ({
                    noteContexts: [...v],
                  })),
                ],
                folderDefinitions,
              )
            }
            onAdd={(v) => editFolders((prev) => addNoteContext(prev, v))}
            onRemove={(v) => editFolders((prev) => removeNoteContext(prev, v))}
            onReplace={(from, to) => editFolders((prev) => replaceNoteContext(prev, from, to))}
            onClear={() => editFolders(() => undefined)}
          />
        )}
      </div>
    );
  };

  // Knowledge 化済みバッジ（状態表示）。peek/full 共通で使う。
  // AI で生成された状態を Bot アイコンで示し、クリックで Wiki ノートへジャンプ。
  const renderKnowledgeBadge = () =>
    knowledgeWikiNoteId ? (
      <button
        onClick={() => onNavigateNote?.(`wiki:${knowledgeWikiNoteId}`)}
        className="text-xs px-2 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors font-medium inline-flex items-center gap-1.5 shrink-0"
        data-tooltip={t("knowledge.openInKnowledge")}
      >
        <Bot size={14} />
        {t("knowledge.inKnowledge")}
      </button>
    ) : null;

  // 「素材に登録」ボタン（未登録 URL の transient エントリのみ）。
  // 未登録状態では 3-dot メニューがほぼ空になるため、隠さずヘッダーに直接出す。
  const renderRegisterButton = () =>
    onRegisterAsset ? (
      <button
        onClick={() => {
          if (registering) return;
          setRegistering(true);
          onRegisterAsset(entry);
        }}
        disabled={registering}
        className="text-xs px-2 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
        data-tooltip={t("asset.registerFromPeekHint")}
      >
        {registering ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
        {registering ? t("asset.urlRegistering") : t("asset.registerFromPeek")}
      </button>
    ) : null;

  const actionsMenu = (
    <MaterialActionsMenu
      entry={entry}
      noteFolderLookup={noteFolderLookup}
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
      onDelete={onDelete}
      onRequestRename={
        onRename
          ? (name) => {
              // 見つかったタイトルを名前の入力欄に入れた状態で編集モードにする
              setEditName(name);
              setEditing(true);
            }
          : undefined
      }
    />
  );

  // ── titleBar variant ──
  if (titleBarMode) {
    return (
      <div className="border-b border-border shrink-0">
        <div className="px-3 md:px-4 py-2.5 md:py-2 flex items-center gap-2 md:gap-3">
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: 4,
              borderRadius: 4,
              background: TYPE_HEX[entry.type] + "18",
              color: TYPE_HEX[entry.type],
              flexShrink: 0,
            }}
          >
            <TypeIcon type={entry.type} size={12} />
          </span>
          {renderNameBlock()}
          {renderRegisterButton()}
          {renderKnowledgeBadge()}
          {onToggleFull && (
            <button
              onClick={onToggleFull}
              data-tooltip={fullMode ? t("asset.exitFull") : t("asset.openInFull")}
              aria-label={fullMode ? t("asset.exitFull") : t("asset.openInFull")}
              className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors shrink-0"
            >
              {fullMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          <OpenInAppButton
            entry={entry}
            className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors shrink-0"
          />
          {actionsMenu}
        </div>
        {renderFolderRow()}
      </div>
    );
  }

  // ── sidePeek variant ──
  // ナビゲーション系（閉じる / 全画面）は Note SidePeek と揃えて左側に置く。
  // アクション系はすべて 3-dot メニューに集約し、混雑と "peek→full でボタンが消える"
  // 感覚を解消する。Knowledge 化済みバッジだけは状態表示として peek にも残す。
  return (
      <div
        style={{
          borderBottom: "1px solid var(--color-border-subtle)",
          background: "var(--color-surface)",
          flexShrink: 0,
        }}
      >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "8px 12px",
        }}
      >
        <button
          onClick={onClose}
          data-tooltip={t("common.close")}
          aria-label={t("common.close")}
          style={{
            display: "flex",
            alignItems: "center",
            padding: 6,
            borderRadius: 4,
            color: "var(--color-text-secondary)",
          }}
          className="hover:bg-muted transition-colors"
        >
          <X size={14} />
        </button>

        {onToggleFull && (
          <button
            onClick={onToggleFull}
            data-tooltip={fullMode ? t("asset.exitFull") : t("asset.openInFull")}
            aria-label={fullMode ? t("asset.exitFull") : t("asset.openInFull")}
            style={{
              display: "flex",
              alignItems: "center",
              padding: 6,
              borderRadius: 4,
              color: "var(--color-text-secondary)",
            }}
            className="hover:bg-muted transition-colors"
          >
            {fullMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        )}

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: 4,
            borderRadius: 4,
            background: TYPE_HEX[entry.type] + "18",
            color: TYPE_HEX[entry.type],
            flexShrink: 0,
          }}
        >
          <TypeIcon type={entry.type} size={12} />
        </span>

        {renderNameBlock()}

        {renderRegisterButton()}

        {renderKnowledgeBadge()}

        {memoAction}

        <OpenInAppButton
          entry={entry}
          style={{ display: "flex", alignItems: "center", padding: 6, borderRadius: 4, color: "var(--color-text-secondary)" }}
          className="hover:bg-muted transition-colors"
        />
        {actionsMenu}
      </div>
      {renderFolderRow()}
    </div>
  );
}
