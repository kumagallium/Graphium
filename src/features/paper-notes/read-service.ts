// 紙の写真の読み取り（サーバーの POST /paper-notes/read を呼ぶだけの薄い層）
// 写真は送る前に長辺 2000px・JPEG に縮める。

import { apiBase } from "../../lib/platform";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { t } from "../../i18n";
import type { GenerationLanguage } from "../../lib/language";
import type { AppliedSkill } from "../skill/skill-purpose";
import { toAsciiJson } from "../../lib/ascii-json";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { choosePaperNotesModel, type PaperModelChoice } from "./vision-model";
import { badOutputMessage } from "../meeting-recorder/bad-output";
import { isFillableCell, lastLineOfStep, toServerOutline, withCellPrefix, type PaperPlaceLine } from "./outline";
import type { LineBox } from "./page-lines";
import { SNAP_EDGE, snapLineBoxes, type GrayImage } from "./snap-rows";
import type { PaperRecord, PaperStep } from "./types";

/** 送る写真。width / height は縮めたあとの画素数（行の位置を画素で答えるモデルに伝える） */
export type PreparedImage = { data: string; mediaType: "image/jpeg"; width?: number; height?: number };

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
    return { data: dataUrl.slice(dataUrl.indexOf(",") + 1), mediaType: "image/jpeg", width, height };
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
  cell?: unknown;
  edge?: unknown;
  diagram?: unknown;
  /** 工程の図の箱の番号（サーバーの operation。"box" は写真の中の位置が使っている） */
  operation?: unknown;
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
  /**
   * 工程の図の矢印（ステップ番号の組）。null / undefined は送らない（図が印刷されない）。
   * 配列は送る（空配列は「図はあるが、ステップ間の矢印は無い」）
   */
  flow?: { from: number; to: number }[] | null;
  /** 線のメモを入れられる画面か。false のときは矢印を読んでも edge を付けない */
  canEdgeMemo?: boolean;
  /** ステップのメモを入れられる画面か。false のときは図の箱の書き込みでも stepMemo を付けない */
  canStepMemo?: boolean;
  /**
   * 計画ノートの工程グラフの箱（番号は添字 + 1）。送ると、図の箱は本文のステップではなく工程として読まれる。
   * 空・undefined は送らない
   */
  flowBoxes?: { title: string }[] | null;
  /** 工程のメモを入れられる画面か。false のときは箱の書き込みでも boxMemo を付けない */
  canBoxMemo?: boolean;
  /** 利用者のスキル（用途 handwriting、明示したものだけ）。0 件なら送らない */
  skills?: AppliedSkill[];
}): Promise<{
  records: PaperRecord[];
  model: string;
  /** 選ばれていたモデルが画像を読めず、別のモデルで読んだとき（どちらも表示名） */
  fellBack: { from: string; to: string } | null;
}> {
  // 高度な処理のモデル。画像を読めなければ、読めるモデルへ回す（vision-model.ts）
  const choice = await choosePaperNotesModel();
  const model = choice.name;
  const serverOutline = toServerOutline(params.outline, params.steps.length);
  const json = (await postPaperNotes("read", choice, params.signal, {
    language: params.language,
    steps: params.steps.map((s, i) => ({ n: i + 1, title: s.title })),
    ...(serverOutline ? { outline: serverOutline } : {}),
    ...(params.flow
      ? {
          flow: {
            edges: params.flow,
            ...(params.flowBoxes && params.flowBoxes.length > 0
              ? { boxes: params.flowBoxes.map((b, i) => ({ n: i + 1, title: b.title })) }
              : {}),
          },
        }
      : {}),
    image: params.image,
    ...(params.skills && params.skills.length > 0 ? { skills: params.skills } : {}),
    ...(model ? { model } : {}),
  })) as { entries?: unknown; model?: unknown };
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
    // 矢印: 送った図の中の組で、線のメモを入れられるときだけ
    let edge: { from: number; to: number } | null = null;
    if (params.canEdgeMemo && params.flow && Array.isArray(e.edge) && e.edge.length === 2) {
      const [a, b] = e.edge as unknown[];
      if (typeof a === "number" && typeof b === "number" && params.flow.some((f) => f.from === a && f.to === b)) {
        edge = { from: a, to: b };
      }
    }
    // 工程のメモ: 工程の図を送っていて、返りの箱の番号が範囲内で、入れられる画面のとき
    const boxMemo =
      !edge && params.flow && params.flowBoxes && params.canBoxMemo && typeof e.operation === "number" &&
      Number.isInteger(e.operation) && e.operation >= 1 && e.operation <= params.flowBoxes.length
        ? e.operation
        : null;
    // ステップのメモ: 図の箱の書き込み（diagram で矢印ではない）で、付け先のステップが決まり、入れられる画面のとき
    const stepMemo = !edge && boxMemo === null && params.flow && params.canStepMemo && e.diagram === true && step !== null ? step : null;
    // 入れる場所: AI の答え（after）が並びの範囲内ならそれ。無ければ付け先のステップの最後の行
    // （今までの「ステップの末尾」と同じ）。どちらも無ければ未決
    // 矢印のレコードは AI が after を決めない（決めても使わない）。step の最後の行を落とし先にする
    const place =
      !edge && stepMemo === null && boxMemo === null && typeof e.after === "number" && Number.isInteger(e.after) && e.after >= 0 && e.after <= params.outline.length
        ? e.after
        : step !== null
          ? lastLineOfStep(params.outline, step)
          : null;
    // 表のセル: place がその表の行で、範囲内のときだけ。訂正・空でないセル・見出しの行は、
    // 印刷の値を書き換えることになるのでセルに入れず、行と列の名前を添えて表のすぐ下の段落にする
    let cell: [number, number] | null = null;
    let finalText = text;
    const placed = place !== null && place > 0 ? params.outline[place - 1] : null;
    const table = placed && placed.kind === "block" ? placed.table : undefined;
    // AI が after で決めた行のときだけ（ステップの最後の行への落とし先には付けない）
    if (!edge && stepMemo === null && boxMemo === null && table && e.after === place && Array.isArray(e.cell) && e.cell.length === 2) {
      const [row, col] = e.cell as unknown[];
      if (
        typeof row === "number" && Number.isInteger(row) && row >= 1 && row <= table.length &&
        typeof col === "number" && Number.isInteger(col) && col >= 1 && col <= table[row - 1].length
      ) {
        // 保護された列・計算が書き込む列も、セルには入れない
        if (kind === "correct" || !isFillableCell(placed, row, col)) {
          finalText = withCellPrefix(table, row, col, text, t);
        } else {
          cell = [row, col];
        }
      }
    }
    records.push({
      id: e.id,
      read,
      text: finalText,
      initialText: finalText,
      cell,
      edge,
      readEdge: edge,
      stepMemo,
      readStepMemo: stepMemo,
      boxMemo,
      readBoxMemo: boxMemo,
      step,
      place,
      kind,
      replaces,
      unsure: Array.isArray(e.unsure) ? e.unsure.filter((u): u is string => typeof u === "string") : [],
      box: isBox(e.box) ? e.box : null,
    });
  }
  return {
    records,
    // サーバーが返す名前（モデル ID）。返らなければ送った表示名
    model: (typeof json.model === "string" && json.model) || model,
    fellBack: choice.fellBackFrom && model ? { from: choice.fellBackFrom, to: model } : null,
  };
}

