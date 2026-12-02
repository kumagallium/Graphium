import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (e: never) => void;
const handlers: Record<string, Handler> = {};
const api = vi.hoisted(() => ({
  startVoiceInput: vi.fn(),
  stopVoiceInput: vi.fn(),
  cancelVoiceInput: vi.fn(),
}));
vi.mock("../voice-input/api", () => ({
  ...api,
  onVoiceLevel: (cb: Handler) => ((handlers.level = cb), Promise.resolve(() => {})),
  onVoiceLimit: (cb: Handler) => ((handlers.limit = cb), Promise.resolve(() => {})),
  onVoiceError: (cb: Handler) => ((handlers.error = cb), Promise.resolve(() => {})),
}));
vi.mock("../settings/store", () => ({
  loadSettings: () => ({ meetingLanguage: "ja", meetingModelSize: "small", meetingVocabulary: "XRD" }),
}));
const ops = vi.hoisted(() => ({ writeAtCursor: vi.fn(), moveToStep: vi.fn(), undoWrite: vi.fn() }));
vi.mock("./editor-ops", () => ops);
vi.mock("../../blocks/step/view", () => ({
  collectAllSteps: () => [
    { blockId: "s1", title: "計量" },
    { blockId: "s2", title: "こねる" },
  ],
}));

const { startVoiceWriting, stopVoiceWriting, buildWritingHint } = await import("./controller");
const { getVoiceWritingState, resetVoiceWritingState } = await import("./store");

const emit = (name: string, payload: unknown) => (handlers[name] as (e: unknown) => void)(payload);
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
/** 話してから静かになる（自動停止） */
const speakAndSilence = async () => {
  emit("level", { level: 0.2, seconds: 0.5 });
  emit("level", { level: 0, seconds: 2.5 });
  await flush();
};

let editor: any;
const begin = async () => {
  await startVoiceWriting({ noteId: "n1", getEditor: () => editor });
  await flush();
};

beforeEach(async () => {
  stopVoiceWriting();
  vi.clearAllMocks();
  resetVoiceWritingState();
  editor = { document: [] };
  api.startVoiceInput.mockResolvedValue(undefined);
  api.cancelVoiceInput.mockResolvedValue(undefined);
  api.stopVoiceInput.mockResolvedValue({ text: "塩は5グラム。", seconds: 3 });
  ops.writeAtCursor.mockReturnValue({ blockId: "b1", replacedEmpty: false });
  ops.moveToStep.mockReturnValue(true);
  ops.undoWrite.mockReturnValue(true);
});

