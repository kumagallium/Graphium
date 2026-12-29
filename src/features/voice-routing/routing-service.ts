// 声の記録のステップ振り分け（サーバーの POST /meeting/route-steps を呼ぶだけの薄い層）
// 長い録音は分割して順に送る。前の回の「今のステップ」を次の回の開始位置に渡す。
// 1 回でも失敗したら全体を失敗にする（部分的な結果は返さない）。

import { apiBase } from "../../lib/platform";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { t } from "../../i18n";
import type { GenerationLanguage } from "../../lib/language";
import { getMeetingAiModelName } from "../settings/store";
import { chunkUtterances, cleanupHeaders, CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { badOutputMessage } from "../meeting-recorder/bad-output";
import type { SummaryUtterance } from "../meeting-recorder/summary-service";
import type { TranscriptSegment } from "../meeting-recorder/transcript-format";
import { END_OF_NOTE, type RoutedRecord, type RoutingStep } from "./types";

/** サーバーが 413 を返した（録音が長すぎる）。送り直しても同じなので、画面は選び直しを出す */
export class VoiceRoutingTooLargeError extends CleanupMessageError {}

type ServerEntry = { id: string; kind: "memo" | "skip"; step: number | null; memo: string };

async function routeOnce(
  chunk: SummaryUtterance[],
  steps: RoutingStep[],
  startStep: number,
  language: GenerationLanguage,
  signal: AbortSignal | undefined,
): Promise<{ entries: ServerEntry[]; currentStep: number; model: string }> {
  const res = await fetch(`${apiBase()}/meeting/route-steps`, {
    method: "POST",
    headers: cleanupHeaders(),
    signal,
    body: JSON.stringify({
      language,
      utterances: chunk,
      steps: steps.map((s, i) => ({ n: i + 1, title: s.title })),
      startStep,
      ...(getMeetingAiModelName() ? { model: getMeetingAiModelName() } : {}),
    }),
  });
  // 文言のキー（voiceRouting.tooLarge / voiceRouting.badOutput）は UI 担当が i18n に足す
  if (res.status === 413) throw new VoiceRoutingTooLargeError(t("voiceRouting.tooLarge"));
  if (res.status === 502) throw new CleanupMessageError(await badOutputMessage(res, t("voiceRouting.badOutput")));
  if (!res.ok) throw await aiErrorFromResponse(res, `Voice routing failed (${res.status})`);
  const json = (await res.json()) as { entries?: unknown; currentStep?: unknown; model?: unknown };
  return {
    entries: Array.isArray(json.entries) ? (json.entries as ServerEntry[]) : [],
    currentStep: typeof json.currentStep === "number" ? json.currentStep : startStep,
    model: typeof json.model === "string" ? json.model : "",
  };
}

export async function routeVoiceRecord(params: {
  steps: RoutingStep[];
  segments: TranscriptSegment[];
  language: GenerationLanguage;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ records: RoutedRecord[]; model: string }> {
  const utterances: SummaryUtterance[] = params.segments
    .map((s, i) => ({ id: `u${i}`, track: s.track, startMs: s.startMs, text: s.text }))
    .filter((u) => u.text.trim().length > 0);
  // ステップの無いノート: 振り分ける先が無いので AI は呼ばない。聞き取ったままの文を本文の最後へ入れる形で並べ、
  // 確かめる一覧で「入れない」を選んでもらう（置き場所を AI に決めさせない線はそのまま）
  if (params.steps.length === 0) {
    params.onProgress?.(1, 1);
    return {
      records: utterances.map((u) => ({
        utteranceId: u.id,
        startMs: u.startMs,
        heard: u.text.trim(),
        kind: "memo" as const,
        step: END_OF_NOTE,
        memo: u.text.trim(),
      })),
      model: "",
    };
  }
  const byId = new Map(utterances.map((u) => [u.id, u] as const));
  const chunks = chunkUtterances(utterances);
  const records: RoutedRecord[] = [];
  let model = "";
  let step = 1;
  params.onProgress?.(0, chunks.length);
  for (let i = 0; i < chunks.length; i++) {
    const r = await routeOnce(chunks[i], params.steps, step, params.language, params.signal);
    for (const e of r.entries) {
      const u = byId.get(e.id);
      if (!u) continue;
      records.push({
        utteranceId: u.id,
        startMs: u.startMs,
        heard: u.text.trim(),
        kind: e.kind === "skip" ? "skip" : "memo",
        // AI の答えは 1..ステップ数 だけ（本文の最後 = 0 は利用者が選ぶもの）
        step: typeof e.step === "number" && e.step >= 1 ? e.step : null,
        memo: typeof e.memo === "string" ? e.memo : "",
      });
    }
    step = r.currentStep;
    if (r.model) model = r.model;
    params.onProgress?.(i + 1, chunks.length);
  }
  return { records, model };
}
