import { describe, expect, it } from "vitest";
import {
  closeWrappedCitations,
  formatSourceCitation,
  parseSourceCitations,
  passageAppearsIn,
  stripCitationPassages,
  unwrapPassage,
} from "./source-citations";

describe("source-citations", () => {
  it("一節の有無どちらの引用も読む", () => {
    expect(parseSourceCitations("A。[[source:n1]] B。[[source:pdf:x|焼成は 230 度]]")).toEqual([
      { raw: "[[source:n1]]", sourceId: "n1" },
      { raw: "[[source:pdf:x|焼成は 230 度]]", sourceId: "pdf:x", passage: "焼成は 230 度" },
    ]);
  });

  it("論文の一節の [12] や表の | が入っていても引用ごと読める", () => {
    const body = "文。[[source:pdf:x|as reported in [12], the loss | gain was 3%]] 次。[[source:n]]";
    expect(parseSourceCitations(body)).toEqual([
      { raw: "[[source:pdf:x|as reported in [12], the loss | gain was 3%]]", sourceId: "pdf:x", passage: "as reported in [12], the loss | gain was 3%" },
      { raw: "[[source:n]]", sourceId: "n" },
    ]);
  });

  it("一節に引用の終わりの印が入ったら外す・一節を外した本文に戻せる", () => {
    expect(formatSourceCitation("a", "x ]] z")).toBe("[[source:a|x z]]");
    expect(formatSourceCitation("a", "see [3]")).toBe("[[source:a|see [3]]]");
    expect(parseSourceCitations(formatSourceCitation("a", "see [3]"))[0].passage).toBe("see [3]");
    // AI が書いた「一節が ] で終わる」引用も、末尾の ] を一節に含めて読む（本文に ] を残さない）
    const body = "文。[[source:p|to more recent ALIGNN [ 14 ]]]。次。[[source:q]]";
    expect(parseSourceCitations(body).map((c) => c.passage)).toEqual(["to more recent ALIGNN [ 14 ]", undefined]);
    expect(stripCitationPassages(body)).toBe("文。[[source:p]]。次。[[source:q]]");
    expect(formatSourceCitation("a", "  ")).toBe("[[source:a]]");
    expect(stripCitationPassages("文。[[source:a|一節]]")).toBe("文。[[source:a]]");
  });

  it("PDF の行末のハイフン・ダッシュの字形・空白と改行の違いは吸収する", () => {
    const pdf = "couples the pretrained TabPFN trans-\nformer with graph neural network (GNN)-derived embeddings";
    expect(passageAppearsIn("couples the pretrained TabPFN transformer with graph neural network", pdf)).toBe(true);
    expect(passageAppearsIn("Al‐Siの共晶組成でリボン試料を作製し", "Al-Si の共晶組成でリボン試料を作製し、")).toBe(true);
  });

  it("参照番号の脱落と、末尾の句読点の違いは吸収する", () => {
    expect(passageAppearsIn("信頼は 54% に落ち込みました。", "信頼は 54% に落ち込みました[8]。最も一般的な")).toBe(true);
    expect(passageAppearsIn("MGM and CAP mitigate the identified failure modes.", "MGM and CAP mitigate the identified failure modes, while MMPFN")).toBe(true);
  });

  it("「…」での省略・言い換え・短すぎる一節は見つからない扱い", () => {
    const src = "プロダクトデベロッパーは、AI を活用して定型作業を減らす。AI 生成コードは同僚が書いたかのようにレビューする。";
    expect(passageAppearsIn("プロダクトデベロッパーは、AI を活用して定型作業… AI 生成コードは同僚が書いたかのようにレビューする", src)).toBe(false);
    expect(passageAppearsIn("AI", src)).toBe(false);
  });
});

