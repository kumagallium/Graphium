// フォルダの共有を確かめる画面。共有先と、これから共有されるノートを見せてから共有する。
//
// - 上: 共有先（2 件以上なら選ぶ。一度共有したフォルダは、覚えた共有先が最初から選ばれている）
// - 中: まだ共有していないノートと、共有したあとに変更があるノート（最新のものは件数だけ）
// - 外したノートは覚えておき、次に開いたときも外したまま（見せたくないものを毎回外し直さなくてよい）。
//   全部外したときは「共有せずに閉じる」で覚える
//
// 仕分けと実際の共有は呼び出し側（FolderShareHost）。ここは見た目と選択だけを持つ。

import { useId, useMemo, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/ui/modal";
import { Button } from "@/ui/button";
import { useT } from "../../i18n";
import type { FolderShareItem } from "./folder-share-plan";

export type FolderShareDialogProps = {
  /** フォルダの表示名 */
  name: string;
  folders: { root: string; name: string }[];
  /** 最初に選んでおく共有先 */
  initialRoot: string;
  /** このフォルダの共有先を覚えているか（一度共有したことがある） */
  linked: boolean;
  /** 仕分けの結果。調べている間は null */
  items: FolderShareItem[] | null;
  progress?: { done: number; total: number };
  /** 前回までに外したノート */
  skipped: readonly string[];
  /** 自分の共有先を持っていて、ここには入らない子フォルダ */
  separateFolders?: readonly string[];
  /** 共有済みのノートが、選んだ共有先とは別の共有フォルダにあるとき、その名前を返す */
  otherFolderName?: (item: FolderShareItem, root: string) => string | null;
  /** AI チャットと編集来歴を含めるか（設定）の一文 */
  hint: string;
  /** 押したとき。off = 一覧で外してあるノート。noteIds が空なら、外したことを覚えて閉じるだけ */
  onSubmit: (choice: { root: string; noteIds: string[]; off: string[] }) => void;
  /** 覚えた共有先を忘れる */
  onForget: () => void;
  onClose: () => void;
};

export function FolderShareDialog({
  name, folders, initialRoot, linked, items, progress, skipped, separateFolders = [], otherFolderName, hint,
  onSubmit, onForget, onClose,
}: FolderShareDialogProps) {
  const t = useT();
  const radioName = useId();
  const [root, setRoot] = useState(initialRoot);
  // 利用者がこの画面で変えた分だけ持つ（一覧は後から届くので、最初の状態は items と skipped から決める）
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const skippedSet = useMemo(() => new Set(skipped), [skipped]);

  const fresh = useMemo(() => items?.filter((i) => i.status === "new") ?? [], [items]);
  const changed = useMemo(() => items?.filter((i) => i.status === "changed") ?? [], [items]);
  const currentCount = items?.filter((i) => i.status === "current").length ?? 0;
  const proposalCount = items?.filter((i) => i.status === "proposal").length ?? 0;
  const missingCount = items?.filter((i) => i.status === "missing").length ?? 0;
  const unreadableCount = items?.filter((i) => i.status === "unreadable").length ?? 0;

  const isOn = (item: FolderShareItem) => toggled.get(item.noteId) ?? !skippedSet.has(item.noteId);
  const listed = [...fresh, ...changed];
  const chosen = listed.filter(isOn);

  const setAll = (group: FolderShareItem[], on: boolean) =>
    setToggled((prev) => {
      const next = new Map(prev);
      for (const i of group) next.set(i.noteId, on);
      return next;
    });

  const submit = () =>
    onSubmit({
      root,
      noteIds: chosen.map((i) => i.noteId),
      off: listed.filter((i) => !isOn(i)).map((i) => i.noteId),
    });

  const group = (label: string, list: FolderShareItem[]): ReactNode => {
    if (list.length === 0) return null;
    const on = list.filter(isOn).length;
    return (
      <fieldset className="min-w-0">
        <legend className="sr-only">{label}</legend>
        <label className="flex items-center gap-2 py-1 text-xs text-muted-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={on === list.length}
            ref={(el) => {
              if (el) el.indeterminate = on > 0 && on < list.length;
            }}
            onChange={() => setAll(list, on < list.length)}
            aria-label={t("share.folderShare.selectAll", { group: label })}
            className="m-0 accent-primary"
          />
          <span>{label}</span>
        </label>
        <ul>
          {list.map((item) => {
            const other = item.status === "changed" ? otherFolderName?.(item, root) : null;
            const note = other ? t("share.folderShare.updatesIn", { name: other }) : item.subfolder;
            return (
              <li key={item.noteId}>
                <label className="flex items-center gap-2 rounded px-0 py-1.5 text-sm text-foreground cursor-pointer hover:bg-muted/50">
                  <input
                    type="checkbox"
                    checked={isOn(item)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setToggled((prev) => new Map(prev).set(item.noteId, checked));
                    }}
                    className="m-0 shrink-0 accent-primary"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.title || t("library.untitled")}</span>
                  {note && <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{note}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
    );
  };

  const folderName = folders.find((f) => f.root === root)?.name ?? "";

  return (
    <Modal open onClose={onClose} className="flex w-[30rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden">
      <ModalHeader onClose={onClose}>{t("share.folderShare.title", { name })}</ModalHeader>
      <ModalBody className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        <div>
          <p className="text-xs text-muted-foreground">{t("share.folder.label")}</p>
          {folders.length > 1 ? (
            <div role="radiogroup" aria-label={t("share.folder.label")} className="mt-1">
              {folders.map((f) => (
                <label key={f.root} className="flex items-center gap-2 py-1 text-sm text-foreground cursor-pointer">
                  <input
                    type="radio"
                    name={radioName}
                    checked={root === f.root}
                    onChange={() => setRoot(f.root)}
                    className="m-0 shrink-0 accent-primary"
                  />
                  <span className="truncate">{f.name}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className="mt-0.5 truncate text-sm font-medium text-foreground">{folderName}</p>
          )}
        </div>

        <div className="border-t border-border pt-3">
          {!items ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />
              {t("share.folderShare.checking", {
                done: String(progress?.done ?? 0),
                total: String(progress?.total ?? 0),
              })}
            </p>
          ) : (
            <div className="space-y-3">
              {group(t("share.folderShare.new", { count: String(fresh.length) }), fresh)}
              {group(t("share.folderShare.changed", { count: String(changed.length) }), changed)}
              {listed.length === 0 && (
                <p className="text-sm text-foreground">{t("share.folderShare.nothing")}</p>
              )}
              <div className="space-y-1 text-xs text-muted-foreground">
                {currentCount > 0 && <p>{t("share.folderShare.current", { count: String(currentCount) })}</p>}
                {proposalCount > 0 && <p>{t("share.folderShare.proposal", { count: String(proposalCount) })}</p>}
                {missingCount > 0 && <p>{t("share.folderShare.missing", { count: String(missingCount) })}</p>}
                {unreadableCount > 0 && <p>{t("share.folderShare.unreadable", { count: String(unreadableCount) })}</p>}
                {separateFolders.length > 0 && (
                  <p>
                    {t("share.folderShare.separate", { names: separateFolders.join(t("share.crossFolder.separator")) })}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {listed.length > 0 && (
          <div className="space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
            <p>{hint}</p>
            <p>{t("share.folderShare.sourcesHint")}</p>
            {!linked && <p>{t("share.folderShare.rememberHint")}</p>}
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        {linked && (
          <Button variant="ghost" size="sm" className="mr-auto font-normal text-muted-foreground" onClick={onForget}>
            {t("share.folderShare.forget")}
          </Button>
        )}
        {items && listed.length === 0 ? (
          <Button size="sm" onClick={onClose}>{t("common.close")}</Button>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={onClose}>{t("common.cancel")}</Button>
            <Button size="sm" disabled={!items || !root} onClick={submit}>
              {items && chosen.length === 0
                ? t("share.folderShare.closeWithoutSharing")
                : t("share.folderShare.submit", { count: String(chosen.length) })}
            </Button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}
