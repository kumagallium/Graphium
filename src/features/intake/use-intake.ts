// 投入口の薄い hook
//
// IntakeModal に渡す state（idle/running/done）の遷移を runIntake の進捗にひもづける。
// deps は ref に持ち、呼び出し側で毎レンダー新しい関数を渡しても run の identity が
// 変わらないようにする（useEffect の依存等で意図せず再実行されるのを防ぐ）。

import { useCallback, useRef, useState } from "react";
import { holdBackgroundWork } from "@/lib/background-work";
import type { IntakeState } from "./IntakeModal";
import { runIntake, mergeOutcome, type IntakeDeps, type IntakeOutcome } from "./run-intake";
import type { IntakeFile, IntakeSelectionExtra } from "./types";
import {
  addKnownSizes,
  estimateRemainingMs,
  filterByKinds,
  needsPreflight,
  PREFLIGHT_MIN_FILES,
  summarizeIntake,
  type IntakeKind,
} from "./preflight";
import { freeBytesOfDataDir, isNativeScanAvailable, openWithoutReading, statScannedSizes } from "./native-scan";
import { ownGet, ownSet } from "../../lib/own-table";

/** 始める前の確認で待っている選択 */
type PendingConfirm = {
  /** 大きさを調べるたびに差し替わる最新のファイル一覧 */
  files: IntakeFile[];
  extra?: IntakeSelectionExtra;
  /** 裏の大きさの確認・空きの確認を止める */
  abort: AbortController;
};

