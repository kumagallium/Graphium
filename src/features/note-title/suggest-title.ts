// 保存されているノート 1 件から、AI に題の案を出させる（1 件の「AI でタイトルを付ける」と一括で共通）

import { getGenerationLanguage } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { parseMaskTerms } from "../../lib/meeting-mask";
import { isTauri } from "../../lib/platform";
import { generateNoteTitle } from "../ai-assistant/api";
import { parseSummaryDoc, readArtifact } from "../meeting-recorder/artifacts";
import { getMeetingSettings } from "../settings/store";
import { ensureAiGate, isMediaExcludedFromAi, isTrashedNow } from "../source-trust/ai-gate";
import { resolveNoteTitleSource } from "./title-source";

export type TitleSuggestion = { status: "ready"; title: string } | { status: "empty" } | { status: "needsSummary" };

/**
 * 題の案を返す。ノート自身が「参照しない」かは呼び出し側が先に確かめる
 * （未保存の新規ノートはフォルダの印で決めるなど、確かめ方が違うため）。
 */
export async function suggestNoteTitle(
  doc: Pick<GraphiumDocument, "pages">,
  signal?: AbortSignal,
): Promise<TitleSuggestion> {
  await ensureAiGate();
  const meeting = getMeetingSettings();
  const source = await resolveNoteTitleSource(doc, {
    // 録音のそばのファイルはデスクトップ版だけにある。声の記録に AI を使わない設定なら読まない
    readSummary: async (fileId) => {
      if (!isTauri() || !meeting.aiEnabled || isMediaExcludedFromAi(fileId) || isTrashedNow(fileId)) return null;
      return parseSummaryDoc(await readArtifact(fileId, "summary").catch(() => null));
    },
    maskTerms: parseMaskTerms(meeting.maskTerms),
    language: getGenerationLanguage(),
  });
  if (source.status !== "ready") return source;
  return { status: "ready", title: await generateNoteTitle(source.text, signal, source.model) };
}
