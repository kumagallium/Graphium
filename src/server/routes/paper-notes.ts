// 紙の写真から入れる API。
// POST /api/paper-notes/read — 印刷した計画に手で書き込んだ紙の写真 1 枚とステップの一覧を、
//   利用者がつないだ Vision モデルに渡し、手書きの書き込みを（文字・付け先・種類・自信のない部分・位置）で返す。
//   結果は提案で、各ステップへ入れるのは利用者が一覧で確かめたあと（クライアント側）。
// POST /api/paper-notes/transcribe — 手書きのノート 1 ページの写真を Markdown に書き起こす（白紙のノート向け）。
// POST /api/paper-notes/locate — 書き起こした各行が写真のどこにあるかを返す（確かめる画面で写真に印を付ける）。
//   書き起こしと同じ呼び出しで答えさせると、モデルによって表や横の書き込みの写し方が崩れるので分けてある。
// 画像は base64 だけ受ける。URL を渡されても取りに行かない（任意の宛先へ要求が出るのを防ぐ）。

import { Hono, type Context } from "hono";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";
import {
  MAX_PAGE_LINES,
  buildPaperLocateSystemPrompt,
  buildPaperNotesSystemPrompt,
  buildPaperPageSystemPrompt,
  paperLineFormatFor,
  paperLineUnitFor,
  parsePaperLocateOutput,
  parsePaperNotesOutput,
  parsePaperPageOutput,
  pickPaperPageLines,
  sanitizePaperFlow,
  sanitizePaperFlowBoxes,
  sanitizePaperOutline,
} from "../services/paper-notes.js";
import { sanitizeVoiceRoutingSteps } from "../services/voice-routing.js";
import { MAX_IMAGE_BASE64_LENGTH, isAcceptableImageData } from "../services/chat-images.js";
import { modelAcceptsImages } from "../../lib/model-vision.js";
import { noModelRegisteredBody, errorBody, outputTruncatedBody } from "../../lib/ai-error-codes.js";
import { GENERATION_LANGUAGES, isGenerationLanguage } from "../../lib/language.js";
import { appendSkillSection } from "../services/skill-section.js";
import { describeErrorForLog } from "../services/log-redact.js";
import { askWithCutOffRetryAddingUsage } from "../services/short-thinking.js";

const app = new Hono();

/** 紙の写真で受ける形式（チャットと違い gif は受けない） */
const PAPER_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * 写真とモデルの検査（/read・/transcribe・/locate で共通）。
 * 通らなければ返すべき応答を返す。base64 以外（URL・data: 接頭辞など）は通さない
 */
function checkImageAndModel(
  c: Context,
  rawImage: unknown,
  modelName: string | undefined,
):
  | { response: Response }
  | { image: { data: string; mediaType: string }; modelConfig: NonNullable<ReturnType<typeof resolveModelConfig>> } {
  const image = rawImage as { data?: unknown; mediaType?: unknown } | null | undefined;
  if (!image || typeof image !== "object" || typeof image.data !== "string" || image.data.length === 0) {
    return { response: c.json({ error: "image is invalid." }, 400) };
  }
  if (typeof image.mediaType !== "string" || !PAPER_MEDIA_TYPES.has(image.mediaType)) {
    return { response: c.json({ error: "image.mediaType must be image/jpeg, image/png or image/webp." }, 400) };
  }
  if (image.data.length > MAX_IMAGE_BASE64_LENGTH) {
    return { response: c.json({ error: "The photo is too large to read.", code: "INPUT_TOO_LARGE" }, 413) };
  }
  if (!isAcceptableImageData(image.data, image.mediaType)) {
    return { response: c.json({ error: "image.data must be a base64 string without a data: prefix." }, 400) };
  }
  const modelConfig = resolveModelConfig(c, { modelName });
  if (!modelConfig) return { response: c.json(noModelRegisteredBody(), 400) };
  if (!modelAcceptsImages(modelConfig)) {
    return { response: c.json({ error: "The selected AI model cannot read images.", code: "MODEL_NO_VISION" }, 400) };
  }
  return { image: { data: image.data, mediaType: image.mediaType }, modelConfig };
}