/**
 * 紙の写真のサーバー呼び出し（read / transcribe / locate で共通）。
 * 413・MODEL_NO_VISION・502 を利用者向けの文言にし、ほかの失敗は AI のエラーにする。成功したら本文の JSON を返す
 */
async function postPaperNotes(
  path: "read" | "transcribe" | "locate",
  choice: PaperModelChoice,
  signal: AbortSignal | undefined,
  body: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(`${apiBase()}/paper-notes/${path}`, {
    method: "POST",
    headers: paperNotesHeaders(choice),
    signal,
    body: JSON.stringify(body),
  });
  if (res.status === 413) throw new CleanupMessageError(t("paperNotes.tooLarge"));
  if (res.status === 400) {
    const errBody = (await res
      .clone()
      .json()
      .catch(() => null)) as { code?: unknown } | null;
    if (errBody?.code === "MODEL_NO_VISION") {
      // 段のモデル名が分かれば添える（どのモデルの「画像を読める」をオンにすればよいかが分かるように）
      throw new CleanupMessageError(
        choice.tierModels.length > 0
          ? t("paperNotes.noVisionTiers", { models: choice.tierModels.join(t("paperNotes.modelSeparator")) })
          : t("paperNotes.noVision"),
      );
    }
  }
  if (res.status === 502) throw new CleanupMessageError(await badOutputMessage(res, t("paperNotes.badOutput")));
  if (!res.ok) throw await aiErrorFromResponse(res, `Paper notes ${path} failed (${res.status})`);
  return res.json();
}

