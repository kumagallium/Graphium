// 複数選択したノート / Knowledge の一括共有モーダル。
// 確認 → 進捗 → 完了サマリ（失敗一覧つき）の 3 段。
// 実行中はキャンセル可能（処理済み分はそのまま残る。Share は snapshot コピーなので
// 巻き戻しは不要 — 誤共有は Library の Unshare でリカバリする）。
//
// 確認画面を挟むのは、共有コピーに AI チャットと編集来歴を含めるかを
// その場で決められるようにするため（§24）。まとめて共有はノート 1 件ずつ
// メニューを開くのと違い、何件を誰に見せるのかが見えにくいので、
// 走り出す前に対象件数と一緒に見せる。

import { DIALOG_LAYER } from "@/ui/z-layers";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Share2 } from "lucide-react";
import { useT } from "../../i18n";
import {
  getShareIncludesPrivateHistory,
  setShareIncludesPrivateHistory,
} from "../../lib/storage/shared";
import {
  bulkShare,
  type BulkShareDeps,
  type BulkShareSummary,
  type BulkShareTarget,
} from "./bulk-share";

import { inspectBulkShare, type BulkShareInspection } from "./bulk-share-plan";
import { crossFolderWarningText } from "./cross-folder";
import { SharedFolderPicker } from "./SharedFolderPicker";
import { getBlobRoot } from "../../lib/storage/shared";

export type BulkShareModalProps = {
  targets: BulkShareTarget[];
  /**
   * includePrivateHistory はここでは受け取らない。確認画面のチェックボックスが
   * 唯一の入り口で、初期値は設定から読む（渡せると二重の真実になる）。
   */
  deps: Omit<BulkShareDeps, "onProgress" | "isCancelled" | "includePrivateHistory" | "unsharedSources" | "safeSources">;
  /**
   * 確認を済ませてから開くとき（フォルダの共有）。確認画面を飛ばして、この共有先へすぐ始める。
   * 共有先に無い資料の扱いは安全な側に倒す（bulk-share の safeSources）
   */
  confirmedRoot?: string;
  /** didShareAny: 1 件以上共有 / 更新できたか（呼び出し側の一覧リフレッシュ用） */
  onClose: (didShareAny: boolean) => void;
};

type Phase =
  | { kind: "confirm" }
  | { kind: "running"; done: number; total: number; current: string }
  | { kind: "done"; summary: BulkShareSummary };

