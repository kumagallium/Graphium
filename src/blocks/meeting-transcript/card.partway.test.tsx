// @vitest-environment jsdom
// 途中で止まった文字起こし・書き込めていない録音の見せ方
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { syncLocale, t } from "../../i18n";
import { MeetingTranscriptCard, type MeetingTranscriptCardProps } from "./card";

afterEach(cleanup);
syncLocale("ja");
const noop = () => {};
const base: MeetingTranscriptCardProps = {
  status: "failed",
  segments: [{ track: "mic", startMs: 0, endMs: 1000, text: "はじめます" }],
  startedAt: "2026-12-01T13:04:00+09:00",
  durationMs: 3_784_597,
  collapsed: false, expanded: false, showAll: false, editable: true,
  onToggleCollapsed: noop, onToggleShowAll: noop, onExpand: noop, onWriteOut: noop,
  summaryEnabled: true, onSummarize: noop, onCleanup: noop,
};

describe("途中で止まった文字起こし", () => {
  it("読めた分で清書・要約のタブを出し、止まったことも残す", () => {
    render(<MeetingTranscriptCard {...base} shortAudioMs={1_996_942} />);
    expect(screen.getByRole("tab", { name: t("meetingBlock.tabCleanup") })).toBeTruthy();
    expect(screen.getByText(t("meetingBlock.failed"))).toBeTruthy();
    expect(screen.getByText(new RegExp(t("meetingBlock.failedUsable")))).toBeTruthy();
    expect(screen.getByText(/00:33:16/)).toBeTruthy();
  });
  it("1 件も読めていなければタブは出さない", () => {
    render(<MeetingTranscriptCard {...base} segments={[]} />);
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });
  it("録音中に書き込めていなければ知らせる。終わったブロックには出さない", () => {
    const r = render(<MeetingTranscriptCard {...base} status="recording" storage="failing" />);
    expect(screen.getByRole("alert").textContent).toBe(t("meeting.storageFailing"));
    r.unmount();
    render(<MeetingTranscriptCard {...base} status="done" storage="failing" />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
