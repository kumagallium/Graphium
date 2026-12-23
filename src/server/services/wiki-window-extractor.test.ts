import { describe, expect, it } from "vitest";
import {
  buildWindowExtractorSystemPrompt,
  findUnusedRuns,
  parseWindowExtractorOutput,
  sanitizeFactText,
} from "./wiki-window-extractor";

const sentences = [
  "結晶シリコン太陽電池は最も普及している太陽電池である。",
  "実験室での最高変換効率は 26.7% に達している。",
  "市販モジュールの効率はそれより低い。",
];

describe("parseWindowExtractorOutput", () => {
  // 実モデルが、カンマでなく空白・読点・範囲で番号を書く回があった（複数のページに札が付く行ほど落ち、区間の一部が抜けた）
  it("番号の区切りが空白・読点・範囲でも読む", () => {
    const r = parseWindowExtractorOutput(
      ["2 1 | 1 | 空白で区切った札の行である。", "3、1 | 2 | 読点で区切った札の行である。", "1 | 1-2 | 範囲で書いた根拠の行である。", "1 | 1〜3 | 波線の範囲で書いた根拠の行である。"].join("\n"),
      3,
      sentences,
    );
    expect(r.badLines).toBe(0);
    expect(r.facts.map((f) => f.topics)).toEqual([[2, 1], [3, 1], [1], [1]]);
    expect(r.facts[2].quotes).toEqual([sentences[0], sentences[1]]);
    expect(r.facts[3].quotes).toEqual([sentences[0], sentences[1], sentences[2]]);
  });
  it("札の欄では範囲を埋めない・広すぎる範囲は両端だけ", () => {
    const r = parseWindowExtractorOutput("1-3 | 1 | 札の欄の範囲は両端だけを読む行である。", 3, sentences);
    expect(r.facts[0].topics).toEqual([1, 3]);
    const many = Array.from({ length: 12 }, (_, i) => `これは describe("parseWindowExtractorOutput", () => {
 番目の文として置いた文である。`);
    const wide = parseWindowExtractorOutput("1 | 2-9 | 広い範囲は両端だけを根拠にする行である。", 3, many);
    expect(wide.facts[0].quotes).toEqual([many[1], many[8]]);
  });
  it("番号の欄が病的に長くても速い", () => {
    const t0 = performance.now();
    parseWindowExtractorOutput(`${"1 ".repeat(4000)}| ${"2-".repeat(4000)}3 | 長い番号の欄を持つ行である。`, 3, sentences);
    expect(performance.now() - t0).toBeLessThan(50);
  });
  it("番号の重複・範囲外を除き、引用は番号順につなぐ", () => {
    const r = parseWindowExtractorOutput("2, 1, 2, 9, 3 | 3,1,1,7 | 効率についての話である。", 3, sentences);
    expect(r.facts).toEqual([
      { topics: [2, 1, 3], quotes: [sentences[0], sentences[2]], text: "効率についての話である。" },
    ]);
    expect(r.badLines).toBe(0);
  });

  it("0 は「合うページなし」で topics が空になる", () => {
    const r = parseWindowExtractorOutput("[0] | [1] | 広く普及している装置である。", 2, sentences);
    expect(r.facts[0].topics).toEqual([]);
  });

  it("形の違う行・番号の無い行は badLines に数える", () => {
    const r = parseWindowExtractorOutput("前置き\n9 | 1 | 範囲外の題を指した行\n1 | 9 | 範囲外の文を指した行\n\n1 | 1 | これはよい形の行である。", 2, sentences);
    expect(r.facts).toHaveLength(1);
    expect(r.badLines).toBe(3);
  });

  it("数値が引用に無く、近くの文にそろうときは指し直す", () => {
    const r = parseWindowExtractorOutput("1 | 1 | 最高効率は 26.7% である。", 1, sentences);
    expect(r.facts[0].quotes).toEqual([sentences[1]]);
    expect(r.repaired).toBe(1);
  });

  it("採らない行は badLines に数える", () => {
    const r = parseWindowExtractorOutput(
      "1 | 1 | |x| < 1 のとき収束する。\n1 | 1 | ## これは見出しになる行である。\n1 | 1 | 行列 [[1,2],[3,4]] の行列式は -2 である。\n1 | 1 | これはよい形の行である。",
      1,
      sentences,
    );
    expect(r.facts.map((x) => x.text)).toEqual(["これはよい形の行である。"]);
    expect(r.badLines).toBe(3);
  });
});

