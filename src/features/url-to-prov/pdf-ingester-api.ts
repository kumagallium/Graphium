// PROV Ingester API クライアント (PDF 経路)
// クライアント側で pdfjs によりテキストを抽出し、サーバー /api/prov/ingest-pdf に投げて
// 構造化済みブロック列を受け取る。

import { apiBase, isTauri } from "../../lib/platform";
import { toAsciiJson } from "../../lib/ascii-json";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { extractPdfText, capForSingleCall } from "../wiki/pdf-text-extractor";
import { getProcedureLLMModel, getProcedureModelName } from "../settings/store";
import type { ProvIngesterBlock } from "./prov-note-builder";
import type { ProvVocabulary } from "./label-vocabulary";
import type { AppliedSkill } from "../skill/skill-purpose";
import { t } from "../../i18n";

export type IngestPdfResult = {
  title: string;
  blocks: ProvIngesterBlock[];
  sourceTitle: string;
  sourceFetchedAt: string;
  pageCount: number;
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
        rate: model.rate,
      });
    }
  }
  return h;
}

/**
 * PDF Blob から PROV ラベル付き構造化ブロックを取得する。
 * テキスト抽出はクライアント側で行い、サーバーには抽出済みテキストのみ送る。
 */
export async function ingestPdfToProv(
  blob: Blob,
  fileName: string,
  language: string = "en",
  vocabulary?: ProvVocabulary,
  // 利用者のスキル（用途 procedure）。0 件なら body に入れない
  skills?: AppliedSkill[],
  /** 綴じた PDF で、AI がもう読んだページ */
  pageReadings?: ReadonlyMap<number, string>,
): Promise<IngestPdfResult> {
  // 文字の層が無いスキャン PDF（古い論文に多い）は、ページを端末内 OCR で読む
  const extracted = await extractPdfText(blob, undefined, { ocr: {}, pageReadings });

  if (!extracted.text || extracted.text.length < 50) {
    throw new Error(t("ingest.pdfNoTextAfterOcr"));
  }

  // wiki ingester と同じ方針でタイトルを決定:
  // 本文に CJK が混じるのに PDF メタデータの Title が ASCII のみ（LaTeX が埋めた英語タイトルなど）
  // の場合は捨ててファイル名を使う。LLM の出力言語が引きずられるのを防ぐ。
  const bodyHasCJK = /[぀-ヿ一-鿿]/.test(extracted.text);
  const titleIsAsciiOnly =
    extracted.title.length > 0 && /^[\x00-\x7F]+$/.test(extracted.title);
  const fallbackTitle = fileName.replace(/\.pdf$/i, "");
  const title =
    bodyHasCJK && titleIsAsciiOnly
      ? fallbackTitle
      : extracted.title || fallbackTitle;

  // /api/prov/ingest-pdf は 1 回の呼び出しで全文を渡す経路なので上限を掛ける。
  const res = await fetch(`${apiBase()}/prov/ingest-pdf`, {
    method: "POST",
    headers: provHeaders(),
    body: JSON.stringify({
      text: capForSingleCall(extracted.text, extracted.pageCount),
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

  const json = await res.json();
  return { ...json, pageCount: extracted.pageCount };
}
