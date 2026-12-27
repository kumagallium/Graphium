// 時間の上限つきの実行（Node.js の実装）

import { describe, expect, it } from "vitest";
import { DeadlineExceededError } from "./deadline.js";
import { host } from "./node.js";

const run = <T>(fn: () => T, ms: number): T => host.compute!.runWithDeadline(fn, ms);
const forever = () => {
  for (;;) {
    // 終わらない
  }
};

describe("runWithDeadline", () => {
  it("終わらない処理は上限で止まり、そのあとふつうに動く", () => {
    expect(() => run(forever, 50)).toThrow(DeadlineExceededError);
    expect(run(() => 1, 1000)).toBe(1);
  });

  it("戻り値と例外はそのまま通る", () => {
    const value = {};
    expect(run(() => value, 1000)).toBe(value);
    const error = new TypeError("boom");
    expect(() => run(() => {
      throw error;
    }, 1000)).toThrow(error);
  });

  it("入れ子: 内側の打ち切りは外側で受け取れる。外側の上限は内側より先でも効く", () => {
    const inner = () => {
      try {
        run(forever, 50);
      } catch (e) {
        return e instanceof DeadlineExceededError;
      }
      return false;
    };
    expect(run(() => [inner(), run(() => 2, 1000)], 2000)).toEqual([true, 2]);
    expect(() => run(() => run(forever, 5000), 50)).toThrow(DeadlineExceededError);
    expect(run(() => 3, 1000)).toBe(3);
  });

  it("打ち切られた側の finally と catch は動かない", () => {
    let ran = false;
    expect(() =>
      run(() => {
        try {
          forever();
        } catch {
          ran = true;
        } finally {
          ran = true;
        }
      }, 50),
    ).toThrow(DeadlineExceededError);
    expect(ran).toBe(false);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])("ms が %s なら上限なしで動く", (ms) => {
    expect(run(() => 4, ms)).toBe(4);
  });

  it("1 未満や小数の ms も受ける", () => {
    expect(() => run(forever, 0.2)).toThrow(DeadlineExceededError);
    expect(run(() => 5, 1000.5)).toBe(5);
  });
});