app.post("/read", async (c) => {
  const body = await c.req
    .json<{ model?: string; language?: string; steps?: unknown; outline?: unknown; flow?: unknown; image?: unknown; skills?: unknown }>()
    .catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "Invalid JSON body." }, 400);

  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  const boxes = body.flow === undefined ? undefined : sanitizePaperFlowBoxes(body.flow);
  // 本文のステップは 0 件でも受ける（入れる場所は本文の並びの行で決めるので、ステップの無いノートでも使える）
  const emptySteps = Array.isArray(body.steps) && body.steps.length === 0;
  const steps = emptySteps ? [] : sanitizeVoiceRoutingSteps(body.steps);
  if (!steps) return c.json({ error: "steps is invalid." }, 400);
  // 本文の並びは任意。渡されたら、書かれた場所に近い行も答えさせる
  const outline = body.outline === undefined ? null : sanitizePaperOutline(body.outline, steps.length);
  if (body.outline !== undefined && !outline) return c.json({ error: "outline is invalid." }, 400);
  // 工程の図の矢印は任意。渡されたら、矢印の横の書き込みを矢印の組で答えさせる
  const flow = body.flow === undefined ? null : sanitizePaperFlow(body.flow, steps.length);
  if (body.flow !== undefined && !flow) return c.json({ error: "flow is invalid." }, 400);

  const checked = checkImageAndModel(c, body.image, body.model);
  if ("response" in checked) return checked.response;
  const { image, modelConfig } = checked;

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: appendSkillSection(
        buildPaperNotesSystemPrompt(language, steps, outline, flow, boxes),
        body.skills,
        "handwriting",
      ),
      messages: [
        {
          role: "user" as const,
          content: [
            { type: "text", text: "Extract the handwritten additions from this photo of the printed plan." },
            { type: "image", image: image.data, mediaType: image.mediaType },
          ],
        },
      ],
      maxSteps: 1,
      feature: "paperNotes.read",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
      temperature: 0,
    }));

    // 出力が上限で切れていたら、後半の欠けた読み取りになるので失敗にして理由を伝える
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const parsed = parsePaperNotesOutput(result.message ?? "", steps.length, outline, flow, boxes);
    if (!parsed) {
      return c.json({ error: "The AI's reply could not be read." }, 502);
    }
    return c.json({ ...parsed, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("paper-notes read error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

app.post("/transcribe", async (c) => {
  const body = await c.req.json<{ model?: string; language?: string; image?: unknown; skills?: unknown }>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "Invalid JSON body." }, 400);
  if (!isGenerationLanguage(body.language)) {
    return c.json({ error: `language must be one of: ${GENERATION_LANGUAGES.join(", ")}.` }, 400);
  }
  const language = body.language;
  const checked = checkImageAndModel(c, body.image, body.model);
  if ("response" in checked) return checked.response;
  const { image, modelConfig } = checked;

  try {
    const model = await createModel(modelConfig);
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) => runAgentLoop({
      model,
      modelId: modelConfig.modelId,
      systemPrompt: appendSkillSection(buildPaperPageSystemPrompt(language), body.skills, "handwriting"),
      messages: [
        {
          role: "user" as const,
          content: [
            { type: "text", text: "Transcribe this handwritten notebook page into Markdown." },
            { type: "image", image: image.data, mediaType: image.mediaType },
          ],
        },
      ],
      maxSteps: 1,
      feature: "paperNotes.transcribe",
      modelConfig,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      abortSignal: c.req.raw.signal,
      temperature: 0,
    }));

    // 出力が上限で切れていたら、後半の欠けた書き起こしになるので失敗にして理由を伝える
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const markdown = parsePaperPageOutput(result.message ?? "");
    if (markdown === null) return c.json({ error: "The AI's reply could not be read." }, 502);
    return c.json({ markdown, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("paper-notes transcribe error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

/** 送る写真の長辺は 2000px（クライアントの縮小）。それを大きく超える申告は受けない */
const MAX_DECLARED_EDGE = 10_000;
const isEdge = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= MAX_DECLARED_EDGE;

app.post("/locate", async (c) => {
  const body = await c.req.json<{ model?: string; image?: unknown; lines?: unknown }>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "Invalid JSON body." }, 400);
  const lines = body.lines;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_PAGE_LINES || !lines.every((l) => typeof l === "string")) {
    return c.json({ error: `lines must be 1 to ${MAX_PAGE_LINES} strings.` }, 400);
  }
  const checked = checkImageAndModel(c, body.image, body.model);
  if ("response" in checked) return checked.response;
  const { image, modelConfig } = checked;
  const { width, height } = body.image as { width?: unknown; height?: unknown };
  if (!isEdge(width) || !isEdge(height)) return c.json({ error: "image.width and image.height are required." }, 400);
  const picked = pickPaperPageLines(lines);
  if (picked.length === 0) return c.json({ lineBoxes: lines.map(() => null) });

  try {
    const size = { width, height };
    const unit = paperLineUnitFor(modelConfig.modelId);
    const format = paperLineFormatFor(modelConfig.modelId);
    const model = await createModel(modelConfig);
    // 考えるだけで上限を使い切ったら、考える量を抑えてもう一度聞く（位置が 1 つも出ないよりよい）
    const { result } = await askWithCutOffRetryAddingUsage(modelConfig, (reasoningEffort) =>
      runAgentLoop({
        model,
        modelId: modelConfig.modelId,
        systemPrompt: buildPaperLocateSystemPrompt(unit, size, format),
        messages: [
          {
            role: "user" as const,
            content: [
              { type: "text", text: picked.map((l, i) => `${i + 1}: ${l.text}`).join("\n") },
              { type: "image", image: image.data, mediaType: image.mediaType },
            ],
          },
        ],
        maxSteps: 1,
        feature: "paperNotes.locate",
        modelConfig,
        abortSignal: c.req.raw.signal,
        temperature: 0,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      }),
    );
    if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
    const lineBoxes = parsePaperLocateOutput(result.message ?? "", picked, lines.length, unit, size);
    if (lineBoxes === null) return c.json({ error: "The AI's reply could not be read." }, 502);
    return c.json({ lineBoxes, model: result.model, tokenUsage: result.tokenUsage });
  } catch (err) {
    console.error("paper-notes locate error:", describeErrorForLog(err));
    return c.json(errorBody(err), 500);
  }
});

export default app;