describe("sanitizeFactText の記法", () => {
  it.each([
    ["詳しくは[公式の資料](https://example.com/a_(b))を参照する。", "詳しくは公式の資料を参照する。"],
    ["図の通り![図](https://evil.example/x.png)効率が高い。", "図の通り効率が高い。"],
    ["本文[資料]( javascript:a())の文章である。", "本文資料の文章である。"],
    ["本文[資料](java\tscript:a())の文章である。", "本文資料の文章である。"],
    ["本文[資料](\u0001javascript:a())の文章である。", "本文資料の文章である。"],
    ["本文[資料](<javascript:a()>)の文章である。", "本文資料の文章である。"],
    ["本文[資料](\\\\e.example/p)の文章である。", "本文資料の文章である。"],
    ["本文[a]![図](https://e.example/i)(https://e.example)の文章である。", "本文aの文章である。"],
  ])("%s は URL だけを外す", (raw, expected) => {
    expect(sanitizeFactText(raw)).toBe(expected);
  });

  it.each([
    "|x| < 1 のとき収束する。",
    "$$E=mc^2$$ という式が成り立つ。",
    "行列 [[1,2],[3,4]] の行列式は -2 である。",
    "## これは見出しになる行である。",
    "```mermaid これは本文の文章である。",
    "~~~ これは本文の文章である。",
    "文の途中の```を含む文章である。",
    "偽の出典[[source:x|一節]]を持つ文章である。",
    "短い文。",
    "あ".repeat(2001),
  ])("%s は採らない", (raw) => {
    expect(sanitizeFactText(raw)).toBeNull();
  });
});

describe("科学の文は変えない", () => {
  it.each([
    "T<Tc では超伝導を示し、T>Tc では常伝導になる。",
    "E<Eg では吸収されず、E>Eg で吸収される。",
    "[Ru(bpy)3](PF6)2 は発光する。",
    "[Cu(NH3)4](OH)2 を加える。",
    "期待値 <x> と <r2> を求める。",
    "a<b かつ c>d のとき",
    "the case a<b and c>d holds",
    "p<a のとき x=1 となる。",
    "-40℃ まで動作する。",
    "- 40℃ まで動作する。",
    "> 90% の収率が得られた。",
    "−5 V を印加した。",
    "+3 価の鉄は安定である。",
    "#3 の試料を用いた。",
    "<A> は平均値である。",
    "期待値 <p> と <S> を比べる。",
    "a<b>c の順に大きい。",
    "条件 0<a かつ a<b = 2a を満たす必要がある。",
    "有意水準は p<a = 0.05 と定めた。",
    "- kT ln p が自由エネルギーに対応する。",
    "* p < 0.05 を有意とした。",
    "濃度は 10<sup>5</sup> を超え、H<sub>2</sub>O である。",
    "配布元は https://example.com/x である。",
  ])("%s", (text) => {
    expect(sanitizeFactText(text)).toBe(text);
  });
});

