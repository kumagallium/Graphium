import { describe, it, expect } from "vitest";
import { fitToolbar } from "./fit-toolbar";

const bounds = { boundsLeft: 200, boundsRight: 1000 };

describe("fitToolbar", () => {
  it("収まるときは寄せない", () => {
    expect(fitToolbar({ left: 300, width: 500, ...bounds }).shift).toBe(0);
  });

  it("右へはみ出すぶんだけ左へ寄せる（画面の外へ出さない）", () => {
    expect(fitToolbar({ left: 800, width: 500, ...bounds }).shift).toBe(-308);
  });

  it("見える幅より広いときは、その幅を上限にして左端に合わせる", () => {
    const result = fitToolbar({ left: 600, width: 2000, ...bounds });
    expect(result.maxWidth).toBe(784);
    expect(600 + result.shift).toBe(208);
  });
});
