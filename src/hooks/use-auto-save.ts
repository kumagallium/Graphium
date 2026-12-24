// オートセーブ管理 hook
// dirty 管理、3秒デバウンス保存、Ctrl+S / Cmd+S ハンドラー、アンマウント時の書き出し

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * 保存コールバック。false を返したら「書かなかった」（保存中で捨てた・失敗した）とみなし、
 * 編集を未保存のまま持つ（次の保存・アンマウント時の書き出しで書き直す）
 */
export type AutoSaveHandler = () => void | boolean | Promise<void | boolean>;

/**
 * アンマウント時の書き出し。エディタがまだ外されていないレイアウト段階の後片付けから
 * 同期で呼ぶので、本文はこの場で読むこと（最初の await より前）。
 * ready は、本当のアンマウントで、かつそれまでに始めた保存がすべて終わったら true で解決する。
 * StrictMode の試しのアンマウント（直後に同じ部品が再マウントされる）なら false — 書かないこと
 * （未保存の編集は自動保存のタイマーに残っている）
 */
export type UnmountFlushHandler = (ready: Promise<boolean>) => void;

/**
 * 保存が false で戻ったあとに呼ぶ。「いまは書けなかったが、あとで書ける」（ほかの保存の最中
 * だった）なら、書けるようになったら解決する Promise を返す。それ以外（失敗した）は null
 */
export type SaveRetrySignal = () => Promise<void> | null;

/** 書けるようになってから、やり直しの保存を始めるまでの間（ミリ秒）。画面の更新を先に通す */
export const SAVE_RETRY_DELAY_MS = 50;

