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
const ready = vi.hoisted(() => ({
  isVoiceModelKnownReady: vi.fn(),
  isVoiceModelReady: vi.fn(),
  forgetVoiceModelReady: vi.fn(),
}));
vi.mock("../voice-input/model-ready", () => ready);
vi.mock("../settings/store", () => ({
  loadSettings: () => ({ meetingLanguage: "ja", meetingModelSize: "small", meetingVocabulary: "XRD" }),
}));
const ops = vi.hoisted(() => ({
  writeAtCursor: vi.fn(),
  moveToStep: vi.fn(),
  moveToEnd: vi.fn(),
  undoWrite: vi.fn(),
  replaceWrittenText: vi.fn(),
  applyTurnEdit: vi.fn(),
  undoTurnEdit: vi.fn(),
  setVoicePending: vi.fn(),
  currentBlockText: vi.fn(),
  orderBlockIds: vi.fn(),
  areAdjacentSiblings: vi.fn(),
}));
vi.mock("./editor-ops", () => ops);
const mark = vi.hoisted(() => ({ addAskMark: vi.fn(), removeAskMark: vi.fn(), restoreAskMark: vi.fn() }));
vi.mock("./ask-mark", () => mark);
const turn = vi.hoisted(() => ({ requestVoiceTurn: vi.fn() }));
vi.mock("./turn-service", () => turn);
// 文書は { id } の平らな配列で足りる
vi.mock("../voice-routing/apply-records", () => ({
  findBlockById: (doc: any[], id: string) => (doc ?? []).find((b) => b.id === id),
}));
vi.mock("../../blocks/step/view", () => ({
  collectAllSteps: () => [
    { blockId: "s1", title: "計量" },
    { blockId: "s2", title: "こねる" },
  ],
}));

const { __setTrustFileForTest } = await import("../source-trust/trust-store");
const { emptyTrustFile } = await import("../source-trust/trust-file-format");
const { setAiGateIndexes } = await import("../source-trust/ai-gate");
const { startVoiceWriting, stopVoiceWriting, buildWritingHint, isHintEcho, VOICE_PROPOSAL_REPLY_MS } = await import("./controller");
const { getVoiceWritingState, resetVoiceWritingState } = await import("./store");
const { takeVoiceInputs, resetVoiceInputLog } = await import("./voice-input-log");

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
  setAiGateIndexes({ notes: [], media: [], memos: [] });
  __setTrustFileForTest(emptyTrustFile());
  editor = { document: [] };
  ready.isVoiceModelKnownReady.mockReturnValue(true);
  api.startVoiceInput.mockResolvedValue(undefined);
  api.cancelVoiceInput.mockResolvedValue(undefined);
  api.stopVoiceInput.mockResolvedValue({ text: "塩は5グラム。", seconds: 3 });
  ops.writeAtCursor.mockReturnValue({ blockId: "b1", replacedEmpty: false });
  ops.moveToStep.mockReturnValue(true);
  ops.undoWrite.mockReturnValue(true);
  ops.replaceWrittenText.mockReturnValue(true);
  ops.applyTurnEdit.mockReturnValue({ kind: "heading", id: "h1" });
  ops.undoTurnEdit.mockReturnValue(true);
  turn.requestVoiceTurn.mockReset();
  mark.addAskMark.mockReset().mockReturnValue(null);
  mark.restoreAskMark.mockReset().mockReturnValue(null);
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

  it("最初から 8 秒静かなら、文字にせず再開し、声が届いていないと知らせる", async () => {
    await begin();
    emit("level", { level: 0, seconds: 0.2 });
    emit("level", { level: 0, seconds: 8.3 });
    await flush();
    expect(api.cancelVoiceInput).toHaveBeenCalledTimes(1);
    expect(api.stopVoiceInput).not.toHaveBeenCalled();
    expect(api.startVoiceInput).toHaveBeenCalledTimes(2);
    expect(getVoiceWritingState()).toMatchObject({ phase: "listening", error: null, unheard: true });
    // 声を拾ったら、知らせを消す
    emit("level", { level: 0.1, seconds: 0.2 });
    expect(getVoiceWritingState().unheard).toBe(false);
  });

  it("マイクから音がまったく届かないときも、届いていないと知らせる", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("document", { visibilityState: "visible" });
    try {
      await startVoiceWriting({ noteId: "n1", getEditor: () => editor });
      vi.advanceTimersByTime(2900);
      expect(getVoiceWritingState().unheard).toBe(false);
      vi.advanceTimersByTime(200);
      expect(getVoiceWritingState().unheard).toBe(true);
      stopVoiceWriting();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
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
  it("番号だけの題（「ステップ 2」「Step 3」）はヒントに入れない", () => {
    expect(buildWritingHint(["ステップ 1", "Step 2", "焼成", "３"], [], "")).toBe("焼成");
    expect(buildWritingHint(["ステップ 1", "ステップ 2"], [], "XRD")).toBe("XRD");
  });

  it("題を先頭に、全体を 160 字以内にする", () => {
    const terms = Array.from({ length: 40 }, (_, i) => `Term${i}Abc`);
    const h = buildWritingHint(["計量", "こねる"], terms, "XRD");
    expect(h.startsWith("計量 こねる ")).toBe(true);
    expect(h.endsWith(" XRD")).toBe(true);
    expect(h.length).toBeLessThanOrEqual(160);
  });
});

