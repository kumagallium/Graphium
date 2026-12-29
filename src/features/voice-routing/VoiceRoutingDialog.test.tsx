// @vitest-environment jsdom
// 失敗したときに、利用者が先へ進めること（失敗の種類ごとの主ボタン）
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ read: vi.fn(), gate: vi.fn(), block: vi.fn(), transcript: vi.fn(), strict: vi.fn() }));
vi.mock("../asset-browser/media-index", () => ({ readMediaIndex: m.read }));
vi.mock("../../lib/storage/app-data-file", async (original) => ({
  ...(await original<typeof import("../../lib/storage/app-data-file")>()),
  readAppDataFileStrict: m.strict,
}));
vi.mock("../source-trust/ai-gate", () => ({
  ensureAiGate: m.gate,
  mediaAiBlockReason: m.block,
  withoutAiExcludedMedia: (items: unknown[]) => items,
}));
vi.mock("../meeting-recorder/api", () => ({ readTranscript: m.transcript }));
vi.mock("../../blocks/step/view", () => ({ collectAllSteps: () => [{ blockId: "s1", title: "Mix" }] }));

import { LocaleProvider } from "../../i18n";
import { VoiceRoutingDialog } from "./VoiceRoutingDialog";

const audio = (fileId: string, name: string) => ({
  fileId,
  name,
  type: "audio",
  uploadedAt: "2026-12-01T00:00:00Z",
  mimeType: "audio/wav",
});
const index = { media: [audio("f1", "rec-one.wav"), audio("f2", "rec-two.wav")] };
const fetchMock = vi.fn();
const ok = () =>
  new Response(JSON.stringify({ entries: [{ id: "u0", kind: "memo", step: 1, memo: "tidied" }], currentStep: 1 }));

