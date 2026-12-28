// ノートにタイトルを付けるとき、AI に何を読ませるかを決める。
//
// ふつうは本文。音声ノートは録音のブロックだけで本文が空のことが多く、中身は録音のそばの
// 「まとめ」にある。本文がほとんど無いときは、まとめを足して読ませる。
// - まとめを読ませる相手は「声の記録に使う AI モデル」（そのまとめを作ったモデル。ほかのモデルへは出さない）
// - 「名前や連絡先を伏せる」にしたブロックは、伏せて作ったまとめだけを使う
// - まとめを本文に書き出してあれば本文だけを読む（直した・消したところは本文が正しい）

import { remaskSummary } from "../../blocks/meeting-transcript/mask";
import { parseIdList } from "../../blocks/meeting-transcript/summary";
import type { GraphiumDocument } from "../../lib/document-types";
import type { MaskLanguage } from "../../lib/meeting-mask";
import type { SummaryDoc } from "../meeting-recorder/artifacts";
import { extractPlainTextFromDoc } from "../wiki/wiki-service";

/** 本文がこの字数以上あれば、本文だけで題を付ける */
export const BODY_ENOUGH_CHARS = 200;

export type NoteTitleSource =
  | { status: "ready"; text: string; model: "base" | "voice" }
  /** 読めるものが無い */
  | { status: "empty" }
  /** 録音はあるが、使えるまとめが無い（まとめると付けられる） */
  | { status: "needsSummary" };

export type NoteTitleSourceDeps = {
  /** 録音のまとめを読む。AI に渡さない録音（参照しない・ゴミ箱）は null を返すこと */
  readSummary: (fileId: string) => Promise<SummaryDoc | null>;
  maskTerms: string[];
  language: MaskLanguage;
};

type MeetingBlock = { props?: Record<string, unknown> };

function collectRecordings(blocks: unknown, out: MeetingBlock[] = []): MeetingBlock[] {
  if (!Array.isArray(blocks)) return out;
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "meetingTranscript" && typeof block.props?.fileId === "string" && block.props.fileId) {
      out.push(block);
    }
    collectRecordings(block.children, out);
  }
  return out;
}

/** 題を決めるのに要るところだけを文字にする（根拠や担当者は要らない） */
function summaryForTitle(doc: SummaryDoc): string {
  return [
    doc.overview ?? "",
    ...(doc.topics ?? []).flatMap((topic) => [topic.title, ...topic.points.map((p) => `- ${p.text}`)]),
    ...[...doc.decisions, ...doc.todos, ...doc.issues].map((x) => `- ${x.text}`),
  ]
    .filter((line) => line.trim())
    .join("\n");
}

export async function resolveNoteTitleSource(
  doc: Pick<GraphiumDocument, "pages">,
  deps: NoteTitleSourceDeps,
): Promise<NoteTitleSource> {
  const body = extractPlainTextFromDoc(doc as GraphiumDocument).trim();
  if (body.length >= BODY_ENOUGH_CHARS) return { status: "ready", text: body, model: "base" };

  const recordings = collectRecordings(doc.pages[0]?.blocks);
  // 同じ録音を 2 か所に置いていて、片方でも伏せる設定なら伏せる
  const masked = new Set(recordings.filter((b) => b.props?.maskSensitive === true).map((b) => b.props!.fileId as string));
  const written = new Set(
    recordings.filter((b) => parseIdList(b.props?.summaryBlockIds).length > 0).map((b) => b.props!.fileId as string),
  );
  const summaries: string[] = [];
  let missing = false;
  for (const fileId of new Set(recordings.map((b) => b.props!.fileId as string))) {
    if (written.has(fileId)) continue;
    const summary = await deps.readSummary(fileId);
    if (!summary || (masked.has(fileId) && !summary.masked)) {
      missing = true;
      continue;
    }
    summaries.push(summaryForTitle(masked.has(fileId) ? remaskSummary(summary, deps.maskTerms, deps.language) : summary));
  }
  if (summaries.length > 0) {
    return { status: "ready", text: [body, ...summaries].filter(Boolean).join("\n\n"), model: "voice" };
  }
  if (body) return { status: "ready", text: body, model: "base" };
  return { status: missing ? "needsSummary" : "empty" };
}
