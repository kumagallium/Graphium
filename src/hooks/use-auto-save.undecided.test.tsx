// @vitest-environment jsdom
// 保存に渡したが、書けたかどうかがまだ分からない編集（use-auto-save の undecided）。
// 保存を始めた時点で未保存の印は下りるので、その保存が「書かなかった」で戻るまでの間に
// アンマウント・書き出しが来ても、何もせず取りこぼさないこと。StrictMode で描画する。

import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { useAutoSave, type AutoSaveHandler } from "./use-auto-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useAutoSave>;

function Probe({
  apiRef,
  onSave,
  onFlush,
}: {
  apiRef: { current: Api | null };
  onSave: AutoSaveHandler;
  onFlush: (ready: Promise<boolean>) => void;
}) {
  apiRef.current = useAutoSave(onSave, onFlush);
  return null;
}

describe("useAutoSave: 書けたかどうか分からない保存（undecided）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 保存は呼ぶたびに止まり、finish で戻す */
  function setup() {
    const apiRef: { current: Api | null } = { current: null };
    const finishers: ((v: boolean) => void)[] = [];
    const onSave = vi.fn(
      () => new Promise<boolean>((resolve) => { finishers.push(resolve); }),
    );
    const flushed: Promise<boolean>[] = [];
    const onFlush = vi.fn((ready: Promise<boolean>) => { flushed.push(ready); });
    const view = (
      <StrictMode>
        <Probe apiRef={apiRef} onSave={onSave} onFlush={onFlush} />
      </StrictMode>
    );
    return { apiRef, onSave, onFlush, flushed, finishers, view };
  }

  /** 入力して 3 秒進め、保存を始めて戻らない状態にする */
  async function startSave(apiRef: { current: Api | null }) {
    await act(async () => {
      apiRef.current!.markDirty();
      vi.advanceTimersByTime(3000);
    });
  }

  for (const result of [false, true]) {
    it(`保存が戻らないうちにアンマウントすると書き出しが呼ばれ、ready は保存が戻ってから解決する（保存が ${result} なら ${!result}）`, async () => {
      const { apiRef, onSave, onFlush, flushed, finishers, view } = setup();
      const { unmount } = render(view);
      await startSave(apiRef);
      expect(onSave).toHaveBeenCalledTimes(1);
      await act(async () => {
        unmount();
      });
      // 未保存の印は下りているが、書き出しは呼ばれる。書くのは、保存が書かなかったときだけ
      // （書けていたら書かない。書けた保存のあとに、取り置いた古い文書で書き直さない）
      expect(onFlush).toHaveBeenCalledTimes(1);
      let resolved: boolean | null = null;
      void flushed[0].then((v) => { resolved = v; });
      await act(async () => {
        await Promise.resolve();
      });
      expect(resolved).toBeNull();
      await act(async () => {
        finishers[0](result);
        await Promise.resolve();
      });
      expect(resolved).toBe(!result);
    });
  }

  it("保存の途中で打ち足してからアンマウントしたら、保存が書けても ready は true（打ち足した分を書く）", async () => {
    const { apiRef, flushed, finishers, view } = setup();
    const { unmount } = render(view);
    await startSave(apiRef);
    await act(async () => {
      apiRef.current!.markDirty();
    });
    await act(async () => {
      unmount();
    });
    let resolved: boolean | null = null;
    void flushed[0].then((v) => { resolved = v; });
    await act(async () => {
      finishers[0](true);
      await Promise.resolve();
    });
    expect(resolved).toBe(true);
  });

  it("保存の途中の takeUnsaved は、保存が書けていたら false で解決する（書かない）", async () => {
    const { apiRef, finishers, view } = setup();
    render(view);
    await startSave(apiRef);
    const taken = apiRef.current!.takeUnsaved();
    expect(taken).not.toBeNull();
    let resolved: boolean | null = null;
    void taken!.then((v) => { resolved = v; });
    await act(async () => {
      finishers[0](true);
      await Promise.resolve();
    });
    expect(resolved).toBe(false);
    expect(apiRef.current!.hasUnsaved()).toBe(false);
  });

  it("保存が何も走っておらず未保存も無ければ、アンマウントで書き出しは呼ばれない", async () => {
    const { onFlush, view } = setup();
    const { unmount } = render(view);
    await act(async () => {
      unmount();
      vi.advanceTimersByTime(10_000);
    });
    expect(onFlush).not.toHaveBeenCalled();
  });

  it("保存が終わったあと（書けた）のアンマウントでは書き出しは呼ばれない", async () => {
    const { apiRef, onFlush, finishers, view } = setup();
    const { unmount } = render(view);
    await startSave(apiRef);
    await act(async () => {
      finishers[0](true);
      await Promise.resolve();
    });
    await act(async () => {
      unmount();
    });
    expect(onFlush).not.toHaveBeenCalled();
  });

  it("保存の途中は hasUndecided が true・hasUnsaved は false のまま。戻ったら hasUndecided も false", async () => {
    const { apiRef, finishers, view } = setup();
    render(view);
    expect(apiRef.current!.hasUndecided()).toBe(false);
    await startSave(apiRef);
    expect(apiRef.current!.hasUnsaved()).toBe(false);
    expect(apiRef.current!.hasUndecided()).toBe(true);
    await act(async () => {
      finishers[0](true);
      await Promise.resolve();
    });
    expect(apiRef.current!.hasUndecided()).toBe(false);
    expect(apiRef.current!.hasUnsaved()).toBe(false);
  });

  it("保存の途中の takeUnsaved は null でなく、保存が書かなかったら、戻ってから true で解決する", async () => {
    const { apiRef, finishers, view } = setup();
    render(view);
    await startSave(apiRef);
    const taken = apiRef.current!.takeUnsaved();
    expect(taken).not.toBeNull();
    let resolved: boolean | null = null;
    void taken!.then((v) => { resolved = v; });
    await act(async () => {
      await Promise.resolve();
    });
    expect(resolved).toBeNull();
    await act(async () => {
      finishers[0](false);
      await Promise.resolve();
    });
    expect(resolved).toBe(true);
    // 書かなかった保存の未保存の印は、書き出しが引き取った
    expect(apiRef.current!.hasUnsaved()).toBe(false);
  });

  it("保存の途中で takeUnsaved したあとに打ち足したら、保存が書けても書かなくても、打ち足した分の未保存の印は残る", async () => {
    for (const result of [true, false]) {
      const { apiRef, finishers, view } = setup();
      const { unmount } = render(view);
      await startSave(apiRef);
      const taken = apiRef.current!.takeUnsaved();
      let resolved: boolean | null = null;
      void taken!.then((v) => { resolved = v; });
      await act(async () => {
        apiRef.current!.markDirty(); // 待つあいだに打つ（書き出す本文には入っていない）
      });
      await act(async () => {
        finishers[0](result);
        await Promise.resolve();
      });
      // 書けていたら書かない。書かなかったなら、受け取った時点の本文を書く
      expect(resolved).toBe(!result);
      // どちらでも、打ち足した分は未保存のまま（次の保存・アンマウント時の書き出しが拾う）
      expect(apiRef.current!.hasUnsaved()).toBe(true);
      unmount();
    }
  });

  it("何も走っていなければ takeUnsaved は null", async () => {
    const { apiRef, view } = setup();
    render(view);
    expect(apiRef.current!.takeUnsaved()).toBeNull();
  });
});
