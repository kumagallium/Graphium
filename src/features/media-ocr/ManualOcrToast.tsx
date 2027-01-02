// 画像のボタンで読み取ったときの知らせ（失敗した・文字が無かった）。
//
// ボタンのある書式ツールバーは、選択が外れると消える。読み終わるまで待つ間に消えても
// 知らせが出るように、アプリの側に置いた OcrToast へ渡す。

import { useEffect, useState } from "react";
import { OcrToast, type OcrToastState } from "./OcrToast";

const listeners = new Set<(state: OcrToastState) => void>();

export function notifyManualOcr(result: { empty: number; failed: number }): void {
  for (const listener of listeners) listener({ running: 0, chars: 0, ...result });
}

export function ManualOcrToast() {
  const [state, setState] = useState<OcrToastState>(null);
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return <OcrToast state={state} stacked />;
}
