import { describe, expect, it } from "vitest";
import {
  DEFAULT_GB_VARS,
  baseStyleInsertIndex,
  customBlockBaseCss,
  gbVarsFromReader,
  hostContextStyles,
  hostStyleVariablesFor,
  isSafeCssValue,
  panelHtmlFor,
  withCustomBlockBaseStyle,
} from "./base-style";

describe("customBlockBaseCss", () => {
  it("値が渡らなければ見本の値を :root に入れる", () => {
    const css = customBlockBaseCss();
    expect(css).toContain(`--gb-fg: ${DEFAULT_GB_VARS.fg};`);
    expect(css).toContain("--gb-accent-ink: #2c5233;");
    expect(css).toContain("--gb-radius: 8px;");
    expect(css).toContain("--gb-warn:");
    expect(css).toContain("--gb-danger:");
  });

  it("渡した値を使い、渡さない変数は既定値のまま", () => {
    const css = customBlockBaseCss({ fg: "oklch(0.278 0.04 148.1)", bg: "#000" });
    expect(css).toContain("--gb-fg: oklch(0.278 0.04 148.1);");
    expect(css).toContain("--gb-bg: #000;");
    expect(css).toContain(`--gb-muted: ${DEFAULT_GB_VARS.muted};`);
  });

  it("危ない値（} ; < 改行 url() など）は落として既定値にする", () => {
    for (const bad of ["red; } body { display:none", "red</style><script>", "a\nb", "url(http://x)", "red /* x */", '"unclosed', `"'"'`]) {
      const css = customBlockBaseCss({ fg: bad, font: bad });
      expect(css, bad).toContain(`--gb-fg: ${DEFAULT_GB_VARS.fg};`);
      expect(css, bad).not.toContain("display:none");
      expect(css, bad).not.toContain("</style>");
    }
    expect(isSafeCssValue("#fff")).toBe(true);
    expect(isSafeCssValue('Inter, "Hiragino Sans", sans-serif')).toBe(true);
    expect(isSafeCssValue(`"it's" , 'a"b'`)).toBe(true);
    expect(isSafeCssValue(`"'"'`)).toBe(false);
    expect(isSafeCssValue(42)).toBe(false);
  });

  it(":root 以外の規則はすべて :where で始まる（詳細度 0）", () => {
    const body = customBlockBaseCss().replace(/^:root \{[^}]*\}/, "");
    const rules = body.split("\n").filter((l) => l.trim().length > 0 && /^[^\s]/.test(l));
    expect(rules.length).toBeGreaterThan(10);
    for (const r of rules) expect(r.startsWith(":where("), r).toBe(true);
  });

  it("範囲を絞る: 入力欄は文字の種類だけ・width:100% は .gb-row の直下と textarea・表は .gb-result と .gb-table だけ", () => {
    const css = customBlockBaseCss();
    const rules = css.split(/\}\n/).map((r) => r + "}");
    const rule = (head: string) => rules.find((l) => l.trimStart().startsWith(head)) ?? "";
    const fieldRule = rules.find((l) => l.includes("border-radius: var(--gb-radius); padding: 5px 8px; box-sizing") && l.includes('type="number" i'))!;
    expect(fieldRule).toContain("input:not([type])");
    expect(fieldRule.split("{")[0]).not.toMatch(/checkbox|radio|range|color|file/);
    const widthRule = rules.find((l) => l.includes(".gb-row > select"))!;
    expect(widthRule).toContain("{ width: 100%; }");
    expect(widthRule).toContain("textarea");
    expect(css).not.toMatch(/:where\(input[^)]*\) \{[^}]*width: 100%/);
    expect(rule(":where(table)")).toBe(":where(table) { font-size: 13px; }");
    expect(css).toContain(":where(.gb-result table, table.gb-table) { border-collapse: collapse; width: 100%; }");
    expect(css).toContain('input[type="submit" i]');
    expect(css).toContain("box-sizing: border-box; background: transparent");
    expect(css).toContain("accent-color: var(--gb-accent)");
    expect(css).toContain(":focus-visible { outline: 2px solid var(--gb-accent); outline-offset: 1px; }");
    expect(css).toContain(":where(h1) { font-size: 16px; }");
    expect(css).toContain(":where(h2) { font-size: 15px; }");
  });
});

