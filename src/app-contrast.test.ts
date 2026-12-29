// 補助の文字の色（--ink-3・--ink-4）が、どの紙の上でも読める濃さ（4.5:1）を保つことを確かめる
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");

/** その宣言のかたまりにある scene token（紙と文字）を読む */
function tokensOf(selector: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  let from = css.indexOf(`${selector} {`);
  while (from !== -1) {
    const body = css.slice(from, css.indexOf("}", from));
    for (const m of body.matchAll(/--((?:paper|ink)(?:-\d)?):\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g)) {
      out[m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])];
    }
    from = css.indexOf(`${selector} {`, from + 1);
  }
  return out;
}

/** oklch の相対輝度（sRGB に収めてから） */
function luminance([l, c, h]: number[]): number {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (v: number) => Math.min(1, Math.max(0, v));
  return (
    0.2126 * clip(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S) +
    0.7152 * clip(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S) +
    0.0722 * clip(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)
  );
}

function contrast(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = tokensOf(":root");
const dark = { ...light, ...tokensOf(':root[data-theme="dark"]') };
const MODES = {
  明るい: light,
  "明るい・高コントラスト": { ...light, ...tokensOf(':root[data-color-mode="high-contrast"]') },
  "明るい・白い紙": { ...light, ...tokensOf(':root[data-color-mode="white-paper"]') },
  暗い: dark,
  "暗い・高コントラスト": { ...dark, ...tokensOf(':root[data-theme="dark"][data-color-mode="high-contrast"]') },
};

describe("補助の文字の濃さ", () => {
  it("色の宣言を読めている（読めないと下の確かめが空になる）", () => {
    expect(Object.keys(light).sort()).toEqual(["ink", "ink-2", "ink-3", "ink-4", "paper", "paper-2", "paper-3"]);
    expect(dark["ink-4"]).not.toEqual(light["ink-4"]);
    expect(MODES["明るい・高コントラスト"]["ink-4"]).not.toEqual(light["ink-4"]);
    expect(MODES["明るい・白い紙"].paper).not.toEqual(light.paper);
  });

  for (const [name, tokens] of Object.entries(MODES)) {
    for (const ink of ["ink-3", "ink-4"]) {
      it(`${name}: ${ink} はどの紙の上でも 4.5:1 以上`, () => {
        for (const paper of ["paper", "paper-2", "paper-3"]) {
          expect(contrast(tokens[ink], tokens[paper]), paper).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }
});