export function useAutoSave(
  onSave: AutoSaveHandler,
  onUnmountFlush?: UnmountFlushHandler,
  retrySignal?: SaveRetrySignal,
) {
  const [dirty, setDirty] = useState(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleSaveRef = useRef<AutoSaveHandler>(() => {});
  const onUnmountFlushRef = useRef(onUnmountFlush);
  onUnmountFlushRef.current = onUnmountFlush;
  const retrySignalRef = useRef(retrySignal);
  retrySignalRef.current = retrySignal;
  const executeSaveRef = useRef<() => Promise<void>>(async () => {});
  // 保存にまだ渡していない編集があるか。markDirty で立て、保存を始めた時点で下ろし、
  // 保存が書かなかったら立て直す。アンマウント時に書き出すかをこれで決める
  // （dirty は描画用。保存中に打った分も、先の保存の完了で false に戻ってしまう）
  const unsavedRef = useRef(false);
  // 保存に渡したが、書けたかどうかがまだ分からない編集があるか。保存を始めた時点で未保存の印は
  // 下ろすので、その保存が「書かなかった」で戻るまでのあいだ、編集はどちらの印にも載らない。
  // そのあいだにエディタが外れる・終了する・同じノートがほかで開かれると、書き出しが
  // 「未保存は無い」と見て何もせず、戻ってきた「書かなかった」を拾う人がいなくなる。
  // 書き出す側（アンマウント・takeUnsaved）は、この印があるときも書き出しを受け取り、その保存が
  // 戻るのを待つ。未保存の印が無かったのなら、保存が「書かなかった」で戻ったときだけ書く
  // （書けていたら書かない。書けた保存のあとに、取り置いた古い文書で書き直さないため）
  const undecidedRef = useRef(0);
  // 「書かなかった」で戻った（または投げた）保存の数と、打った回数。書き出しを受け取った時点の
  // 値と比べて、待つあいだに「保存が書かなかった」のか「打ち足した」のかを見分ける
  // （どちらも未保存の印を立てるので、印だけでは見分けられない）
  const failedSavesRef = useRef(0);
  const editsRef = useRef(0);
  // アンマウント済みか。書き出しの後で保存を張らない・走らせないため
  // （外されたエディタの古い本文を後から書くと、開き直した同じノートの編集を上書きする）
  const unmountedRef = useRef(false);
  // 始めた保存がすべて終わったら解決する。アンマウント時の書き出しはこれを待ってから書く
  // （書き込み中の古い保存が書き出しの後に届いて、直前の編集を巻き戻さないように）
  const inflightRef = useRef<Promise<void>>(Promise.resolve());
  // 書き込み中の保存の数。終了・リロードのとき「待つ保存があるか」を同期で答えるため
  const inflightCountRef = useRef(0);
  const trackInflight = useCallback((save: Promise<unknown>) => {
    inflightCountRef.current += 1;
    const prev = inflightRef.current;
    inflightRef.current = Promise.allSettled([prev, save]).then(() => {
      inflightCountRef.current -= 1;
    });
  }, []);

  // 常に最新の onSave を ref に保持
  useEffect(() => {
    handleSaveRef.current = onSave;
  }, [onSave]);

  // 保存実行 + dirty リセット
  // 先に始まった書き込み（開いたままの書き出し・共有など trackSave で数えたもの・前の自動保存）
  // が終わってから書く。待たずに書くと、遅い保存先で古い本文の書き込みが後から届いて残る。
  // 本文は待った後で読む（onSave の中）ので、待つ間に打った分も入る。
  // 書き込み中のものが無ければ、これまでどおり同期で onSave を呼ぶ
  const executeSave = useCallback(async () => {
    if (unmountedRef.current) return;
    const prev = inflightCountRef.current > 0 ? inflightRef.current : null;
    const run = (async () => {
      if (prev) {
        await prev;
        // 待つ間に外された。外されたエディタの本文は読めない。未保存は下ろしていないので、
        // アンマウント時の書き出しが持っていっている
        if (unmountedRef.current) return;
      }
      unsavedRef.current = false;
      undecidedRef.current += 1;
      try {
        const saved = await handleSaveRef.current();
        if (saved === false) {
          unsavedRef.current = true;
          failedSavesRef.current += 1;
          // ほかの保存の最中で書けなかったのなら、空いたらもう一度保存する（本文はそのとき読み直す）。
          // 未保存の印は立てたままなので、それまでにページを離れる・終了するときの書き出しは
          // これまでどおり働く。打ち直して自動保存が予約済みなら、そちらに任せる
          const retry = retrySignalRef.current?.();
          if (retry) {
            void retry.then(() => {
              if (unmountedRef.current || !unsavedRef.current || autoSaveTimerRef.current) return;
              autoSaveTimerRef.current = setTimeout(() => {
                autoSaveTimerRef.current = null;
                void executeSaveRef.current();
              }, SAVE_RETRY_DELAY_MS);
            });
          }
        }
      } catch (err) {
        unsavedRef.current = true;
        failedSavesRef.current += 1;
        throw err;
      } finally {
        undecidedRef.current -= 1;
        setDirty(unsavedRef.current);
      }
    })();
    trackInflight(run);
    await run;
  }, [trackInflight]);
  executeSaveRef.current = executeSave;

  // 変更をマーク → 3秒後に自動保存（ref 経由で常に最新の状態で保存）
  const markDirty = useCallback(() => {
    if (unmountedRef.current) return;
    unsavedRef.current = true;
    editsRef.current += 1;
    setDirty(true);
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      executeSave();
    }, 3000);
  }, [executeSave]);

  // 即時保存（タイマーをキャンセルして即実行）
  const saveNow = useCallback(() => {
    if (unmountedRef.current) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    executeSave();
  }, [executeSave]);

  // 今の編集を書き切ってから先へ進みたいとき（版に戻す前など）。
  // 書き込み中の保存を待ってから保存し、書けずに残っていれば false
  const saveAndWait = useCallback(async (): Promise<boolean> => {
    if (unmountedRef.current) return false;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    try {
      await executeSave();
    } catch (err) {
      console.error("保存に失敗:", err);
      return false;
    }
    return !unsavedRef.current && undecidedRef.current === 0;
  }, [executeSave]);

  // 自動保存の外で始めた保存（共有・提案など）も「書き込み中」に数える。アンマウント時の
  // 書き出しがその完了を待ち、古い内容が後から届いて直前の編集を巻き戻さないように
  const trackSave = useCallback(<T,>(save: Promise<T>): Promise<T> => {
    trackInflight(save);
    return save;
  }, [trackInflight]);

  // 書き出しを受け取った側へ「書くか」を答える。始めた保存がすべて終わってから呼ぶ。
  // 未保存の印があったなら書く。無かった（書けたか分からない保存だけだった）なら、その保存が
  // 「書かなかった」で戻ったときだけ書く。その保存が立てた未保存の印はここで引き取る — ただし
  // 待つあいだに打ち足していたら下ろさない（書き出す本文は受け取った時点のもので、打ち足した分は
  // 入っていない。印を下ろすと、その分を次の保存・アンマウント時の書き出しが拾わなくなる）
  const settleTaken = useCallback((taken: { hadUnsaved: boolean; failedSaves: number; edits: number }): boolean => {
    if (taken.hadUnsaved) return true;
    if (failedSavesRef.current === taken.failedSaves) return false;
    if (editsRef.current === taken.edits) unsavedRef.current = false;
    return true;
  }, []);
  /** 書き出しを受け取る時点の控え。未保存の印はここで下ろす */
  const takeNow = useCallback(() => {
    const taken = { hadUnsaved: unsavedRef.current, failedSaves: failedSavesRef.current, edits: editsRef.current };
    unsavedRef.current = false;
    return taken;
  }, []);

  // 未保存の編集を今すぐ呼び出し側へ渡す（開いているエディタの「今すぐ書き出す」口。
  // 同じノートを別の場所で開くときに使う — lib/peek-save-queue.ts の registerLivePeek）。
  // 未保存が無ければ null。あれば自動保存のタイマーを止めて未保存を下ろし、それまでに
  // 始めた保存がすべて終わったら解決する Promise を返す（true なら、その後で書くこと。
  // false は「書けたか分からなかった保存が書けていた」— 書かない）
  const takeUnsaved = useCallback((): Promise<boolean> | null => {
    if (unmountedRef.current || (!unsavedRef.current && undecidedRef.current === 0)) return null;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    const taken = takeNow();
    return inflightRef.current.then(() => settleTaken(taken));
  }, [settleTaken, takeNow]);
  // 渡した書き出しが書けなかったら未保存に戻す（次の保存・アンマウント時にもう一度書く）
  const restoreUnsaved = useCallback(() => {
    if (unmountedRef.current) return;
    unsavedRef.current = true;
    editsRef.current += 1;
    setDirty(true);
  }, []);
  const hasUnsaved = useCallback(() => !unmountedRef.current && unsavedRef.current, []);
  // 保存に渡したが、書けたかどうかがまだ分からない編集があるか（undecidedRef）。書き出させる側
  // （同じノートをほかで開く・終了する）は、これがあるときも takeUnsaved で引き取る
  const hasUndecided = useCallback(() => !unmountedRef.current && undecidedRef.current > 0, []);
  // 書き込み中の保存があれば、すべて終わったら解決する Promise。無ければ null。
  // ウィンドウを閉じる・リロードするときに、始めた保存を書き終えてから終わるために使う
  // （lib/peek-save-queue.ts の flushAllEditorSaves）
  const pendingSaves = useCallback(
    (): Promise<void> | null => (inflightCountRef.current > 0 ? inflightRef.current : null),
    [],
  );

  // アンマウント時: 未保存の編集が残っていれば書き出す（ノートを切り替えた・一覧や素材
  // ギャラリーへ移った瞬間の、直前 3 秒の編集を落とさないため）。
  // レイアウト段階の後片付けで行うのは、ここではまだ子のエディタが外されておらず本文を
  // 同期で読めるから（React は削除する木の後片付けを親から子の順に走らせ、BlockNote は
  // ref の解除で外れる。通常の effect の後片付けはその後）。
  // StrictMode の試しのアンマウントでは書かない: 後片付けの直後（同じ呼び出しの中）に
  // effect 本体が走り直すので、フラグはここで下ろし直し、書き出しはマイクロタスクで
  // 「まだアンマウントされたままか」を確かめてから進める
  useLayoutEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      // 書けたかどうかがまだ分からない保存の分も書き出しに渡す（書けていれば ready は false）
      if ((!unsavedRef.current && undecidedRef.current === 0) || !onUnmountFlushRef.current) return;
      const ready = Promise.resolve().then(() => {
        if (!unmountedRef.current) return false; // 再マウントされた（試しのアンマウント）
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
        const taken = takeNow();
        return inflightRef.current.then(() => settleTaken(taken));
      });
      onUnmountFlushRef.current(ready);
    };
  }, []);

  // タイマーのクリーンアップ（書き出しを渡さない場合。渡す場合は上の後片付けが書き出しを決めてから消す）
  useEffect(() => {
    return () => {
      if (onUnmountFlushRef.current && (unsavedRef.current || undecidedRef.current > 0)) return;
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  // Ctrl+S / Cmd+S で保存（複数レベルでキャプチャ）
  // サイドピーク内にフォーカスがある場合はサイドピーク側に任せる
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // 素の ⌘S / Ctrl+S のみ。macOS Chrome は ⌘⇧S でも e.key が小文字 "s" のまま
      // 届くため、Shift / Alt を除外しないと「版を残す」(⌘⇧S / ⌘⌥S) をここが
      // window capture + stopPropagation で握り潰してしまう。
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        const sidePeekEl = document.querySelector("[data-side-peek]");
        if (sidePeekEl && sidePeekEl.contains(document.activeElement)) {
          return; // サイドピーク側のハンドラに委譲
        }
        e.preventDefault();
        e.stopPropagation();
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
        executeSave();
      }
    };
    // document と window 両方でキャプチャフェーズに登録
    document.addEventListener("keydown", handler, { capture: true });
    window.addEventListener("keydown", handler, { capture: true });
    return () => {
      document.removeEventListener("keydown", handler, { capture: true });
      window.removeEventListener("keydown", handler, { capture: true });
    };
  }, []);

  return { dirty, setDirty, markDirty, saveNow, saveAndWait, hasUnsaved, hasUndecided, takeUnsaved, restoreUnsaved, trackSave, pendingSaves };
}
