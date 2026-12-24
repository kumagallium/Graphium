// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { INTAKE_CHAT_ATTACH_MAX, intakeChatAttachments } from "./chat-attachments";
import type { MediaIndexEntry } from "../asset-browser/media-index";

vi.mock("../source-trust/ai-gate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../source-trust/ai-gate")>()),
  isAiGateReady: () => true,
  isMediaExcludedFromAi: (fileId: string) => fileId === "blocked",
}));

const media = (fileId: string, type: string) => ({ fileId, type, name: fileId }) as MediaIndexEntry;

describe("取り込み後のチャットに添えるもの", () => {
  it("ノートと、本文を読める素材を添える（画像・音声は添えない）", () => {
    const got = intakeChatAttachments(
      ["n1"],
      ["pdf1", "img1", "audio1", "csv1", "missing"],
      [media("pdf1", "pdf"), media("img1", "image"), media("audio1", "audio"), media("csv1", "data")],
    );
    expect(got).toEqual({ noteIds: ["n1"], assetIds: ["pdf1", "csv1"] });
  });

  it("「参照しない」の素材は添えない（それしか無ければ 0 件）", () => {
    expect(intakeChatAttachments([], ["blocked"], [media("blocked", "pdf")])).toEqual({ noteIds: [], assetIds: [] });
  });

  it("大量に取り込んだときは上限で止める（ノートが先）", () => {
    const notes = Array.from({ length: INTAKE_CHAT_ATTACH_MAX - 1 }, (_, i) => `n${i}`);
    const got = intakeChatAttachments(notes, ["p1", "p2"], [media("p1", "pdf"), media("p2", "pdf")]);
    expect(got.noteIds).toHaveLength(INTAKE_CHAT_ATTACH_MAX - 1);
    expect(got.assetIds).toEqual(["p1"]);

    const many = Array.from({ length: 500 }, (_, i) => `n${i}`);
    expect(intakeChatAttachments(many, ["p1"], [media("p1", "pdf")])).toEqual({
      noteIds: many.slice(0, INTAKE_CHAT_ATTACH_MAX),
      assetIds: [],
    });
  });
});
