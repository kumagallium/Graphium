// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_ALIVE_TIMEOUT_MS, SANDBOX_ALIVE_TYPE, logFrameLost, sandboxTokenOf, startFrameWatch } from "./frame-watch";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const frame = {} as Window;
const beat = (token: string, source: unknown = frame) =>
  window.dispatchEvent(new MessageEvent("message", { source: source as Window, data: { type: SANDBOX_ALIVE_TYPE, token } }));

describe("frame-watch", () => {
  it("token は文字列だけ（空・長すぎる・文字列以外は null）", () => {
    expect(sandboxTokenOf({ token: "abc" })).toBe("abc");
    expect(sandboxTokenOf({ token: "" })).toBeNull();
    expect(sandboxTokenOf({ token: "a".repeat(129) })).toBeNull();
    expect(sandboxTokenOf({ token: 1 })).toBeNull();
    expect(sandboxTokenOf(null)).toBeNull();
  });

  it("印が続く間は呼ばない。途切れたら 1 回だけ onLost", () => {
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost });
    for (let i = 0; i < 20; i++) {
      beat("t");
      vi.advanceTimersByTime(1000);
    }
    expect(onLost).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FRAME_ALIVE_TIMEOUT_MS + 3000);
    expect(onLost).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60000);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("別の token・別の送信元の印は数えない", () => {
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost });
    for (let i = 0; i < 10; i++) {
      beat("forged");
      beat("t", window);
      vi.advanceTimersByTime(1000);
    }
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("専用オリジンの枠では、そのオリジンからの印だけ数える（別のオリジンの印は数えない）", () => {
    const origin = "http://abcdefghijklmnopqrstuvwxyz.localhost:29517";
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost, origin });
    const beatFrom = (o: string) =>
      window.dispatchEvent(new MessageEvent("message", { source: frame, origin: o, data: { type: SANDBOX_ALIVE_TYPE, token: "t" } }));
    for (let i = 0; i < 10; i++) {
      beatFrom("null");
      beatFrom("http://zyxwvutsrqponmlkjihgfedcba.localhost:29517");
      vi.advanceTimersByTime(1000);
    }
    expect(onLost).toHaveBeenCalledTimes(1);
    // そのオリジンの印は数える
    const onLost2 = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost: onLost2, origin });
    for (let i = 0; i < 20; i++) {
      beatFrom(origin);
      vi.advanceTimersByTime(1000);
    }
    expect(onLost2).not.toHaveBeenCalled();
  });

  it("見えていない間は数えない。見えるようになったら数え直す", () => {
    let visible = false;
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost, isVisible: () => visible });
    vi.advanceTimersByTime(FRAME_ALIVE_TIMEOUT_MS * 5);
    expect(onLost).not.toHaveBeenCalled();
    visible = true;
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(FRAME_ALIVE_TIMEOUT_MS - 1000);
    expect(onLost).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("画面ごと止まっていて、visibilitychange より先に確認が動いても閉じない。印が戻らなければ閉じる", () => {
    let t = 0;
    const onLost = vi.fn();
    const tick = (ms: number) => {
      t += ms;
      vi.advanceTimersByTime(1000);
    };
    startFrameWatch({ frameWindow: frame, token: "t", onLost, now: () => t });
    beat("t");
    tick(371_000);
    expect(onLost).not.toHaveBeenCalled();
    // 印が戻れば、次のロックでもまた数え直す
    beat("t");
    tick(371_000);
    expect(onLost).not.toHaveBeenCalled();
    for (let i = 0; i < 8; i++) tick(1000);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("印が来ないまま何度も止められても、数え直しは 1 度だけ", () => {
    let t = 0;
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost, now: () => t });
    for (let i = 0; i < 4; i++) {
      t += 4000;
      vi.advanceTimersByTime(1000);
    }
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it("dispose したら呼ばない", () => {
    const onLost = vi.fn();
    const w = startFrameWatch({ frameWindow: frame, token: "t", onLost });
    w.dispose();
    vi.advanceTimersByTime(60000);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("途切れたときに、最後の印からの時間と受けた印の数を onLost に渡す", () => {
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost });
    for (let i = 0; i < 3; i++) {
      beat("t");
      vi.advanceTimersByTime(1000);
    }
    vi.advanceTimersByTime(FRAME_ALIVE_TIMEOUT_MS + 2000);
    expect(onLost).toHaveBeenCalledTimes(1);
    const detail = onLost.mock.calls[0][0];
    expect(detail.beats).toBe(3);
    expect(detail.timeoutMs).toBe(FRAME_ALIVE_TIMEOUT_MS);
    expect(detail.silentMs).toBeGreaterThan(FRAME_ALIVE_TIMEOUT_MS);
  });

  it("印を 1 回も受けずに途切れたら beats は 0", () => {
    const onLost = vi.fn();
    startFrameWatch({ frameWindow: frame, token: "t", onLost });
    vi.advanceTimersByTime(FRAME_ALIVE_TIMEOUT_MS + 2000);
    expect(onLost.mock.calls[0][0].beats).toBe(0);
  });

  it("閉じた理由を開発者ツールに 1 行残す", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    logFrameLost("mcp-app", "loads", { loads: 3 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toMatchObject({ where: "mcp-app", reason: "loads", loads: 3 });
    warn.mockRestore();
  });
});
