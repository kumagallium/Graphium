// PROV Ingester API クライアント (Word .docx 経路)
// mammoth で .docx から raw text を抽出し、サーバー /api/prov/ingest-pdf に投げて
// 構造化済みブロック列を受け取る。
//
// サーバー側エンドポイントは PDF 用と兼用（テキスト + タイトルを LLM に流すだけで、
// PDF 固有のロジックは含まれていないため）。

import { apiBase, isTauri } from "../../lib/platform";
import { toAsciiJson } from "../../lib/ascii-json";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { extractDocxText } from "../../lib/docx-text";
import { getProcedureLLMModel, getProcedureModelName } from "../settings/store";
import type { ProvIngesterBlock } from "./prov-note-builder";
import type { ProvVocabulary } from "./label-vocabulary";
import type { AppliedSkill } from "../skill/skill-purpose";
import { t } from "../../i18n";

export type IngestDocxResult = {
  title: string;
  blocks: ProvIngesterBlock[];
  sourceTitle: string;
  sourceFetchedAt: string;
  model: string | null;
  tokenUsage?: { input_tokens: number; output_tokens: number; total_tokens: number };
};

function provHeaders(): Record<string, string> {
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
      });
    }
  }
  return h;
}

/**
 * Word (.docx) Blob から PROV ラベル付き構造化ブロックを取得する。
 * extractDocxText で本文を抽出し（上付き・下付きは <sup> / <sub> で残す）、PDF 経路と同じサーバーエンドポイントに送る。
 */
export async function ingestDocxToProv(
  blob: Blob,
  fileName: string,
  language: string = "en",
  vocabulary?: ProvVocabulary,
  // 利用者のスキル（用途 procedure）。0 件なら body に入れない
  skills?: AppliedSkill[],
): Promise<IngestDocxResult> {
  const arrayBuffer = await blob.arrayBuffer();
  const extracted = await extractDocxText(await import("mammoth"), { arrayBuffer });
  const text = (extracted.value ?? "").trim();

  if (!text || text.length < 50) {
    throw new Error(t("ingest.docxNoText"));
  }

  const title = fileName.replace(/\.(docx|doc)$/i, "");

  const res = await fetch(`${apiBase()}/prov/ingest-pdf`, {
    method: "POST",
    headers: provHeaders(),
    body: JSON.stringify({
      text,
      title,
      language,
      ...(vocabulary ? { vocabulary } : {}),
      ...(skills && skills.length > 0 ? { skills } : {}),
      ...(getProcedureModelName() ? { model: getProcedureModelName() } : {}),
    }),
  });

  if (!res.ok) {
    // { error, code } を code 付き Error に変換（localizeAiError が i18n 表示する）
    throw await aiErrorFromResponse(res, `Ingest failed (${res.status})`);
  }

  return await res.json();
}
