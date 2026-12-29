// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useRevealOnOpen } from "./use-reveal-on-open";

beforeEach(() => vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => {
  const reveal = vi.fn();
  const view = renderHook(({ id }) => useRevealOnOpen(id, reveal), { initialProps: { id: null as string | null } });
  const select = (id: string | null) => view.rerender({ id });
  const settle = () => act(() => void vi.advanceTimersByTime(100));
  const pointer = (type: string, x = 0) => window.dispatchEvent(new MouseEvent(type, { clientX: x }));
  return { reveal, select, settle, pointer, cancel: () => view.result.current() };
};

describe("useRevealOnOpen — 表が開いたときだけ箱へ寄せる", () => {
  it("クリックで開いたら 1 回だけ寄せる", () => {
    const { reveal, select, settle, pointer } = setup();
    pointer("pointerdown");
    pointer("pointerup");
    select("s1");
    settle();
    expect(reveal.mock.calls).toEqual([["s1"]]);
  });

  it("表が開いたまま別の箱を選んでも動かさない（枠が縮んだだけでも同じ）", () => {
    const { reveal, select, settle } = setup();
    select("s1");
    settle();
    reveal.mockClear();
    select("s2");
    window.dispatchEvent(new Event("resize"));
    settle();
    expect(reveal).not.toHaveBeenCalled();
  });

  it("掴んで動かしている間も、離した後も寄せない", () => {
    const { reveal, select, settle, pointer } = setup();
    pointer("pointerdown");
    select("s1"); // 掴んだ時点で選択される
    settle();
    pointer("pointermove", 40);
    settle();
    pointer("pointerup", 40);
    settle();
    expect(reveal).not.toHaveBeenCalled();
  });

  it("選択より先に大きく動いていたドラッグでも寄せない", () => {
    const { reveal, select, settle, pointer } = setup();
    pointer("pointerdown");
    pointer("pointermove", 40);
    select("s1");
    settle();
    pointer("pointerup", 40);
    settle();
    expect(reveal).not.toHaveBeenCalled();
  });

  it("押している間は待ち、動かさずに離したら寄せる", () => {
    const { reveal, select, settle, pointer } = setup();
    pointer("pointerdown");
    select("s1");
    settle();
    expect(reveal).not.toHaveBeenCalled();
    pointer("pointerup");
    settle();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("待っている間に図を動かしたら取りやめる", () => {
    const { reveal, select, settle, cancel } = setup();
    select("s1");
    cancel();
    settle();
    expect(reveal).not.toHaveBeenCalled();
  });
});
