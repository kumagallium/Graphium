// 見本モードの高さの指定が、Tailwind の h-dvh に負けない層にあることを確かめる
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** その宣言を囲んでいる @layer の名前（囲まれていなければ null） */
function layerOf(selector: string): string | null {
  const at = css.indexOf(`${selector} {`);
  expect(at, `${selector} が app.css に無い`).toBeGreaterThan(-1);
  const open: string[] = [];
  let from = 0;
  for (let i = 0; i < at; i++) {
    if (css[i] === "{") open.push(css.slice(from, i).trim());
    if (css[i] === "}") open.pop();
    if (css[i] === "{" || css[i] === "}" || css[i] === ";") from = i + 1;
  }
  const layer = open.find((head) => head.startsWith("@layer"));
  return layer ? layer.replace("@layer", "").trim() : null;
}

describe("見本モードの高さ", () => {
  it("囲んでいる層を読めている（読めないと下の確かめが空になる）", () => {
    expect(layerOf("html[data-demo] body")).toBe("base");
  });

  it("帯の分を引く指定が base 層に無い（base は utilities の h-dvh に必ず負け、下が 36px 切れる）", () => {
    expect([null, "utilities"]).toContain(layerOf("html[data-demo] .h-dvh"));
  });

  it("body を下げる量と、枠を縮める量が同じ", () => {
    const pad = css.match(/html\[data-demo\] body \{[^}]*padding-top:\s*([\d.]+rem)/)?.[1];
    const cut = css.match(/html\[data-demo\] \.h-dvh \{[^}]*calc\(100dvh - ([\d.]+rem)\)/)?.[1];
    expect(pad).toBeTruthy();
    expect(cut).toBe(pad);
  });
});
