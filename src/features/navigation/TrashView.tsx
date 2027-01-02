// ゴミ箱・アーカイブビュー
// deletedAt / archivedAt が設定されているインデックスエントリを 1 画面で扱う。
// 上部のタブで「ゴミ箱」「アーカイブ」を切り替える。
//
// - ゴミ箱: ユーザーの削除意思。復元 / 完全削除 の 2 アクション。
// - アーカイブ: 参照保護目的の退避（主に Concept merge 吸収）。
//   復元 / ゴミ箱に送る の 2 アクション。完全削除はゴミ箱経由のみ。

import { DIALOG_LAYER } from "@/ui/z-layers";
import { useEffect, useMemo, useState } from "react";
import { Trash2, RotateCcw, AlertTriangle, Archive } from "lucide-react";
import type { GraphiumIndex, NoteIndexEntry } from "./index-file";
import { findIncomingReferencesMap } from "./index-file";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { noteRefsByAsset } from "../asset-browser/asset-memo-counts";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture/capture-store";
import { useT } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { ListBackTitle } from "../../components/ListBackTitle";
import { keepListed, useRangeSelect } from "../../hooks/use-range-select";

type TabKey = "trash" | "archive";

function formatDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

// 完全削除確認ダイアログ。参照がある場合は参照元一覧を表示する
function PermanentDeleteDialog({
  count,
  refsBreakdown,
  onConfirm,
  onCancel,
  busy,
}: {
  count: number;
  /** 削除対象ノートと、それぞれを参照しているノート一覧 */
  refsBreakdown: { note: NoteIndexEntry; referrers: NoteIndexEntry[] }[];
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const t = useT();
  const totalRefs = refsBreakdown.reduce((sum, r) => sum + r.referrers.length, 0);
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-popover border border-border rounded-lg shadow-lg p-6 max-w-md w-full mx-4 max-h-[80vh] overflow-y-auto">
        <div className="flex items-start gap-2 mb-2">
          {totalRefs > 0 && (
            <AlertTriangle size={16} className="text-destructive shrink-0 mt-0.5" />
          )}
          <h3 className="text-sm font-semibold text-foreground">
            {t("trash.permanentDeleteTitle", { count: String(count) })}
          </h3>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          {t("trash.permanentDeleteMessage")}
        </p>
        {totalRefs > 0 && (
          <div className="mb-3 p-2 rounded border border-destructive/30 bg-destructive/5">
            <p className="text-xs text-destructive font-semibold mb-1">
              {t("trash.refsWillBreak", { total: String(totalRefs) })}
            </p>
            <ul className="text-xs text-foreground/70 space-y-1 max-h-40 overflow-y-auto">
              {refsBreakdown
                .filter((r) => r.referrers.length > 0)
                .map(({ note, referrers }) => (
                  <li key={note.noteId}>
                    <span className="font-medium">{note.title || t("nav.untitled")}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      ← {referrers.map((r) => r.title || t("nav.untitled")).join(", ")}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={busy}
            className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {t("nav.deleteConfirmCancel")}
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="px-3 py-1.5 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-50"
          >
            {busy ? t("nav.deleting") : t("trash.permanentDeleteConfirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TrashView({
  rawNoteIndex,
  trashedNotes,
  archivedNotes,
  onBack,
  onRestore,
  onPermanentDelete,
  onRestoreArchive,
  onSendArchiveToTrash,
  onOpenNote,
  archivedMedia = [],
  onRestoreMedia,
  onPermanentDeleteMedia,
  trashedMedia = [],
  captureIndex,
  noteIndex,
  onRestoreTrashedMedia,
  onSendArchivedMediaToTrash,
  trashedMemos = [],
  archivedMemos = [],
  onRestoreMemo,
  onPermanentDeleteMemo,
  onRestoreMemoFromArchive,
  onSendMemoArchiveToTrash,
}: {
  rawNoteIndex: GraphiumIndex | null;
  trashedNotes: NoteIndexEntry[];
  archivedNotes: NoteIndexEntry[];
  onBack: () => void;
  onRestore: (noteIds: string[]) => Promise<void>;
  onPermanentDelete: (noteIds: string[]) => Promise<void>;
  onRestoreArchive: (noteIds: string[]) => Promise<void>;
  onSendArchiveToTrash: (noteIds: string[]) => Promise<void>;
  /** 題を押したときのサイドピーク呼び出し（ゴミ箱のノートは読むだけで開く） */
  onOpenNote?: (noteId: string, isWiki: boolean) => void;
  /** アーカイブ済み素材（archive タブの下部に表示） */
  archivedMedia?: MediaIndexEntry[];
  /** 素材をギャラリー一覧へ復元 */
  onRestoreMedia?: (entry: MediaIndexEntry) => void;
  /** 素材を完全に削除（バイナリごと。確認はこのビュー内で行う） */
  onPermanentDeleteMedia?: (entry: MediaIndexEntry) => Promise<void>;
  /** ゴミ箱の素材（trash タブに表示） */
  trashedMedia?: MediaIndexEntry[];
  /** 素材の使用先に引用のつながりを数えるためのメモ索引 */
  captureIndex?: CaptureIndex | null;
  /** 素材を使っているノートの数を、今あるノートだけにするため */
  noteIndex?: { notes: ReadonlyArray<{ noteId: string; deletedAt?: string }> } | null;
  /** 素材をゴミ箱から復元 */
  onRestoreTrashedMedia?: (entry: MediaIndexEntry) => void;
  /** アーカイブ済み素材をゴミ箱に送る */
  onSendArchivedMediaToTrash?: (entry: MediaIndexEntry) => Promise<void>;
  /** ゴミ箱のメモ（trash タブに表示） */
  trashedMemos?: CaptureEntry[];
  /** アーカイブ済みメモ（archive タブに表示） */
  archivedMemos?: CaptureEntry[];
  /** メモをゴミ箱から復元 */
  onRestoreMemo?: (captureId: string) => void;
  /** メモを完全削除（テキストごと） */
  onPermanentDeleteMemo?: (captureId: string) => Promise<unknown>;
  /** メモをアーカイブから復元 */
  onRestoreMemoFromArchive?: (captureId: string) => void;
  /** アーカイブ済みメモをゴミ箱に送る */
  onSendMemoArchiveToTrash?: (captureId: string) => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<TabKey>("trash");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<string[] | null>(null);
  // 完全削除に失敗したときの通知（数秒で消える）。以前は黙って終わり、残ったことに気づけなかった
  const [deleteFailed, setDeleteFailed] = useState(false);
  useEffect(() => {
    if (!deleteFailed) return;
    const timer = setTimeout(() => setDeleteFailed(false), 8000);
    return () => clearTimeout(timer);
  }, [deleteFailed]);

  const entries = tab === "trash" ? trashedNotes : archivedNotes;
  // タブごとの素材一覧（新しく入れたものが上）
  const mediaDateKey = tab === "trash" ? "deletedAt" : "archivedAt";
  const mediaList = [...(tab === "trash" ? trashedMedia : archivedMedia)].sort((a, b) =>
    (b[mediaDateKey] ?? "").localeCompare(a[mediaDateKey] ?? ""),
  );
  const mediaRefs = useMemo(
    () => noteRefsByAsset(captureIndex, [...trashedMedia, ...archivedMedia], noteIndex),
    [captureIndex, trashedMedia, archivedMedia, noteIndex],
  );

  const handleMediaPermanentDelete = async (entry: MediaIndexEntry) => {
    if (!onPermanentDeleteMedia) return;
    const noteCount = mediaRefs.get(entry.fileId)?.length ?? 0;
    const message =
      noteCount > 0
        ? t("asset.permanentDeleteUsedConfirm", { name: entry.name, noteCount: String(noteCount) })
        : t("asset.permanentDeleteConfirm", { name: entry.name });
    if (!(await confirmAction(message, { destructive: true }))) return;
    setBusy(true);
    try {
      await onPermanentDeleteMedia(entry);
    } catch (err) {
      console.error("素材の完全削除に失敗:", err);
      setDeleteFailed(true);
    } finally {
      setBusy(false);
    }
  };

  // タブごとのメモ一覧（ゴミ箱 / アーカイブ）
  const memoList = tab === "trash" ? trashedMemos : archivedMemos;
  // タブに出す件数。中に並ぶもの（ノート・素材・メモ）をすべて数える
  const trashCount = trashedNotes.length + trashedMedia.length + trashedMemos.length;
  const archiveCount = archivedNotes.length + archivedMedia.length + archivedMemos.length;

  const handleMemoPermanentDelete = async (m: CaptureEntry) => {
    if (!onPermanentDeleteMemo) return;
    if (!(await confirmAction(t("memo.deleteConfirmMessage"), { destructive: true }))) return;
    setBusy(true);
    try {
      await onPermanentDeleteMemo(m.id);
    } catch (err) {
      console.error("メモの完全削除に失敗:", err);
      setDeleteFailed(true);
    } finally {
      setBusy(false);
    }
  };

  // 参照数の事前計算（noteId → 参照元エントリ配列）
  const refMap = useMemo(
    () => findIncomingReferencesMap(rawNoteIndex, entries.map((n) => n.noteId)),
    [rawNoteIndex, entries],
  );

  // タブごとのソート: ゴミ箱は deletedAt 降順、アーカイブは archivedAt 降順
  const sorted = useMemo(() => {
    const key = tab === "trash" ? "deletedAt" : "archivedAt";
    return [...entries].sort((a, b) => {
      const ta = a[key] ? new Date(a[key]!).getTime() : 0;
      const tb = b[key] ? new Date(b[key]!).getTime() : 0;
      return tb - ta;
    });
  }, [entries, tab]);

  // 範囲選択（ドラッグ / Shift+クリック）。ノート一覧などと同じ手つき。
  // 配列の参照が変わるとフックが Shift の起点を捨てるので、並びが同じ間は同じ配列を渡す
  // （インデックスの保存のたびに sorted は作り直される）
  const orderedKey = sorted.map((n) => n.noteId).join("\n");
  const orderedIds = useMemo(() => orderedKey.split("\n"), [orderedKey]);
  const range = useRangeSelect(orderedIds, selectedIds, setSelectedIds);
  // 一覧から無くなったノートは選択からも外す。横に開いた画面から戻したノートが選ばれたまま残ると、
  // 続けて「完全に削除」を押したときに、戻したノートまで消える
  useEffect(() => {
    const kept = keepListed(selectedIds, orderedIds);
    if (kept !== selectedIds) setSelectedIds(kept);
  }, [orderedIds, selectedIds]);

  const switchTab = (next: TabKey) => {
    setTab(next);
    setSelectedIds(new Set());
  };

  const toggleAll = () => {
    if (selectedIds.size === sorted.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(sorted.map((n) => n.noteId)));
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRestoreClick = async () => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    try {
      const ids = [...selectedIds];
      if (tab === "trash") await onRestore(ids);
      else await onRestoreArchive(ids);
      setSelectedIds(new Set());
    } finally {
      setBusy(false);
    }
  };

  // 行の「復元」（ゴミ箱タブ）。1 件だけ戻し、ほかの選択は残す
  const handleRestoreOne = async (noteId: string) => {
    setBusy(true);
    try {
      await onRestore([noteId]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(noteId);
        return next;
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendToTrashClick = async () => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    try {
      await onSendArchiveToTrash([...selectedIds]);
      setSelectedIds(new Set());
    } finally {
      setBusy(false);
    }
  };

  const requestPermanentDelete = (ids: string[]) => {
    if (ids.length === 0) return;
    setConfirmTarget(ids);
  };

  const handleConfirmDelete = async () => {
    if (!confirmTarget) return;
    setBusy(true);
    try {
      // 一部だけ消せたあとにもう一度押したときは、まだ残っているものだけを消す
      await onPermanentDelete([...keepListed(new Set(confirmTarget), orderedIds)]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of confirmTarget) next.delete(id);
        return next;
      });
      setConfirmTarget(null);
    } catch (err) {
      // 確認ダイアログは開いたまま残す（もう一度押せる）
      console.error("ノートの完全削除に失敗:", err);
      setDeleteFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const refsBreakdownForConfirm = useMemo(() => {
    if (!confirmTarget) return [];
    const set = new Set(confirmTarget);
    return sorted
      .filter((n) => set.has(n.noteId))
      .map((note) => ({ note, referrers: refMap.get(note.noteId) ?? [] }));
  }, [confirmTarget, sorted, refMap]);

  const tabBaseClass = "px-3 py-1 text-xs rounded transition-colors flex items-center gap-1";
  const tabActiveClass = "bg-muted text-foreground font-medium";
  const tabInactiveClass = "text-muted-foreground hover:bg-muted/50";

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {deleteFailed && (
        <div
          className="gph-toast fixed bottom-16 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 dark:bg-red-900/20 dark:border-red-800 shadow-lg pl-3 pr-3.5 py-1.5 text-xs text-foreground"
          role="alert"
          data-testid="trash-delete-failure"
        >
          {t("trash.deleteFailed")}
        </div>
      )}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border">
        <ListBackTitle onBack={onBack} title={t("nav.trashAndArchive")} />
      </div>
      <div className="px-6 py-3 border-b border-border flex items-center gap-2">
        <div className="flex items-center gap-1">
          <button
            onClick={() => switchTab("trash")}
            className={`${tabBaseClass} ${tab === "trash" ? tabActiveClass : tabInactiveClass}`}
          >
            <Trash2 size={12} />
            {t("nav.trash")}
            {trashCount > 0 && (
              <span className="ml-1 text-[10px] text-muted-foreground">{trashCount}</span>
            )}
          </button>
          <button
            onClick={() => switchTab("archive")}
            className={`${tabBaseClass} ${tab === "archive" ? tabActiveClass : tabInactiveClass}`}
          >
            <Archive size={12} />
            {t("nav.archive")}
            {archiveCount > 0 && (
              <span className="ml-1 text-[10px] text-muted-foreground">{archiveCount}</span>
            )}
          </button>
        </div>
        <span className="text-xs text-muted-foreground ml-2">
          {sorted.length > 0 ? `${sorted.length} ${t("trash.itemsCount")}` : ""}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={handleRestoreClick}
            disabled={selectedIds.size === 0 || busy}
            className="px-2.5 py-1 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-40 flex items-center gap-1"
          >
            <RotateCcw size={12} />
            {t("trash.restore")}
          </button>
          {tab === "trash" ? (
            <button
              onClick={() => requestPermanentDelete([...selectedIds])}
              disabled={selectedIds.size === 0 || busy}
              className="px-2.5 py-1 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors disabled:opacity-40 flex items-center gap-1"
            >
              <Trash2 size={12} />
              {t("trash.permanentDelete")}
            </button>
          ) : (
            <button
              onClick={handleSendToTrashClick}
              disabled={selectedIds.size === 0 || busy}
              className="px-2.5 py-1 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-40 flex items-center gap-1"
            >
              <Trash2 size={12} />
              {t("archive.sendToTrash")}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {sorted.length === 0 && mediaList.length === 0 && memoList.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            {tab === "trash" ? (
              <Trash2 size={32} className="opacity-30" />
            ) : (
              <Archive size={32} className="opacity-30" />
            )}
            <p className="text-sm">
              {tab === "trash" ? t("trash.empty") : t("archive.empty")}
            </p>
            {tab === "archive" && (
              <p className="text-xs text-text-tertiary max-w-sm text-center px-6">
                {t("archive.emptyHint")}
              </p>
            )}
          </div>
        ) : (
          <>
          {sorted.length > 0 && (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background border-b border-border">
              <tr className="text-xs text-muted-foreground">
                <th className="px-3 py-2 w-8">
                  <input
                    type="checkbox"
                    checked={selectedIds.size === sorted.length && sorted.length > 0}
                    onChange={toggleAll}
                    aria-label={t("trash.selectAll")}
                    data-tooltip={t("trash.selectAll")}
                  />
                </th>
                <th className="px-3 py-2 text-left font-medium">{t("trash.colTitle")}</th>
                <th className="px-3 py-2 text-left font-medium w-32">
                  {tab === "trash" ? t("trash.colDeletedAt") : t("archive.colArchivedAt")}
                </th>
                <th className="px-3 py-2 text-left font-medium w-24">{t("trash.colRefs")}</th>
                <th className="px-3 py-2 w-32"></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((note, index) => {
                const refs = refMap.get(note.noteId) ?? [];
                const isSelected = selectedIds.has(note.noteId);
                const dateField = tab === "trash" ? note.deletedAt : note.archivedAt;
                return (
                  <tr
                    key={note.noteId}
                    className={`border-b border-border/50 transition-colors ${
                      isSelected ? "bg-primary/5" : "hover:bg-muted/20"
                    }`}
                    onMouseDown={(e) => range.onRowMouseDown(e, index)}
                    onMouseEnter={() => range.onRowMouseEnter(index)}
                  >
                    {/* チェックボックス（押すとトグル / そのままドラッグで範囲選択）。
                        マウスは td 側で受け、input はキーボード操作（Space）だけを受ける */}
                    <td
                      className="px-3 py-2 cursor-pointer"
                      data-tooltip={t("nav.dragToRangeSelect")}
                      onMouseDown={(e) => range.onCheckboxMouseDown(e, index)}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleOne(note.noteId)}
                        aria-label={t("trash.selectRow")}
                        className="pointer-events-none"
                      />
                    </td>
                    <td className="px-3 py-2 text-foreground truncate max-w-md">
                      {onOpenNote ? (
                        // button 要素だと範囲選択が始まらない（フックが対話要素を除外する）ので、
                        // 題の上からもドラッグできるよう span にしてキーボード操作を足している
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            if (range.shouldSuppressClick()) return;
                            onOpenNote(note.noteId, note.source === "ai");
                          }}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" && e.key !== " ") return;
                            e.preventDefault();
                            onOpenNote(note.noteId, note.source === "ai");
                          }}
                          className="text-left text-foreground hover:underline cursor-pointer"
                          data-tooltip={t("archive.openPeek")}
                        >
                          {note.title || <span className="text-muted-foreground italic">{t("nav.untitled")}</span>}
                        </span>
                      ) : (
                        note.title || <span className="text-muted-foreground italic">{t("nav.untitled")}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {formatDate(dateField)}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {refs.length > 0 ? (
                        <span
                          data-tooltip={refs.map((r) => r.title).join("\n")}
                          className={`inline-flex items-center gap-1 ${
                            tab === "trash"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-muted-foreground"
                          }`}
                        >
                          {tab === "trash" && <AlertTriangle size={10} />}
                          {refs.length}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {tab === "trash" ? (
                        <div className="flex items-center justify-end gap-3">
                          <button
                            onClick={() => void handleRestoreOne(note.noteId)}
                            disabled={busy}
                            className="shrink-0 px-2 py-1 rounded border border-border text-xs text-foreground hover:bg-muted transition-colors disabled:opacity-40 flex items-center gap-1"
                          >
                            <RotateCcw size={11} />
                            {t("trash.restore")}
                          </button>
                          <button
                            onClick={() => requestPermanentDelete([note.noteId])}
                            disabled={busy}
                            className="text-xs text-muted-foreground hover:text-destructive transition-colors disabled:opacity-40"
                            data-tooltip={t("trash.permanentDelete")}
                            aria-label={t("trash.permanentDelete")}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          )}
          {/* ゴミ箱 / アーカイブの素材。完全に削除できるのはゴミ箱だけ（ノート・メモと同じ） */}
          {mediaList.length > 0 && (
            <div className="px-6 py-4">
              <h3 className="text-xs font-semibold text-muted-foreground mb-2">
                {tab === "trash" ? t("asset.trashedSection") : t("asset.archivedSection")}
                <span className="ml-1.5 font-normal">{mediaList.length}</span>
              </h3>
              <div className="space-y-1">
                {mediaList.map((m) => (
                  <div
                    key={m.fileId}
                    className="flex items-center gap-3 rounded border border-border/60 px-3 py-1.5 text-xs hover:bg-muted/20"
                  >
                    <span className="flex-1 truncate text-foreground" title={m.name}>
                      {m.name}
                    </span>
                    <span className="shrink-0 text-[10px] uppercase text-muted-foreground">{m.type}</span>
                    <span className="shrink-0 text-muted-foreground">{formatDate(m[mediaDateKey])}</span>
                    <span
                      className="shrink-0 w-8 text-right text-muted-foreground"
                      data-tooltip={(mediaRefs.get(m.fileId) ?? []).map((u) => u.noteTitle).join("\n")}
                    >
                      {mediaRefs.get(m.fileId)?.length ?? 0}
                    </span>
                    {(tab === "trash" ? onRestoreTrashedMedia : onRestoreMedia) && (
                      <button
                        onClick={() => (tab === "trash" ? onRestoreTrashedMedia : onRestoreMedia)?.(m)}
                        disabled={busy}
                        className="shrink-0 px-2 py-1 rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-40 flex items-center gap-1"
                      >
                        <RotateCcw size={11} />
                        {t("trash.restore")}
                      </button>
                    )}
                    {tab === "archive" && onSendArchivedMediaToTrash && (
                      <button
                        onClick={() => {
                          void onSendArchivedMediaToTrash(m).catch((err) =>
                            console.error("素材をゴミ箱に移せません:", err),
                          );
                        }}
                        disabled={busy}
                        className="shrink-0 p-1 rounded text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
                        data-tooltip={t("archive.sendToTrash")}
                        aria-label={t("archive.sendToTrash")}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                    {tab === "trash" && onPermanentDeleteMedia && (
                      <button
                        onClick={() => void handleMediaPermanentDelete(m)}
                        disabled={busy}
                        className="shrink-0 p-1 rounded text-muted-foreground hover:text-destructive transition-colors disabled:opacity-40"
                        data-tooltip={t("trash.permanentDelete")}
                        aria-label={t("trash.permanentDelete")}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* ゴミ箱 / アーカイブのメモ（capture-store 由来。タブでアクションが変わる） */}
          {memoList.length > 0 && (
            <div className="px-6 py-4">
              <h3 className="text-xs font-semibold text-muted-foreground mb-2">
                {t("memo.trashArchiveSection")}
                <span className="ml-1.5 font-normal">{memoList.length}</span>
              </h3>
              <div className="space-y-1">
                {memoList.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center gap-3 rounded border border-border/60 px-3 py-1.5 text-xs hover:bg-muted/20"
                  >
                    <span className="flex-1 truncate text-foreground" title={m.text}>
                      {m.text || <span className="text-muted-foreground italic">{t("memo.untitled")}</span>}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {formatDate(tab === "trash" ? m.deletedAt : m.archivedAt)}
                    </span>
                    {(tab === "trash" ? onRestoreMemo : onRestoreMemoFromArchive) && (
                      <button
                        onClick={() => (tab === "trash" ? onRestoreMemo?.(m.id) : onRestoreMemoFromArchive?.(m.id))}
                        disabled={busy}
                        className="shrink-0 px-2 py-1 rounded border border-border text-foreground hover:bg-muted transition-colors disabled:opacity-40 flex items-center gap-1"
                      >
                        <RotateCcw size={11} />
                        {t("trash.restore")}
                      </button>
                    )}
                    {tab === "archive" && onSendMemoArchiveToTrash && (
                      <button
                        onClick={() => onSendMemoArchiveToTrash(m.id)}
                        disabled={busy}
                        className="shrink-0 p-1 rounded text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
                        data-tooltip={t("archive.sendToTrash")}
                        aria-label={t("archive.sendToTrash")}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                    {tab === "trash" && onPermanentDeleteMemo && (
                      <button
                        onClick={() => void handleMemoPermanentDelete(m)}
                        disabled={busy}
                        className="shrink-0 p-1 rounded text-muted-foreground hover:text-destructive transition-colors disabled:opacity-40"
                        data-tooltip={t("trash.permanentDelete")}
                        aria-label={t("trash.permanentDelete")}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          </>
        )}
      </div>

      {confirmTarget && (
        <PermanentDeleteDialog
          count={confirmTarget.length}
          refsBreakdown={refsBreakdownForConfirm}
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmTarget(null)}
          busy={busy}
        />
      )}
    </div>
  );
}
