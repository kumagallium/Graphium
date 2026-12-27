// 素材の画像を、利用者が設定した AI に読ませる（手書きなど、端末の OCR が苦手な画像向け）。
//
// 端末の OCR と違い、写真をモデルの提供元へ送る。呼ぶのは次の 4 つだけ:
//   - 素材の詳細の「AI で文字にする」（押した 1 枚）
//   - 素材の一覧で選んで「AI で文字にする」
//   - 綴じた PDF の詳細の「AI で文字にする」（1 ページずつ。target.page）
//   - 設定「入れた画像を AI でも文字にする」がオンのときの、端末の読み取りのあと（ai-read-queue）
// 呼び出すのは手書きの取り込みと同じ /api/paper-notes/transcribe。結果は素材の読み（ocrText）に
// なり、モデル名を ocrTextBy に残す（persistOcrTextPatch の by）。

import { getActiveProvider } from "../../lib/storage/registry";
import { MAX_OCR_TEXT_CHARS, sanitizeOcrText } from "../../lib/ocr-text";
import type { GenerationLanguage } from "../../lib/language";
import { hasAiReading, isTrashedMedia, persistOcrTextPatch, readMediaIndex } from "../asset-browser/media-index";
import { mergePageReading } from "../booklet/page-reading";
import { bookletPageImage } from "../booklet/page-source";
import { prepareImage, transcribePaperPage } from "../paper-notes/read-service";
import { getImageReadModel } from "../settings/store";
import { mediaAiBlockReason } from "../source-trust/ai-gate";
import { AiReadExcludedError, AiReadFullError } from "./ai-read-errors";

/** 1 枚の待ちの上限。超えたら打ち切る（返事の遅いモデルで止まったままにしない） */
export const AI_READ_TIMEOUT_MS = 120_000;

export class AiReadTimeoutError extends Error {
  constructor() {
    super("AI read timed out");
    this.name = "AiReadTimeoutError";
  }
}

export type AiReadTarget = {
  fileId: string;
  mimeType?: string;
  /** 綴じた PDF のページ（1 始まり）。無ければ素材の画像そのもの */
  page?: number;
};

/** 綴じた PDF の 1 ページの読みを、その素材の読みに足して残す（白紙も「読み終えた」と残す） */
async function persistPageReading(fileId: string, page: number, text: string, model: string): Promise<void> {
  const entry = (await readMediaIndex())?.media.find((m) => m.fileId === fileId);
  const merged = mergePageReading(entry && hasAiReading(entry) ? (entry.ocrText ?? "") : "", page, text);
  // 上限で黙って切ると後ろのページが消えるので、足さずに知らせる
  if (merged.length > MAX_OCR_TEXT_CHARS) throw new AiReadFullError();
  await persistOcrTextPatch(fileId, merged, undefined, { by: model });
}

/**
 * 画像 1 枚を AI に読ませ、読みを素材に残す。
 * 読めた文字が無ければ null（素材は書き換えない）。時間切れは AiReadTimeoutError、
 * 「参照しない」とゴミ箱の素材は送らずに AiReadExcludedError、signal で止めたときは中断のエラー、ほかの失敗は read-service のエラーをそのまま投げる（素材は書き換えない）
 */
export async function readMaterialWithAi(
  target: AiReadTarget,
  language: GenerationLanguage,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ text: string; model: string } | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? AI_READ_TIMEOUT_MS);
  const stop = () => ac.abort();
  if (opts.signal?.aborted) stop();
  opts.signal?.addEventListener("abort", stop);
  try {
    const load = async () => {
      const url = await getActiveProvider().getMediaBlobUrl(target.fileId, target.mimeType || "image/jpeg");
      return (await fetch(url, { signal: ac.signal })).blob();
    };
    const blob = target.page ? await bookletPageImage(target.fileId, target.page, load) : await load();
    const image = await prepareImage(blob);
    // 「参照しない」の素材は送らない。待っている間に付いた印も効くよう、送る直前に見る
    const blocked = await mediaAiBlockReason(target.fileId);
    if (blocked === "excluded") throw new AiReadExcludedError();
    if (blocked) throw new Error("AI handling marks could not be read");
    // 待っている間にゴミ箱に入れた素材も、同じく送らない
    const entry = (await readMediaIndex())?.media.find((m) => m.fileId === target.fileId);
    if (entry && isTrashedMedia(entry)) throw new AiReadExcludedError();
    const page = await transcribePaperPage({ image, language, signal: ac.signal, modelName: getImageReadModel() });
    const text = sanitizeOcrText(page.markdown);
    const model = page.model || "AI";
    if (target.page) {
      await persistPageReading(target.fileId, target.page, text ?? "", model);
      return text ? { text, model } : null;
    }
    if (!text) return null;
    await persistOcrTextPatch(target.fileId, text, undefined, { by: model });
    return { text, model };
  } catch (e) {
    if (ac.signal.aborted && !opts.signal?.aborted) throw new AiReadTimeoutError();
    throw e;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", stop);
  }
}