export function useIntake(
  deps: IntakeDeps & {
    aiAvailable: boolean;
    /** 1 回分の取り込み（待ち行列分も畳んだ最終結果）が終わるたびに呼ぶ。OCR の後追い起動に使う */
    onDone?: (outcome: IntakeOutcome) => void;
  },
) {
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const [open, setOpen] = useState(false);
  const [state, setState] = useState<IntakeState>({ kind: "idle" });
  const [lastOutcome, setLastOutcome] = useState<IntakeOutcome | null>(null);
  // 実行中かどうかを state と別に持つ（state だけだと非同期の連打判定が 1 tick 遅れる）
  const runningRef = useRef(false);
  // 実行中に来た run() の分をここに積み、今のバッチが終わり次第続けて処理する
  const pendingRef = useRef<IntakeFile[]>([]);
  // 待ち行列に積んだ分の、走査の段階で外した対象外の内訳（次のバッチにまとめて足す）
  const pendingSkippedRef = useRef<Record<string, number>>({});

  const openIntake = useCallback(() => {
    setOpen(true);
  }, []);

  // 始める前の確認で待っている選択（あれば）
  const pendingConfirmRef = useRef<PendingConfirm | null>(null);
  // 確認の画面の世代。選び直したときに、前の選択のチェックの状態を持ち越さないために使う
  const confirmIdRef = useRef(0);

  /** 確認を取りやめる。裏の確認も止め、受け皿に戻す */
  const cancelConfirm = useCallback(() => {
    const pending = pendingConfirmRef.current;
    if (!pending) return;
    pending.abort.abort();
    pendingConfirmRef.current = null;
    setState((prev) => (prev.kind === "confirm" ? { kind: "idle" } : prev));
  }, []);

  const closeIntake = useCallback(() => {
    // 確認の途中で閉じたら、取りやめ扱いにする
    cancelConfirm();
    setOpen(false);
    // 実行中に閉じても進捗は保つ（次に開いたときに進行中がそのまま見える）。
    // idle に戻すのは実行中でないときだけ
    if (!runningRef.current) {
      setState({ kind: "idle" });
    }
  }, [cancelConfirm]);

  /** 取り込みの実行本体（確認を通った後、または小さな選択ですぐ始めるとき） */
  const execute = useCallback(async (files: IntakeFile[], extra?: IntakeSelectionExtra) => {
    const preSkippedByExt = extra?.preSkippedByExt ?? {};
    if (runningRef.current) {
      // 実行中の再入は待ち行列に積み、今のバッチが終わったら続けて処理する
      pendingRef.current.push(...files);
      pendingSkippedRef.current = addSkippedByExt(pendingSkippedRef.current, preSkippedByExt);
      setOpen(true);
      return;
    }
    // 空のドロップ（フォルダの中身が読めなかった等）は受け皿を開くだけにする。
    // ただし対象外の形式しか無かったフォルダは、その内訳を結果として見せる
    if (files.length === 0 && Object.keys(preSkippedByExt).length === 0) {
      setOpen(true);
      return;
    }
    runningRef.current = true;
    setOpen(true);
    // 大きなフォルダは数分かかり、その間にユーザーは別のアプリへ移る。
    // デスクトップ版でウィンドウが隠れても止まらないよう、終わるまで保持する
    const releaseBackgroundWork = holdBackgroundWork();

    let combined: IntakeOutcome | null = null;
    let batch = files;
    let batchSkipped = preSkippedByExt;
    let batchResolveFrom = extra?.resolveFrom;

    try {
      while (batch.length > 0 || Object.keys(batchSkipped).length > 0) {
        setState({ kind: "running", done: 0, total: batch.length, failed: combined?.failed ?? [] });
        // 残り時間はバッチごとの開始時刻から測る
        const startedAt = Date.now();
        const outcome = await runIntake(
          batch,
          // 空きの確認は、呼び出し側が渡さなければデスクトップ版の保存先を見る（ブラウザ版は null）
          {
            ...depsRef.current,
            freeBytes: depsRef.current.freeBytes ?? freeBytesOfDataDir,
            openWithoutReading: depsRef.current.openWithoutReading ?? openWithoutReading,
          },
          (p) => {
            const remainingMs = estimateRemainingMs({
              elapsedMs: Date.now() - startedAt,
              doneCount: p.done,
              totalCount: p.total,
              doneBytes: p.doneBytes,
              totalBytes: p.totalBytes,
            });
            setState({
              kind: "running",
              done: p.done,
              total: p.total,
              current: p.current,
              failed: p.failed,
              doneBytes: p.doneBytes,
              totalBytes: p.totalBytes,
              remainingMs,
            });
          },
          { preSkippedByExt: batchSkipped, resolveFrom: batchResolveFrom },
        );
        combined = combined ? mergeOutcome(combined, outcome) : outcome;
        // このバッチの処理中に積まれた分があれば、続けて次のバッチとして処理する
        batch = pendingRef.current.splice(0, pendingRef.current.length);
        batchSkipped = pendingSkippedRef.current;
        batchResolveFrom = undefined;
        pendingSkippedRef.current = {};
      }

      if (combined) {
        setLastOutcome(combined);
        setState({
          kind: "done",
          notes: combined.notes,
          notesExisting: combined.notesExisting,
          materials: combined.materials,
          materialsExisting: combined.materialsExisting,
          linksResolved: combined.linksResolved,
          linksUnresolved: combined.linksUnresolved,
          failed: combined.failed,
          skipped: combined.skipped,
          skippedByExt: combined.skippedByExt,
          folders: combined.folders,
          createdNoteIds: combined.createdNoteIds,
          mediaFileIds: combined.mediaFileIds,
          ocrPending: combined.ocrTargets.length,
          officeDerived: combined.officeDerived,
          officeSkipped: combined.officeSkipped,
          officeTruncated: combined.officeTruncated,
          stoppedForSpace: combined.stoppedForSpace,
          aiAvailable: depsRef.current.aiAvailable,
        });
        // 進行中に × で閉じられていても、結果（復元レポート）は必ず見せる
        setOpen(true);
        depsRef.current.onDone?.(combined);
      }
    } catch (err) {
      // runIntake は内部で失敗を吸収するのでここには来ないはずだが、
      // 来たときに running のまま固まらないよう受け皿に戻す
      console.error("[intake] 取り込みが失敗しました:", err);
      setState({ kind: "idle" });
    } finally {
      runningRef.current = false;
      releaseBackgroundWork();
    }
  }, []);

  /**
   * 選ばれたファイルを受ける。大きな選択（件数・容量が多い）は取り込まずに確認の状態にし、
   * 小さな選択はすぐ始める。実行中に来た分は確認なしで待ち行列に積む（今までどおり）
   */
  const run = useCallback(
    async (files: IntakeFile[], extra?: IntakeSelectionExtra) => {
      if (runningRef.current || files.length === 0) {
        await execute(files, extra);
        return;
      }
      // 前の確認が残っていれば取りやめて、新しい選択に差し替える
      pendingConfirmRef.current?.abort.abort();
      pendingConfirmRef.current = null;

      // デスクトップの走査は大きさを持たない。件数が少ないときは先に調べてから判断する
      // （数 GB の動画が数十本、のような選択を確認なしで始めないため。500 件未満なら NAS でも数秒）
      if (isNativeScanAvailable() && files.length < PREFLIGHT_MIN_FILES && files.some((f) => f.size === undefined)) {
        const sizedFiles = [...files];
        try {
          await statScannedSizes(files, {
            onChunk: (sized) => {
              for (const { index, file } of sized) sizedFiles[index] = file;
            },
          });
          files = sizedFiles;
        } catch (err) {
          console.warn("[intake] 大きさの確認に失敗:", err);
        }
        // 調べている間に別の取り込みが始まっていたら、待ち行列に回す
        if (runningRef.current) {
          await execute(files, extra);
          return;
        }
      }

      const summary = summarizeIntake(files);
      if (!needsPreflight(summary)) {
        await execute(files, extra);
        return;
      }

      // 大きさが分かるたびに差し替えるので、渡された配列は書き換えず写しを持つ
      const pending: PendingConfirm = { files: [...files], extra, abort: new AbortController() };
      pendingConfirmRef.current = pending;
      // デスクトップの走査は大きさを持たない。裏で調べて、進むたびに見せる量を更新する
      const needsSizing = isNativeScanAvailable() && files.some((f) => f.size === undefined);
      const isCurrent = () => pendingConfirmRef.current === pending && !pending.abort.signal.aborted;
      confirmIdRef.current += 1;
      setState({ kind: "confirm", id: confirmIdRef.current, summary, freeBytes: null, sizing: needsSizing });
      setOpen(true);

      void freeBytesOfDataDir().then((freeBytes) => {
        if (!isCurrent()) return;
        setState((prev) => (prev.kind === "confirm" ? { ...prev, freeBytes } : prev));
      });

      if (needsSizing) {
        const finish = () => {
          if (!isCurrent()) return;
          setState((prev) => (prev.kind === "confirm" ? { ...prev, sizing: false } : prev));
        };
        void statScannedSizes(files, {
          signal: pending.abort.signal,
          onChunk: (sized) => {
            if (!isCurrent() || sized.length === 0) return;
            for (const { index, file } of sized) pending.files[index] = file;
            const known = sized.map((s) => s.file);
            setState((prev) =>
              prev.kind === "confirm" ? { ...prev, summary: addKnownSizes(prev.summary, known) } : prev,
            );
          },
        }).then(finish, (err) => {
          console.warn("[intake] 大きさの確認に失敗:", err);
          finish();
        });
      }
    },
    [execute],
  );

  /** 確認の画面で「取り込む」を押した。選んだ種類だけ渡して始める */
  const confirm = useCallback(
    async (kinds: Set<IntakeKind>) => {
      const pending = pendingConfirmRef.current;
      if (!pending) return;
      pending.abort.abort();
      pendingConfirmRef.current = null;
      // 外した種類の画像も、ノートの埋め込み画像を探す範囲には残す
      await execute(filterByKinds(pending.files, kinds), { ...pending.extra, resolveFrom: pending.files });
    },
    [execute],
  );

  return { open, state, openIntake, closeIntake, run, confirm, cancelConfirm, lastOutcome };
}

function addSkippedByExt(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const merged = { ...a };
  for (const [ext, count] of Object.entries(b)) ownSet(merged, ext, (ownGet(merged, ext) ?? 0) + count);
  return merged;
}
