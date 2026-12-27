// @vitest-environment jsdom
// 別ウィンドウでは録音を始められないので、ボタンを押せなくして理由を出す

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../lib/platform", async (orig) => ({
  ...(await orig<typeof import("../../lib/platform")>()),
  isTauri: () => true,
}));

const startFromBlock = vi.fn(async () => null);
vi.mock("../../features/meeting-recorder/store", async (orig) => ({
  ...(await orig<typeof import("../../features/meeting-recorder/store")>()),
  startFromBlock: () => startFromBlock(),
}));

import { syncLocale, t } from "../../i18n";
import { MeetingTranscriptView } from "./view";

const block = {
  id: "mt-1",
  type: "meetingTranscript",
  props: {
    recordingId: "", fileId: "", startedAt: "", durationMs: 0, collapsed: false, expanded: false, showAll: false,
    expandedBlockIds: "", summaryBlockIds: "", summaryHash: "", writtenBlockIds: "", maskSensitive: false,
  },
};
const editor = { isEditable: true, document: [block], getBlock: () => block, updateBlock: vi.fn() };
syncLocale("ja");

afterEach(() => {
  cleanup();
  startFromBlock.mockClear();
  delete (window as { __GRAPHIUM_VIEWER__?: unknown }).__GRAPHIUM_VIEWER__;
});

const startButton = () =>
  screen.getByRole("button", { name: t("meetingBlock.readyStart") }) as HTMLButtonElement;

describe("録音前のブロック", () => {
  it("別ウィンドウでは押せず、理由を出す", () => {
    (window as { __GRAPHIUM_VIEWER__?: unknown }).__GRAPHIUM_VIEWER__ = { kind: "note", id: "n1" };
    render(<MeetingTranscriptView block={block} editor={editor} />);
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText(t("meetingBlock.mainWindowOnly"))).toBeTruthy();
    fireEvent.click(startButton());
    expect(startFromBlock).not.toHaveBeenCalled();
  });

  it("メインの画面では今までどおり始められる", () => {
    render(<MeetingTranscriptView block={block} editor={editor} />);
    expect(startButton().disabled).toBe(false);
    expect(screen.queryByText(t("meetingBlock.mainWindowOnly"))).toBeNull();
    fireEvent.click(startButton());
    expect(startFromBlock).toHaveBeenCalledTimes(1);
  });
});
