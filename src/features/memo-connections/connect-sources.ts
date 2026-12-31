// メモの「@」でつなげる相手を探すための元（メモの索引・ノートの索引）と、相手の開き方。
// メモのピークに出す付け先（元の資料・ノート）の名前と開き方も、ここから引く。
//
// メモを書く欄は、素材・ノートの右パネル、小窓、サイドピークなど多くの場所にある。どこでも同じように
// 使えるよう、アプリの根元が 1 回だけ差し込み（usePublishMemoConnectSources）、各部品は購読する。
// 差し込みが無い場所（別ウィンドウ・一部のストーリー）では null のままで、@ の候補は出ない。

import { useLayoutEffect, useSyncExternalStore } from "react";
import type { CaptureIndex } from "../mobile-capture";
import type { MemoSourceLookup, MemoSourceView } from "../mobile-capture/memo-source";
import type { GraphiumIndex } from "../navigation/index-file";

export type MemoConnectSources = {
  captureIndex: CaptureIndex | null;
  noteIndex: GraphiumIndex | null;
  /** 素材の名前（メモを書いた場所として見せる）。見つからなければ undefined */
  assetNameOf?: (fileId: string) => string | undefined;
  /** メモを開く（id はメモの id） */
  openMemo?: (memoId: string) => void;
  /** ノートを開く（id はノートの索引の id。接頭辞なし） */
  openNote?: (noteId: string) => void;
  /** メモの付け先（元の資料・ノート）の今の名前 */
  originLookup?: MemoSourceLookup;
  /** メモの付け先を開く。PDF は引用した文・ページへ送る */
  openOrigin?: (source: MemoSourceView) => void;
};

let current: MemoConnectSources | null = null;
const listeners = new Set<() => void>();

export function setMemoConnectSources(next: MemoConnectSources | null): void {
  if (current === next) return;
  current = next;
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMemoConnectSources(): MemoConnectSources | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** アプリの根元で差し込む。sources は useMemo で参照を保って渡す */
export function usePublishMemoConnectSources(sources: MemoConnectSources): void {
  useLayoutEffect(() => {
    setMemoConnectSources(sources);
  }, [sources]);
  useLayoutEffect(() => () => setMemoConnectSources(null), []);
}
