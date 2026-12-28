import { describe, expect, it } from "vitest";
import {
  collectMentionTitles,
  maskExcludedMentions,
  maskRawCitations,
  mentionRanges,
  squeezeMarkup,
  squeezeWithMap,
} from "./mention-mask";
import type { ExcludedSets } from "./trust-resolve";

const sets = (noteIds: string[], mediaIds: string[] = []): ExcludedSets => ({
  noteIds: new Set(noteIds), mediaIds: new Set(mediaIds), sourceIds: new Set(), sharedIds: new Set(),
});
const notes = [
  { noteId: "a", title: "試作7" },
  { noteId: "b", title: "試作7 改良版" },
  { noteId: "c", title: "Run1" },
  { noteId: "d", title: "同じ題" },
  { noteId: "e", title: "同じ題" },
];
const media = [{ fileId: "m", name: "古い報告書.pdf" }];

describe("maskExcludedMentions", () => {
  const titles = collectMentionTitles(notes, media, sets(["a", "c", "d"], ["m"]));
  const mask = (s: string) => maskExcludedMentions(s, titles);

  it("外れたノート・素材・ページを指す @題 を落とす", () => {
    expect(mask("Source: @試作7 と @古い報告書 と @古い報告書.pdf と @🤖 試作7。")).toBe("Source:  と  と  と 。");
  });
  it("以前の形（種類の英語つき）の @ も落とす", () => {
    expect(mask("a @🤖 Topic: 試作7 b @🤖 Concept: 同じ題 c @🤖 Topic: 試作7 改良版")).toBe("a  b @🤖 Concept: 同じ題 c @🤖 Topic: 試作7 改良版");
  });
  it("外れた題で始まる、別の資料の題は残す", () => {
    expect(mask("@試作7 改良版 と @Run10 と @Run1")).toBe("@試作7 改良版 と @Run10 と ");
  });
  it("@ の付かない言及と、同じ題の外れていない資料は残す", () => {
    expect(mask("試作7 と @同じ題")).toBe("試作7 と @同じ題");
  });
  it("外れた資料が無ければ何も変えない", () => {
    expect(maskExcludedMentions("@試作7", collectMentionTitles(notes, media, sets([])))).toBe("@試作7");
  });
});

describe("collectMentionTitles の ID の形", () => {
  it("題が引けず ID で保存された言及も落とし、生きた URL で始まるだけのものは残す", () => {
    const all = [
      { fileId: "u1", name: "外した記事", url: "https://a.example/x" },
      { fileId: "u2", name: "生きた記事", url: "https://a.example/x/y" },
    ];
    const titles = collectMentionTitles(notes, all, {
      noteIds: new Set(["note-x"]),
      mediaIds: new Set(["u1"]),
      sourceIds: new Set(["memo:m1"]), sharedIds: new Set(),
    });
    expect(maskExcludedMentions("@note-x @pdf:u1 @document:u1 @url:https://a.example/x @memo:m1", titles)).toBe("    ");
    expect(maskExcludedMentions("@url:https://a.example/x/y", titles)).toBe("@url:https://a.example/x/y");
  });
});