beforeEach(() => {
  m.read.mockReset().mockResolvedValue(index);
  m.strict.mockReset().mockResolvedValue(null);
  m.gate.mockReset().mockResolvedValue({});
  m.block.mockReset().mockResolvedValue(null);
  m.transcript.mockReset().mockResolvedValue(JSON.stringify({ segments: [{ startMs: 0, text: "hello" }] }));
  fetchMock.mockReset().mockImplementation(async () => ok());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const dialog = (open: boolean) => <VoiceRoutingDialog open={open} onClose={() => {}} getEditor={() => ({ document: [] })} />;
const show = () => render(dialog(true), { wrapper: LocaleProvider });
const press = async (name: RegExp | string) => fireEvent.click(await screen.findByRole("button", { name }));
const noRetry = () => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

describe("VoiceRoutingDialog の失敗からの戻り方", () => {
  it("(a) 参照設定を確かめられなければ、読み直せる。確かめられない間は録音名を出さず、何も送らない", async () => {
    m.gate.mockRejectedValueOnce(new Error("x")).mockRejectedValueOnce(new Error("x"));
    show();
    await screen.findByRole("alert");
    noRetry();
    expect(screen.queryByText("rec-one.wav")).toBeNull();
    await press("Reload the list");
    await screen.findByRole("alert");
    expect(screen.queryByText("rec-one.wav")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    await press("Reload the list");
    await screen.findByText("rec-one.wav");
  });

  it("(b) 一覧を読めなければそう伝え、2 回続けて失敗しても 3 回目で進める", async () => {
    m.read.mockRejectedValueOnce(new Error("broken")).mockRejectedValueOnce(new Error("broken"));
    show();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't load the list of recordings.");
    expect(screen.queryByText("No audio files yet")).toBeNull();
    await press("Reload the list");
    await screen.findByRole("alert");
    await press("Reload the list");
    await screen.findByText("rec-one.wav");
    expect(m.gate).toHaveBeenCalledTimes(3);
  });

  it("(c) 長すぎる録音は送り直さず、一覧に戻って別の録音を選べる", async () => {
    fetchMock.mockImplementationOnce(async () => new Response("{}", { status: 413 }));
    show();
    await press(/rec-one/);
    await screen.findByRole("alert");
    noRetry();
    await press("Choose another recording");
    await screen.findByText("rec-two.wav");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await press(/rec-two/);
    await screen.findByDisplayValue("tidied");
  });

  it("(d) 選んだあとに「参照しない」が付いた録音は、別の録音を選べる", async () => {
    m.block.mockResolvedValueOnce("excluded");
    show();
    await press(/rec-one/);
    await screen.findByRole("alert");
    noRetry();
    await press("Choose another recording");
    await screen.findByText("rec-two.wav");
    expect(m.gate).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("(e) 一覧を読んでいる間は「まだありません」と言わない", async () => {
    m.gate.mockReturnValue(new Promise(() => {}));
    show();
    expect((await screen.findByRole("status")).textContent).toBe("Loading...");
    expect(screen.queryByText("No audio files yet")).toBeNull();
  });

  it("音声が 1 件も無ければ「まだありません」", async () => {
    m.read.mockResolvedValue({ media: [] });
    show();
    await screen.findByText("No audio files yet");
  });

  it("通信の一時的な失敗は「もう一度」で確かめる画面に進む", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    show();
    await press(/rec-one/);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Choose another recording" })).toBeNull();
    await press("Try again");
    await screen.findByDisplayValue("tidied");
  });

  it("送る直前に参照設定を確かめられなければ、同じ録音で「もう一度」", async () => {
    m.block.mockResolvedValueOnce("load-failed");
    show();
    await press(/rec-one/);
    await screen.findByRole("alert");
    expect(fetchMock).not.toHaveBeenCalled();
    await press("Try again");
    await screen.findByDisplayValue("tidied");
  });

  it("閉じたあとに遅れて届いた一覧は反映しない", async () => {
    let late!: (v: unknown) => void;
    m.read.mockReturnValueOnce(new Promise((r) => (late = r))).mockReturnValue(new Promise(() => {}));
    const view = show();
    view.rerender(dialog(false));
    view.rerender(dialog(true));
    await act(async () => late(index));
    expect(screen.queryByText("rec-one.wav")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Loading...");
  });

  it.each([
    ["参照設定を確かめている間", () => m.block],
    ["文字起こしを読んでいる間", () => m.transcript],
  ])("%sに閉じたら、AI に送らない", async (_name, target) => {
    let late!: (v: unknown) => void;
    target().mockReturnValueOnce(new Promise((r) => (late = r)));
    const view = show();
    await press(/rec-one/);
    await act(async () => {});
    view.rerender(dialog(false));
    await act(async () => late(target() === m.block ? null : JSON.stringify({ segments: [{ startMs: 0, text: "hello" }] })));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("確かめている間に別の録音を押したら、あとの 1 件だけを送る", async () => {
    let late!: (v: unknown) => void;
    m.block.mockReturnValueOnce(new Promise((r) => (late = r)));
    show();
    await press(/rec-one/);
    await press(/rec-two/);
    await screen.findByDisplayValue("tidied");
    await act(async () => late(null));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(m.transcript.mock.calls).toEqual([["f2"]]);
  });

  // デスクトップ版の readMediaIndex は、読み取りの失敗も「無い」も null で返す
  it.each([
    ["読み取りに失敗した", () => m.strict.mockRejectedValueOnce(new Error("permission"))],
    ["中身が壊れている", () => m.strict.mockResolvedValueOnce({ broken: true })],
  ])("一覧が空で返っても、%sなら「まだありません」と言わず、読み直せる", async (_name, arrange) => {
    m.read.mockResolvedValueOnce(null);
    arrange();
    show();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't load the list of recordings.");
    await press("Reload the list");
    await screen.findByText("rec-one.wav");
  });

  it("素材の索引がまだ無ければ「まだありません」", async () => {
    m.read.mockResolvedValue(null);
    show();
    await screen.findByText("No audio files yet");
  });

  it("「もう一度」のあとで文字起こしが無いと分かったら、一覧に戻って案内を出す", async () => {
    m.block.mockResolvedValueOnce("load-failed");
    m.transcript.mockResolvedValue(null);
    show();
    await press(/rec-one/);
    await screen.findByRole("alert");
    await press("Try again");
    await screen.findByText(/This recording has no transcript yet/);
    await screen.findByText("rec-two.wav");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
