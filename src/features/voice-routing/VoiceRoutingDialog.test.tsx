// @vitest-environment jsdom
// 録音が長すぎる失敗では「もう一度」ではなく録音を選ぶ段へ戻す。ほかの失敗は「もう一度」のまま
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const route = vi.hoisted(() => vi.fn());
vi.mock("./routing-service", async (orig) => ({ ...(await orig<object>()), routeVoiceRecord: route }));
vi.mock("../asset-browser/media-index", async (orig) => ({
  ...(await orig<object>()),
  readMediaIndex: async () => ({
    media: [{ fileId: "a1", name: "record.m4a", type: "audio", mimeType: "audio/mp4", uploadedAt: "2026-12-01T00:00:00.000Z" }],
  }),
}));
vi.mock("../source-trust/ai-gate", () => ({
  ensureAiGate: async () => {},
  mediaAiBlockReason: async () => null,
  withoutAiExcludedMedia: (m: unknown[]) => m,
}));
vi.mock("../meeting-recorder/api", () => ({ readTranscript: async () => "x" }));
vi.mock("../meeting-recorder/transcript-format", async (orig) => ({
  ...(await orig<object>()),
  parseTranscriptSegments: () => [{ startMs: 0, endMs: 1, track: "mic", text: "a" }],
}));

import { LocaleProvider, t } from "../../i18n";
import { RecordingTooLongError } from "./routing-service";
import { VoiceRoutingDialog } from "./VoiceRoutingDialog";

afterEach(() => { cleanup(); route.mockReset(); });

async function pickAndFail(error: Error) {
  route.mockRejectedValue(error);
  render(<LocaleProvider><VoiceRoutingDialog open onClose={() => {}} getEditor={() => null} /></LocaleProvider>);
  fireEvent.click(await screen.findByText("record.m4a"));
  await screen.findByRole("alert");
}

describe("VoiceRoutingDialog の失敗のあと", () => {
  it("長すぎるときは「別の録音を選ぶ」で録音を選ぶ段に戻る（録音は残る）", async () => {
    await pickAndFail(new RecordingTooLongError("too long"));
    expect(screen.queryByRole("button", { name: t("voiceRouting.retry") })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("voiceRouting.pickAnother") }));
    expect(screen.getByText("record.m4a")).toBeTruthy();
    expect(route).toHaveBeenCalledTimes(1);
  });

  it("ほかの失敗は「もう一度」", async () => {
    await pickAndFail(new Error("network"));
    expect(screen.queryByRole("button", { name: t("voiceRouting.pickAnother") })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("voiceRouting.retry") }));
    await vi.waitFor(() => expect(route).toHaveBeenCalledTimes(2));
  });
});
