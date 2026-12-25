// 閉じの無い開きが並んでも固まらないこと・結果が元の正規表現と同じこと
import { describe, expect, it, vi } from "vitest";
import { inlineTokens } from "./inline-tokens";
import {
  boundedStarts,
  bracketRefStarts,
  delimitedStarts,
  dropTrailingComment,
  dropTrailingNewlines,
  joinLines,
  lineLabelStarts,
  linearRegExp,
  linkReader,
  pairedStarts,
  replaceDelimited,
  sourceLabelStarts,
  taggedSpanStarts,
  trimChars,
  trimTrailingDotsAndSpaces,
  wrappedCitationStarts,
} from "./linear-scan";
import { parseClosedHeadingLine, parseHeadingLine } from "./markdown-heading-line";
import { SOURCE_CITATION_RE } from "./source-citations";
import { jsonrepair, MAX_REPAIR_CHARS } from "./bounded-json-repair";

// 総当たりと長い入力を回すので、混んだ端末では時間がかかる
vi.setConfig({ testTimeout: 60_000 });

const CITATION = /\[\[source:([^\]|]+?)(?:\|((?:[^\]]|\](?=[^\]])|\](?=\]\](?!\])))*?))?\]\](?!\])/g;
const TOKEN =
  /\[\[((?:[^\]]|\](?!\])|\](?=\]\](?!\])))+?)\]\](?!\])|\[([^\]]+?)\]\(((?:[^()]|\([^()]*\))+?)\)|\*\*([^*]+?)\*\*|\*([^*\s](?:[^*]*?[^*\s])?)\*|`([^`]+?)`|<(sup|sub)(?:\s[^<>]*)?>(?:(?!<\/?(?:sup|sub)\b)[^\n])+?<\/\7\s*>/gi;
const REF = /\[\[((?:[^\]]|\](?!\])|\](?=\]\](?!\])))+?)\]\](?!\])/g;
const PAREN = /\\\(([\s\S]+?)\\\)/g;

/** 種を決めた乱数で、記号の並びを作る */
function samples(parts: string[], count: number, length: number): string[] {
  let seed = 1;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  return Array.from({ length: count }, () =>
    Array.from({ length: next(length) }, () => parts[next(parts.length)]).join(""),
  );
}
const groups = (m: ArrayLike<unknown> & { index?: number }) => [m.index, ...Array.from({ length: 8 }, (_, i) => m[i])];
const within = (ms: number, label: string, run: () => unknown) => {
  const t = performance.now();
  run();
  expect(performance.now() - t, label).toBeLessThan(ms);
};

describe("結果は元の正規表現と同じ", () => {
  it("引用・参照・数式の区切り", () => {
    const ref = linearRegExp(REF, (t) => bracketRefStarts(t));
    const paren = linearRegExp(PAREN, delimitedStarts("\\(", "\\)"));
    for (const s of samples(["[[source:", "[[", "]]", "]", "[", "|", "a", " ", "\n", "?|", "\\(", "\\)"], 20000, 14)) {
      expect([...s.matchAll(SOURCE_CITATION_RE)].map(groups), s).toEqual([...s.matchAll(CITATION)].map(groups));
      expect(s.replace(ref, "<$1>"), s).toBe(s.replace(REF, "<$1>"));
      expect(s.replace(paren, "<$1>"), s).toBe(s.replace(PAREN, "<$1>"));
    }
  });

  it("中身に入れない文字で終わる形・開きと閉じの組", () => {
    const CLAIM = /\[\[claim:([^\]]+?)\]\]/g;
    const WEB = /\]\((https?:\/\/[^)\s]+)\)/g;
    const SCRIPT = /<(sup|sub)>([\s\S]*?)<\/\1>/g;
    const claim = linearRegExp(CLAIM, boundedStarts("[[claim:", /\]/, "]]"));
    const web = linearRegExp(WEB, boundedStarts("](http", /[)\s]/, ")"));
    const script = linearRegExp(SCRIPT, pairedStarts([["<sup>", "</sup>"], ["<sub>", "</sub>"]]));
    for (const s of samples(["[[claim:", "]]", "]", "[", "a", " ", "\n"], 20000, 12)) {
      expect([...s.matchAll(claim)].map(groups), s).toEqual([...s.matchAll(CLAIM)].map(groups));
    }
    for (const s of samples(["](http", "](", "s", "://", ")", "a", " ", "\n", "]"], 20000, 12)) {
      expect([...s.matchAll(web)].map(groups), s).toEqual([...s.matchAll(WEB)].map(groups));
    }
    for (const s of samples(["<sup>", "</sup>", "<sub>", "</sub>", "<", ">", "a", "\n"], 20000, 12)) {
      expect([...s.matchAll(script)].map(groups), s).toEqual([...s.matchAll(SCRIPT)].map(groups));
    }
  });

  it("行の中の切り分け", () => {
    const parts = ["[[", "]]", "]", "[", "(", ")", "](", "a", " ", "\n", "*", "**", "`", "<sup>", "</sup>", "<sub ", "</sub >", ">", "<"];
    for (const s of samples(parts, 30000, 16)) {
      expect([...inlineTokens(s)].map(groups), s).toEqual([...s.matchAll(TOKEN)].map(groups));
    }
  });

  it("見出し", () => {
    for (const s of samples(["#", "##", " ", "\u3000", "\r", "\u2028", "a", "b", "\t"], 20000, 10)) {
      for (const [re, max, closing] of [
        [/^(#{1,6})\s+(.+?)\s*#*\s*$/, 6, true],
        [/^(#{1,3})\s+(.+?)\s*$/, 3, false],
      ] as const) {
        const m = re.exec(s);
        // 字下げを許さない読み方（ナレッジの本文）は、# で始まる行だけを渡している
        const got = closing ? (s.startsWith("#") ? parseClosedHeadingLine(s) : null) : parseHeadingLine(s, max);
        expect(got, JSON.stringify(s)).toEqual(m ? { level: m[1].length, text: m[2] } : null);
      }
    }
  });
});

describe("長い並びで固まらない", () => {
  const n = 400_000;
  const rep = (u: string) => u.repeat(Math.ceil(n / u.length));

  it("引用・切り分け・見出し", () => {
    for (const s of [rep("[[source:"), rep("[[source:a|"), `${rep("[[source:a|")}]]]]`, rep("[["), rep("["), rep("![")]) {
      within(2000, s.slice(0, 12), () => s.replace(SOURCE_CITATION_RE, ""));
    }
    for (const s of [rep("["), rep("[["), rep("[\t"), rep("[a]("), `${rep("[")}](${rep("x")})`, `${rep("[[a")}]]]]`, rep("<sup>")]) {
      within(2000, s.slice(0, 12), () => [...inlineTokens(s)]);
    }
    within(2000, "heading", () => parseClosedHeadingLine(`## x${" ".repeat(n)}y`));
  });

  it("終わりの無い開きが並ぶ形（中身に入れない文字・開きと閉じの組）", () => {
    const n = 100_000;
    const claim = linearRegExp(/\[\[claim:([^\]]+?)\]\]/g, boundedStarts("[[claim:", /\]/, "]]"));
    const web = linearRegExp(/\]\((https?:\/\/[^)\s]+)\)/g, boundedStarts("](http", /[)\s]/, ")"));
    const script = linearRegExp(/<(sup|sub)>([\s\S]*?)<\/\1>/g, pairedStarts([["<sup>", "</sup>"], ["<sub>", "</sub>"]]));
    within(3000, "閉じが 1 つも無い", () => expect([..."[[claim:".repeat(n).matchAll(claim)]).toEqual([]));
    within(3000, "最後の 1 つだけ形が違う", () => expect([...("[[claim:".repeat(n) + "a]b").matchAll(claim)]).toEqual([]));
    within(3000, "リンク", () => expect([..."](https://a".repeat(n).matchAll(web)]).toEqual([]));
    within(3000, "上付き", () => expect([...("</sup>" + "<sup>".repeat(n)).matchAll(script)]).toEqual([]));
    within(3000, "違う組の閉じ", () => expect([...("<sup>".repeat(n) + "</sub>").matchAll(script)]).toEqual([]));
  });

  it("長すぎる壊れた JSON は直さない", () => {
    within(3000, "repair", () => expect(() => jsonrepair(`{${'"'.repeat(MAX_REPAIR_CHARS)}`)).toThrow());
    expect(JSON.parse(jsonrepair("{a:1,}"))).toEqual({ a: 1 });
  });
});