describe("声で書く controller", () => {
  it("話す → 書く → 次を始める", async () => {
    await begin();
    expect(getVoiceWritingState()).toMatchObject({ phase: "listening", noteId: "n1", error: null });
    await speakAndSilence();
    expect(api.stopVoiceInput).toHaveBeenCalledTimes(1);
    expect(api.stopVoiceInput.mock.calls[0][0].vocabulary).toMatch(/^計量 こねる /);
    expect(ops.writeAtCursor).toHaveBeenCalledWith(editor, "塩は5グラム", expect.objectContaining({ now: expect.any(Date) }));
    expect(api.startVoiceInput).toHaveBeenCalledTimes(2);
    expect(getVoiceWritingState().phase).toBe("listening");
  });

  it("二重に start しても 1 回だけ", async () => {
    await begin();
    await begin();
    expect(api.startVoiceInput).toHaveBeenCalledTimes(1);
  });

  it("最初から 8 秒静かなら、文字にせず黙って再開する", async () => {
    await begin();
    emit("level", { level: 0, seconds: 0.2 });
    emit("level", { level: 0, seconds: 8.3 });
    await flush();
    expect(api.cancelVoiceInput).toHaveBeenCalledTimes(1);
    expect(api.stopVoiceInput).not.toHaveBeenCalled();
    expect(api.startVoiceInput).toHaveBeenCalledTimes(2);
    expect(getVoiceWritingState()).toMatchObject({ phase: "listening", error: null });
  });

  it("30 秒の上限でも文字にする", async () => {
    await begin();
    emit("limit", { seconds: 30 });
    await flush();
    expect(api.stopVoiceInput).toHaveBeenCalledTimes(1);
  });

  it("合図: next・undo・end", async () => {
    await begin();
    api.stopVoiceInput.mockResolvedValueOnce({ text: "室温は26度", seconds: 2 });
    await speakAndSilence();
    api.stopVoiceInput.mockResolvedValueOnce({ text: "次へ。", seconds: 1 });
    await speakAndSilence();
    expect(ops.moveToStep).toHaveBeenCalledWith(editor, "next");
    api.stopVoiceInput.mockResolvedValueOnce({ text: "取り消し", seconds: 1 });
    await speakAndSilence();
    expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
    // 山が空なら何もしない
    api.stopVoiceInput.mockResolvedValueOnce({ text: "取り消し", seconds: 1 });
    await speakAndSilence();
    expect(ops.undoWrite).toHaveBeenCalledTimes(1);
    api.stopVoiceInput.mockResolvedValueOnce({ text: "終わり", seconds: 1 });
    await speakAndSilence();
    expect(getVoiceWritingState()).toMatchObject({ phase: "idle", startedAt: null, error: null });
  });

  it("文字にしている途中の stop では書かない", async () => {
    await begin();
    let resolve!: (v: unknown) => void;
    api.stopVoiceInput.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    await speakAndSilence();
    expect(getVoiceWritingState().phase).toBe("transcribing");
    stopVoiceWriting();
    resolve({ text: "遅れて届いた", seconds: 1 });
    await flush();
    expect(ops.writeAtCursor).not.toHaveBeenCalled();
    expect(api.startVoiceInput).toHaveBeenCalledTimes(1);
    expect(getVoiceWritingState().phase).toBe("idle");
  });

  it("録音中の stop は捨てる", async () => {
    await begin();
    stopVoiceWriting();
    expect(api.cancelVoiceInput).toHaveBeenCalledTimes(1);
    expect(getVoiceWritingState().phase).toBe("idle");
  });

  it("busy・no-device・model-missing・失敗で終わる", async () => {
    api.startVoiceInput.mockRejectedValueOnce(new Error("busy"));
    await begin();
    expect(getVoiceWritingState()).toMatchObject({ phase: "idle", error: "busy" });

    api.startVoiceInput.mockRejectedValueOnce("no-input-device");
    await begin();
    expect(getVoiceWritingState().error).toBe("no-device");

    await begin();
    api.stopVoiceInput.mockRejectedValueOnce(new Error("model-missing"));
    await speakAndSilence();
    expect(getVoiceWritingState()).toMatchObject({ phase: "idle", level: 0, error: "model-missing" });

    await begin();
    api.stopVoiceInput.mockRejectedValueOnce(new Error("boom"));
    await speakAndSilence();
    expect(getVoiceWritingState().error).toBe("failed");
  });

  it("ノートが閉じたら録っていた分を捨てて終わる", async () => {
    await begin();
    editor = null;
    await speakAndSilence();
    expect(api.stopVoiceInput).not.toHaveBeenCalled();
    expect(api.cancelVoiceInput).toHaveBeenCalled();
    expect(ops.writeAtCursor).not.toHaveBeenCalled();
    expect(getVoiceWritingState()).toMatchObject({ phase: "idle", error: null });
  });
});

describe("buildWritingHint", () => {
  it("題を先頭に、全体を 160 字以内にする", () => {
    const terms = Array.from({ length: 40 }, (_, i) => `Term${i}Abc`);
    const h = buildWritingHint(["計量", "こねる"], terms, "XRD");
    expect(h.startsWith("計量 こねる ")).toBe(true);
    expect(h.endsWith(" XRD")).toBe(true);
    expect(h.length).toBeLessThanOrEqual(160);
  });
});
