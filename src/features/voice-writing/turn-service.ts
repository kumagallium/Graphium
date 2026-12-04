// 「声で書く」段 2: 発話 1 つを AI に渡す（サーバーの POST /meeting/voice-turn を呼ぶ薄い層）
// 失敗したら例外を投げる。呼び出し側は直さずに文字起こしのまま残す。

import { apiBase } from "../../lib/platform";
import type { GenerationLanguage } from "../../lib/language";
import { getMeetingAiModelName } from "../settings/store";
import { cleanupHeaders } from "../meeting-recorder/cleanup-service";
import {
  MAX_VOICE_TURN_RECENT,
  isQuotedFrom,
  VOICE_TURN_SIMPLE_CUES,
  type VoiceTurnEditAction,
  type VoiceTurnRecent,
  type VoiceTurnResult,
} from "./turn-types";

/** AI に頼めなかった・答えが使えなかった。code はサーバーの { code }（NO_MODEL_REGISTERED など）を引き継ぐ */
export class VoiceTurnError extends Error {
  readonly code?: string;
  readonly status?: number;
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message);
    this.name = "VoiceTurnError";
    this.code = opts.code;
    this.status = opts.status;
  }
}

const ACTIONS: readonly VoiceTurnEditAction[] = ["bullets", "numbered", "table", "heading"];

/** サーバーの答えをもう一度確かめる。おかしければ null */
function validateResult(value: unknown, recentIds: Set<string>, stepCount: number, utterance: string): VoiceTurnResult | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (r.type === "existing") return { type: "existing" };
  if (r.type === "ask") return { type: "ask" };
  if (r.type === "cue") {
    if (r.cue === "goto") {
      const n = r.step;
      if (!(typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= stepCount)) return null;
      if (typeof r.text === "string" && r.text.trim()) {
        return isQuotedFrom(r.text, utterance) ? { type: "cue", cue: "goto", step: n, text: r.text.trim() } : null;
      }
      return { type: "cue", cue: "goto", step: n };
    }
    const cue = VOICE_TURN_SIMPLE_CUES.find((c) => c === r.cue);
    return cue ? { type: "cue", cue } : null;
  }
  if (r.type === "text") return typeof r.text === "string" && r.text.trim() ? { type: "text", text: r.text } : null;
  if (r.type !== "edit") return null;
  if (!ACTIONS.includes(r.action as VoiceTurnEditAction)) return null;
  const action = r.action as VoiceTurnEditAction;
  if (!Array.isArray(r.targets) || !r.targets.every((t) => typeof t === "string" && recentIds.has(t))) return null;
  const targets = r.targets as string[];
  if (action === "heading") {
    return typeof r.heading === "string" && r.heading.trim() ? { type: "edit", action, targets, heading: r.heading } : null;
  }
  if (targets.length === 0) return null;
  if (action !== "table") return { type: "edit", action, targets };
  if (!Array.isArray(r.rows) || r.rows.length === 0) return null;
  if (!r.rows.every((row) => Array.isArray(row) && row.length > 0 && row.every((c) => typeof c === "string"))) return null;
  return { type: "edit", action, targets, rows: r.rows as string[][] };
}

export async function requestVoiceTurn(params: {
  utterance: string;
  recent: VoiceTurnRecent[];
  steps: string[];
  vocabulary: string;
  language: GenerationLanguage;
  signal?: AbortSignal;
}): Promise<VoiceTurnResult> {
  const recent = params.recent.slice(-MAX_VOICE_TURN_RECENT);
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/meeting/voice-turn`, {
      method: "POST",
      headers: cleanupHeaders(),
      signal: params.signal,
      body: JSON.stringify({
        language: params.language,
        utterance: params.utterance,
        recent,
        steps: params.steps,
        ...(params.vocabulary ? { vocabulary: params.vocabulary } : {}),
        ...(getMeetingAiModelName() ? { model: getMeetingAiModelName() } : {}),
      }),
    });
  } catch (err) {
    // 中断はそのまま投げる（呼び出し側が AbortError を見分けられるように）
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new VoiceTurnError(err instanceof Error ? err.message : "Voice turn request failed");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
    throw new VoiceTurnError(typeof data.error === "string" ? data.error : `Voice turn failed (${res.status})`, {
      code: typeof data.code === "string" ? data.code : undefined,
      status: res.status,
    });
  }
  const json = (await res.json().catch(() => null)) as { result?: unknown } | null;
  const result = validateResult(json?.result, new Set(recent.map((r) => r.id)), params.steps.length, params.utterance);
  if (!result) throw new VoiceTurnError("Voice turn result is invalid", { status: res.status });
  return result;
}