describe("AI が一節のまわりに付けた余分な印", () => {
  /** 置き換える前の書き方（結果を変えていないことを確かめる） */
  const plainUnwrap = (passage: string): string | undefined => {
    const m = passage.match(/^<*\s*([\s\S]*?)[\s>\]]*$/);
    return m && m[1] && m[1] !== passage ? m[1] : undefined;
  };
  const plainClose = (text: string) => text.replace(/(\[\[source:[^\]|\n]+\|<[^<>\n]*>\])(?!\])/g, "$1]");
  /** 種を決めた乱数で、記号の並びを作る */
  const samples = (parts: string[], count: number, length: number): string[] => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    return Array.from({ length: count }, () => Array.from({ length: next(length) }, () => parts[next(parts.length)]).join(""));
  };
  const within = (ms: number, label: string, run: () => unknown) => {
    const t = performance.now();
    run();
    expect(performance.now() - t, label).toBeLessThan(ms);
  };

  it("山かっこの囲みと、末尾の余分な ] を外す（外すものが無ければ undefined）", () => {
    expect(unwrapPassage("<焼成は 230 度>")).toBe("焼成は 230 度");
    expect(unwrapPassage("焼成は 230 度]")).toBe("焼成は 230 度");
    expect(unwrapPassage("< 焼成は 230 度 >]")).toBe("焼成は 230 度");
    expect(unwrapPassage("焼成は 230 度>")).toBe("焼成は 230 度");
    expect(unwrapPassage("焼成は 230 度")).toBeUndefined();
    expect(unwrapPassage("<>")).toBeUndefined();
    expect(unwrapPassage("")).toBeUndefined();
    // 途中の山かっこ・] はそのまま
    expect(unwrapPassage("<a [1] <b> c>")).toBe("a [1] <b> c");
  });

  it("外し方は、置き換える前の正規表現と同じ（総当たり）", () => {
    for (const s of samples(["<", ">", "]", " ", "\n", "\u3000", "a", "[", "焼"], 60_000, 12)) {
      expect(unwrapPassage(s), JSON.stringify(s)).toBe(plainUnwrap(s));
    }
  });

  it("`]` 1 つで閉じた山かっこの引用を `]]` に直す（置き換える前の正規表現と同じ）", () => {
    expect(closeWrappedCitations("a [[source:s|<一節>]。b")).toBe("a [[source:s|<一節>]]。b");
    expect(closeWrappedCitations("a [[source:s|<一節>]]。b")).toBe("a [[source:s|<一節>]]。b");
    expect(closeWrappedCitations("a [[source:s|一節]。b")).toBe("a [[source:s|一節]。b");
    for (const s of samples(["[[source:", "|<", "|", "<", ">", ">]", "]", "\n", "a", "。"], 40_000, 16)) {
      expect(closeWrappedCitations(s), JSON.stringify(s)).toBe(plainClose(s));
    }
  });

  it("途中に空白や ] が長く並ぶ一節・閉じの無い開きの並びでも、すぐ終わる", () => {
    const n = 200_000;
    within(1000, "空白の並び", () => expect(unwrapPassage(`a${" ".repeat(n)}a${" ".repeat(n)}a`)).toBeUndefined());
    within(1000, "] の並び", () => expect(unwrapPassage(`a${"]".repeat(n)}a`)).toBeUndefined());
    within(1000, "> の並び", () => expect(unwrapPassage(`<a${">".repeat(n)}a>`)).toBe(`a${">".repeat(n)}a`));
    within(1000, "開きの並び", () => closeWrappedCitations("[[source:".repeat(40_000)));
  });
});

describe("passageAppearsIn: 同じ資料に何件も照らす", () => {
  it("資料が替われば結果も替わる", () => {
    expect(passageAppearsIn("alpha beta gamma", "xx alpha beta gamma")).toBe(true);
    expect(passageAppearsIn("alpha beta gamma", "別の資料の文")).toBe(false);
    expect(passageAppearsIn("alpha beta gamma", "xx alpha beta gamma")).toBe(true);
  });

  it("長い資料に大量の引用を照らしてもすぐ終わる", () => {
    const source = "あいうえお abc [1] def。".repeat(5_000);
    const t = performance.now();
    let found = 0;
    for (let i = 0; i < 10_000; i++) if (passageAppearsIn("あいうえお abc def", source)) found++;
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(found).toBe(10_000);
  });
});
