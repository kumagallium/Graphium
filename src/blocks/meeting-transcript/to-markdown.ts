// 会議の文字起こしブロック → Markdown（純ロジック）
//
// 読めている（ブロックが描画時にキャッシュした）ときは `[mm:ss] 相手: …` の行を並べる。
// 読めない・展開済みのときはヘッダー 1 行だけ（展開済みの発言は隣の段落として出る）。
// 「名前などを伏せる」にしたブロックは発言を出さない（チャットなどの AI に生の発言を渡さない）。
// 共有フォルダに置く写しにも出さない（発言は録音の素材の側にあり、共有の本文には入らない）。

import { t } from "../../i18n";
import { formatSegmentLine } from "../../features/meeting-recorder/transcript-format";
import { textParagraph, type BlockToMarkdown } from "../markdown-block";
import { recallTranscript } from "./transcript-cache";

export const meetingTranscriptToMarkdown: BlockToMarkdown = (block, ctx) => {
  const props = block.props ?? {};
  // 録音前（ready）のブロックには書き出す中身が無い
  if (!props.recordingId && !props.fileId) return ctx.children.length ? ctx.children : [];
  const header = t("meetingBlock.markdownHeader", { startedAt: String(props.startedAt ?? "") });
  if (props.maskSensitive === true) {
    return [textParagraph(header), textParagraph(t("meetingBlock.maskedExportHint"), {}, ctx.children)];
  }
  const fileId = String(props.fileId ?? "");
  const segments = props.expanded || ctx.forShare || ctx.hideMedia?.(fileId) ? undefined : recallTranscript(fileId);
  if (!segments || segments.length === 0) {
    // 発言は素材側にある。一括書き出し（ノートを開いていない）では読めないので、その旨を添える
    if (props.expanded) return [textParagraph(header, {}, ctx.children)];
    const hint = t(ctx.forShare ? "meetingBlock.sharedExportHint" : "meetingBlock.exportHint");
    return [textParagraph(header), textParagraph(hint, {}, ctx.children)];
  }
  const labels = { other: t("meeting.trackOther"), self: t("meeting.trackSelf") };
  return [
    textParagraph(header),
    ...segments.map((s, i) =>
      textParagraph(formatSegmentLine(s, labels), {}, i === segments.length - 1 ? ctx.children : []),
    ),
  ];
};