describe("字下げのある見出し行（チャットの図の題・検索の主題）", () => {
  const re = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

  it("結果は元の正規表現と同じ", () => {
    const lines = [
      "", "#", "# ", "#  ", "# a", "## a ##", "  ## a ##  ", "   # x", "    # x", "# C#", "# ###", "#   ###",
      "####### x", "#a", "a # b", "　## 全角の字下げ", "# a\r", "# \r a", "# a\u2028b", "#\t見出し\t#",
    ];
    for (const s of lines) {
      const m = re.exec(s);
      expect(parseClosedHeadingLine(s), JSON.stringify(s)).toEqual(m ? { level: m[1].length, text: m[2] } : null);
    }
  });

  it("30 万字の 1 行がすぐ終わる", () => {
    within(3000, "heading", () => parseClosedHeadingLine(`# x${" ".repeat(300_000)}y`));
    within(3000, "blank", () => parseClosedHeadingLine(`  # ${" ".repeat(300_000)}`));
  });
});

describe("sourceLabelStarts", () => {
  const plain = /\[Source:(?:\s*"([^"\]]+)|([^"\]]+))"?\]/g;
  const linear = linearRegExp(plain, sourceLabelStarts);
  const spans = (re: RegExp, s: string) => [...s.matchAll(re)].map((m) => [m.index, ...m]);

  it("素の正規表現と同じ一致になる", () => {
    for (const s of samples(["[Source:", '"', "]", " ", "\n", "a"], 20_000, 14)) {
      expect(spans(linear, s), JSON.stringify(s)).toEqual(spans(plain, s));
    }
  });
});

