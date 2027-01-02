// モバイル専用クイックキャプチャビュー（捕獲履歴ホーム）
//
// ホームは「捕獲の時系列」— ヘッダーに接続状態チップ、コンテンツ最上部（ヘッダー
// 直下）に検索欄と**捕獲履歴の統合リスト**（CaptureHistorySection）。統合リストは
// 2 つのデータ源 — 捕獲履歴（IndexedDB。待機 / 送信中 / 送信済み / 失敗）と、
// この端末に残る過去のメモ・素材（capture-store / media-index）— を時刻で混ぜて
// 新しい順に並べる。**送信済みも消えない**（送るほど画面が空になり、撮った手応えが
// 残らなかったため）。過去にこの端末へローカル保存した分も localItems として同じ
// リストに出るので、履歴ホームだけでも古い捕獲物が見えなくなることはない。
//
// 捕獲ボタンは画面下固定バー
// （MobileCaptureBar: [書く][URL][写真][動画][音声][ライブラリ]）。
// かつての SendToInboxSheet（ボトムシート）は廃止。メモ・URL もネイティブ JSON
// （capture-file.ts）で履歴行き（捕獲物は全部 Inbox へ。ローカルの capture-store
// には保存しない）。落ちるのはキュー自体が使えない環境（IndexedDB 不可）だけで、
// そのときだけ従来のローカル保存に退避する（データを落とさない非常口）。
//
// スマホにフル設定モーダルは出さない（デスクトップ語彙を持ち込まない）:
// ヘッダー右端の ⚙ はスマホ専用の最小設定シート（MobileSettingsSheet: ストレージ /
// 言語 / アプリ情報）を開く。未接続時の主ボタン（キューセクション内）も
// ストレージ選択（StoragePickerSheet）を開く。設定は端末ごと（localStorage）なので、
// スマホ単体で 接続/切断・client_id 上書きまで完結する。

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  StickyNote,
  Trash2,
  Search,
  X,
  RefreshCw,
  Settings as SettingsIcon,
  Folder as FolderIcon,
} from "lucide-react";
import type { CaptureIndex, CaptureEntry } from "./capture-store";
import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import { MediaPreview } from "../asset-browser/media-preview";
import { materialKindLabel } from "../asset-browser/material-kind-label";
import { UrlBookmarkModal } from "../asset-browser/UrlBookmarkModal";
import { formatRelativeTime } from "../navigation/recent-notes-store";
import { useT } from "../../i18n";
import { CaptureDialog } from "./CaptureDialog";
import { MobileCaptureBar } from "./MobileCaptureBar";
import { AudioRecorderSheet } from "./AudioRecorderSheet";
import { isAudioRecordingSupported } from "./audio-recorder";
import { MobileSettingsSheet } from "./MobileSettingsSheet";
import { UpdateReadyBanner } from "./UpdateReadyBanner";
import { ReconnectNudgeBanner } from "./ReconnectNudgeBanner";
import { checkForPwaUpdate, reloadForPwaUpdate, usePwaUpdate } from "../../lib/pwa-update";
import {
  getInboxFolder,
  setInboxFolder,
  getInboxFolderHistory,
  rememberInboxFolder,
} from "./inbox/push/config";
import { StoragePickerSheet } from "./StoragePickerSheet";
import { CaptureHistorySection, type LocalCaptureItem } from "./inbox/CaptureHistorySection";
import { usePushQueue } from "./inbox/use-push-queue";
import { usePushSettings } from "./inbox/use-push-settings";
import { buildMemoCaptureFile, buildUrlCaptureFile } from "./inbox/capture-file";

// ── 統合タイムラインアイテム ──

type TimelineItem =
  | { kind: "memo"; entry: CaptureEntry; timestamp: string }
  | { kind: "media"; entry: MediaIndexEntry; timestamp: string };

// ── モバイル用メモ編集モーダル ──