describe("withCustomBlockBaseStyle", () => {
  const css = "X{}";
  const tag = "<style data-graphium-base>X{}</style>";
  const ms = (f: () => void) => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };

  it("doctype の閉じ > の直後に入れる（作者の <style> より前）", () => {
    const html = "<!doctype html><html><head><meta charset=utf-8><style>p{}</style></head><body></body></html>";
    const out = withCustomBlockBaseStyle(html, css);
    expect(out.startsWith(`<!doctype html>${tag}<html>`)).toBe(true);
    expect(out.indexOf(tag)).toBeLessThan(out.indexOf("<style>p{}"));
  });

  it("doctype は大文字小文字を問わない。前のコメント・XML 宣言・BOM・空白を読み飛ばす", () => {
    expect(withCustomBlockBaseStyle("<!DOCTYPE html><p>x</p>", css)).toBe(`<!DOCTYPE html>${tag}<p>x</p>`);
    expect(withCustomBlockBaseStyle("﻿ <!-- a --><?xml version=\"1.0\"?>\n<!doctype html><p>", css)).toBe(
      `﻿ <!-- a --><?xml version="1.0"?>\n<!doctype html>${tag}<p>`,
    );
  });

  it("doctype が無ければ、読み飛ばした位置（最初の実体の直前）。<head> は探さない", () => {
    expect(withCustomBlockBaseStyle("<!-- c --><html><head></head></html>", css)).toBe(`<!-- c -->${tag}<html><head></head></html>`);
    expect(withCustomBlockBaseStyle("<p>x</p>", css)).toBe(`${tag}<p>x</p>`);
  });

  it("コメント・スクリプトの文字列の中の <head> には差し込まない", () => {
    const a = "<!doctype html><!-- <head> --><html><body>x</body></html>";
    expect(withCustomBlockBaseStyle(a, css).indexOf(tag)).toBe("<!doctype html>".length);
    const b = '<html><script>var s = "<head>";</script></html>';
    expect(withCustomBlockBaseStyle(b, css).startsWith(tag)).toBe(true);
  });

  it("閉じていないコメント・宣言は手前、閉じていない doctype は先頭", () => {
    expect(baseStyleInsertIndex("<!-- open")).toBe(0);
    expect(baseStyleInsertIndex("  <?xml")).toBe(2);
    expect(baseStyleInsertIndex("<!doctype html")).toBe(0);
  });

  it("二重に入れない。本文に文字列として含まれるだけなら飛ばさない", () => {
    const once = withCustomBlockBaseStyle("<!doctype html><html></html>", css);
    expect(withCustomBlockBaseStyle(once, css)).toBe(once);
    const mention = "<!doctype html><p>data-graphium-base</p>";
    expect(withCustomBlockBaseStyle(mention, css)).toContain(tag);
  });

  it("最悪形でも 50 ms 以内に終わる", () => {
    const worst = [
      "<head ".repeat(80000),
      "<!--".repeat(100000),
      "<!--" + "x".repeat(500000),
      "<!doctype " + "x".repeat(500000),
      "<!---->".repeat(70000),
      " ".repeat(500000),
    ];
    for (const w of worst) expect(ms(() => withCustomBlockBaseStyle(w, css)), w.slice(0, 12)).toBeLessThan(50);
  });
});

describe("枠に渡す HTML と hostContext", () => {
  it("自作の HTML（htmlSource あり）には差し込み、つないだ画面（なし）には差し込まない", () => {
    expect(panelHtmlFor("<p>x</p>")).toContain("data-graphium-base");
    expect(panelHtmlFor("<p>x</p>")!.endsWith("<p>x</p>")).toBe(true);
    expect(panelHtmlFor(undefined)).toBeUndefined();
  });

  it("hostContext.styles.variables を渡す", () => {
    const s = hostContextStyles({ fg: "#111" });
    expect(s.variables["--color-text-primary"]).toBe("#111");
    expect(Object.keys(s.variables)).toContain("--font-sans");
  });
});

describe("テーマの読み取り", () => {
  it("アプリの変数を --gb-* に対応させる。読めない・危ない値は入れない", () => {
    const table: Record<string, string> = {
      "--color-foreground": " oklch(0.2 0.04 148) ",
      "--color-border": "red; }",
      "--forest-ink": "#123",
      "--amber-ink": "oklch(0.42 0.12 55)",
      "--rose-ink": "oklch(0.40 0.13 25)",
    };
    const vars = gbVarsFromReader((n) => table[n] ?? "");
    expect(vars.fg).toBe("oklch(0.2 0.04 148)");
    expect(vars.border).toBeUndefined();
    expect(vars["accent-ink"]).toBe("#123");
    expect(vars.warn).toBe("oklch(0.42 0.12 55)");
    expect(vars.danger).toBe("oklch(0.40 0.13 25)");
    expect(vars.font).toContain("sans-serif");
  });

  it("MCP Apps の標準の変数名に、対応する値だけ入れる", () => {
    const v = hostStyleVariablesFor({ fg: "#111" });
    expect(v["--color-text-primary"]).toBe("#111");
    expect(v["--font-sans"]).toBe(DEFAULT_GB_VARS.font);
    expect(Object.keys(v)).toHaveLength(9);
  });
});
