import { describe, expect, it } from "vitest";
import { toastShift } from "./toast-avoid";

const viewport = { width: 1440, height: 900 };

describe("toastShift", () => {
  it("よける部品が無ければずらさない", () => {
    expect(toastShift([], viewport)).toEqual({ right: 0, bottom: 0 });
  });

  it("PC の右パネルの入力欄は、トーストをその左へずらす", () => {
    // 幅 420px の右パネル。入力欄は下端の 120px
    const input = { left: 1020, top: 780, right: 1440, bottom: 900 };
    expect(toastShift([input], viewport)).toEqual({ right: 420, bottom: 0 });
  });

  it("左に場所が無い（スマホの全画面パネル）なら、入力欄の上へ上げる", () => {
    const phone = { width: 390, height: 844 };
    const input = { left: 0, top: 724, right: 390, bottom: 844 };
    expect(toastShift([input], phone)).toEqual({ right: 0, bottom: 120 });
  });

  it("真ん中に置いた入力欄（ノートなしのチャット）は、横へ飛ばさず上へ上げる", () => {
    const centered = { left: 502, top: 790, right: 1238, bottom: 880 };
    expect(toastShift([centered], viewport)).toEqual({ right: 0, bottom: 110 });
  });

  it("見えていない部品（大きさ 0）は無視する", () => {
    const hidden = { left: 0, top: 0, right: 0, bottom: 0 };
    expect(toastShift([hidden], viewport)).toEqual({ right: 0, bottom: 0 });
  });

  it("右下に掛からない部品（画面の真ん中のチャット）はよけない", () => {
    const centered = { left: 400, top: 500, right: 900, bottom: 600 };
    expect(toastShift([centered], viewport)).toEqual({ right: 0, bottom: 0 });
  });
});