describe("wrappedCitationStarts", () => {
  const plain = /(\[\[source:[^\]|\n]+\|<[^<>\n]*>\])(?!\])/g;
  const linear = linearRegExp(plain, wrappedCitationStarts);

  it("素の正規表現と同じ置き換えになる", () => {
    for (const s of samples(["[[source:", "|<", "|", "<", ">", ">]", "]", "\n", "a", " "], 40_000, 16)) {
      expect(s.replace(linear, "$1]"), JSON.stringify(s)).toBe(s.replace(plain, "$1]"));
    }
  });

  it("閉じの無い開きが並んでもすぐ終わる（36 万字）", () => {
    const open = "[[source:".repeat(40_000);
    within(1000, "開きだけ", () => open.replace(linear, "$1]"));
    within(1000, "同じ |< を指す開き（閉じない）", () => `${open}a|<x`.replace(linear, "$1]"));
    within(1000, "同じ |< を指す開き（閉じる）", () => expect(`${open}a|<x>] 次`.replace(linear, "$1]")).toBe(`${open}a|<x>]] 次`));
    within(1000, "山かっこの開きだけ", () => "[[source:a|<".repeat(30_000).replace(linear, "$1]"));
  });
});

describe("端から読む部品と、印の開始位置", () => {
  const WIKI_WORTHY = /\s*<!--\s*wiki_worthy:\s*(?:true|false)\s*-->\s*$/;
  const WIKI_WORTHY_INNER = /^\s*wiki_worthy:\s*(?:true|false)\s*$/;
  const QUOTES = /^["'“”‘’「『]+|["'“”‘’」』]+$/g;
  const LINE_LABEL = /^\s*\[\[label:[a-z]+\]\][ 　]?/gm;
  const SPAN = /\[\[(m|t|a|o)\]\]([\s\S]*?)\[\[\/\1\]\]/g;

  it("結果は元の正規表現と同じ", () => {
    for (const s of samples(["\n", "\r", "\r\n", "a", " ", "\n\n", "\t", "\u2028"], 20000, 10)) {
      expect(dropTrailingNewlines(s), JSON.stringify(s)).toBe(s.replace(/\r?\n+$/g, ""));
    }
    const marks = ["<!--", "-->", " ", "\n", "wiki_worthy:", "true", "false", "x", "\u3000", "<", "-", "!", ":", "<!-- wiki_worthy: true -->", "True"];
    for (const s of samples(marks, 20000, 12)) {
      expect(dropTrailingComment(s, WIKI_WORTHY_INNER), JSON.stringify(s)).toBe(s.replace(WIKI_WORTHY, ""));
    }
    for (const s of samples(["\"", "'", "“", "”", "‘", "’", "「", "『", "」", "』", "a", " ", "題"], 20000, 10)) {
      expect(trimChars(s, "\"'“”‘’「『", "\"'“”‘’」』"), JSON.stringify(s)).toBe(s.replace(QUOTES, ""));
    }
    const lineLabel = linearRegExp(LINE_LABEL, lineLabelStarts);
    const labels = ["\n", "\r", " ", "\u3000", "\t", "[[label:", "step", "]]", "a", "[", "]", "1", "x ", "[[label:step]]", "[[label:procedure]] ", "\u2028", "[[label:]]", "[[label:A]]"];
    for (const s of samples(labels, 20000, 12)) {
      expect(s.replace(lineLabel, "‹›"), JSON.stringify(s)).toBe(s.replace(LINE_LABEL, "‹›"));
    }
    const span = linearRegExp(SPAN, taggedSpanStarts("mtao"));
    const spans = ["[[m]]", "[[/m]]", "[[t]]", "[[/t]]", "[[a]]", "[[/a]]", "[[o]]", "[[/o]]", "[[", "]]", "x", " ", "\n", "[[x]]", "[[/x]]", "[", "/", "m"];
    for (const s of samples(spans, 20000, 14)) {
      expect([...s.matchAll(span)].map(groups), JSON.stringify(s)).toEqual([...s.matchAll(SPAN)].map(groups));
      span.lastIndex = 0;
      SPAN.lastIndex = 0;
      expect(span.test(s), JSON.stringify(s)).toBe(SPAN.test(s));
    }
  });

  it("50 万字の並びがすぐ終わる", () => {
    const n = 500_000;
    const lineLabel = () => linearRegExp(LINE_LABEL, lineLabelStarts);
    const span = () => linearRegExp(SPAN, taggedSpanStarts("mtao"));
    within(3000, "改行", () => dropTrailingNewlines("\n".repeat(n) + "x"));
    within(3000, "空白", () => dropTrailingComment(" ".repeat(n) + "x", WIKI_WORTHY_INNER));
    within(3000, "印の中の空白", () => dropTrailingComment("<!--" + " ".repeat(n) + "x-->", WIKI_WORTHY_INNER));
    within(3000, "引用符", () => trimChars("\"".repeat(n) + "x", "\"", "\""));
    within(3000, "空行と形の違う印", () => ("\n".repeat(n) + "[[label:1]]").replace(lineLabel(), ""));
    within(3000, "空行と印", () => ("\n".repeat(n) + "[[label:step]] x").replace(lineLabel(), ""));
    within(3000, "閉じの無い開き", () => "[[m]]".repeat(n / 5).replace(span(), ""));
    within(3000, "別の種類の閉じ", () => ("[[m]]".repeat(n / 5) + "[[/t]]").replace(span(), ""));
  });
});

// ── save.mjs に写しがある関数の試験 ──

/** chars を並べた、長さ max までのすべての文字列 */
function* everyString(chars: string[], max: number): Generator<string> {
  let lines = [""];
  for (let len = 0; len <= max; len++) {
    yield* lines;
    if (len < max) lines = lines.flatMap((line) => chars.map((c) => line + c));
  }
}

/** 食い違った入力を返す（1 件ずつ expect すると遅いので、まとめて確かめる） */
function mismatches(inputs: Iterable<string>, actual: (s: string) => unknown, expected: (s: string) => unknown): string[] {
  const bad: string[] = [];
  for (const s of inputs) {
    if (JSON.stringify(actual(s)) !== JSON.stringify(expected(s))) bad.push(JSON.stringify(s));
  }
  return bad.slice(0, 5);
}

/** 長い入力でも待たせない。遅い端末でも余る上限にする */
function expectFast(run: () => unknown) {
  const start = performance.now();
  run();
  expect(performance.now() - start).toBeLessThan(2000);
}

describe("replaceDelimited", () => {
  const mark = (full: string, inner: string) => (inner.trim() ? `<${inner}>` : full);

  it("元の正規表現と同じものを置き換える（総当たり）", () => {
    const inputs = [...everyString(["\\", "[", "]", "a", " ", "\uFDD0"], 7)];
    expect(
      mismatches(inputs, (s) => replaceDelimited(s, "\\[", "\\]", mark), (s) => s.replace(/\\\[([\s\S]+?)\\\]/g, mark)),
    ).toEqual([]);
    expect(
      mismatches(
        inputs,
        (s) => replaceDelimited(s, "\\[", "\\]", mark, "\uFDD0"),
        (s) => s.replace(/\\\[([^\uFDD0]+?)\\\]/g, mark),
      ),
    ).toEqual([]);
  });

  it("閉じない記号や、またげない文字が続いても止まらない", () => {
    expectFast(() => replaceDelimited("\\[".repeat(200_000), "\\[", "\\]", mark));
    expectFast(() => replaceDelimited(`${"\\[".repeat(200_000)}\uFDD0\\]`, "\\[", "\\]", mark, "\uFDD0"));
  });
});

describe("linkReader", () => {
  const RE = /^\[([^\]\n]+?)\]\(([^)\n]+?)\)/;

  it("どの位置から読んでも、元の正規表現と同じリンクを返す（総当たり）", () => {
    const actual = (s: string) => {
      const read = linkReader(s);
      return [...s].map((_, i) => read(i));
    };
    const expected = (s: string) =>
      [...s].map((_, i) => {
        const m = RE.exec(s.slice(i));
        return m ? { label: m[1], href: m[2], length: m[0].length } : null;
      });
    expect(mismatches(everyString(["[", "]", "(", ")", "a", "\n"], 7), actual, expected)).toEqual([]);
  });

  it("閉じない記号が続いても止まらない", () => {
    for (const unit of ["[", "[a](", "[a](\n"]) {
      const text = unit.repeat(200_000);
      expectFast(() => {
        const read = linkReader(text);
        for (let i = 0; i < text.length; i++) read(i);
      });
    }
  });
});

describe("trimTrailingDotsAndSpaces", () => {
  it("元の正規表現と同じものを落とし、長い連続でも止まらない", () => {
    expect(
      mismatches(everyString([".", " ", "\u3000", "a", "\n"], 6), trimTrailingDotsAndSpaces, (s) => s.replace(/[.\s]+$/, "")),
    ).toEqual([]);
    expectFast(() => trimTrailingDotsAndSpaces(`${".".repeat(500_000)}a`));
    expectFast(() => trimTrailingDotsAndSpaces(`a${".".repeat(500_000)}`));
  });
});

describe("joinLines", () => {
  it("元の正規表現と同じ結果になり、長い空白でも止まらない", () => {
    expect(
      mismatches(everyString([" ", "\n", "\r", "\u3000", "a"], 7), joinLines, (s) => s.replace(/\s*\n\s*/g, " ")),
    ).toEqual([]);
    expectFast(() => joinLines(`a${" ".repeat(500_000)}b\n`));
  });
});
