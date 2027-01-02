// スキル本文 → AI に渡すプロンプト（extractSkillPrompt）のインラインの書き方のテスト
// リンク・インライン数式・上付き・下付きを落とさず、平文・太字・コードの出力は従来どおりに保つ

import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { buildSkillDocument, extractSkillPrompt } from "./skill-service";

const text = (t: string, styles: Record<string, boolean> = {}) => ({ type: "text", text: t, styles });
const link = (href: string, content: any) => ({ type: "link", href, content });
const math = (latex: string) => ({ type: "inlineMath", props: { latex } });

/** "Prompt Template" 見出しの後に、inline content を 1 つずつ持つ段落を並べたスキル文書 */
function skillWith(...paragraphs: any[][]): GraphiumDocument {
  const doc = buildSkillDocument("Test", "", "", true);
  const divider = doc.pages[0].blocks[0];
  return {
    ...doc,
    pages: [{
      ...doc.pages[0],
      blocks: [
        divider,
        ...paragraphs.map((content, i) => ({ id: `p${i}`, type: "paragraph", props: {}, content, children: [] })),
      ],
    }],
  };
}

describe("extractSkillPrompt のリンク", () => {
  it("[文字](URL) にする（[object Object] にしない）", () => {
    const prompt = extractSkillPrompt(skillWith([
      text("用語は "),
      link("https://www.w3.org/TR/prov-dm/", [text("PROV-DM")]),
      text(" に合わせる"),
    ]));
    expect(prompt).toBe("用語は [PROV-DM](https://www.w3.org/TR/prov-dm/) に合わせる");
    expect(prompt).not.toContain("[object Object]");
  });

  it("文字が URL そのもの（貼り付けた URL の自動リンク）なら URL を 1 回だけ書く", () => {
    const url = "https://gist.github.com/example/fd287c3133457c4f";
    expect(extractSkillPrompt(skillWith([text("参考: "), link(url, [text(url)])]))).toBe(`参考: ${url}`);
  });

  it("href が %エンコードされた自動リンクも文字だけにする", () => {
    // 全角の括弧・読点まで巻き込んだ自動リンク（実データにある形）
    const shown = "https://www.w3.org/TR/prov-dm/）、BlockNote.js（https://www.blocknotejs.org/";
    expect(extractSkillPrompt(skillWith([link(encodeURI(shown), [text(shown)])]))).toBe(shown);
  });

  it("href の無いリンクは文字だけ、文字の無いリンクは何も出さない", () => {
    expect(extractSkillPrompt(skillWith([link("", [text("手順書")])]))).toBe("手順書");
    expect(extractSkillPrompt(skillWith([text("a"), link("https://example.com", []), text("b")]))).toBe("ab");
  });

  it("リンクの文字の太字・コードも Markdown にする", () => {
    expect(extractSkillPrompt(skillWith([
      link("https://example.com/guide", [text("書式", { bold: true }), text(" の "), text("slug", { code: true })]),
    ]))).toBe("[**書式** の `slug`](https://example.com/guide)");
  });

  it("中身が文字列のリンク（部分ブロックの形）も文字を読む", () => {
    expect(extractSkillPrompt(skillWith([link("https://example.com", "ガイド")]))).toBe("[ガイド](https://example.com)");
  });
});

describe("extractSkillPrompt の数式・上付き・下付き", () => {
  it("インライン数式を $…$ にする（空文字にしない）", () => {
    expect(extractSkillPrompt(skillWith([text("濃度は "), math("10^{-3}"), text(" M の桁で書く")])))
      .toBe("濃度は $10^{-3}$ M の桁で書く");
  });

  it("上付き・下付きを <sup> / <sub> にする（10⁵ を 105 にしない）", () => {
    expect(extractSkillPrompt(skillWith([
      text("10"), text("5", { superscript: true }), text(" Pa の H"), text("2", { subscript: true }), text("O"),
    ]))).toBe("10<sup>5</sup> Pa の H<sub>2</sub>O");
  });

  it("太字の上付きは **<sup>…</sup>**、コードの中はタグを付けない", () => {
    expect(extractSkillPrompt(skillWith([
      text("x"), text("2", { bold: true, superscript: true }), text(" と "), text("a^b", { code: true, superscript: true }),
    ]))).toBe("x**<sup>2</sup>** と `a^b`");
  });

  it("文字を持たないインライン（画像など）は従来どおり何も出さない", () => {
    expect(extractSkillPrompt(skillWith([
      text("図 "), { type: "inlineImage", props: { fileId: "f1", name: "flow.png", width: 0 } }, text(" を参照"),
    ]))).toBe("図  を参照");
  });

  it("見出し・箇条書き・引用の中でも同じ書き方になる", () => {
    const doc = skillWith();
    doc.pages[0].blocks.push(
      { id: "h", type: "heading", props: { level: 3 }, content: [text("E = mc"), text("2", { superscript: true })], children: [] },
      { id: "b", type: "bulletListItem", props: {}, content: [text("式 "), math("\\alpha")], children: [] },
      { id: "q", type: "quote", props: {}, content: [link("https://example.com", [text("出典")])], children: [] },
    );
    expect(extractSkillPrompt(doc)).toBe("### E = mc<sup>2</sup>\n- 式 $\\alpha$\n> [出典](https://example.com)");
  });
});

