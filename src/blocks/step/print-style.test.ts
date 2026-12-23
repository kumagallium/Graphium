// 紙にだけ効く欄の規則（画面の DOM を複製して印刷するので、CSS で出し分ける）

import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const css = readFileSync("src/app.css", "utf8");
const rule = (selector: string) => {
  const from = css.indexOf(selector);
  return from < 0 ? "" : css.slice(from, css.indexOf("}", from));
};

describe("欄の印刷用の規則", () => {
  it("値の無い所は「値」を出さず、書き込める空白にする", () => {
    const found = rule(".gph-step-fields .gph-step-text--empty {\n  display: inline-block");
    expect(found).toContain("visibility: hidden");
    expect(found).toContain("min-width");
  });

  it("つながっていない前手順・次ステップは出さない", () => {
    expect(rule('.gph-step-chip > :is([data-test="step-prev-link"], [data-test="step-next"]):not([data-linked])')).toContain(
      "display: none",
    );
  });
});
