// @vitest-environment jsdom
// 声の入力の小窓: 各状態・取得の開始・設定を開く合図
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, syncLocale } from "../../i18n";

const api = vi.hoisted(() => ({ getModelStatus: vi.fn(), openMicSettings: vi.fn() }));
vi.mock("../meeting-recorder/api", () => api);
const dl = vi.hoisted(() => ({ state: { status: "idle", received: 0, total: 0 }, ensure: vi.fn() }));
vi.mock("../meeting-recorder/model-auto-download", () => ({
  bytesToMb: (b: number) => Math.round(b / 1_000_000),
  downloadPercent: (s: { received: number; total: number }) => (s.total ? Math.floor((s.received / s.total) * 100) : 0),
  ensureTranscribeModel: dl.ensure,
  useModelDownloadState: () => dl.state,
}));
vi.mock("../settings/store", () => ({ getMeetingSettings: () => ({ modelSize: "small" }) }));

const { VoiceErrorCard, VOICE_MODEL_DONE_MS } = await import("./VoiceErrorCard");

syncLocale("ja");
const show = async (kind: Parameters<typeof VoiceErrorCard>[0]["kind"], onClose = vi.fn()) => {
  render(
    <LocaleProvider>
      <VoiceErrorCard kind={kind} onClose={onClose} />
    </LocaleProvider>,
  );
  await act(async () => {});
  return onClose;
};

const settingsEvents: unknown[] = [];
const onSettings = (e: Event) => settingsEvents.push((e as CustomEvent).detail);

beforeEach(() => {
  vi.clearAllMocks();
  settingsEvents.length = 0;
  dl.state = { status: "idle", received: 0, total: 0 };
  api.getModelStatus.mockResolvedValue([{ size: "small", present: false, expectedBytes: 488_000_000 }]);
  api.openMicSettings.mockResolvedValue(undefined);
  window.addEventListener("graphium-open-settings", onSettings);
});
afterEach(() => {
  window.removeEventListener("graphium-open-settings", onSettings);
  cleanup();
  vi.useRealTimers();
});

describe("VoiceErrorCard", () => {
  it("取得前: 大きさを出す。勝手には取得しない。文を押すと設定の合図が飛ぶ", async () => {
    await show("model-missing");
    expect(screen.getByRole("status").textContent).toContain("約 488 MB・最初の 1 回だけ");
    expect(dl.ensure).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("声を文字にするには、モデルのダウンロードが必要です"));
    fireEvent.click(screen.getByText("設定を開く"));
    expect(settingsEvents).toEqual([
      { tab: "ai", section: "meeting" },
      { tab: "ai", section: "meeting" },
    ]);
  });

  it("ダウンロードを押すと取得が始まり、終わると案内を出して数秒で閉じる", async () => {
    vi.useFakeTimers();
    let finish: (ok: boolean) => void = () => {};
    dl.ensure.mockImplementation(() => new Promise<boolean>((r) => (finish = r)));
    const onClose = await show("model-missing");
    await act(async () => {
      fireEvent.click(screen.getByText("ダウンロード"));
    });
    expect(dl.ensure).toHaveBeenCalledWith("small");
    expect(screen.getByRole("status").textContent).toContain("ダウンロードしています");
    await act(async () => finish(true));
    expect(screen.getByRole("status").textContent).toContain("準備ができました");
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(VOICE_MODEL_DONE_MS));
    expect(onClose).toHaveBeenCalled();
  });

  it("取得中に開いたら進み具合を出して合流する", async () => {
    dl.state = { status: "downloading", received: 42, total: 100 };
    dl.ensure.mockReturnValue(new Promise(() => {}));
    await show("model-missing");
    expect(screen.getByRole("status").textContent).toContain("ダウンロードしています… 42%");
    expect(dl.ensure).toHaveBeenCalledTimes(1);
  });

  it("失敗は「もう一度」と「設定を開く」", async () => {
    dl.state = { status: "failed", received: 0, total: 0 };
    dl.ensure.mockReturnValue(new Promise(() => {}));
    await show("model-missing");
    expect(screen.getByRole("status").textContent).toContain("ダウンロードできませんでした");
    expect(screen.getByText("設定を開く")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("もう一度"));
    });
    expect(dl.ensure).toHaveBeenCalled();
  });

  it("マイク拒否は OS の設定を開く。× で閉じる", async () => {
    const onClose = await show("mic-denied");
    fireEvent.click(screen.getByText("マイクを使う許可がありません"));
    expect(api.openMicSettings).toHaveBeenCalled();
    expect(settingsEvents).toEqual([]);
    fireEvent.click(screen.getByLabelText("閉じる"));
    expect(onClose).toHaveBeenCalled();
  });

  it("ほかの理由には操作を出さない（× だけ）", async () => {
    await show("no-speech");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