describe("maskRawCitations", () => {
  const titles = { excluded: ["題(1)+[x]?", "外した題.*"], longerVisible: [] };
  const hidden = (id: string) => id === "zz" || id === "url:https://a.example/x";
  const mask = (s: string) => maskRawCitations(s, titles, hidden);

  it("題・ID・source: と claim: の形を落とす", () => {
    expect(mask("a[[外した題.*]]b[[zz⟦P:0⟧]]c[[source:zz|一節]]d[[claim:zz]]e[[ url:https://a.example/x ]]f")).toBe("abcdef");
  });
  it("外れていない相手の引用は残す", () => {
    const text = "[[外した題です]] [[source:live|一節]] [[live⟦P:1⟧]] [[claim:live]]";
    expect(mask(text)).toBe(text);
  });
  it("閉じていない長い入力も 1 秒未満で終わる", () => {
    const started = performance.now();
    for (const text of ["[[" + "a".repeat(100_000), "[".repeat(100_000), "[[a".repeat(33_000)]) {
      expect(mask(text)).toBe(text);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("記法の文字で分かれる題（詰めた照合）", () => {
  const all = [
    { noteId: "x", title: "A*B*C" },
    { noteId: "y", title: "H<sub>2</sub>O [改]" },
    { noteId: "v", title: "ABC 追補" },
    { noteId: "p", title: "ふつうの題" },
  ];
  const titles = collectMentionTitles(all, [], sets(["x", "y", "p"]));

  it("詰めた形と位置の対応", () => {
    expect(squeezeMarkup("H<SUB a=1>2</sub>O [改](x) | $y$ \\(z\\)")).toBe("H2O改xyz");
    expect(squeezeWithMap("a*b c")).toEqual({ squeezed: "abc", map: [0, 2, 4] });
  });
  it("記法の文字を持つ題が無ければ split を付けない", () => {
    expect(collectMentionTitles(all, [], sets(["p"])).split).toBeUndefined();
  });
  it("記法が消えた形も、元の文字列の範囲で落とす", () => {
    const text = "参考 @ABC を見た。@H2O改 と @A B C";
    expect(maskExcludedMentions(text, titles)).toBe("参考  を見た。 と ");
    expect(mentionRanges("x @A B C y", titles)).toEqual([[2, 8]]);
    expect(maskExcludedMentions("a @🤖 Topic: ABC b", titles)).toBe("a  b");
  });
  it("後ろに英単語が続いても落とし、語の途中は残す", () => {
    expect(maskExcludedMentions("@A*B*C was", titles)).toBe(" was");
    expect(maskExcludedMentions("@ABC was", titles)).toBe(" was");
    expect(maskExcludedMentions("@ABCD", titles)).toBe("@ABCD");
  });
  it("外れていない長い題は残す", () => {
    expect(maskExcludedMentions("@ABC 追補", titles)).toBe("@ABC 追補");
    expect(maskExcludedMentions("@ABC追補", titles)).toBe("@ABC追補");
  });
  it("外れた相手 2 万件・@ 5 万個でも、数秒で終わる", () => {
    const many = Array.from({ length: 20_000 }, (_, i) => ({ noteId: `note-${i}`, title: `題*${i}*の記録` }));
    const big = collectMentionTitles(many, [], sets(many.map((n) => n.noteId)));
    const text = "本文 @無関係な言及 です。".repeat(50_000);
    const started = performance.now();
    expect(maskExcludedMentions(text, big)).toBe(text);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe("maskRawCitations の角括弧を持つ題", () => {
  const titles = { excluded: ["[第三部] 題", "題[1]", "末尾 [1]"], longerVisible: [] };
  const mask = (s: string) => maskRawCitations(s, titles, () => false);

  it("角括弧を含む題も落とす", () => {
    expect(mask("a[[[第三部] 題]]b[[題[1]⟦P:0⟧]]c[[末尾 [1]]]d[[live [[題[1]]]e")).toBe("abcd[[live e");
  });
  it("大量の [[ でも、数秒で終わる", () => {
    for (const text of ["[[".repeat(200_000), "]] " + "[[".repeat(200_000), "[[".repeat(200_000) + "]]"]) {
      const started = performance.now();
      expect(mask(text)).toBe(text);
      expect(performance.now() - started).toBeLessThan(3_000);
    }
  });
});

describe("入れ物の境目と、頭が同じ題", () => {
  const titles = collectMentionTitles(
    [
      { noteId: "s", title: "HEAD" },
      { noteId: "l", title: "HEAD *TAIL*" },
      { noteId: "x", title: "A*B*C" },
    ],
    [],
    sets(["s", "l", "x"]),
  );

  it("境目で終わる一致は、続きが英数字でも落とす", () => {
    expect(mentionRanges("@HEADx", titles, new Set([5, 6]))).toEqual([[0, 5]]);
    expect(mentionRanges("@ABCx", titles, new Set([4, 5]))).toEqual([[0, 4]]);
  });
  it("境目でなければ、語の途中は残す", () => {
    expect(mentionRanges("@HEADx @ABCx", titles, new Set([3, 12]))).toEqual([]);
  });
  it("短い題が厳密に一致しても、詰めた照合で長い題まで落とす", () => {
    expect(maskExcludedMentions("@HEAD TAIL を見た", titles)).toBe(" を見た");
  });
});
