import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getModelStatus: vi.fn() }));
vi.mock("../meeting-recorder/api", () => api);

const { isVoiceModelReady, isVoiceModelKnownReady, forgetVoiceModelReady, resetVoiceModelReadyForTest } = await import("./model-ready");

const status = (present: boolean) => [{ size: "small", present, expectedBytes: 488_000_000 }];

beforeEach(() => {
  vi.clearAllMocks();
  resetVoiceModelReadyForTest();
});

describe("isVoiceModelReady", () => {
  it("無ければ false。覚えないので、取得後は true になる", async () => {
    api.getModelStatus.mockResolvedValueOnce(status(false)).mockResolvedValueOnce(status(true));
    expect(await isVoiceModelReady("small")).toBe(false);
    expect(await isVoiceModelReady("small")).toBe(true);
  });

  it("取得済みは覚えて次から読まない。忘れたら読み直す", async () => {
    api.getModelStatus.mockResolvedValue(status(true));
    await isVoiceModelReady("small");
    await isVoiceModelReady("small");
    expect(api.getModelStatus).toHaveBeenCalledTimes(1);
    expect(isVoiceModelKnownReady("small")).toBe(true);
    forgetVoiceModelReady("small");
    expect(isVoiceModelKnownReady("small")).toBe(false);
  });

  it("読めない・一覧に無いときは true（覚えない）", async () => {
    api.getModelStatus.mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce([]);
    expect(await isVoiceModelReady("small")).toBe(true);
    expect(await isVoiceModelReady("small")).toBe(true);
    expect(isVoiceModelKnownReady("small")).toBe(false);
  });
});
