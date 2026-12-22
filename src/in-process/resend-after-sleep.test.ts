// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionLostError, resendAfterSleep } from "./resend-after-sleep";

let hidden = false;
const setHidden = (next: boolean) => {
  hidden = next;
  document.dispatchEvent(new Event("visibilitychange"));
};
const json = (text: string) => new Response(text, { headers: { "content-type": "application/json" } });
const cutBody = () =>
  new Response(new ReadableStream({ start: (c) => c.error(new ConnectionLostError("The response was cut off.")) }), {
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("resendAfterSleep", () => {
  it("隠れている間に切れたら、見えるようになってから送り直す", async () => {
    const send = vi
      .fn<() => Promise<Response>>()
      .mockImplementationOnce(async () => {
        setHidden(true);
        throw new ConnectionLostError("The request failed.");
      })
      .mockResolvedValueOnce(json("ok"));
    const result = resendAfterSleep(send, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await (await result).text()).toBe("ok");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("本文の途中で切れたときも送り直す", async () => {
    const send = vi
      .fn<() => Promise<Response>>()
      .mockImplementationOnce(async () => {
        setHidden(true);
        setHidden(false);
        return cutBody();
      })
      .mockResolvedValueOnce(json("ok"));
    const result = resendAfterSleep(send, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await (await result).text()).toBe("ok");
  });

  it("隠れていないときの失敗と、相手が断った応答は送り直さない", async () => {
    const lost = vi.fn(async () => {
      throw new ConnectionLostError("The request failed.");
    });
    await expect(resendAfterSleep(lost, new AbortController().signal)).rejects.toThrow("The request failed.");
    expect(lost).toHaveBeenCalledTimes(1);

    const refused = vi.fn(async () => {
      setHidden(true);
      return new Response("no", { status: 401 });
    });
    expect((await resendAfterSleep(refused, new AbortController().signal)).status).toBe(401);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("つながらないままなら、決めた回数でやめる", async () => {
    const send = vi.fn(async () => {
      setHidden(true);
      setHidden(false);
      throw new ConnectionLostError("Could not connect to the server.");
    });
    const result = resendAfterSleep(send, new AbortController().signal);
    const failed = expect(result).rejects.toThrow("Could not connect");
    await vi.advanceTimersByTimeAsync(60_000);
    await failed;
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("待っている間に止めたら、送り直さずに止まる", async () => {
    const controller = new AbortController();
    const send = vi.fn(async () => {
      setHidden(true);
      throw new ConnectionLostError("The request failed.");
    });
    const result = resendAfterSleep(send, controller.signal);
    const failed = expect(result).rejects.toThrow(/abort/i);
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    await failed;
    setHidden(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
