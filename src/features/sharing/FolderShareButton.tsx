// フォルダを開いた一覧の見出しに置く「フォルダを共有」ボタン。
//   共有先をまだ決めていないフォルダ → アイコンだけ
//   共有先を覚えているフォルダ       → 緑のアイコン。共有していない・変更があるものの数を添える

import { useEffect, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import type { NoteIndexEntry } from "../navigation/index-file";
import {
  collectFolderShareNotes,
  countFolderSharePending,
  markMissingCopies,
  scanFolderShare,
  type FolderShareItem,
  type FolderShareScanCache,
} from "./folder-share-plan";
import { getFolderShareRoot, useFolderShareMemory } from "./folder-share-link";
import { refreshSharedLibrary, useSharedLibrary } from "./shared-library-store";

export type FolderShareButtonViewProps = {
  linked: boolean;
  /** 調べ終わるまで null（数を出さない） */
  pending: { fresh: number; changed: number } | null;
  onClick: () => void;
};

export function FolderShareButtonView({ linked, pending, onClick }: FolderShareButtonViewProps) {
  const t = useT();
  const total = linked && pending ? pending.fresh + pending.changed : 0;
  const usage =
    linked && pending
      ? total > 0
        ? t("share.folderShare.pendingHint", { fresh: String(pending.fresh), changed: String(pending.changed) })
        : t("share.folderShare.nothing")
      : undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={total > 0 ? `${t("share.folderShare.open")} (${usage})` : t("share.folderShare.open")}
      data-tooltip={t("share.folderShare.open")}
      data-tooltip-usage={usage}
      className={`inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border px-2 text-xs transition-colors hover:bg-muted ${
        linked ? "text-primary" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <Share2 size={14} />
      {total > 0 && <span className="tabular-nums">{total}</span>}
    </button>
  );
}

export type FolderShareButtonProps = {
  path: string;
  notes: readonly NoteIndexEntry[];
  loadNote: (id: string) => Promise<GraphiumDocument | null>;
  /** 共有し終えるたびに増える数。増えたら数え直す */
  revision: number;
  onOpen: (path: string) => void;
};

/** 数を調べるのは、共有先を覚えているフォルダだけ（使わない人のノートを読みに行かない） */
export function FolderShareButton({ path, notes, loadNote, revision, onOpen }: FolderShareButtonProps) {
  const { links, skipped } = useFolderShareMemory();
  const linked = !!getFolderShareRoot(path, links);
  const { entryRoots, loadedAt } = useSharedLibrary();
  const cache = useRef<{ revision: number; map: FolderShareScanCache }>({ revision, map: new Map() });
  const loadNoteRef = useRef(loadNote);
  loadNoteRef.current = loadNote;
  const [items, setItems] = useState<FolderShareItem[] | null>(null);

  useEffect(() => {
    setItems(null);
  }, [path, linked]);

  useEffect(() => {
    if (!linked) return;
    if (cache.current.revision !== revision) cache.current = { revision, map: new Map() };
    let cancelled = false;
    const target = collectFolderShareNotes(notes, path, links);
    void scanFolderShare(target.notes, (id) => loadNoteRef.current(id), {
      isCancelled: () => cancelled,
      cache: cache.current.map,
    }).then((result) => {
      if (result) setItems(result);
    });
    return () => {
      cancelled = true;
    };
  }, [path, notes, links, linked, revision]);

  // 共有フォルダをまだ一度も読んでいなければ読む（読むまで数は出さない）
  useEffect(() => {
    if (linked && loadedAt === null) void refreshSharedLibrary().catch(() => {});
  }, [linked, loadedAt]);

  const pending =
    items && loadedAt !== null ? countFolderSharePending(markMissingCopies(items, entryRoots), skipped) : null;

  return <FolderShareButtonView linked={linked} pending={pending} onClick={() => onOpen(path)} />;
}