describe("崩れた行", () => {
  it.each([
    ["区切りのあとに空白", "1|" + " ".repeat(4000) + "x"],
    ["番号のあとに空白", "1" + " ".repeat(32000) + "x"],
    ["かっこの開きが続く", "1|1|" + "[".repeat(3990)],
    ["タグの開きが続く", "1|1|" + "<a".repeat(1990)],
    ["リンクの開きが続く", "1|1|" + "[](".repeat(1300)],
    ["属性の無いタグが続く", "1|1|" + "<a x ".repeat(790)],
    ["区切りが続くタグ", "1|1|<a" + " /".repeat(1990)],
  ])("%s でも 50ms 以内に終わる", (_name, line) => {
    const start = performance.now();
    parseWindowExtractorOutput(line, 2, sentences);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe("文の番号のずれの指し直し", () => {
  const parse = (output: string, source: string[]) => parseWindowExtractorOutput(output, 1, source);
  const ja = [
    "太陽電池は光を電気に変える装置である。",
    "リチウムイオン電池の負極には黒鉛が使われる。",
    "正極にはコバルト酸リチウムが広く使われる。",
    "電解液には有機溶媒が用いられる。",
  ];

  it("英語の資料に日本語の事実でも、数値と記号で 1 つ後ろに直す", () => {
    const en = [
      "The band gap decides how much light is absorbed.",
      "Doping lowers it twenty-fold, from 1.12 eV to 0.05 eV.",
      "Devices are usually sealed in glass.",
    ];
    const r = parse("1 | 1 | バンドギャップは1.12 eVから0.05 eVへ約20倍低下する。", en);
    expect(r.facts[0].quotes).toEqual([en[1]]);
    expect(r.repaired).toBe(1);
  });

  it("日本語どうしで 1 つ前を指していたら直す", () => {
    const r = parse("1 | 1 | リチウムイオン電池の負極材料は黒鉛である。", ja);
    expect(r.facts[0].quotes).toEqual([ja[1]]);
    expect(r.repaired).toBe(1);
  });

  it("正しい行は動かさない", () => {
    const r = parse("1 | 3 | 正極材料にはコバルト酸リチウムが使われる。", ja);
    expect(r.facts[0].quotes).toEqual([ja[2]]);
    expect(r.repaired).toBe(0);
  });

  it("同点なら直さない", () => {
    const source = ["装置の値は 42 である。", "何も書いていない文。", "別の値も 42 である。"];
    const r = parse("1 | 2 | 値は 42 と報告されている。", source);
    expect(r.facts[0].quotes).toEqual([source[1]]);
    expect(r.repaired).toBe(0);
  });

  const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliett", "kilo", "lima"];
  const source = words.map((w) => `The ${w} item.`);
  const blank = (n: number) => `1 | ${n} | これは手がかりの無い事実の行である。`;

  it("同じずれを前後 3 行まで広げる", () => {
    const r = parse([1, 2, 3, 4].map(blank).concat("1 | 5 | foxtrot の項目である。", [6, 7, 8, 9].map(blank)).join("\n"), source);
    expect(r.facts.map((f) => words.findIndex((w) => f.quotes[0].includes(w)) + 1)).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 9]);
    expect(r).toMatchObject({ repaired: 1, propagated: 6 });
  });

  it("手がかりの合う行と、番号が続かない行で止まる", () => {
    const r = parse([blank(2), "1 | 3 | foxtrot は使わず charlie の項目である。", "1 | 4 | echo の項目である。", blank(5), blank(9)].join("\n"), source);
    expect(r.facts.map((f) => f.quotes[0])).toEqual([source[1], source[2], source[4], source[5], source[8]]);
    expect(r).toMatchObject({ repaired: 1, propagated: 1 });
  });

  it("範囲はまとめてずれる", () => {
    const r = parse("1 | 3-4 | echo と foxtrot の項目である。", source);
    expect(r.facts[0].quotes).toEqual([source[4], source[5]]);
  });

  it("長い入力でも速い", () => {
    const many = Array.from({ length: 500 }, (_, i) => `文 ${i} 番の長い装置の説明である ${"word ".repeat(30)}`);
    const text = "漢字の並びを持つ長い事実である word ".repeat(40);
    const output = Array.from({ length: 500 }, (_, i) => `1 | ${i + 1} | ${text}`).join("\n");
    const start = performance.now();
    parse(output, many);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("findUnusedRuns", () => {
  const all = Array.from({ length: 20 }, (_, i) => `文${i + 1}`);
  const used = (...ids: number[]) => [{ topics: [1], quotes: ids.map((i) => all[i - 1]), text: "事実" }];
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  it("5 文の続きは数えず、6 文からを返す", () => {
    expect(findUnusedRuns(all, used(...range(1, 8), ...range(14, 20)))).toEqual([]);
    expect(findUnusedRuns(all, used(...range(1, 7), ...range(14, 20)))).toEqual([range(8, 13)]);
  });

  it("複数の区間を全部返す", () => {
    expect(findUnusedRuns(all, used(7, 14))).toEqual([range(1, 6), range(8, 13), range(15, 20)]);
  });

  it("12 文未満の区間では返さない", () => {
    expect(findUnusedRuns(all.slice(0, 11), [])).toEqual([]);
    expect(findUnusedRuns(all.slice(0, 12), [])).toEqual([range(1, 12)]);
  });
});

describe("buildWindowExtractorSystemPrompt", () => {
  it("言語に合わせて指示と例を変える", () => {
    expect(buildWindowExtractorSystemPrompt("ja")).toContain("written in Japanese");
    expect(buildWindowExtractorSystemPrompt("ja")).toContain("結晶シリコン");
    expect(buildWindowExtractorSystemPrompt("en")).toContain("written in English");
    expect(buildWindowExtractorSystemPrompt("en")).not.toContain("結晶シリコン");
  });
});