describe("isHintEcho（聞き取りがヒントを繰り返しただけの文）", () => {
  const titles = ["ステップ 1", "ステップ 2", "ステップ 3"];
  it.each(["ステップ 2 ステップ 2 ステップ 2", "ステップ 3 ステップ 4 ステップ 4".replace(/4/g, "3"), "ステップ2ステップ3。"])("「%s」は繰り返し", (t) =>
    expect(isHintEcho(t, titles)).toBe(true),
  );
  it.each(["ステップ 2", "ステップ 2 それでお願いします", "ステップ 2、温度は300度", ""])("「%s」は繰り返しではない", (t) =>
    expect(isHintEcho(t, titles)).toBe(false),
  );
  it("題が無ければ当てない", () => expect(isHintEcho("焼成 焼成", [])).toBe(false));
});

// ── 段 2: AI で整える ──

describe("声で書く controller（AI で整える）", () => {
  let n = 0;
  /** 段落 id → 今の文（手で直したことにしたいときは書き換える） */
  let texts: Record<string, string> = {};
  /** 発話ごとに別の段落 id を返す */
  const distinctBlocks = () => {
    n = 0;
    texts = {};
    ops.writeAtCursor.mockImplementation((_e: unknown, text: string) => {
      const blockId = `b${++n}`;
      texts[blockId] = text;
      return { blockId, replacedEmpty: false };
    });
    ops.currentBlockText.mockImplementation((_e: unknown, id: string) => texts[id] ?? null);
    ops.orderBlockIds.mockImplementation((_e: unknown, ids: string[]) => ids);
    ops.areAdjacentSiblings.mockReturnValue(true);
  };
  const beginAi = async (useAi = true) => {
    await startVoiceWriting({ noteId: "n1", getEditor: () => editor, useAi });
    await flush();
  };
  const utter = async (text: string) => {
    api.stopVoiceInput.mockResolvedValueOnce({ text, seconds: 2 });
    await speakAndSilence();
  };
  /** 手で返事を出せる呼び出し */
  const deferred = () => {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const p = new Promise((res, rej) => ((resolve = res), (reject = rej)));
    return { p, resolve, reject };
  };
  const blocks = (...ids: string[]) => (editor.document = ids.map((id) => ({ id })));

  beforeEach(() => {
    distinctBlocks();
    blocks("b1", "b2", "b3");
  });

  it("text: すぐ書いてから、返ってきた文に置き換える（印は付けて外す）", async () => {
    turn.requestVoiceTurn.mockResolvedValue({ type: "text", text: "塩は五グラムです" });
    await beginAi();
    await utter("塩は五グラム。");
    expect(ops.writeAtCursor).toHaveBeenCalledWith(editor, "塩は五グラム", expect.anything());
    expect(ops.setVoicePending).toHaveBeenCalledWith(editor, "b1", true);
    const arg = turn.requestVoiceTurn.mock.calls[0][0];
    expect(arg).toMatchObject({ utterance: "塩は五グラム", recent: [], steps: ["計量", "こねる"], language: expect.any(String) });
    expect(arg.vocabulary).toMatch(/^計量 こねる /);
    await flush();
    expect(ops.replaceWrittenText).toHaveBeenCalledWith(editor, "b1", "塩は五グラム", "塩は五グラムです");
    expect(ops.setVoicePending).toHaveBeenLastCalledWith(editor, "b1", false);
  });

  it("recent には今の段落を含めず、前に書いた段落が入る", async () => {
    turn.requestVoiceTurn.mockResolvedValue({ type: "text", text: "一つ目" });
    await beginAi();
    await utter("一つ目");
    await utter("二つ目");
    expect(turn.requestVoiceTurn.mock.calls[1][0].recent).toEqual([{ id: "b1", text: "一つ目" }]);
  });

  it("文が同じなら置き換えない・手で直されて置き換えられなければそのまま", async () => {
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "そのまま" });
    await beginAi();
    await utter("そのまま");
    await flush();
    expect(ops.replaceWrittenText).not.toHaveBeenCalled();
    ops.replaceWrittenText.mockReturnValueOnce(false);
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "直した文" });
    await utter("別の文");
    await flush();
    expect(ops.replaceWrittenText).toHaveBeenCalledTimes(1);
    expect(ops.undoWrite).not.toHaveBeenCalled();
  });

  it("edit: 書いた段落を消してから組み直し、取り消しは組み直しを戻して話した文を書き取りとして戻す", async () => {
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "A" });
    await beginAi();
    await utter("A");
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "bullets", targets: ["b1"] });
    await utter("箇条書きにして");
    await flush();
    expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b2", replacedEmpty: false });
    expect(ops.applyTurnEdit).toHaveBeenCalledWith(
      editor,
      { type: "edit", action: "bullets", targets: ["b1"] },
      expect.objectContaining({ now: expect.any(Date) }),
    );
    expect(ops.undoWrite.mock.invocationCallOrder[0]).toBeLessThan(ops.applyTurnEdit.mock.invocationCallOrder[0]);
    // 取り消し: 最後は組み直し。頼みごととして消した文は書き取りとして戻る（AI の見分け違いで言葉を失わない）
    ops.writeAtCursor.mockReturnValueOnce({ blockId: "b9", replacedEmpty: false });
    await utter("取り消し");
    expect(ops.undoTurnEdit).toHaveBeenCalledWith(editor, { kind: "heading", id: "h1" });
    expect(ops.writeAtCursor).toHaveBeenLastCalledWith(editor, "箇条書きにして", expect.objectContaining({ now: expect.any(Date) }));
    // もう一度: 戻した文 b9
    await utter("取り消し");
    expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b9", replacedEmpty: false });
    // さらに: 最初に書いた段落 b1
    await utter("取り消し");
    expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b1", replacedEmpty: false });
  });

  it("text: 数字が変わった文は採らない", async () => {
    turn.requestVoiceTurn.mockResolvedValue({ type: "text", text: "塩は 6 グラム" });
    await beginAi();
    await utter("塩は 5 グラム");
    await flush();
    expect(ops.replaceWrittenText).not.toHaveBeenCalled();
  });

  it("edit: 手で直した段落・発話自身の段落があるときは組み直さない", async () => {
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "A" });
    await beginAi();
    await utter("A");
    texts.b1 = "A を手で直した";
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "bullets", targets: ["b1"] });
    await utter("箇条書きにして");
    await flush();
    expect(ops.applyTurnEdit).not.toHaveBeenCalled();
    expect(ops.undoWrite).not.toHaveBeenCalled();
    // 発話自身の段落
    texts.b1 = "A";
    turn.requestVoiceTurn.mockImplementationOnce(async () => {
      texts.b3 = "手で触った";
      return { type: "edit", action: "bullets", targets: ["b1"] };
    });
    await utter("もう一度箇条書きに");
    await flush();
    expect(ops.applyTurnEdit).not.toHaveBeenCalled();
    expect(ops.undoWrite).not.toHaveBeenCalled();
  });

  it("edit: targets は文書の順に並べ直す。表は隣り合わない・元の文に無い値なら組み直さない", async () => {
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "強力粉 250 g" });
    await beginAi();
    await utter("強力粉 250 g");
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "塩 5 g" });
    await utter("塩 5 g");
    ops.orderBlockIds.mockImplementation((_e: unknown, ids: string[]) => [...ids].sort());
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "bullets", targets: ["b2", "b1"] });
    await utter("箇条書きにして");
    await flush();
    expect(ops.applyTurnEdit.mock.calls[0][1].targets).toEqual(["b1", "b2"]);
    // 表: 隣り合わない
    ops.applyTurnEdit.mockClear();
    ops.areAdjacentSiblings.mockReturnValue(false);
    const rows = [["材料", "分量"], ["強力粉", "250 g"]];
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "table", targets: ["b1"], rows });
    await utter("表にして");
    await flush();
    expect(ops.applyTurnEdit).not.toHaveBeenCalled();
    // 表: 元の文に無い値
    ops.areAdjacentSiblings.mockReturnValue(true);
    turn.requestVoiceTurn.mockResolvedValueOnce({
      type: "edit",
      action: "table",
      targets: ["b1"],
      rows: [["材料", "分量"], ["強力粉", "300 g"]],
    });
    await utter("表にして");
    await flush();
    expect(ops.applyTurnEdit).not.toHaveBeenCalled();
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "table", targets: ["b1"], rows });
    await utter("表にして");
    await flush();
    expect(ops.applyTurnEdit).toHaveBeenCalledTimes(1);
  });

  it("edit: 取り消し項目は write 項目があった位置に入る（後に話した文が先に消える）", async () => {
    const d = deferred();
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "A" });
    await beginAi();
    await utter("A"); // b1
    turn.requestVoiceTurn.mockReturnValueOnce(d.p);
    await utter("箇条書きにして"); // b2（結果待ち）
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "B" });
    await utter("B"); // b3
    d.resolve({ type: "edit", action: "bullets", targets: ["b1"] });
    await flush();
    expect(ops.applyTurnEdit).toHaveBeenCalledTimes(1);
    ops.undoWrite.mockClear();
    await utter("取り消し");
    expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b3", replacedEmpty: false });
    expect(ops.undoTurnEdit).not.toHaveBeenCalled();
    await utter("取り消し");
    expect(ops.undoTurnEdit).toHaveBeenCalledTimes(1);
  });

  it("edit: 今回書いていない段落は対象にしない（線）", async () => {
    await beginAi();
    await utter("A");
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "bullets", targets: ["old"] });
    await utter("箇条書きにして");
    await flush();
    expect(ops.applyTurnEdit).not.toHaveBeenCalled();
    expect(ops.undoWrite).not.toHaveBeenCalled();
  });

  it("existing: 話した文は消さずに残し、知らせる（取り消しで消せる）", async () => {
    turn.requestVoiceTurn.mockResolvedValue({ type: "existing" });
    await beginAi();
    await utter("さっきの記録を直して");
    await flush();
    expect(ops.undoWrite).not.toHaveBeenCalled();
    expect(getVoiceWritingState().notice).toBe("existing");
    await utter("取り消し");
    expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
  });

  describe("AI が見分けた頼みごと（チャットへ渡す）", () => {
    const beginAiAsk = async (ask: (t: string) => Promise<any>) => {
      await startVoiceWriting({ noteId: "n1", getEditor: () => editor, useAi: true, ask });
      await flush();
    };
    const notice = () => getVoiceWritingState().notice;

    it.each(["existing", "ask"] as const)("%s: 書いた段落を消して、話した文のままチャットへ渡す", async (type) => {
      turn.requestVoiceTurn.mockResolvedValue({ type });
      const ask = vi.fn().mockReturnValue(new Promise(() => {}));
      await beginAiAsk(ask);
      await utter("ステップ2の温度を210度に直して");
      await flush();
      expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
      expect(ask).toHaveBeenCalledTimes(1);
      // 呼びかけなしで渡したことを伝える（渡す側が、つないだ道具を付けないため）
      expect(ask).toHaveBeenCalledWith("ステップ2の温度を210度に直して", { judged: true });
      expect(notice()).toBe("askingJudged");
    });

    it("元の場所に目印を置いてから段落を消し、「取り消し」で目印の場所へ戻す", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "ask" });
      mark.addAskMark.mockReturnValue("m1");
      mark.restoreAskMark.mockReturnValue({ blockId: "b3", replacedEmpty: false });
      await beginAiAsk(vi.fn().mockResolvedValue({ proposal: null }));
      await utter("これでいいのかな");
      await flush();
      expect(mark.addAskMark).toHaveBeenCalledWith(editor, "b1", expect.objectContaining({ text: "これでいいのかな" }));
      expect(mark.addAskMark.mock.invocationCallOrder[0]).toBeLessThan(ops.undoWrite.mock.invocationCallOrder[0]);
      ops.writeAtCursor.mockClear();
      await utter("取り消し");
      expect(mark.restoreAskMark).toHaveBeenCalledWith(editor, "m1");
      expect(ops.writeAtCursor).not.toHaveBeenCalled();
      expect(notice()).toBe("askRestored");
      await utter("取り消し");
      expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b3", replacedEmpty: false });
    });

    it("目印のボタンで戻したあと、チャットが受け取れなくても二重に書かない。「取り消し」は戻した文を消す", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "ask" });
      mark.addAskMark.mockReturnValue("m1");
      const d = deferred();
      await beginAiAsk(vi.fn().mockReturnValue(d.p));
      await utter("これでいいのかな");
      await flush();
      ops.writeAtCursor.mockClear();
      mark.addAskMark.mock.calls[0][2].onRestore({ blockId: "b3", replacedEmpty: false });
      d.resolve({ proposal: null, sent: false });
      await flush();
      expect(ops.writeAtCursor).not.toHaveBeenCalled();
      await utter("取り消し");
      expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b3", replacedEmpty: false });
    });

    it("画面を消していた間の長い話は、AI にも合図の見分けにも渡さず文として書く", async () => {
      const ask = vi.fn();
      await beginAiAsk(ask);
      api.stopVoiceInput.mockResolvedValueOnce({ text: "AI に、表にして", seconds: 95 });
      await speakAndSilence();
      await flush();
      expect(ops.writeAtCursor).toHaveBeenCalledWith(editor, "AI に、表にして", expect.anything());
      expect(ask).not.toHaveBeenCalled();
      expect(turn.requestVoiceTurn).not.toHaveBeenCalled();
    });

    it("「取り消し」で話した文をノートに書き戻す（askRestored）。もう一度で消える", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "ask" });
      await beginAiAsk(vi.fn().mockResolvedValue({ proposal: null }));
      await utter("これでいいのかな");
      await flush();
      await utter("取り消し");
      expect(ops.writeAtCursor).toHaveBeenLastCalledWith(editor, "これでいいのかな", expect.anything());
      expect(notice()).toBe("askRestored");
      await utter("取り消し");
      expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b2", replacedEmpty: false });
    });

    it("あとに話した文があっても、山の位置は発話の順（取り消しはあとの文から）", async () => {
      const d = deferred();
      turn.requestVoiceTurn.mockReturnValueOnce(d.p).mockResolvedValue({ type: "text", text: "塩は5グラム" });
      const ask = vi.fn().mockResolvedValue({ proposal: null });
      await beginAiAsk(ask);
      await utter("次は何をすればいい");
      await utter("塩は5グラム");
      d.resolve({ type: "ask" });
      await flush();
      expect(ask).toHaveBeenCalledWith("次は何をすればいい", { judged: true });
      await utter("取り消し");
      expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b2", replacedEmpty: false });
      expect(notice()).not.toBe("askRestored");
      await utter("取り消し");
      expect(notice()).toBe("askRestored");
    });

    it("前の答えを待っているあいだは渡さず、文のまま残す（askBusy）", async () => {
      turn.requestVoiceTurn.mockResolvedValue({ type: "ask" });
      const ask = vi.fn().mockReturnValue(new Promise(() => {}));
      await beginAiAsk(ask);
      await utter("次は何をすればいい");
      await flush();
      await utter("この温度で合ってる？");
      await flush();
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ops.undoWrite).toHaveBeenCalledTimes(1);
      expect(notice()).toBe("askBusy");
    });

    it("段落を手で触っていたら渡さない", async () => {
      turn.requestVoiceTurn.mockResolvedValue({ type: "ask" });
      const ask = vi.fn();
      const d = deferred();
      turn.requestVoiceTurn.mockReturnValueOnce(d.p);
      await beginAiAsk(ask);
      await utter("次は何をすればいい");
      texts.b1 = "次は何をすればいいか検討";
      d.resolve({ type: "ask" });
      await flush();
      expect(ask).not.toHaveBeenCalled();
      expect(ops.undoWrite).not.toHaveBeenCalled();
    });

    it("チャットが受け取れなかった（sent: false）ら、話した文を書き戻す（askKept）", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "ask" });
      await beginAiAsk(vi.fn().mockResolvedValue({ proposal: null, sent: false }));
      await utter("次は何をすればいい");
      await flush();
      expect(ops.writeAtCursor).toHaveBeenLastCalledWith(editor, "次は何をすればいい", expect.anything());
      expect(notice()).toBe("askKept");
    });

    it("「全部取り消して」では書き戻さず、あとの文も前の文も消える", async () => {
      turn.requestVoiceTurn
        .mockResolvedValueOnce({ type: "text", text: "塩は5グラム" })
        .mockResolvedValueOnce({ type: "ask" });
      await beginAiAsk(vi.fn().mockResolvedValue({ proposal: null }));
      await utter("塩は5グラム");
      await utter("次は何をすればいい");
      await flush();
      const before = ops.writeAtCursor.mock.calls.length;
      await utter("全部取り消して");
      await flush();
      expect(ops.writeAtCursor.mock.calls.length).toBe(before);
      expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
      expect(notice()).toBe("askNotUndone");
    });

    it("返事待ちの提案は、見分け違いを「取り消し」たら戻る（「入れて」が効く）", async () => {
      const p = { apply: vi.fn().mockResolvedValue(true), decline: vi.fn(), undo: vi.fn().mockResolvedValue(true) };
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "ask" }).mockResolvedValue({ type: "text", text: "入れて" });
      const ask = vi.fn().mockResolvedValueOnce({ proposal: p }).mockResolvedValue({ proposal: null });
      await beginAiAsk(ask);
      await utter("AI に、直して");
      await flush();
      expect(notice()).toBe("proposal");
      await utter("これでいいのかな");
      await flush();
      await utter("入れて");
      await flush();
      expect(p.apply).not.toHaveBeenCalled();
      await utter("取り消し");
      await utter("取り消し");
      await flush();
      await utter("入れて");
      await flush();
      expect(p.apply).toHaveBeenCalledTimes(1);
    });

    it("返事待ちの提案は、チャットが受け取れなかったら戻る", async () => {
      const p = { apply: vi.fn().mockResolvedValue(true), decline: vi.fn(), undo: vi.fn().mockResolvedValue(true) };
      turn.requestVoiceTurn.mockResolvedValue({ type: "ask" });
      const ask = vi.fn().mockResolvedValueOnce({ proposal: p }).mockResolvedValue({ proposal: null, sent: false });
      await beginAiAsk(ask);
      await utter("AI に、直して");
      await flush();
      await utter("これでいいのかな");
      await flush();
      expect(notice()).toBe("askKept");
      await utter("入れて");
      await flush();
      expect(p.apply).toHaveBeenCalledTimes(1);
    });

    it("終えたあとに届いた ask は渡さない", async () => {
      const d = deferred();
      turn.requestVoiceTurn.mockReturnValueOnce(d.p);
      const ask = vi.fn();
      await beginAiAsk(ask);
      await utter("次は何をすればいい");
      await utter("終わり");
      d.resolve({ type: "ask" });
      await flush();
      expect(ask).not.toHaveBeenCalled();
      expect(ops.undoWrite).not.toHaveBeenCalled();
    });

    it("返事を待つ提案が無いときの「反映してください」は、文として残し、AI にもチャットにも渡さない", async () => {
      turn.requestVoiceTurn.mockResolvedValue({ type: "existing" });
      const ask = vi.fn();
      await beginAiAsk(ask);
      await utter("「反映してください」");
      await flush();
      expect(ops.writeAtCursor).toHaveBeenCalledTimes(1);
      expect(turn.requestVoiceTurn).not.toHaveBeenCalled();
      expect(ask).not.toHaveBeenCalled();
      expect(notice()).toBe("replyNoProposal");
    });

    it("渡し先が無ければ ask は文のまま（知らせも出さない）", async () => {
      turn.requestVoiceTurn.mockResolvedValue({ type: "ask" });
      await beginAi();
      await utter("次は何をすればいい");
      await flush();
      expect(ops.undoWrite).not.toHaveBeenCalled();
      expect(notice()).toBeNull();
    });
  });

  it("失敗は何もしない。設定の問題の code ならこの回は AI を呼ばない", async () => {
    turn.requestVoiceTurn.mockRejectedValueOnce(new Error("timeout"));
    await beginAi();
    await utter("一つ目");
    await flush();
    expect(ops.undoWrite).not.toHaveBeenCalled();
    expect(ops.replaceWrittenText).not.toHaveBeenCalled();
    expect(ops.setVoicePending).toHaveBeenLastCalledWith(editor, "b1", false);
    // 一時的な失敗（出力切れ）では止めない
    turn.requestVoiceTurn.mockRejectedValueOnce(Object.assign(new Error("cut"), { code: "AI_OUTPUT_TRUNCATED" }));
    await utter("一・五つ目");
    await flush();
    turn.requestVoiceTurn.mockRejectedValueOnce(Object.assign(new Error("no model"), { code: "NO_MODEL_REGISTERED" }));
    await utter("二つ目");
    await flush();
    await utter("三つ目");
    await flush();
    expect(turn.requestVoiceTurn).toHaveBeenCalledTimes(3);
    expect(ops.writeAtCursor).toHaveBeenCalledTimes(4);
  });

  it("結果は発話の順に反映する（後の結果が先に来ても待つ）", async () => {
    const d1 = deferred();
    const d2 = deferred();
    turn.requestVoiceTurn.mockReturnValueOnce(d1.p).mockReturnValueOnce(d2.p);
    await beginAi();
    await utter("一つ目");
    await utter("二つ目");
    d2.resolve({ type: "text", text: "二つ目 直し" });
    await flush();
    expect(ops.replaceWrittenText).not.toHaveBeenCalled();
    d1.resolve({ type: "text", text: "一つ目 直し" });
    await flush();
    expect(ops.replaceWrittenText.mock.calls.map((c) => c[1])).toEqual(["b1", "b2"]);
  });

  it("結果待ちの段落を取り消したら、その結果は捨てる", async () => {
    const d1 = deferred();
    turn.requestVoiceTurn.mockReturnValueOnce(d1.p);
    await beginAi();
    await utter("一つ目");
    await utter("取り消し");
    expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
    d1.resolve({ type: "text", text: "遅れた直し" });
    await flush();
    expect(ops.replaceWrittenText).not.toHaveBeenCalled();
    expect(ops.setVoicePending).toHaveBeenLastCalledWith(editor, "b1", false);
  });

  it("終えたあとも、エディタがあれば 20 秒以内の結果は反映する。過ぎたら捨てる", async () => {
    const d1 = deferred();
    const d2 = deferred();
    turn.requestVoiceTurn.mockReturnValueOnce(d1.p).mockReturnValueOnce(d2.p);
    await beginAi();
    await utter("一つ目");
    await utter("二つ目");
    stopVoiceWriting();
    d1.resolve({ type: "text", text: "一つ目 直し" });
    await flush();
    expect(ops.replaceWrittenText).toHaveBeenCalledTimes(1);
    const real = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(real + 21_000);
    d2.resolve({ type: "text", text: "二つ目 直し" });
    await flush();
    spy.mockRestore();
    expect(ops.replaceWrittenText).toHaveBeenCalledTimes(1);
    expect(ops.setVoicePending).toHaveBeenLastCalledWith(editor, "b2", false);
  });

  it("AI を使わない設定では呼ばない（合図も呼ばない）", async () => {
    await beginAi(false);
    await utter("塩は五グラム");
    await utter("次へ");
    await flush();
    expect(turn.requestVoiceTurn).not.toHaveBeenCalled();
    expect(ops.setVoicePending).not.toHaveBeenCalled();
    expect(ops.writeAtCursor).toHaveBeenCalledTimes(1);
  });

  it("AI を使う設定でも合図は AI を通さない", async () => {
    await beginAi();
    await utter("次へ");
    await flush();
    expect(turn.requestVoiceTurn).not.toHaveBeenCalled();
  });

  describe("cue（AI が見分けた合図）", () => {
    it("段落を消してから合図を行う（next・goto・bottom）", async () => {
      await beginAi();
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "next" });
      await utter("次のステップに進んで");
      await flush();
      expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
      expect(ops.moveToStep).toHaveBeenCalledWith(editor, "next");
      expect(ops.undoWrite.mock.invocationCallOrder[0]).toBeLessThan(ops.moveToStep.mock.invocationCallOrder[0]);
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "goto", step: 2 });
      await utter("こねるのステップに移って");
      await flush();
      expect(ops.moveToStep).toHaveBeenLastCalledWith(editor, 2);
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "bottom" });
      await utter("ノートの最後に行って");
      await flush();
      expect(ops.moveToEnd).toHaveBeenCalledWith(editor);
    });

    it("手で触った段落では何もしない", async () => {
      await beginAi();
      const d = deferred();
      turn.requestVoiceTurn.mockReturnValueOnce(d.p);
      await utter("次行って");
      texts.b1 = "次行って（手で直した）";
      d.resolve({ type: "cue", cue: "next" });
      await flush();
      expect(ops.undoWrite).not.toHaveBeenCalled();
      expect(ops.moveToStep).not.toHaveBeenCalled();
    });

    it("undo は、その発話の段落を消したあと山の一番上（直前に書いた文）を戻す", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "室温は26度" });
      await beginAi();
      await utter("室温は26度");
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "undo" });
      await utter("今のは消して");
      await flush();
      expect(ops.undoWrite.mock.calls.map((c) => c[1].blockId)).toEqual(["b2", "b1"]);
    });

    it("undoAll は全部戻す。end は終える", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "A" });
      await beginAi();
      await utter("A");
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "B" });
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "undoAll" });
      await utter("B");
      await utter("全部消して");
      await flush();
      expect(ops.undoWrite.mock.calls.map((c) => c[1].blockId).sort()).toEqual(["b1", "b2", "b3"]);
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "end" });
      await utter("もう終わりでいいです");
      await flush();
      expect(getVoiceWritingState().phase).toBe("idle");
    });

    it("AI を使わない設定では呼ばない", async () => {
      await beginAi(false);
      await utter("次のステップに進んで");
      await flush();
      expect(turn.requestVoiceTurn).not.toHaveBeenCalled();
      expect(ops.moveToStep).not.toHaveBeenCalled();
    });
  });

  // ── 声の記録（編集履歴の素。本文には時刻を付けない） ──
  it("cue goto に text があれば、書いた文を消して移り、その先に text を書く。取り消しで消える", async () => {
    turn.requestVoiceTurn.mockResolvedValueOnce({ type: "cue", cue: "goto", step: 2, text: "180度で20分" });
    ops.moveToStep.mockReturnValue(true);
    await beginAi();
    await utter("二つ目に180度で20分って入れといて");
    await flush();
    expect(ops.undoWrite).toHaveBeenCalledWith(editor, { blockId: "b1", replacedEmpty: false });
    expect(ops.moveToStep).toHaveBeenCalledWith(editor, 2);
    expect(ops.writeAtCursor).toHaveBeenLastCalledWith(editor, "180度で20分", expect.anything());
    await utter("取り消し");
    expect(ops.undoWrite).toHaveBeenLastCalledWith(editor, { blockId: "b2", replacedEmpty: false });
  });

  describe("声の記録", () => {
    /** 溜まっている記録を、文書にある段落として取り出す */
    const take = (...ids: string[]) => takeVoiceInputs("n1", new Set(ids));
    beforeEach(() => resetVoiceInputLog());

    it("書いたら live で記録する（話した時刻つき）", async () => {
      await beginAi(false);
      await utter("塩は5グラム");
      const recs = take("b1");
      expect(recs).toHaveLength(1);
      expect(recs[0]).toMatchObject({ blockId: "b1", via: "live" });
      expect(Number.isNaN(Date.parse(recs[0].spokenAt ?? ""))).toBe(false);
      expect(recs[0].tidiedByAi).toBeUndefined();
    });

    it("AI で文を置き換えたら tidiedByAi が付く", async () => {
      turn.requestVoiceTurn.mockResolvedValue({ type: "text", text: "塩は五グラムです" });
      await beginAi();
      await utter("塩は五グラム。");
      await flush();
      expect(take("b1")[0].tidiedByAi).toBe(true);
    });

    it("取り消しで消えた段落の記録は消える", async () => {
      await beginAi(false);
      await utter("A");
      await utter("B");
      await utter("取り消し");
      expect(take("b1", "b2").map((r) => r.blockId)).toEqual(["b1"]);
    });

    it("箇条書きに組み直したら、対象の段落に tidiedByAi が付き、頼みごとの発話の段落は記録しない", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "A" });
      await beginAi();
      await utter("A");
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "edit", action: "bullets", targets: ["b1"] });
      ops.applyTurnEdit.mockReturnValueOnce({ kind: "retype", items: [{ id: "b1", type: "paragraph" }] });
      await utter("箇条書きにして");
      await flush();
      const recs = take("b1", "b2");
      expect(recs.map((r) => r.blockId)).toEqual(["b1"]);
      expect(recs[0].tidiedByAi).toBe(true);
    });

    it("表に置き換えたら、新しい表の id で記録し直し、消えた段落の分は消す。取り消しで戻る", async () => {
      turn.requestVoiceTurn.mockResolvedValueOnce({ type: "text", text: "強力粉 250 g" });
      await beginAi();
      await utter("強力粉 250 g");
      const before = take("b1");
      // take は消すので、溜め直して表の場面を作る
      const { logVoiceInput } = await import("./voice-input-log");
      logVoiceInput("n1", { ...before[0] });
      ops.applyTurnEdit.mockReturnValueOnce({ kind: "table", tableId: "t1", removed: [] });
      turn.requestVoiceTurn.mockResolvedValueOnce({
        type: "edit",
        action: "table",
        targets: ["b1"],
        rows: [["材料", "分量"], ["強力粉", "250 g"]],
      });
      await utter("表にして");
      await flush();
      const recs = take("t1", "b1", "b2");
      expect(recs.map((r) => r.blockId)).toEqual(["t1"]);
      expect(recs[0]).toMatchObject({ via: "live", tidiedByAi: true, spokenAt: before[0].spokenAt });
      // 表を取り消すと、表の記録は消え、元の段落の記録が戻る
      logVoiceInput("n1", { blockId: "t1", via: "live", tidiedByAi: true });
      await utter("取り消し");
      expect(take("t1", "b1").map((r) => r.blockId)).toEqual(["b1"]);
    });
  });
});

