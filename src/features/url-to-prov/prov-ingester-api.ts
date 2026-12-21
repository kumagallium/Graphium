// PROV Ingester API クライアント
// サーバー /api/prov/ingest-url を叩き、構造化済みブロック列を受け取る

import { apiBase, isTauri } from "../../lib/platform";
import { toAsciiJson } from "../../lib/ascii-json";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { fetchPdfUrl, isPdfUrlError } from "../../lib/pdf-url";
import { getProcedureLLMModel, getProcedureModelName } from "../settings/store";
import type { ProvIngesterBlock } from "./prov-note-builder";
import type { ProvVocabulary } from "./label-vocabulary";
import type { AppliedSkill } from "../skill/skill-purpose";

export type IngestUrlResult = {
  title: string;
  blocks: ProvIngesterBlock[];
  sourceUrl: string;
  sourceTitle?: string;
  sourceFetchedAt: string;
  model: string | null;
  tokenUsage?: { input_tokens: number; output_tokens: number; total_tokens: number };
};

export function provHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (!isTauri()) {
    const model = getProcedureLLMModel(); // 手順の抽出は標準の処理の段（2026-11-14 に高度から移した。標準がオフなら高度）
    if (model) {
      h["X-LLM-API-Key"] = toAsciiJson({
        provider: model.provider,
        modelId: model.modelId,
        apiKey: model.apiKey,
        apiBase: model.apiBase,
        name: model.name,
        rate: model.rate,
      });
    }
  }
  return h;
}

/**
 * URL から PROV ラベル付きの構造化ブロックを取得する
 */
export async function ingestUrlToProv(
  url: string,
  language: string = "en",
  vocabulary?: ProvVocabulary,
  // 利用者のスキル（用途 procedure）。0 件なら body に入れない
  skills?: AppliedSkill[],
): Promise<IngestUrlResult> {
  const res = await fetch(`${apiBase()}/prov/ingest-url`, {
    method: "POST",
    headers: provHeaders(),
    body: JSON.stringify({
      url,
      language,
      ...(vocabulary ? { vocabulary } : {}),
      ...(skills && skills.length > 0 ? { skills } : {}),
      ...(getProcedureModelName() ? { model: getProcedureModelName() } : {}),
    }),
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（localizeAiError が i18n 表示する）
    const err = await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
    if (!isPdfUrlError(err)) throw err;
    // PDF を指す URL は、PDF の素材と同じ道で読む（出典は URL のまま残す）
    const [{ blob, fileName }, { ingestPdfToProv }] = await Promise.all([fetchPdfUrl(url), import("./pdf-ingester-api")]);
    return { ...(await ingestPdfToProv(blob, fileName, language, vocabulary, skills)), sourceUrl: url };
  }

  return res.json();
}
