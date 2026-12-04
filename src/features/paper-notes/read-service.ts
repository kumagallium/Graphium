// 紙の写真の読み取り（サーバーの POST /paper-notes/read を呼ぶだけの薄い層）
// 写真は送る前に長辺 2000px・JPEG に縮める。

import { apiBase } from "../../lib/platform";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { t } from "../../i18n";
import type { GenerationLanguage } from "../../lib/language";
import { getMeetingAiModelName } from "../settings/store";
import { cleanupHeaders, CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { badOutputMessage } from "../meeting-recorder/bad-output";
import { lastLineOfStep, toServerOutline, type PaperPlaceLine } from "./outline";
import type { PaperRecord, PaperStep } from "./types";

export type PreparedImage = { data: string; mediaType: "image/jpeg" };

const MAX_EDGE = 2000;
const JPEG_QUALITY = 0.85;

/** 長辺が max を超えるときだけ縮めた寸法（整数）を返す */
export function fitWithin(w: number, h: number, max: number): { width: number; height: number } {
  const long = Math.max(w, h);
  if (long <= max || long <= 0) return { width: Math.round(w), height: Math.round(h) };
  const k = max / long;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

type Drawable = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** 画像を読み込む。EXIF の向きは、どちらの経路でも反映される */
async function loadDrawable(blob: Blob): Promise<Drawable> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // 使えない環境では <img> で描く
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** 写真を長辺 2000px 以下の JPEG（base64・接頭辞なし）にする */
export async function prepareImage(blob: Blob): Promise<PreparedImage> {
  const d = await loadDrawable(blob);
  try {
    const { width, height } = fitWithin(d.width, d.height, MAX_EDGE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    // 透過 PNG などは JPEG にすると黒くなるので白を敷く
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(d.source, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    return { data: dataUrl.slice(dataUrl.indexOf(",") + 1), mediaType: "image/jpeg" };
  } finally {
    d.close();
  }
}

type ServerEntry = {
  id?: unknown;
  text?: unknown;
  step?: unknown;
  kind?: unknown;
  replaces?: unknown;
  unsure?: unknown;
  box?: unknown;
  after?: unknown;
};

const isBox = (b: unknown): b is [number, number, number, number] =>
  Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number" && Number.isFinite(n));

export async function readPaperNotes(params: {
  steps: PaperStep[];
  /** 本文の並び。600 行を超えるなどで送れないときも、place を作るのに使う */
  outline: PaperPlaceLine[];
  image: PreparedImage;
  language: GenerationLanguage;
  signal?: AbortSignal;
}): Promise<{ records: PaperRecord[]; model: string }> {
  const model = getMeetingAiModelName();
  const serverOutline = toServerOutline(params.outline, params.steps.length);
  const res = await fetch(`${apiBase()}/paper-notes/read`, {
    method: "POST",
    headers: cleanupHeaders(),
    signal: params.signal,
    body: JSON.stringify({
      language: params.language,
      steps: params.steps.map((s, i) => ({ n: i + 1, title: s.title })),
      ...(serverOutline ? { outline: serverOutline } : {}),
      image: params.image,
      ...(model ? { model } : {}),
    }),
  });
  if (res.status === 413) throw new CleanupMessageError(t("paperNotes.tooLarge"));
  if (res.status === 400) {
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as { code?: unknown } | null;
    if (body?.code === "MODEL_NO_VISION") throw new CleanupMessageError(t("paperNotes.noVision"));
  }
  if (res.status === 502) throw new CleanupMessageError(await badOutputMessage(res, t("paperNotes.badOutput")));
  if (!res.ok) throw await aiErrorFromResponse(res, `Paper notes read failed (${res.status})`);
  const json = (await res.json()) as { entries?: unknown; model?: unknown };
  const entries = Array.isArray(json.entries) ? (json.entries as ServerEntry[]) : [];
  const records: PaperRecord[] = [];
  for (const e of entries) {
    if (typeof e.id !== "string" || typeof e.text !== "string") continue;
    const kind = e.kind === "correct" || e.kind === "general" ? e.kind : "add";
    const replaces = typeof e.replaces === "string" && e.replaces ? e.replaces : null;
    const read = e.text.trim();
    // 読んだ文字に {to} などが入っていても化けないよう、2 つの差し込みを 1 回の置換で行う
    const text =
      kind === "correct" && replaces
        ? t("paperNotes.correctionText").replace(/\{(from|to)\}/g, (_, k: string) => (k === "from" ? replaces : read))
        : read;
    // 範囲外の番号は付け先なしにする（黙って捨てられないよう、一覧で選ばせる）
    const step =
      typeof e.step === "number" && Number.isInteger(e.step) && e.step >= 1 && e.step <= params.steps.length
        ? e.step
        : null;
    // 入れる場所: AI の答え（after）が並びの範囲内ならそれ。無ければ付け先のステップの最後の行
    // （今までの「ステップの末尾」と同じ）。どちらも無ければ未決
    const place =
      typeof e.after === "number" && Number.isInteger(e.after) && e.after >= 0 && e.after <= params.outline.length
        ? e.after
        : step !== null
          ? lastLineOfStep(params.outline, step)
          : null;
    records.push({
      id: e.id,
      read,
      text,
      initialText: text,
      step,
      place,
      kind,
      replaces,
      unsure: Array.isArray(e.unsure) ? e.unsure.filter((u): u is string => typeof u === "string") : [],
      box: isBox(e.box) ? e.box : null,
    });
  }
  return { records, model: typeof json.model === "string" ? json.model : "" };
}