export function BulkShareModal({ targets, deps, confirmedRoot, onClose }: BulkShareModalProps) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>(() =>
    confirmedRoot ? { kind: "running", done: 0, total: targets.length, current: "" } : { kind: "confirm" },
  );
  // 初期値は設定。ここで変えると設定にも書き戻す（次回の既定になる）
  const [includePrivateHistory, setIncludePrivateHistoryState] = useState<boolean>(() =>
    getShareIncludesPrivateHistory(),
  );
  const cancelledRef = useRef(false);
  const startedRef = useRef(false);
  // 新しく共有するものの置き場（§26 PR3）。共有済みのものは今ある共有フォルダで更新する
  const [folderRoot, setFolderRoot] = useState<string>(confirmedRoot ?? deps.root);

  // 共有先に無い資料の扱い。既定は外して共有
  const [stripUnshared, setStripUnshared] = useState(true);
  // 下調べの結果（null の間は始めさせない）
  const [inspection, setInspection] = useState<BulkShareInspection | null>(null);
  // deps は描画のたびに作り直されうるので、下調べは対象と共有先が変わったときだけ
  const depsRef = useRef(deps);
  depsRef.current = deps;
  useEffect(() => {
    if (confirmedRoot) return;
    let alive = true;
    setInspection(null);
    const d = depsRef.current;
    inspectBulkShare(targets, {
      ...d,
      root: folderRoot,
      blobRoot: folderRoot === d.root ? d.blobRoot : (getBlobRoot(folderRoot) ?? undefined),
    })
      // 調べられなくても、共有の段で 1 件ずつ同じ判定をして外す（既定）
      .catch(() => ({ docsWithUnshared: 0, crossFolder: [] }))
      .then((r) => alive && setInspection(r));
    return () => {
      alive = false;
    };
  }, [targets, folderRoot, confirmedRoot]);

  const handleTogglePrivateHistory = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked;
    setShareIncludesPrivateHistory(next);
    setIncludePrivateHistoryState(next);
  }, []);

  const handleStart = useCallback(() => {
    // ダブルクリックで共有が二度走らないようにする
    if (startedRef.current) return;
    startedRef.current = true;
    setPhase({ kind: "running", done: 0, total: targets.length, current: "" });
    void bulkShare(targets, {
      ...deps,
      root: folderRoot,
      // 置き場は選んだ共有フォルダのもの（既定の共有先のままなら呼び出し側の値と同じ）
      blobRoot: folderRoot === deps.root ? deps.blobRoot : (getBlobRoot(folderRoot) ?? undefined),
      includePrivateHistory,
      unsharedSources: confirmedRoot || stripUnshared ? "strip" : "keep",
      ...(confirmedRoot ? { safeSources: true } : {}),
      onProgress: (done, total, current) =>
        setPhase({ kind: "running", done, total, current }),
      isCancelled: () => cancelledRef.current,
    }).then((summary) => {
      setPhase({ kind: "done", summary });
    });
  }, [targets, deps, includePrivateHistory, folderRoot, stripUnshared, confirmedRoot]);

  // 確認済みで開いたら、すぐ始める（二度走らないのは startedRef が守る）
  useEffect(() => {
    if (confirmedRoot) handleStart();
  }, [confirmedRoot, handleStart]);

  const summary = phase.kind === "done" ? phase.summary : null;
  const didShareAny = !!summary && summary.shared + summary.updated > 0;
  // 素材だけの選択では chats も編集来歴も存在しないので、聞くだけ紛らわしい
  const hasDocumentTarget = targets.some((x) => x.kind !== "media");

  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div className="bg-background border border-border rounded-lg shadow-2xl w-[480px] max-w-[calc(100vw-2rem)] max-h-[70vh] flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
          <Share2 size={14} className="text-primary" />
          <h2 className="text-sm font-semibold text-foreground">
            {t("share.bulk.title")}
          </h2>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {phase.kind === "confirm" ? (
            <div className="flex flex-col gap-3">
              <div className="text-sm text-foreground">
                {t("share.bulk.confirmIntro", { count: String(targets.length) })}
              </div>
              <SharedFolderPicker
                value={folderRoot}
                onChange={setFolderRoot}
                label={t("share.folder.bulkLabel")}
              />
              {hasDocumentTarget && (
                <label className="rounded-md border border-border bg-background px-3 py-2 flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePrivateHistory}
                    onChange={handleTogglePrivateHistory}
                    className="mt-0.5 accent-primary"
                  />
                  <span className="text-xs text-foreground">
                    {t("share.bulk.includePrivateHistory")}
                  </span>
                </label>
              )}
              {inspection && inspection.docsWithUnshared > 0 && (
                <div className="rounded-md border border-border bg-background px-3 py-2 flex flex-col gap-1.5">
                  <span className="text-xs text-foreground">
                    {t("share.bulk.unsharedSources", { count: String(inspection.docsWithUnshared) })}
                  </span>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="bulk-strip-unshared"
                      checked={stripUnshared}
                      onChange={(e) => setStripUnshared(e.target.checked)}
                      className="mt-0.5 accent-primary"
                    />
                    <span className="text-xs text-foreground">{t("share.unsharedSources.strip")}</span>
                  </label>
                </div>
              )}
              {inspection && inspection.crossFolder.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  {crossFolderWarningText(inspection.crossFolder, folderRoot, t)}
                </div>
              )}
            </div>
          ) : phase.kind === "running" ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-sm text-foreground">
                <Loader2 size={14} className="animate-spin text-primary" />
                {t("share.bulk.running", {
                  done: String(phase.done + 1),
                  total: String(phase.total),
                })}
              </div>
              <div className="text-xs text-muted-foreground truncate">
                {phase.current}
              </div>
            </div>
          ) : summary ? (
            <div className="flex flex-col gap-3">
              <div className="text-sm text-foreground">
                {summary.cancelled
                  ? t("share.bulk.cancelledNote", {
                      count: String(summary.results.length),
                    })
                  : t("share.bulk.summary", {
                      shared: String(summary.shared),
                      updated: String(summary.updated),
                      failed: String(summary.failed),
                    })}
              </div>
              {(summary.readableCopyFailed ?? 0) > 0 && (
                <div className="text-xs text-muted-foreground">
                  {t("share.bulk.readableCopyFailed", { count: String(summary.readableCopyFailed) })}
                </div>
              )}
              {summary.failed > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-medium text-foreground flex items-center gap-1">
                    <AlertTriangle size={12} className="text-destructive" />
                    {t("share.bulk.failedList")}
                  </div>
                  <ul className="flex flex-col gap-1 text-xs">
                    {summary.results
                      .filter((r) => !r.ok)
                      .map((r) => (
                        <li
                          key={`${r.kind}:${r.id}`}
                          className="p-2 rounded border border-destructive/30 bg-destructive/5"
                        >
                          <div className="font-medium text-foreground truncate">
                            {r.title}
                          </div>
                          <div className="text-muted-foreground break-all">
                            {r.error}
                          </div>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t border-border">
          {phase.kind === "confirm" ? (
            <>
              <button
                type="button"
                onClick={() => onClose(false)}
                className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={handleStart}
                disabled={!inspection}
                className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {t("share.bulk.start")}
              </button>
            </>
          ) : phase.kind === "running" ? (
            <button
              type="button"
              onClick={() => {
                cancelledRef.current = true;
              }}
              className="px-3 py-1.5 text-xs rounded border border-border text-foreground hover:bg-muted transition-colors"
            >
              {t("common.cancel")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onClose(didShareAny)}
              className="px-3 py-1.5 text-xs rounded bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
            >
              {t("common.close")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
