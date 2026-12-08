import { afterEach, describe, expect, it } from "vitest";
import { dismissFreshHtml, isFreshHtml, markFreshHtml, resetFreshHtml } from "./fresh-html";

afterEach(resetFreshHtml);

describe("書き終えた HTML の目印", () => {
  it("読んでも消えない（再マウントしても動かし直せる）", () => {
    markFreshHtml("<p>a</p>", 1000);
    expect(isFreshHtml("<p>a</p>", 2000)).toBe(true);
    expect(isFreshHtml("<p>a</p>", 3000)).toBe(true);
  });
  it("付けていないものは false。10 分を超えたら失効する", () => {
    expect(isFreshHtml("<p>b</p>")).toBe(false);
    markFreshHtml("<p>c</p>", 0);
    expect(isFreshHtml("<p>c</p>", 9 * 60_000)).toBe(true);
    expect(isFreshHtml("<p>c</p>", 11 * 60_000)).toBe(false);
  });
  it("「止める」で目印を消す", () => {
    markFreshHtml("<p>d</p>", 0);
    dismissFreshHtml("<p>d</p>");
    expect(isFreshHtml("<p>d</p>", 1)).toBe(false);
  });
  it("5 件まで。古いものから捨てる", () => {
    for (let i = 0; i < 7; i++) markFreshHtml(`<p>${i}</p>`, i);
    expect(isFreshHtml("<p>0</p>", 10)).toBe(false);
    expect(isFreshHtml("<p>1</p>", 10)).toBe(false);
    expect(isFreshHtml("<p>2</p>", 10)).toBe(true);
    expect(isFreshHtml("<p>6</p>", 10)).toBe(true);
  });
});
