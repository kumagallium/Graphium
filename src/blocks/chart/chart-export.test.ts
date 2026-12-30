import { describe, expect, it } from "vitest";
import { chartExportWidth } from "./chart-export";

describe("書き出す図の幅", () => {
  it("紙の本文より広い図は、画面の図のまま", () => {
    expect(chartExportWidth(720, 1)).toBeNull();
    expect(chartExportWidth(600, 1)).toBeNull();
  });
  it("狭い画面の図は、本文の幅で描き直す", () => {
    expect(chartExportWidth(340, 1)).toBe(720);
  });
  it("利用者が縮めた図は、割合を保つ", () => {
    expect(chartExportWidth(360, 0.5)).toBeNull();
    expect(chartExportWidth(170, 0.5)).toBe(360);
  });
  it("幅が測れないときは描き直さない", () => {
    expect(chartExportWidth(0, 1)).toBeNull();
  });
});
