import { describe, expect, it } from "vitest";
import { syncLocale } from "../../i18n";
import { meetingTranscriptToMarkdown } from "./to-markdown";
import { rememberTranscript } from "./transcript-cache";

const ctx = { children: [], inlines: [] };
const text = (b: any) => b.content.map((c: any) => c.text).join("");

describe("meetingTranscriptToMarkdown", () => {
  syncLocale("ja");
  it("読めていれば [mm:ss] 話者: text の行を並べる", () => {
    rememberTranscript("fmd1", [
      { track: "system", startMs: 5000, text: "こんにちは" },
      { track: "mic", startMs: 9000, text: "はい" },
    ]);
    const out = meetingTranscriptToMarkdown({ type: "meetingTranscript", props: { fileId: "fmd1", startedAt: "S" } }, ctx);
    expect(out.map(text)).toEqual(["音声の文字起こし（S）", "[00:05] 相手: こんにちは", "[00:09] 自分: はい"]);
  });

  it("読めないときはヘッダー + 案内、展開済みならヘッダー 1 行", () => {
    expect(meetingTranscriptToMarkdown({ type: "meetingTranscript", props: { fileId: "none", startedAt: "S" } }, ctx).map(text))
      .toEqual(["音声の文字起こし（S）", "文字起こしは録音の素材に保存されています（このノートを開くと書き出しに含まれます）"]);
    rememberTranscript("fmd2", [{ track: null, startMs: 0, text: "x" }]);
    expect(meetingTranscriptToMarkdown({ type: "meetingTranscript", props: { fileId: "fmd2", expanded: true } }, ctx)).toHaveLength(1);
  });

  it("hideMedia の録音は、読めていても発言を出さない（まだ読めていないときと同じ形）", () => {
    rememberTranscript("fmd4", [{ track: "system", startMs: 0, text: "見送りです" }]);
    const b = { type: "meetingTranscript", props: { fileId: "fmd4", startedAt: "S" } };
    expect(meetingTranscriptToMarkdown(b, ctx).map(text)).toContain("[00:00] 相手: 見送りです");
    expect(meetingTranscriptToMarkdown(b, { ...ctx, hideMedia: (id) => id === "fmd4" }).map(text)).toEqual([
      "音声の文字起こし（S）",
      "文字起こしは録音の素材に保存されています（このノートを開くと書き出しに含まれます）",
    ]);
  });

  it("共有フォルダに置く写しでは、読めていても発言を出さない（共有の本文にも無い）", () => {
    rememberTranscript("fmd5", [{ track: "system", startMs: 0, text: "見送りです" }]);
    const b = (props = {}) => ({ type: "meetingTranscript", props: { fileId: "fmd5", startedAt: "S", ...props } });
    const shared = { ...ctx, forShare: true };
    expect(meetingTranscriptToMarkdown(b(), shared).map(text)).toEqual([
      "音声の文字起こし（S）",
      "文字起こしは録音の素材に保存されています（共有には入りません）",
    ]);
    expect(meetingTranscriptToMarkdown(b({ expanded: true }), shared).map(text)).toEqual(["音声の文字起こし（S）"]);
    expect(meetingTranscriptToMarkdown(b({ maskSensitive: true }), shared).map(text)).toEqual([
      "音声の文字起こし（S）",
      "名前や連絡先を伏せる設定のため、発言は含めていません",
    ]);
  });

  it("名前などを伏せるブロックは、読めていても発言を出さない（チャットなどの AI に生の発言を渡さない）", () => {
    rememberTranscript("fmd3", [{ track: "system", startMs: 0, text: "田中です" }]);
    const out = meetingTranscriptToMarkdown(
      { type: "meetingTranscript", props: { fileId: "fmd3", startedAt: "S", maskSensitive: true } },
      ctx,
    ).map(text);
    expect(out).toEqual(["音声の文字起こし（S）", "名前や連絡先を伏せる設定のため、発言は含めていません"]);
  });
});
