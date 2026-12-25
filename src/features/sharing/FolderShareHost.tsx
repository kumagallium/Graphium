// フォルダの共有の画面を、実際のノートと共有先の控えにつなぐ。
// 開くたびにノートを読んで仕分け、押したら控えを保存して、共有するものを呼び出し側へ渡す
// （実際の書き込みと進み具合は、まとめて共有と同じ BulkShareModal）。

import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { ownGet } from "../../lib/own-table";
import {
  findSharedFolderByRoot,
  getSharedFolders,
  getShareIncludesPrivateHistory,
  sharedFolderLabel,
} from "../../lib/storage/shared";
import type { NoteIndexEntry } from "../navigation/index-file";
import { splitFolderPath } from "../note-context/folder-tree-model";
import { FolderShareDialog } from "./FolderShareDialog";
import {
  forgetFolderShareRoot,
  getFolderShareMemory,
  getFolderShareRoot,
  rememberSkippedNotes,
  setFolderShareRoot,
} from "./folder-share-link";
import { collectFolderShareNotes, markMissingCopies, scanFolderShare, type FolderShareItem } from "./folder-share-plan";
import { getSharedLibrarySnapshot, refreshSharedLibrary } from "./shared-library-store";

export type FolderShareHostProps = {
  path: string;
  notes: readonly NoteIndexEntry[];
  loadNote: (id: string) => Promise<GraphiumDocument | null>;
  onShare: (noteIds: string[], root: string) => void;
  onClose: () => void;
};

export function FolderShareHost({ path, notes, loadNote, onShare, onClose }: FolderShareHostProps) {
  const t = useT();
  // 開いた時点の中身で決める（見ている間に一覧が入れ替わって、選んだものがずれないように）
  const [target] = useState(() => collectFolderShareNotes(notes, path, getFolderShareMemory().links));
  const [linkedRoot] = useState(() => getFolderShareRoot(path));
  const [skipped] = useState(() => getFolderShareMemory().skipped);
  const [folders] = useState(() => getSharedFolders().map((f) => ({ root: f.root, name: sharedFolderLabel(f) })));
  const [loaded, setLoaded] = useState<{ items: FolderShareItem[]; entryRoots: Record<string, string> } | null>(null);
  const [done, setDone] = useState(0);
  const loadNoteRef = useRef(loadNote);
  loadNoteRef.current = loadNote;

  useEffect(() => {
    let cancelled = false;
    const scan = scanFolderShare(target.notes, (id) => loadNoteRef.current(id), {
      isCancelled: () => cancelled,
      onProgress: (n) => {
        if (!cancelled) setDone(n);
      },
    });
    // 共有フォルダも読み終えてから出す。先に出すと、どこの写しを更新するのかが分からないまま押せてしまう
    const library = refreshSharedLibrary().catch(() => getSharedLibrarySnapshot());
    void Promise.all([scan, library]).then(([items, { entryRoots }]) => {
      if (items && !cancelled) setLoaded({ items: markMissingCopies(items, entryRoots), entryRoots });
    });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const parentRoot = useMemo(() => {
    // 子フォルダを初めて共有するときは、親で決めた共有先を最初に選んでおく
    const { parent } = splitFolderPath(path);
    return parent ? getFolderShareRoot(parent) : null;
  }, [path]);

  return (
    <FolderShareDialog
      name={splitFolderPath(path).leaf}
      folders={folders}
      initialRoot={linkedRoot ?? parentRoot ?? folders[0]?.root ?? ""}
      linked={!!linkedRoot}
      items={loaded?.items ?? null}
      progress={{ done, total: target.notes.length }}
      skipped={skipped}
      separateFolders={target.separateFolders}
      otherFolderName={(item, root) => {
        const at = item.sharedId ? ownGet(loaded?.entryRoots, item.sharedId) : undefined;
        if (!at || at === root) return null;
        const folder = findSharedFolderByRoot(at);
        return folder ? sharedFolderLabel(folder) : null;
      }}
      hint={t(getShareIncludesPrivateHistory() ? "share.privateHistoryIncludedHint" : "share.privateHistoryExcludedHint")}
      onSubmit={({ root, noteIds, off }) => {
        rememberSkippedNotes(off, noteIds);
        if (noteIds.length === 0) {
          onClose();
          return;
        }
        setFolderShareRoot(path, root);
        onShare(noteIds, root);
      }}
      onForget={() => {
        forgetFolderShareRoot(path);
        onClose();
      }}
      onClose={onClose}
    />
  );
}
