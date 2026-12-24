// @vitest-environment jsdom
// 図の書き間違いを、行番号つきの短い文にすることの回帰テスト

import { describe, it, expect, afterEach } from "vitest";
import { getLocale, syncLocale } from "../../i18n";
import { stripMermaidConfig } from "../../lib/mermaid-render";
import { mermaidErrorLine, mermaidErrorText } from "./MermaidFigure";

const initial = getLocale();
afterEach(() => syncLocale(initial));

const failed = (message: string) => ({ ok: false as const, reason: "failed" as const, message });

describe("図の誤りの文", () => {
  it("行番号が読めれば「N 行目が読めません」にし、原文は文に混ぜない", () => {
    syncLocale("ja");
    const text = mermaidErrorText(failed("Parse error on line 2: ... Expecting 'SQE'"), "flowchart TD\nA[x --> B");
    expect(text).toBe("2 行目が読めません");
  });

  it("行番号が無ければ、描けなかったことだけを出す", () => {
    syncLocale("ja");
    expect(mermaidErrorText(failed("No diagram type detected"), "x")).toBe("図として描けませんでした");
  });

  it("解析器が数えない行（先頭の設定・%% の注釈）を足して、書いた文の行番号にする", () => {
    const source = "---\ntitle: a\n---\n%% 注釈\nflowchart TD\n\n%% 注釈\nA[x --> B";
    expect(mermaidErrorLine("Parse error on line 2:", source)).toBe(8);
  });

  it("複数行の %%{init}%% があっても、書いた文の行番号にする", () => {
    const head = "%%{init: {\n  'theme': 'base'\n}}%%\nflowchart TD\nA-->B\nC[x] ]\nD-->E";
    expect(mermaidErrorLine("Lexical error on line 3.", head)).toBe(6);
    // 文の途中の指示も同じ
    const middle = "flowchart TD\n%%{init: {\n 'theme': 'base'\n}}%%\nA-->B\nC[x] ]\nD-->E";
    expect(mermaidErrorLine("Lexical error on line 4.", middle)).toBe(6);
  });

  it("空行のあとの frontmatter があっても、書いた文の行番号にする", () => {
    const source = "\n\n---\ntitle: a\n---\nflowchart TD\nA-->B\nC[x] ]\nD-->E";
    expect(mermaidErrorLine("Lexical error on line 3.", source)).toBe(8);
  });

  it("文の終わりより後ろを指されたら、書いた最後の行にする", () => {
    expect(mermaidErrorLine("Parse error on line 4:", "flowchart TD\nA-->B\nC[x --> D")).toBe(3);
  });

  // mermaid の版を上げて解析器の数え方が変わったら、ここで気づく
  it("実際の解析器が返す行番号が、書いた文の行になる", { timeout: 60_000 }, async () => {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({ startOnLoad: false });
    const bad = "C[x] ]\nD-->E";
    const cases: [source: string, line: number][] = [
      [`%%{init: {\n  'theme': 'base'\n}}%%\nflowchart TD\nA-->B\n${bad}`, 6],
      [`\n\n---\ntitle: a\n---\nflowchart TD\nA-->B\n${bad}`, 8],
      [`---\ntitle: a\n---\n%% 注釈\nflowchart TD\n\n%% 注釈\n${bad}`, 8],
      // flowchart は } の後ろの空行を詰めてから数える
      [`flowchart TD\nA{x}\n\n\nA-->B\n${bad}`, 6],
      ["sequenceDiagram\n\nA->>B: {x}\n\nA->>B x\nA->>B: y", 5],
    ];
    for (const [source, line] of cases) {
      const error = await mermaid.parse(stripMermaidConfig(source)).then(
        () => null,
        (e: Error) => e,
      );
      expect(mermaidErrorLine(error?.message ?? "", source), source).toBe(line);
    }
  });
});
