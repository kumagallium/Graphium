// @vitest-environment jsdom
// 図の書き間違いを、行番号つきの短い文にすることの回帰テスト

import { describe, it, expect, afterEach } from "vitest";
import { getLocale, syncLocale } from "../../i18n";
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
});