/**
 * 手書きのノート 1 ページの写真を Markdown に書き起こす（白紙のノート向け）。
 * モデルの選び方・ヘッダー・エラーの扱いは readPaperNotes と同じ
 */
export async function transcribePaperPage(params: {
  image: PreparedImage;
  language: GenerationLanguage;
  signal?: AbortSignal;
  /** 利用者のスキル（用途 handwriting、明示したものだけ）。0 件なら送らない */
  skills?: AppliedSkill[];
  /** 利用者がこの用途に選んだモデルの名前（素材の画像を AI で読むとき）。空なら高度な処理のモデルから */
  modelName?: string;
}): Promise<{
  markdown: string;
  model: string;
  /** 選ばれていたモデルが画像を読めず、別のモデルで読んだとき（どちらも表示名） */
  fellBack: { from: string; to: string } | null;
}> {
  const choice = await choosePaperNotesModel(params.modelName ?? "");
  const model = choice.name;
  const json = (await postPaperNotes("transcribe", choice, params.signal, {
    language: params.language,
    image: params.image,
    ...(params.skills && params.skills.length > 0 ? { skills: params.skills } : {}),
    ...(model ? { model } : {}),
  })) as { markdown?: unknown; model?: unknown };
  return {
    markdown: typeof json.markdown === "string" ? json.markdown : "",
    model: (typeof json.model === "string" && json.model) || model,
    fellBack: choice.fellBackFrom && model ? { from: choice.fellBackFrom, to: model } : null,
  };
}

/** 位置を聞く行数の上限（サーバーの MAX_PAGE_LINES と同じ） */
const MAX_LOCATE_LINES = 300;

/**
 * 書き起こした各行が写真のどこにあるかを聞く。返すのは markdown の行と同じ並び（分からない行は null）。
 * 書き起こしとは別に呼ぶ（同じ呼び出しで答えさせると、書き起こしのほうが崩れるモデルがある）
 */
export async function locatePaperPageLines(params: {
  image: PreparedImage;
  markdown: string;
  signal?: AbortSignal;
}): Promise<LineBox[]> {
  const lines = params.markdown.split("\n");
  const none = lines.map(() => null);
  if (lines.length > MAX_LOCATE_LINES) return none;
  const choice = await choosePaperNotesModel();
  const json = (await postPaperNotes("locate", choice, params.signal, {
    image: params.image,
    lines,
    ...(choice.name ? { model: choice.name } : {}),
  })) as { lineBoxes?: unknown };
  const boxes = json.lineBoxes;
  if (!Array.isArray(boxes) || boxes.length !== lines.length) return none;
  const answered: LineBox[] = boxes.map((b) => (isBox(b) ? b : null));
  try {
    const { width, height } = params.image;
    return snapLineBoxes(await toGray(params.image), lines, answered, width && height ? { width, height } : undefined);
  } catch {
    // 写真を読み直せない環境では、AI の答えのまま使う
    return answered;
  }
}

/** 送った写真を、行を探すための明るさだけの画像にする */
async function toGray(image: PreparedImage): Promise<GrayImage> {
  const img = new Image();
  img.src = `data:${image.mediaType};base64,${image.data}`;
  await img.decode();
  const k = SNAP_EDGE / Math.max(img.naturalWidth, img.naturalHeight);
  const width = Math.max(1, Math.round(img.naturalWidth * k));
  const height = Math.max(1, Math.round(img.naturalHeight * k));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas unavailable");
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114);
  return { data, width, height };
}

/** 送るヘッダー。Web 版は選んだモデルの設定を載せる（ほかのモデルのキーは載せない） */
function paperNotesHeaders(choice: PaperModelChoice): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const m = choice.config;
  if (m) {
    h["X-LLM-API-Key"] = toAsciiJson({
      provider: m.provider,
      modelId: m.modelId,
      apiKey: m.apiKey,
      apiBase: m.apiBase,
      name: m.name,
      rate: m.rate,
      vision: m.vision,
    });
  }
  return h;
}