function MobileMemoEditModal({
  entry,
  onClose,
  onEdit,
  onDelete,
}: {
  entry: CaptureEntry;
  onClose: () => void;
  onEdit?: (captureId: string, newText: string) => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(entry.text);

  const handleSave = useCallback(() => {
    const trimmed = editText.trim();
    if (!trimmed || trimmed === entry.text || !onEdit) {
      setEditing(false);
      setEditText(entry.text);
      return;
    }
    onEdit(entry.id, trimmed);
    setEditing(false);
  }, [editText, entry, onEdit]);

  const ime = useImeEnterGuard();
  // 直している途中の文は、誤タップや Esc で失わせない（✕ と「キャンセル」では閉じる）
  const dirty = editing && editText.trim() !== entry.text.trim();

  // ESC で閉じる
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || dirty || ime.isImeKey({ keyCode: e.keyCode, nativeEvent: e })) return;
      onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose, dirty, ime]);

  return (
    <div
      className={`fixed inset-0 ${DIALOG_LAYER} flex items-end bg-black/40`}
      onClick={(e) => { if (e.target === e.currentTarget && !dirty) onClose(); }}
    >
      <div className="bg-background border-t border-border rounded-t-2xl shadow-2xl w-full max-h-[80dvh] flex flex-col overflow-hidden animate-slide-up">
        {/* ヘッダー */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2 min-w-0">
            <StickyNote size={16} className="text-primary shrink-0" />
            <span className="text-xs text-muted-foreground truncate">
              {formatRelativeTime(entry.createdAt)}
            </span>
            {entry.modifiedAt && (
              <span className="text-[10px] text-muted-foreground truncate">
                ({t("memo.modified")}: {formatRelativeTime(entry.modifiedAt)})
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            {onDelete && (
              <button
                onClick={() => { onDelete(); onClose(); }}
                className="text-xs text-muted-foreground hover:text-destructive transition-colors"
              >
                <Trash2 size={16} />
              </button>
            )}
            <button
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none"
            >
              ✕
            </button>
          </div>
        </div>

        {/* コンテンツ */}
        <div className="flex-1 overflow-auto p-4">
          {editing ? (
            <div className="flex flex-col gap-3 h-full">
              <textarea
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                {...ime.compositionHandlers}
                autoFocus
                className="flex-1 w-full min-h-[120px] resize-none bg-background border border-border rounded-lg p-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => { setEditing(false); setEditText(entry.text); }}
                  className="px-4 py-2 text-xs rounded-lg border border-border text-foreground active:bg-muted transition-colors"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={handleSave}
                  className="px-4 py-2 text-xs rounded-lg bg-primary text-primary-foreground active:opacity-80 transition-opacity"
                >
                  {t("common.save")}
                </button>
              </div>
            </div>
          ) : (
            <div
              className={`${onEdit ? "cursor-pointer active:bg-muted/50 rounded-lg p-2 -m-2 transition-colors" : ""}`}
              onClick={() => { if (onEdit) setEditing(true); }}
            >
              <p className="text-sm text-foreground whitespace-pre-wrap">
                {entry.text}
              </p>
              {onEdit && (
                <p className="text-[10px] text-muted-foreground mt-3">
                  {t("memo.clickToEdit")}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── モバイル用メディアプレビューモーダル ──

function MobileMediaPreviewModal({
  entry,
  onClose,
}: {
  entry: MediaIndexEntry;
  onClose: () => void;
}) {
  const t = useT();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <div
      className={`fixed inset-0 ${DIALOG_LAYER} flex items-end bg-black/50`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-background border-t border-border rounded-t-2xl shadow-2xl w-full max-h-[85dvh] flex flex-col overflow-hidden animate-slide-up">
        {/* ヘッダー */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <p className="text-sm font-medium text-foreground truncate">{entry.name}</p>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none"
          >
            ✕
          </button>
        </div>
        {/* プレビュー */}
        <div className="flex-1 flex items-center justify-center p-4 overflow-auto bg-muted/30 min-h-[200px]">
          <MediaPreview entry={entry} />
        </div>
        {/* フッター情報 */}
        <div className="px-4 py-2 border-t border-border flex items-center justify-between">
          <span className="text-[10px] text-muted-foreground">
            {entry.type === "url" ? entry.urlMeta?.domain ?? "" : materialKindLabel(entry)}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {formatRelativeTime(entry.uploadedAt)}
          </span>
        </div>
      </div>
    </div>
  );
}

/** select の「新しいフォルダ…」を表す番兵。フォルダ名には現れない形 */
const NEW_FOLDER_OPTION = "\u0000new";

export function MobileCaptureView({
  captureIndex,
  mediaIndex,
  vaultFolders,
  loading,
  onCreateCapture,
  readFailed,
  onDeleteCapture,
  onEditCapture,
  onUploadMedia,
  onAddUrlBookmark,
  onRefresh,
  creating,
}: {
  captureIndex: CaptureIndex | null;
  mediaIndex?: MediaIndex | null;
  /**
   * この端末の vault が知っているフォルダ。送り先の候補に混ぜる。
   * 受信箱だけ使う構成では空になるので、候補はこの端末の履歴と合わせて作る。
   */
  vaultFolders?: readonly string[];
  loading: boolean;
  /** 保存できなかったら false。入力欄を閉じずに文を残す */
  onCreateCapture: (text: string) => Promise<boolean>;
  /** メモを読めなかった（0 件と区別して知らせる） */
  readFailed?: boolean;
  onDeleteCapture?: (captureId: string) => Promise<unknown>;
  onEditCapture?: (captureId: string, newText: string) => void;
  onUploadMedia?: (file: File) => Promise<string>;
  onAddUrlBookmark?: (entry: MediaIndexEntry) => void;
  onRefresh?: () => Promise<void>;
  creating: boolean;
}) {
  const [showCaptureDialog, setShowCaptureDialog] = useState(false);
  const [showBookmarkModal, setShowBookmarkModal] = useState(false);
  const [showAudioRecorder, setShowAudioRecorder] = useState(false);
  const [detailEntry, setDetailEntry] = useState<CaptureEntry | null>(null);
  const [mediaPreviewEntry, setMediaPreviewEntry] = useState<MediaIndexEntry | null>(null);
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  // 送り先のフォルダ。設定シートと同じ localStorage を見るので、どちらで変えても揃う
  const [sendFolder, setSendFolder] = useState("");
  const [folderHistory, setFolderHistory] = useState<string[]>([]);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolder, setNewFolder] = useState("");
  const applyFolder = useCallback((value: string) => {
    const next = value.trim();
    setSendFolder(next);
    setInboxFolder(next || null);
    if (next) {
      rememberInboxFolder(next);
      setFolderHistory(getInboxFolderHistory());
    }
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const touchStartY = useRef(0);
  const pulling = useRef(false);
  const ime = useImeEnterGuard();
  const t = useT();

  // 送信キュー（撮る → 即キュー永続化 → Google Drive の Graphium/Inbox へ直列送信）。
  // push/ は hook 内で動的 import される。
  // 設定モーダルでの client_id 変更・接続・切断は push-events 経由で hook が読み直す
  // ので、常時見えているチップ・キューが古い状態のまま残ることはない。
  const push = usePushQueue();
  // PWA の更新の状態（新しい版が入ったら帯で知らせ、設定シートで最新かを見せる）
  const pwaUpdate = usePwaUpdate();
  // 未接続のまま撮ったときの「つないで送る」帯。撮った（キューに積めた）時点で立て、
  // 接続できた・送信待ちが無くなった・閉じたで下ろす。撮影ボタンのタップはカメラや
  // ファイル選択に使うのでログインの窓を開けない — 帯でのタップで開く。
  const [reconnectNudge, setReconnectNudge] = useState(false);
  const unsentCount = useMemo(
    () =>
      push.items.filter(
        (item) =>
          (item.status === "pending" || item.status === "failed") && !push.removingIds.has(item.id),
      ).length,
    [push.items, push.removingIds],
  );
  useEffect(() => {
    if (push.connected || unsentCount === 0) setReconnectNudge(false);
  }, [push.connected, unsentCount]);
  const showReconnectNudge =
    reconnectNudge && push.configured && !push.connected && unsentCount > 0;
  // 撮ったものをキュー経路へ送れる環境か。キューはこの端末の IndexedDB で動くので
  // client_id 未設定でも積める（未設定の案内は送信キュー側が出す）— configured では
  // ゲートしない。false のときだけ従来のローカル保存に落ちる（残った退路は
  // enqueue 失敗 = IndexedDB 不可の非常口だけ。モバイル単独利用者はいない前提 —
  // 設計 doc §13.9）。
  const pushRouteAvailable = push.ready;

  const PULL_THRESHOLD = 60;

  // Pull-to-Refresh ハンドラ
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (scrollRef.current && scrollRef.current.scrollTop === 0) {
      touchStartY.current = e.touches[0].clientY;
      pulling.current = true;
    }
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!pulling.current) return;
    const dy = e.touches[0].clientY - touchStartY.current;
    if (dy > 0) {
      setPullDistance(Math.min(dy * 0.5, 100));
    } else {
      pulling.current = false;
      setPullDistance(0);
    }
  }, []);

  const handleTouchEnd = useCallback(async () => {
    if (!pulling.current) return;
    pulling.current = false;
    if (pullDistance >= PULL_THRESHOLD && onRefresh && !refreshing) {
      setRefreshing(true);
      setPullDistance(0);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
      }
    } else {
      setPullDistance(0);
    }
  }, [pullDistance, onRefresh, refreshing]);

  // メモ + メディアを時系列で統合
  const timeline = useMemo(() => {
    const items: TimelineItem[] = [];
    // メモ
    for (const entry of captureIndex?.captures ?? []) {
      // アーカイブ・ゴミ箱のメモはタイムラインに出さない
      if (entry.archivedAt || entry.deletedAt) continue;
      items.push({ kind: "memo", entry, timestamp: entry.createdAt });
    }
    // メディア（image, video, audio, url。PDF はスキップ）
    for (const entry of mediaIndex?.media ?? []) {
      // ゴミ箱の素材にも archivedAt が付く
      if (entry.archivedAt) continue;
      if (entry.type === "image" || entry.type === "video" || entry.type === "audio" || entry.type === "url") {
        items.push({ kind: "media", entry, timestamp: entry.uploadedAt });
      }
    }
    // 新しい順
    items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return items;
  }, [captureIndex, mediaIndex]);

  // 検索フィルタ
  const filtered = useMemo(() => {
    if (!searchQuery.trim()) return timeline;
    const q = searchQuery.trim().toLowerCase();
    return timeline.filter((item) => {
      if (item.kind === "memo") return item.entry.text.toLowerCase().includes(q);
      if (item.kind === "media") return item.entry.name.toLowerCase().includes(q);
      return false;
    });
  }, [timeline, searchQuery]);

  // ── 統合リスト: 捕獲履歴 + 過去のローカル項目 ──
  // 検索欄はリスト全体に掛ける。履歴側は行に出している文字（メモ / URL の
  // プレビュー、メディアの正規化名）で引っ掛ける。
  const filteredPushItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return push.items;
    return push.items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.preview ?? "").toLowerCase().includes(q),
    );
  }, [push.items, searchQuery]);

  // 過去のローカル項目（メモ・素材）を統合リストの行データに落とす。
  // かつての 2 カラムカードグリッド（従来ホーム）が見せていたものと同じ源
  // （capture-store / media-index）なので、履歴ホーム一本でも過去の捕獲物は残る。
  // 送信対象ではないので状態バッジは付かない（セクション側で区別して描く）。
  const localCaptureItems = useMemo<LocalCaptureItem[]>(() => {
    return filtered.map((item) => {
      if (item.kind === "memo") {
        const firstLine = item.entry.text
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.length > 0);
        return {
          id: item.entry.id,
          kind: "memo" as const,
          title: firstLine ?? item.entry.text,
          timestamp: item.entry.createdAt,
        };
      }
      const entry = item.entry;
      return {
        id: entry.fileId,
        kind:
          entry.type === "video" || entry.type === "audio" || entry.type === "url"
            ? entry.type
            : ("image" as const),
        title: entry.name,
        detail: entry.type === "url" ? entry.urlMeta?.domain : undefined,
        // URL はファビコンを引き伸ばすより種別アイコンの方が読みやすい
        thumbnailUrl: entry.type === "image" ? entry.thumbnailUrl : undefined,
        timestamp: entry.uploadedAt,
      };
    });
  }, [filtered]);

  /** 統合リストの行数。ヘッダーの件数と空状態の判定に使う。 */
  const historyCount = filteredPushItems.length + localCaptureItems.length;

  // 統合リストのローカル行タップ → 従来と同じ詳細モーダル（削除もそこにある）
  const handleOpenLocalItem = useCallback(
    (item: LocalCaptureItem) => {
      if (item.kind === "memo") {
        const entry = captureIndex?.captures.find((capture) => capture.id === item.id);
        if (entry) setDetailEntry(entry);
        return;
      }
      const entry = mediaIndex?.media.find((media) => media.fileId === item.id);
      if (entry) setMediaPreviewEntry(entry);
    },
    [captureIndex, mediaIndex],
  );

  // テキストメモ送信。
  // メモも捕獲物 — ローカルの capture-store でなくネイティブ JSON
  //（capture-file.ts）で送信キューへ積む。デスクトップの取り込みで本物のメモとして
  // 着地する。client_id 未設定でも積む（案内は送信キュー側）。
  // キュー自体が使えない環境（IndexedDB 不可）だけ従来のローカル保存に退避する
  //（データを落とさない）。
  const enqueueForSend = push.enqueueForSend;
  const handleSubmit = useCallback(
    async (text: string) => {
      // 保存タップに相乗りして接続を静かに取り直す。Google の窓はジェスチャ直下の
      // 同期呼び出しでしか開けないので、最初の await より前に置く。
      // 写真・動画・ライブラリ・音声のボタンには入れない（ファイル選択や録音の許可と
      // Google の窓が同じタップを取り合うため）。
      push.renewOnGesture();
      // 画面上部で選んだ送り先。メディアは queue が名前に埋めるが、捕獲ファイルは
      // JSON の中に入れる（normalizeCaptureName は .graphium.json を別分岐で扱う）
      const queued = await enqueueForSend([
        buildMemoCaptureFile(text, new Date(), getInboxFolder() ?? undefined),
      ]);
      if (queued) {
        setShowCaptureDialog(false);
        return;
      }
      if (await onCreateCapture(text)) setShowCaptureDialog(false);
    },
    [enqueueForSend, onCreateCapture, push.renewOnGesture]
  );

  // URL ブックマーク登録。UrlBookmarkModal の入力（タイトル・説明・OGP はモバイル側で
  // 取得済み）をネイティブ JSON に写してキューへ。デスクトップは再取得せず、このメタの
  // まま URL 素材を作る。キュー不可時は従来のローカル登録へ退避。
  const handleRegisterBookmark = useCallback(
    (entry: MediaIndexEntry) => {
      // 登録タップに相乗りして接続を静かに取り直す（同期。理由は handleSubmit 参照）
      push.renewOnGesture();
      void enqueueForSend([
        buildUrlCaptureFile({
          url: entry.url,
          title: entry.name,
          description: entry.urlMeta?.description,
          ogImage: entry.urlMeta?.ogImage,
          folder: getInboxFolder() ?? undefined,
        }),
      ]).then((queued) => {
        if (!queued) onAddUrlBookmark?.(entry);
      });
      setShowBookmarkModal(false);
    },
    [enqueueForSend, onAddUrlBookmark, push.renewOnGesture]
  );

  // メディアキャプチャ共通。
  // 撮ったものはこの端末に保存せず**送信キュー**へ直行させる（この端末のライブラリに
  // 貯めてもデスクトップへ渡る橋がなく袋小路のため）。キューはホームに常時見えている
  // ので、enqueue 後に開くものは何もない — アイテムがその場でキュー一覧に出現する。
  // enqueue はジェスチャ非依存なので await してよい。client_id 未設定でもキューに
  // 積まれる（未設定の案内は送信キュー側）。従来のローカル保存に落ちるのはキュー自体が
  // 使えない環境（IndexedDB 不可）だけ。
  const handleCapturedFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const queued = await enqueueForSend(files);
      if (queued) {
        // 未接続なら帯を出す（接続済みなら上の effect がすぐ下ろす。切れていたかは
        // enqueue 後の送信の試みで connected に反映される）
        setReconnectNudge(true);
        return;
      }
      if (!onUploadMedia) return;
      setUploading(true);
      try {
        await onUploadMedia(files[0]);
      } catch (err) {
        console.error("メディアアップロードに失敗:", err);
      } finally {
        setUploading(false);
      }
    },
    [enqueueForSend, onUploadMedia]
  );

  // ── ストレージ選択（StoragePickerSheet）と最小設定シート（MobileSettingsSheet） ──
  // フル設定モーダル（graphium-open-settings）はスマホホームからはもう開かない。
  const [showStoragePicker, setShowStoragePicker] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  // 接続（push.connectAndDrain）をピッカーから要求した印。
  // 成功（connected への遷移）でピッカーを閉じるための状態 — 「開いた時点で既に
  // 接続済み」（設定シートの [変更] 経由）と区別するため、要求の有無で追う。
  const [pickerConnectRequested, setPickerConnectRequested] = useState(false);

  // 最小設定シートのストレージ操作（状態・切断・client_id 上書き）の実体。
  // ピッカー/シートが開いている間だけ push モジュールを引く。
  const pushSettings = usePushSettings(showStoragePicker || showSettingsSheet);
  // 初回と、設定シートを閉じた直後に読み直す（シート側で変えられていても揃う）
  useEffect(() => {
    if (showSettingsSheet) return;
    setSendFolder(getInboxFolder() ?? "");
    setFolderHistory(getInboxFolderHistory());
  }, [showSettingsSheet]);
  // 候補は vault のフォルダとこの端末の履歴の和集合。小文字で名寄せし、
  // 表示は先に出てきた形を残す（フォルダ名の突き合わせ規則と揃える）
  const folderOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of [...(vaultFolders ?? []), ...folderHistory]) {
      const value = raw.trim();
      const key = value.toLowerCase();
      if (!value || seen.has(key)) continue;
      seen.add(key);
      out.push(value);
    }
    return out;
  }, [vaultFolders, folderHistory]);

  // ピッカーの Google / OneDrive 選択。**click から同期的に connect へ到達させる**
  // （GIS・window.open の user activation 契約）。接続成功 → 送り先として記録し
  // （setPushProvider は connectProvider の中）、残キューを即送信する。
  const handlePickGoogle = useCallback(() => {
    setPickerConnectRequested(true);
    push.connectProvider("google-drive");
  }, [push.connectProvider]);
  const handlePickOneDrive = useCallback(() => {
    setPickerConnectRequested(true);
    push.connectProvider("onedrive");
  }, [push.connectProvider]);

  // 接続成功でピッカーを閉じる。
  useEffect(() => {
    if (!showStoragePicker || !pickerConnectRequested) return;
    if (push.connected && !push.connecting && !push.connectError) {
      setShowStoragePicker(false);
      setPickerConnectRequested(false);
    }
  }, [showStoragePicker, pickerConnectRequested, push.connected, push.connecting, push.connectError]);

  const closeStoragePicker = useCallback(() => {
    setShowStoragePicker(false);
    setPickerConnectRequested(false);
  }, []);

  // キュー経路が使える環境では、ローカル保存ハンドラが無くても撮れる
  const showMediaButtons = pushRouteAvailable || !!onUploadMedia;
  const mediaDisabled = !pushRouteAvailable && (!onUploadMedia || uploading);

  // [音声] はアプリ内録音（AudioRecorderSheet）。MediaRecorder / getUserMedia が
  // 無い環境（secure context でない配信・古いブラウザ）だけ、バー側の
  // ファイル選択にフォールバックする。判定は端末固定なので 1 回でよい。
  const audioRecordingSupported = useMemo(() => isAudioRecordingSupported(), []);

  // 送り先のフォルダ。設定の奥ではなく送る場所のすぐ上に出す — これから送るものが
  // どこへ届くのかは、送る前に見えていないと意味がない。履歴が空でも出したいので
  // 検索欄（履歴があるときだけ出る）とは別のブロックにしている
  const folderPicker = push.configured ? (
    <div className="mb-3 flex items-center gap-2">
      <FolderIcon size={14} className="shrink-0 text-muted-foreground" />
      <span className="shrink-0 text-xs text-muted-foreground">{t("mobile.sendFolder.label")}</span>
      {addingFolder ? (
        <input
          autoFocus
          type="text"
          value={newFolder}
          onChange={(e) => setNewFolder(e.target.value)}
          onBlur={() => {
            if (newFolder.trim()) applyFolder(newFolder);
            setAddingFolder(false);
            setNewFolder("");
          }}
          {...ime.compositionHandlers}
          onKeyDown={(e) => {
            // 変換を確定する Enter では動かさない（WebKit では普通の Enter に見える）
            if (ime.isImeKey(e)) return;
            if (e.key === "Enter") {
              applyFolder(newFolder);
              setAddingFolder(false);
              setNewFolder("");
            } else if (e.key === "Escape") {
              setAddingFolder(false);
              setNewFolder("");
            }
          }}
          placeholder={t("folderPicker.placeholder")}
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
        />
      ) : (
        <select
          value={sendFolder}
          onChange={(e) => {
            if (e.target.value === NEW_FOLDER_OPTION) {
              setNewFolder("");
              setAddingFolder(true);
              return;
            }
            applyFolder(e.target.value);
          }}
          aria-label={t("mobile.sendFolder.label")}
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-primary"
        >
          <option value="">{t("folderPicker.none")}</option>
          {/* 設定シートで打たれた等、候補に無い値が入っていても選択状態を保てるように */}
          {sendFolder && !folderOptions.includes(sendFolder) && (
            <option value={sendFolder}>{sendFolder}</option>
          )}
          {folderOptions.map((folder) => (
            <option key={folder} value={folder}>
              {folder}
            </option>
          ))}
          <option value={NEW_FOLDER_OPTION}>{t("folderPicker.new")}</option>
        </select>
      )}
    </div>
  ) : null;

  // 検索入力（ヘッダー固定ではなくスクロール内 = 統合リストの直上に置く）
  const searchInput = (
    <div className="relative">
      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input
        type="text"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder={t("memo.searchPlaceholder")}
        className="w-full text-xs pl-8 pr-8 py-2 rounded-lg border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition-colors"
      />
      {searchQuery && (
        <button
          onClick={() => setSearchQuery("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );

  // 接続状態チップ（ヘッダー）。表示だけ — 接続操作はストレージ選択ピッカー
  //（キューの未接続時主ボタン / 最小設定シートの [接続/変更] から開く）が担う
  //（connect はジェスチャ内同期呼び出しの契約があるため導線を一本化）。
  // push モジュールのロード前は暫定値しか無いので出さない（誤表示より一瞬の不在）。
  const pushConnected = push.configured && push.connected;
  const connectionChip = push.ready && (
    <span
      className={`flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] whitespace-nowrap ${
        pushConnected
          ? "border-green-600/30 bg-green-500/10 text-green-700 dark:text-green-400"
          : "border-border bg-muted/50 text-muted-foreground"
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${pushConnected ? "bg-green-500" : "bg-muted-foreground/50"}`}
      />
      {!push.configured
        ? t("mobile.send.chipNotConfigured")
        : push.connected
          ? t("settings.mobilePush.statusConnected")
          : t("settings.mobilePush.statusDisconnected")}
    </span>
  );

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {/* ヘッダー */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2">
          <img src={`${import.meta.env.BASE_URL}logo.png`} alt="" className="w-6 h-6" />
          <h1 className="text-base font-semibold text-foreground">
            Graphium
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {loading
              ? t("common.loading")
              : t("memo.count", { count: String(historyCount) })}
          </span>
          {connectionChip}
          {/* 設定入口。開き先はスマホ専用の最小設定シート（ストレージ・言語・
              アプリ情報）— フル設定モーダルはスマホホームからは開かない。 */}
          <button
            onClick={() => {
              setShowSettingsSheet(true);
              // 開いた時点で確かめておく（「最新の版です」がすぐ出る）
              void checkForPwaUpdate();
            }}
            aria-label={t("settings.title")}
            className="p-1.5 -mr-1.5 rounded-md text-muted-foreground active:bg-muted transition-colors"
          >
            <SettingsIcon size={17} />
          </button>
        </div>
      </div>

      {/* 新しい版が入った知らせ。読み込み直しは利用者のタップで行う */}
      {pwaUpdate.updateReady && <UpdateReadyBanner onReload={reloadForPwaUpdate} />}

      {/* 未接続のまま撮ったときの「つないで送る」。以前つないだ人はその場でログインの
          窓を開いて送る（同期呼び出し）。初めての人は送り先を選ぶ画面へ */}
      {showReconnectNudge && (
        <ReconnectNudgeBanner
          count={unsentCount}
          connecting={push.connecting}
          onConnect={
            push.linkedBefore ? push.connectAndDrain : () => setShowStoragePicker(true)
          }
          onDismiss={() => setReconnectNudge(false)}
        />
      )}

      {/* タイムライン一覧（Pull-to-Refresh 対応） */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-auto px-3 py-3"
        onTouchStart={onRefresh ? handleTouchStart : undefined}
        onTouchMove={onRefresh ? handleTouchMove : undefined}
        onTouchEnd={onRefresh ? handleTouchEnd : undefined}
      >
        {/* Pull-to-Refresh インジケーター */}
        {(pullDistance > 0 || refreshing) && (
          <div
            className="flex items-center justify-center transition-all duration-200"
            style={{ height: refreshing ? 40 : pullDistance, overflow: "hidden" }}
          >
            <RefreshCw
              size={18}
              className={`text-muted-foreground ${refreshing ? "animate-spin" : ""}`}
              style={{ opacity: refreshing ? 1 : Math.min(pullDistance / PULL_THRESHOLD, 1) }}
            />
          </div>
        )}

        {/* 捕獲の時系列ホーム: 検索欄 → 統合リスト（コンテンツ最上部）。
            統合リストは捕獲履歴（待機 / 送信中 / 送信済み / 失敗）と過去のローカル
            項目を混ぜて新しい順に並べる。[送信 (n)] は見出し行右端の定位置、未接続 +
            未送信ありのときだけセクション内の接続ボタンが主アクションになる。
            捕獲の入口は画面下固定の捕獲バー（MobileCaptureBar）。履歴は IndexedDB
            永続なので画面を離れても、送信し終えても消えない */}
        {folderPicker}

        {(timeline.length > 0 || push.items.length > 0) && (
          <div className="mb-3">
            {searchInput}
          </div>
        )}

        <CaptureHistorySection
          items={filteredPushItems}
          localItems={localCaptureItems}
          draining={push.draining}
          activeId={push.activeId}
          progress={push.progress}
          configured={push.configured}
          connected={push.connected}
          connecting={push.connecting}
          connectError={push.connectError}
          linkedBefore={push.linkedBefore}
          onReconnectAndSend={push.connectAndDrain}
          onSend={push.drainNow}
          onOpenStoragePicker={() => setShowStoragePicker(true)}
          onRemoveItem={push.removeItem}
          removingIds={push.removingIds}
          onUndoRemove={push.undoRemove}
          onRetryFailed={push.retryFailed}
          onOpenSettings={() => setShowSettingsSheet(true)}
          onOpenLocalItem={handleOpenLocalItem}
          loadItemBlob={push.getItemFile}
          loadThumbnail={push.getItemThumbnail}
        />

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <p className="text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          </div>
        ) : historyCount === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <StickyNote size={32} className="text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">
              {/* 空状態の行き先は下の捕獲バー（捕獲物は Inbox 行き） */}
              {searchQuery.trim()
                ? t("nav.noMatchingNotes")
                : readFailed
                  ? t("memo.readFailed")
                  : t("memo.emptyQueueHome")}
            </p>
          </div>
        ) : null}
      </div>

      {/* 画面下固定バー = 捕獲バー
          （[書く][URL][写真][動画][音声][ライブラリ] → 出力先は送信キュー） */}
      <MobileCaptureBar
        onComposeMemo={() => setShowCaptureDialog(true)}
        onAddUrl={
          pushRouteAvailable || onAddUrlBookmark
            ? () => setShowBookmarkModal(true)
            : undefined
        }
        showMediaButtons={showMediaButtons}
        mediaDisabled={mediaDisabled}
        onAddFiles={(files) => { void handleCapturedFiles(files); }}
        onRecordAudio={
          audioRecordingSupported ? () => setShowAudioRecorder(true) : undefined
        }
      />

      {/* 付箋入力ダイアログ */}
      {showCaptureDialog && (
        <CaptureDialog
          onSubmit={handleSubmit}
          onClose={() => setShowCaptureDialog(false)}
          submitting={creating}
        />
      )}

      {/* メモ詳細・編集モーダル */}
      {detailEntry && (
        <MobileMemoEditModal
          entry={detailEntry}
          onClose={() => setDetailEntry(null)}
          onEdit={onEditCapture ? (id, text) => {
            onEditCapture(id, text);
            setDetailEntry({ ...detailEntry, text, modifiedAt: new Date().toISOString() });
          } : undefined}
          onDelete={onDeleteCapture ? () => {
            onDeleteCapture(detailEntry.id);
            setDetailEntry(null);
          } : undefined}
        />
      )}

      {/* URL ブックマーク登録モーダル。入力・メタ取得 UI はデスクトップと共通で、
          登録先だけが送信キュー（ネイティブ JSON）になる */}
      {showBookmarkModal && (
        <UrlBookmarkModal
          onRegister={handleRegisterBookmark}
          onClose={() => setShowBookmarkModal(false)}
        />
      )}

      {/* メディアプレビューモーダル */}
      {mediaPreviewEntry && (
        <MobileMediaPreviewModal
          entry={mediaPreviewEntry}
          onClose={() => setMediaPreviewEntry(null)}
        />
      )}

      {/* 音声録音シート（[音声] の行き先）。録れたものは撮影と同じ経路
          （handleCapturedFiles → 送信キュー）へ。閉じればマイクは解放される */}
      {showAudioRecorder && (
        <AudioRecorderSheet
          onCapture={(file) => {
            setShowAudioRecorder(false);
            void handleCapturedFiles([file]);
          }}
          onClose={() => setShowAudioRecorder(false)}
        />
      )}

      {/* スマホ専用の最小設定シート（⚙ の行き先）。
          ストレージの実体（状態・切断・client_id）は usePushSettings が担う */}
      {showSettingsSheet && (
        <MobileSettingsSheet
          ready={pushSettings.ready}
          configured={pushSettings.configured}
          connected={pushSettings.connected}
          providerName={pushSettings.providerKind === "onedrive" ? "OneDrive" : "Google Drive"}
          showGoogleClientId={pushSettings.providerKind !== "onedrive"}
          hasBundledId={pushSettings.hasBundledId}
          clientIdOverride={pushSettings.clientIdOverride}
          onSaveClientId={pushSettings.saveClientId}
          onClearClientId={pushSettings.clearClientId}
          onDisconnect={pushSettings.disconnect}
          onOpenStoragePicker={() => setShowStoragePicker(true)}
          update={{
            ...pwaUpdate,
            onCheck: () => void checkForPwaUpdate(),
            onReload: reloadForPwaUpdate,
          }}
          onClose={() => setShowSettingsSheet(false)}
        />
      )}

      {/* ストレージ選択（最小設定シートの上にも重なる z-[60]）。
          Google の接続はキュー配線（handlePickGoogle 参照） */}
      {showStoragePicker && (
        <StoragePickerSheet
          googleReady={push.ready && push.configured}
          connecting={push.connecting}
          connectingKind={push.connectingKind}
          oneDriveConfigured={push.oneDriveConfigured}
          oneDriveReady={push.oneDriveReady}
          connectError={push.connectError}
          onSelectGoogle={handlePickGoogle}
          onSelectOneDrive={handlePickOneDrive}
          onClose={closeStoragePicker}
        />
      )}
    </div>
  );
}