// ── 「AI に、…」をチャットへ渡し、提案を声で扱う ──

describe("声で書く controller（AI への頼みごと）", () => {
  const utter = async (text: string) => {
    api.stopVoiceInput.mockResolvedValueOnce({ text, seconds: 2 });
    await speakAndSilence();
  };
  const mkProposal = () => ({
    apply: vi.fn().mockResolvedValue(true),
    decline: vi.fn(),
    undo: vi.fn().mockResolvedValue(true),
  });
  const beginAsk = async (ask?: (t: string) => Promise<any>) => {
    await startVoiceWriting({ noteId: "n1", getEditor: () => editor, ask });
    await flush();
  };
  const notice = () => getVoiceWritingState().notice;
  const written = () => ops.writeAtCursor.mock.calls.map((c) => c[1]);

  it("ask を渡さなければ、「AI に、…」は文として書かれる", async () => {
    await beginAsk();
    await utter("AI に、表にして");
    expect(written()).toEqual(["AI に、表にして"]);
  });

  it("ask を渡すと中身で 1 回呼ばれ、段落は書かれない。notice は asking", async () => {
    let resolve!: (v: unknown) => void;
    const ask = vi.fn().mockReturnValue(new Promise((r) => (resolve = r)));
    await beginAsk(ask);
    await utter("AI に、温度を210度に直して");
    expect(ask).toHaveBeenCalledTimes(1);
    // 呼びかけで渡したものには judged を付けない（つないだ道具も使える）
    expect(ask).toHaveBeenCalledWith("温度を210度に直して", undefined);
    expect(ops.writeAtCursor).not.toHaveBeenCalled();
    expect(notice()).toBe("asking");
    resolve({ proposal: null });
    await flush();
  });

  it("提案つきの答え: 「入れて」で apply → applied。「取り消し」で proposal.undo", async () => {
    const p = mkProposal();
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("AI に、直して");
    await flush();
    expect(notice()).toBe("proposal");
    await utter("入れて");
    expect(p.apply).toHaveBeenCalledTimes(1);
    expect(notice()).toBe("applied");
    expect(ops.writeAtCursor).not.toHaveBeenCalled();
    await utter("取り消し");
    expect(p.undo).toHaveBeenCalledTimes(1);
  });

  it("「やめて」で decline → declined。apply は呼ばれない", async () => {
    const p = mkProposal();
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("AI に、直して");
    await flush();
    await utter("やめて");
    expect(p.decline).toHaveBeenCalledTimes(1);
    expect(p.apply).not.toHaveBeenCalled();
    expect(notice()).toBe("declined");
  });

  it("提案が無い答えは answered。そのあとの「入れて」は文として書かれる", async () => {
    await beginAsk(vi.fn().mockResolvedValue({ proposal: null }));
    await utter("AI に、これは何？");
    await flush();
    expect(notice()).toBe("answered");
    await utter("入れて");
    expect(written()).toEqual(["入れて"]);
  });

  it("ask が null を返す・reject するとき askFailed", async () => {
    await beginAsk(vi.fn().mockResolvedValue(null));
    await utter("AI に、直して");
    await flush();
    expect(notice()).toBe("askFailed");
    stopVoiceWriting();
    resetVoiceWritingState();
    await beginAsk(vi.fn().mockRejectedValue(new Error("boom")));
    await utter("AI に、直して");
    await flush();
    expect(notice()).toBe("askFailed");
  });

  it("答えを待つあいだの 2 回目の「AI に、…」は ask を呼ばず、文として書かれ askBusy", async () => {
    let resolve!: (v: unknown) => void;
    const ask = vi.fn().mockReturnValue(new Promise((r) => (resolve = r)));
    await beginAsk(ask);
    await utter("AI に、一つ目");
    await utter("AI に、二つ目");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(written()).toEqual(["AI に、二つ目"]);
    expect(notice()).toBe("askBusy");
    resolve({ proposal: null });
    await flush();
  });

  it("提案から VOICE_PROPOSAL_REPLY_MS を過ぎた「入れて」は apply を呼ばず文として書かれる", async () => {
    const p = mkProposal();
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("AI に、直して");
    await flush();
    const spy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + VOICE_PROPOSAL_REPLY_MS + 1000);
    try {
      await utter("入れて");
    } finally {
      spy.mockRestore();
    }
    expect(p.apply).not.toHaveBeenCalled();
    expect(written()).toEqual(["入れて"]);
  });

  it("apply が false なら applyFailed。山から外れ、返事待ちに戻る（もう一度「入れて」で apply がまた呼ばれる）", async () => {
    const p = mkProposal();
    p.apply.mockResolvedValueOnce(false);
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("AI に、直して");
    await flush();
    await utter("入れて");
    await flush();
    expect(notice()).toBe("applyFailed");
    await utter("取り消し");
    expect(p.undo).not.toHaveBeenCalled();
    await utter("入れて");
    await flush();
    expect(p.apply).toHaveBeenCalledTimes(2);
    expect(notice()).toBe("applied");
  });

  it("ask が { proposal: null, sent: false } を返すと、話した文を呼びかけごと書き、askKept", async () => {
    await beginAsk(vi.fn().mockResolvedValue({ proposal: null, sent: false }));
    await utter("AI に、表にして");
    await flush();
    expect(written()).toEqual(["AI に、表にして"]);
    expect(notice()).toBe("askKept");
  });

  it("「AI に、…」の直後の「取り消し」は前に書いた文を消さず askNotUndone", async () => {
    await beginAsk(vi.fn().mockResolvedValue({ proposal: null }));
    await utter("塩は5グラム");
    await utter("AI に、これは何？");
    await flush();
    await utter("取り消し");
    expect(ops.undoWrite).not.toHaveBeenCalled();
    expect(notice()).toBe("askNotUndone");
  });

  it("反映が終わる前の「取り消し」は前の文を消さず、反映の完了後に proposal.undo が呼ばれる", async () => {
    const p = mkProposal();
    let done!: (v: boolean) => void;
    p.apply.mockReturnValue(new Promise<boolean>((r) => (done = r)));
    const order: string[] = [];
    p.undo.mockImplementation(async () => (order.push("undo"), true));
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("塩は5グラム");
    await utter("AI に、直して");
    await flush();
    await utter("入れて");
    await utter("取り消し");
    // 反映の最中: 前の文は消えず、undo もまだ
    expect(ops.undoWrite).not.toHaveBeenCalled();
    expect(p.undo).not.toHaveBeenCalled();
    done(true);
    await flush();
    await flush();
    expect(p.undo).toHaveBeenCalledTimes(1);
    expect(ops.undoWrite).not.toHaveBeenCalled();
  });

  it("proposal.undo が false を返すと undoFailed", async () => {
    const p = mkProposal();
    p.undo.mockResolvedValue(false);
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("AI に、直して");
    await flush();
    await utter("入れて");
    await flush();
    await utter("取り消し");
    await flush();
    expect(p.undo).toHaveBeenCalledTimes(1);
    expect(notice()).toBe("undoFailed");
  });

  it("「全部取り消して」: 提案より後の文 → proposal.undo → 提案より前の文 の順", async () => {
    const p = mkProposal();
    const order: string[] = [];
    let n = 0;
    ops.writeAtCursor.mockImplementation((_e: unknown, text: string) => ({ blockId: `b${++n}`, replacedEmpty: false, text }));
    ops.undoWrite.mockImplementation((_e: unknown, w: { blockId: string }) => (order.push(w.blockId), true));
    p.undo.mockImplementation(async () => {
      await flush();
      order.push("proposal");
      return true;
    });
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("前の文"); // b1
    await utter("AI に、直して");
    await flush();
    await utter("入れて");
    await flush();
    await utter("後の文"); // b2
    await utter("全部取り消して");
    await flush();
    await flush();
    await flush();
    expect(order).toEqual(["b2", "proposal", "b1"]);
  });

  it("提案が出ているあいだでも、ふつうの文は文として書かれ、提案は残る", async () => {
    const p = mkProposal();
    await beginAsk(vi.fn().mockResolvedValue({ proposal: p }));
    await utter("AI に、直して");
    await flush();
    await utter("室温は 26 度");
    expect(written()).toEqual(["室温は 26 度"]);
    await utter("入れて");
    expect(p.apply).toHaveBeenCalledTimes(1);
  });
});

describe("始める前のモデルの確かめ", () => {
  it("無ければマイクを開かずに model-missing で終わる。続けて起きても時刻が変わる", async () => {
    ready.isVoiceModelKnownReady.mockReturnValue(false);
    ready.isVoiceModelReady.mockResolvedValue(false);
    await begin();
    expect(api.startVoiceInput).not.toHaveBeenCalled();
    expect(getVoiceWritingState()).toMatchObject({ phase: "idle", error: "model-missing" });
    expect(getVoiceWritingState().errorAt).not.toBeNull();
  });

  it("確かめている間に止められたら、録音を始めない", async () => {
    ready.isVoiceModelKnownReady.mockReturnValue(false);
    let answer: (ok: boolean) => void = () => {};
    ready.isVoiceModelReady.mockImplementation(() => new Promise<boolean>((r) => (answer = r)));
    const started = startVoiceWriting({ noteId: "n1", getEditor: () => editor });
    stopVoiceWriting();
    answer(true);
    await started;
    expect(api.startVoiceInput).not.toHaveBeenCalled();
    expect(getVoiceWritingState()).toMatchObject({ phase: "idle", error: null });
  });
});
