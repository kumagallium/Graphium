// 設定「入れた画像を AI でも文字にする」がオンのとき、端末が読み終えた画像を AI の待ち行列に積む。
//
// 合図は MATERIAL_DEVICE_READ_EVENT（persistOcrTextPatch が、端末の読みを書くたびに出す）。
// 入れ方（取り込み・アップロード・ノートへの貼り付け・スマホから）を問わず、端末の読み取りは
// 必ずそこを通るので、口はここ 1 つで足りる。設定は合図のたびに読む（切り替えてすぐ効く）。
// 既定はオフ。オンにする前から入っていた画像は、読み直さない限り合図が出ないので送らない。

import { useEffect, useRef } from "react";
import { MATERIAL_DEVICE_READ_EVENT } from "../asset-browser/media-index";
import { isAiImageReadEnabled } from "../settings/store";
import { queueAiReadAuto } from "./ai-read-entry";

export function useAutoAiRead(aiAvailable: boolean): void {
  const ref = useRef(aiAvailable);
  ref.current = aiAvailable;
  useEffect(() => {
    const onRead = (e: Event) => {
      if (!ref.current || !isAiImageReadEnabled()) return;
      const detail = (e as CustomEvent<{ fileId?: unknown; mimeType?: unknown }>).detail;
      if (typeof detail?.fileId !== "string" || !detail.fileId) return;
      queueAiReadAuto([
        { fileId: detail.fileId, mimeType: typeof detail.mimeType === "string" ? detail.mimeType : undefined },
      ]);
    };
    window.addEventListener(MATERIAL_DEVICE_READ_EVENT, onRead);
    return () => window.removeEventListener(MATERIAL_DEVICE_READ_EVENT, onRead);
  }, []);
}
