import { describe, expect, it } from "vitest";
import { stackLift } from "./toast-stack";

const base = { left: 800, right: 1000, top: 660, bottom: 700 };

describe("stackLift", () => {
  it("重なる知らせが無ければ動かさない", () => {
    expect(stackLift(base, [])).toBe(0);
    // 左に並んでいるだけ・高い所にあるだけのものも同じ
    expect(stackLift(base, [{ left: 0, right: 700, top: 660, bottom: 700 }])).toBe(0);
    expect(stackLift(base, [{ left: 800, right: 1000, top: 100, bottom: 140 }])).toBe(0);
  });

  it("下の知らせの上へ、間を空けて積む", () => {
    expect(stackLift(base, [{ left: 700, right: 1000, top: 620, bottom: 716 }])).toBe(88);
  });

  it("積んだ先にも知らせがあれば、さらに上げる", () => {
    const lower = { left: 700, right: 1000, top: 650, bottom: 716 };
    const upper = { left: 700, right: 1000, top: 560, bottom: 620 };
    expect(stackLift(base, [upper, lower])).toBe(148);
  });
});