describe("extractSkillPrompt の平文・太字・コード（従来どおり）", () => {
  it("書式の組み合わせと空の文字片を従来と同じ文字列にする", () => {
    expect(extractSkillPrompt(skillWith([
      text("a "), text("b", { bold: true }), text(""), text("c", { code: true }), text("d", { bold: true, code: true }),
      text(" e", { italic: true, underline: true }), { type: "text", text: "f" },
    ]))).toBe("a **b**`c`**`d`** ef");
  });

  it("既定プロンプトに書いたリンク・数式・タグの表記は、文字のまま往復して変わらない", () => {
    // Markdown → ブロックの変換はこれらを読まず文字のまま残し、抽出も平文を書き換えない
    const prompt = [
      "## 例",
      "",
      "- 用語は [PROV-DM](https://www.w3.org/TR/prov-dm/) に合わせる",
      "- 単位は $10^{-3}$ M、10<sup>5</sup> Pa のように書く",
      "- 金額の $100 と $200 はそのまま",
      "- **太字** と `[[source:id]]` と [[ZnO reduction 2026-04]]",
    ].join("\n");
    expect(extractSkillPrompt(buildSkillDocument("Test", "", prompt))).toBe(prompt);
  });
});

describe("extractSkillPrompt の子ブロックと表", () => {
  const block = (type: string, content: string, children: any[] = [], props: any = {}) => ({
    id: content || type,
    type,
    props,
    content: content ? [text(content)] : [],
    children,
  });
  const withBlocks = (...blocks: any[]) => {
    const doc = skillWith();
    doc.pages[0].blocks.push(...(blocks as any));
    return doc;
  };

  it("平らな本文の出力は変わらない（未編集の判定がこの文字列のハッシュを使う）", () => {
    const doc = withBlocks(
      block("heading", "見出し１", [], { level: 1 }),
      block("heading", "小見出し", [], { level: 3 }),
      block("paragraph", "段落　全角"),
      block("paragraph", ""),
      block("bulletListItem", "箇条"),
      block("numberedListItem", "番号"),
      block("numberedListItem", "番号"),
      block("quote", "引用"),
      block("checkListItem", "確認"),
      block("toggleListItem", "折りたたみ"),
      block("codeBlock", "a = 1\n  b = 2"),
    );
    expect(extractSkillPrompt(doc)).toBe(
      "## 見出し１\n### 小見出し\n段落　全角\n\n- 箇条\n1. 番号\n1. 番号\n> 引用\n確認\n折りたたみ\na = 1\n  b = 2",
    );
  });

  it("子ブロックは字下げして出す（折りたたみ・引用・コード・番号・チェック・段組みも）", () => {
    const doc = withBlocks(
      block("bulletListItem", "親", [
        block("bulletListItem", "子", [block("numberedListItem", "孫")]),
        block("checkListItem", "確認"),
        block("quote", "引用"),
        block("codeBlock", "x\ny"),
      ]),
      block("toggleListItem", "開く", [block("paragraph", "中身"), block("paragraph", "")]),
      block("paragraph", "地の文", [
        { type: "columnList", children: [{ type: "column", children: [block("paragraph", "段組み")] }] },
      ]),
    );
    expect(extractSkillPrompt(doc)).toBe(
      "- 親\n  - 子\n    1. 孫\n  確認\n  > 引用\n  x\n  y\n開く\n  中身\n\n地の文\n  段組み",
    );
  });

  it("表は Markdown の表にする（区切り文字と改行は壊さない）", () => {
    const cell = (...items: any[]) => ({ type: "tableCell", content: items });
    const table = (rows: any[]) => ({ id: "t", type: "table", props: {}, content: { type: "tableContent", rows }, children: [] });
    const rows = [
      { cells: [cell(text("項目")), cell(text("単位"))] },
      { cells: [cell(text("a|b")), cell(text("1\n2"))] },
      { cells: [[text("旧形式")], cell()] },
    ];
    expect(extractSkillPrompt(withBlocks(table(rows)))).toBe(
      "| 項目 | 単位 |\n| --- | --- |\n| a\\|b | 1<br>2 |\n| 旧形式 |  |",
    );
    expect(extractSkillPrompt(withBlocks(block("bulletListItem", "表", [table(rows.slice(0, 1))])))).toBe(
      "- 表\n  | 項目 | 単位 |\n  | --- | --- |",
    );
    expect(extractSkillPrompt(withBlocks(table([])))).toBe("");
    // 区切り文字の直前の \ は重ね、ほかの \ は変えない
    expect(extractSkillPrompt(withBlocks(table([{ cells: [cell(text("\\alpha と a\\|b"))] }])))).toBe(
      "| \\alpha と a\\\\\\|b |\n| --- |",
    );
  });

  it("区切りの見出しの子も本文", () => {
    const doc = skillWith();
    doc.pages[0].blocks[0].children = [block("paragraph", "折りたたんだ指示") as any];
    expect(extractSkillPrompt(doc)).toBe("折りたたんだ指示");
  });

  it("区切りの見出しを消したスキルは全文を使う", () => {
    const doc = skillWith();
    doc.pages[0].blocks = [
      block("paragraph", "単位は SI"),
      block("heading", "例", [], { level: 2 }),
      block("paragraph", "1 mm"),
    ] as any;
    expect(extractSkillPrompt(doc)).toBe("単位は SI\n## 例\n1 mm");
  });

  it("区切りより前の書き置きは、これまでどおり入れない", () => {
    const doc = skillWith();
    doc.pages[0].blocks.unshift(block("paragraph", "メモ") as any);
    doc.pages[0].blocks.push(block("paragraph", "指示") as any);
    expect(extractSkillPrompt(doc)).toBe("指示");
  });
});
