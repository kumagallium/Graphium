// 共有するナレッジの正本（topicMarkdown）を、ページに見えている文にそろえる決まり。
// ページは、アプリと同じ組み立て（buildSourceBackedWikiDocument）で作る。共有の口を通した試験は shared-scope.test.ts
import { describe, expect, it } from "vitest";

import { migrateToLatest } from "../../lib/document-migration";
import type { GraphiumDocument, WikiKind } from "../../lib/document-types";
import { inlineContentToText } from "../markdown-export/inline-text";
import { buildSourceBackedWikiDocument } from "../wiki/wiki-service";
import type { KnownTargets } from "./gone-links";
import { topicLinesOf } from "./topic-lines";
import { withVisibleTopicMarkdown } from "./visible-topic-markdown";

const N1 = { id: "n1", title: "実験ノート 1", date: "2025-11" };
// macOS のファイル名は、濁点が分かれた形で入ることがある
const F1 = { id: "pdf:f1", title: "[第 2 版] データ.pdf".normalize("NFD") };
const W1 = { id: "w1", title: "発酵", isWiki: true };

type Built = {
  title?: string;
  sources?: { id: string; title: string; date?: string }[];
  index?: { id: string; title: string; isWiki?: boolean; kind?: string }[];
};
const build = (markdown: string, kind: WikiKind = "topic", { title = "パン", sources = [N1, F1], index = [W1] }: Built = {}) =>
  buildSourceBackedWikiDocument(kind, title, markdown, sources, "m", index, "ja");
const textOf = (block: any) => inlineContentToText(block.content);
const isMention = (item: any) => item?.styles?.textColor === "blue";
const paragraph = (id: string, text: string) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });

/** ページの本文だけを直す（人が画面で直したとき。正本もリンクの記録も変わらない） */
function edit(doc: GraphiumDocument, change: (blocks: any[]) => any[]): GraphiumDocument {
  const next = structuredClone(doc);
  next.pages[0].blocks = change(next.pages[0].blocks);
  return next;
}
/** 画面で開いて保存した形。エディタは、隣り合う同じ書式の文字と、同じ行き先のリンクを 1 つにまとめる */
const joined = (content: any[]): any[] => {
  const out: any[] = [];
  for (const item of content) {
    const last = out[out.length - 1];
    if (item.type === "text" && last?.type === "text" && JSON.stringify(item.styles) === JSON.stringify(last.styles)) last.text += item.text;
    else if (item.type === "link" && last?.type === "link" && item.href === last.href) last.content = joined([...last.content, ...item.content]);
    else out.push({ ...item });
  }
  return out;
};
const saved = (doc: GraphiumDocument) =>
  edit(doc, (blocks) => blocks.map((block) => (Array.isArray(block.content) ? { ...block, content: joined(block.content) } : block)));
/** 参考文献の節を消す */
const dropReferences = (doc: GraphiumDocument) => edit(doc, (blocks) => blocks.slice(0, blocks.findIndex((block) => textOf(block) === "References")));
const without = (word: string) => (blocks: any[]) => blocks.filter((block) => !textOf(block).includes(word));
/** 本文（参考文献より前）のブロックを直す */
const inBody = (change: (block: any) => any) => (blocks: any[]) => {
  const end = blocks.findIndex((block) => textOf(block) === "References");
  return blocks.map((block, i) => (i < end && Array.isArray(block.content) ? change(block) : block));
};
const mark = inBody((block) => ({ ...block, content: [...block.content, { type: "text", text: "◆", styles: {} }] }));
/** word を含むブロックだけを直す */
const fix = (word: string, change: (content: any[]) => any[]) => (blocks: any[]) =>
  blocks.map((block) => (textOf(block).includes(word) ? { ...block, content: change(block.content) } : block));
const replace = (from: string, to: string) => (content: any[]) =>
  content.map((item) => (item.text ? { ...item, text: item.text.replace(from, to) } : item));
/** word の前で段落を分ける（Enter）。後ろの段落は新しいブロックになり、リンクの記録は前の段落に残る */
const enter = (word: string) => (blocks: any[]) =>
  blocks.flatMap((block) => {
    const at = Array.isArray(block.content) ? block.content.findIndex((item: any) => !isMention(item) && item.text?.includes(word)) : -1;
    if (at < 0) return [block];
    const { text, ...rest } = block.content[at];
    const cut = text.indexOf(word);
    return [
      { ...block, content: [...block.content.slice(0, at), { ...rest, text: text.slice(0, cut) }] },
      { ...block, id: `${block.id}-2`, content: [{ ...rest, text: text.slice(cut) }, ...block.content.slice(at + 1)] },
    ];
  });
/** word を含む段落を、前の段落につなぐ（Backspace）。後ろの段落のリンクの記録は、消えたブロックに付いたまま残る */
const backspace = (word: string) => (blocks: any[]) => {
  const at = blocks.findIndex((block) => textOf(block).includes(word));
  const [front, back] = blocks.slice(at - 1, at + 1);
  return [...blocks.slice(0, at - 1), { ...front, content: [...front.content, ...back.content] }, ...blocks.slice(at + 1)];
};
/** 参考文献より前（inReferences なら後ろ）の `@題` を、人が別の相手に替える。前の記録は残り、新しい記録が増える */
function swap(doc: GraphiumDocument, from: string, to: string, targetNoteId?: string, inReferences = false): GraphiumDocument {
  const next = structuredClone(doc);
  const [page] = next.pages;
  const blocks = page.blocks.filter((block: any) => block.content?.some?.((item: any) => isMention(item) && item.text === from));
  const block: any = inReferences ? blocks[blocks.length - 1] : blocks[0];
  block.content = block.content.map((item: any) => (isMention(item) && item.text === from ? { ...item, text: to } : item));
  page.knowledgeLinks.push({ id: "new", sourceBlockId: block.id, targetBlockId: "", targetNoteId, type: "reference", layer: "knowledge", createdBy: "human" });
  return next;
}
/** 手元の一覧（id が w で始まるものは、AI が書いたトピック） */
const knownNotes = (titles: Record<string, string>): KnownTargets => ({
  noteIndex: {
    notes: Object.entries(titles).map(([noteId, title]) => ({ noteId, title, ...(noteId[0] === "w" && { source: "ai", wikiKind: "topic" }) })),
  } as any,
});
const markdownOf = (doc: GraphiumDocument, known?: KnownTargets) => withVisibleTopicMarkdown(doc, known).wikiMeta!.topicMarkdown!;
const quotesOf = (doc: GraphiumDocument) => doc.pages[0].knowledgeLinks.flatMap((link) => link.targetQuote ?? []);
/** 正本の、画面に出る行 */
const linesIn = (markdown: string) => topicLinesOf(markdown).filter((line) => line.pieces.some((piece) => !piece.silent));

const LINES = [
  "## 定義",
  "### 小見出し（条件）",
  "低温で長く発酵させる[[source:n1|冷蔵庫で一晩 [12]]]。続きの文。[[source:pdf:f1]]",
  "**太字**と*斜体*と`code_x`と ~~取り消し~~。[[source:n1]]",
  "- 箇条書き[[source:n1|a の一節]]と[[source:n1|b の一節]]と[[source:pdf:f1|c の一節]]",
  "* 星の箇条書き",
  "1. 番号つき[[source:n1]]",
  "2. 3. 5 mol の塩",
  "- 1998. 年の記録",
  "Al<sub>5</sub>Co<sub>2</sub> は 10<sup>5</sup> Pa で安定。",
  "10<sup>−</sup><sup>5</sup> と P<sub>A&B</sub> の値。",
  "式 $\\mathrm{Al_5Co_2}$ と $x^2 + \\alpha$ を使う。",
  "t<sub>$i$</sub> と y<sup>2$n$ 乗</sup> の値。[[source:n1|添え字の式の一節]]",
  "[t<sub>*a*$i$</sub><sub>2 番</sub> の表](https://example.com/t) を見る。[[source:n1|表の一節]]",
  "式の並び<sup>$a$[[source:pdf:f1|式と並んだ一節]]</sup>。",
  "$$",
  "E = mc^2",
  "$$",
  "[文字（注）](https://example.com/a_(b)?c=d) を見る。[[source:n1]]",
  "[https://example.org/x](https://example.org/x) の記事。",
  "| 温度 | 収率 |",
  "[[発酵]] を参照。https://example.com/plain も見る。",
  "**太字の中[[source:pdf:f1|太字の中の一節]]** の引用。",
  "上付きの中<sup>[[source:pdf:f1|上付きの中の一節]]</sup>の引用。",
  "並んだ引用。[[source:n1|並びの一節 1]][[source:n1|並びの一節 2]][[source:pdf:f1|並びの一節 3]]",
  "{{GWCITE_0}} と {{GWCITE_99}} は、もとからある文字。",
  "一節が見つからない文。[[source:n1|?|写し間違い]]",
  "同じ文。[[source:n1|同じ文の一節 1]]",
  "同じ文。[[source:pdf:f1|同じ文の一節 2]]",
  "Ａ４・①・㎏・ﾊﾝｶｸ・Größe・😀",
  "## 食い違い・未解決",
  "- 前は 30 分[[source:n1|三十分だった]]、今は 40 分[[source:pdf:f1|四十分だった]]。",
  "## 出典",
];

/** `@題` がだれを指すかを、題だけでは言い切れないページ */
const PAGES: Record<string, Built & { change?: (doc: GraphiumDocument) => GraphiumDocument; known?: KnownTargets }> = {
  "ふつうのページ": {},
  "ページと同じ題の資料（要約のページ）": { title: N1.title },
  "`@` で始まる題の資料": { sources: [{ ...N1, title: "@home の記録" }, F1] },
  "題の始まりが同じ資料": { sources: [{ ...N1, title: "記録" }, { ...F1, title: "記録 2" }] },
  "同じ題の資料が 2 つ": { sources: [{ ...N1, title: "記録" }, { ...F1, title: "記録" }] },
  "同じ題の別のノートがある": { index: [{ id: "other", title: N1.title }, { id: N1.id, title: N1.title }, W1] },
  "同じ題の別のナレッジがある": { index: [{ id: "w9", title: N1.title, isWiki: true }, W1] },
  "ナレッジと同じ題だった資料の名前が変わった": { sources: [{ ...N1, title: W1.title }, F1], change: dropReferences, known: knownNotes({ n1: "改名した題", w1: W1.title }) },
  "題が URL の資料": { sources: [{ ...N1, title: "https://example.org/a.pdf" }, F1] },
  "題の無い資料": { sources: [{ ...N1, title: "" }, F1] },
  "資料の一覧に無い引用": { sources: [] },
  "題を変えたページ": { title: N1.title, change: (doc) => ({ ...doc, title: "新しい題", pages: [{ ...doc.pages[0], title: "新しい題" }] }) },
  "題を変えた資料": { known: knownNotes({ n1: "変えた題", w1: "変えた発酵" }) },
  "参考文献を消したページ": { change: dropReferences },
  "参考文献を消した要約のページ": { title: N1.title, change: dropReferences },
};

describe.each(Object.entries(PAGES))("%s", (_name, { known, change, ...options }) => {
  const built = (change ?? ((doc) => doc))(build(LINES.join("\n"), "topic", options));
  const forms = [built, migrateToLatest(structuredClone(built), "w0"), saved(built)];

  it("手を入れなければ、正本は 1 文字も変わらない。足しても、動かしても同じ", () => {
    for (const doc of forms) {
      expect(withVisibleTopicMarkdown(doc, known)).toBe(doc);
      const moved = edit(doc, ([first, second, ...rest]) => [paragraph("x", "人が足した文"), second, ...rest.slice(0, 6), first, ...rest.slice(6)]);
      expect(withVisibleTopicMarkdown(moved, known)).toBe(moved);
    }
  });

  it("消した文・直した文の行だけが変わる", () => {
    const lines = linesIn(LINES.join("\n"));
    for (const doc of forms) {
      lines.forEach((line, i) => {
        const rest = lines.filter((other) => other !== line).map((other) => other.raw);
        const visible = (next: GraphiumDocument) => linesIn(markdownOf(next, known)).map((other) => other.raw);
        expect(visible(edit(doc, (blocks) => blocks.filter((_, k) => k !== i)))).toEqual(rest);

        const at = doc.pages[0].blocks[i].content?.findIndex?.((item: any) => item.type === "text" && !isMention(item)) ?? -1;
        if (at < 0) return;
        const fixed = visible(edit(doc, (blocks) => (blocks[i].content[at].text += "◆", blocks)));
        expect(fixed.filter((_, k) => k !== i)).toEqual(rest);
        expect(fixed[i]).toContain("◆");
      });
    }
  });

  it("`@題` を消すと、引用が減り、その一節は残らない", () => {
    const countOf = (markdown: string) => topicLinesOf(markdown).flatMap((line) => line.marks).length;
    const titles = new Map([...(options.sources ?? [N1, F1]), ...(options.index ?? [W1])].map(({ id, title }) => [id, title]));
    const body = linesIn(LINES.join("\n")).length;
    for (const doc of forms) {
      doc.pages[0].blocks.slice(0, body).forEach((block: any, i) => {
        const mentions = (Array.isArray(block.content) ? block.content : []).filter(isMention);
        mentions.forEach((mention: any, k: number) => {
          const next = withVisibleTopicMarkdown(
            edit(doc, (blocks) => (blocks[i].content.splice(block.content.indexOf(mention), 1), blocks)),
            known,
          );
          expect(countOf(next.wikiMeta!.topicMarkdown!)).toBeLessThan(countOf(LINES.join("\n")));
          // 記録は、同じ題の `@題` の中では本文と同じ順に並ぶ
          const nth = mentions.slice(0, k).filter((other: any) => other.text === mention.text).length;
          const quote = doc.pages[0].knowledgeLinks.filter(
            (link) => link.sourceBlockId === block.id && mention.text.replace("@🤖 ", "@") === `@${titles.get(link.targetNoteId!)}`,
          )[nth]?.targetQuote;
          if (quote) expect(JSON.stringify([next.wikiMeta, next.pages[0].knowledgeLinks])).not.toContain(quote);
        });
      });
    }
  });
});

it.each([
  "$- \\Delta S$ が効く。[[source:n1|行の頭の式の一節]]",
  "平衡は $$- \\Delta G = RT \\ln K$$ で決まる。[[source:n1|途中の式の一節]]",
  "1. 改行の印が残る、番号つきの行。[[source:n1|番号の行の一節]]\r",
  "1. 行の区切りの字\u2028がある、番号つきの行。[[source:n1|番号の行の一節]]",
])("行の頭の印と見まちがえる文字があっても、手を入れなければ変わらない（%j）", (line) => {
  const doc = build(`${line}\n[[source:pdf:f1|引用だけの行の一節]]`);
  expect(withVisibleTopicMarkdown(doc)).toBe(doc);
});

describe("手で直したページ", () => {
  const markdown = [
    "## 要点",
    "- 低温で**長く**発酵させる[[source:n1|冷蔵庫で一晩]]。",
    "- 田中さんの分は失敗した[[source:n1|田中さんの分は膨らまず]]。",
    "- 収率は 65% だった[[source:pdf:f1|収率 65%]]。",
    "## 未解決",
    "- 塩の量",
  ];
  const page = build(markdown.join("\n"));

  it("消した文と直す前の文は、一節も含めて残さず、直したあとの文にする。ほかの行は書式も引用もそのまま", () => {
    const doc = edit(edit(page, without("田中さん")), fix("収率", replace("65%", "70%")));
    const before = JSON.stringify(doc);
    expect(markdownOf(doc).split("\n")).toEqual([
      markdown[0],
      markdown[1],
      "- 収率は 70% だった[[source:pdf:f1]]。",
      ...markdown.slice(4),
    ]);
    expect(quotesOf(withVisibleTopicMarkdown(doc))).toEqual(["冷蔵庫で一晩"]);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it.each([
    ["1.5 倍にする", "1.5", "15"],
    ["-20 ℃で保つ", "-20", "20"],
    ["x > 5 のとき", ">", "<"],
    ["10<sup>5</sup> Pa", "5", "6"],
    ["値は 5 と 6", "5 と 6", "56"],
    ["- 1998. 年の記録", "1998", "1999"],
    ["1. 3. 5 mol の塩", "3. 5", "4. 5"],
  ])("数・符号だけの直しも見分ける（%s）", (line, from, to) => {
    const doc = edit(build(`${line}[[source:n1|原文]]`), (blocks) => fix("", replace(from, to))(blocks));
    expect(markdownOf(doc)).not.toBe(doc.wikiMeta!.topicMarkdown);
    expect(markdownOf(doc)).toContain(to);
  });

  it("見出しの番号だけの直しも見分ける", () => {
    expect(markdownOf(edit(build("## 1. 要点\n残す文。"), fix("要点", replace("1.", "2."))))).toBe("## 2. 要点\n残す文。");
  });

  it("上付きを外しただけの直しも見分ける（10⁵ と 105）", () => {
    const plain = (content: any[]) => content.map((item) => (isMention(item) ? item : { ...item, styles: {} }));
    expect(markdownOf(edit(build("10<sup>5</sup> Pa[[source:n1|原文]]"), fix("Pa", plain)))).toBe("105 Pa[[source:n1]]");
  });

  it.each([
    ["ほかの資料", `@${F1.title}`, "pdf:f1", "[[source:pdf:f1]]"],
    ["ナレッジ（@ メニューの形）", "@🤖 Topic: 発酵", "w1", "[[発酵]]"],
    ["名前の始まりが同じノート", "@実験ノート 10", "n10", "[[実験ノート 10]]"],
    ["このページの見出し", "@## 条件", undefined, "@## 条件"],
  ])("`@題` を別の相手（%s）に替えたら、前の引用も一節も残さない", (_name, to, target, want) => {
    const doc = build("- 残す文[[source:pdf:f1|残る一節]]。\n- 収率は 65%[[source:n1|消える一節]]だった。");
    const wanted = `- 残す文[[source:pdf:f1|残る一節]]。\n- 収率は 65%${want}だった。`;
    expect(markdownOf(swap(doc, "@実験ノート 1", to, target))).toBe(wanted);

    // 行ごと打ち直して前の記録が無いとき・参考文献を消したとき・名前の一覧が無いときも、前の一節は残らない
    for (const start of [doc, dropReferences(doc)]) {
      for (const known of [undefined, knownNotes({ n1: N1.title, w1: "発酵" })]) {
        const swapped = swap(start, "@実験ノート 1", to, target);
        const retyped = structuredClone(swapped);
        retyped.pages[0].knowledgeLinks = retyped.pages[0].knowledgeLinks.filter((link) => link.targetQuote !== "消える一節");
        for (const next of [swapped, retyped].map((d) => withVisibleTopicMarkdown(d, known))) {
          expect(JSON.stringify([next.wikiMeta, next.pages[0].knowledgeLinks])).not.toContain("消える一節");
          expect(next.wikiMeta!.topicMarkdown).toContain("残す文[[source:pdf:f1|残る一節]]。");
        }
      }
    }
  });

  it("替えた段落を貼り直して、リンクの記録とのつながりが切れても、前の引用は残さない", () => {
    const doc = swap(build("収率は 65%[[source:n1|消える一節]]だった。\n残す文[[source:n1|残る一節]]。"), "@実験ノート 1", "@塩の話", "n10");
    const pasted = edit(dropReferences(doc), fix("65%", (content) => content)).pages[0].blocks.map((block) => ({ ...block, id: `${block.id}-2` }));
    expect(markdownOf(edit(doc, () => pasted), knownNotes({ n10: "塩の話" }))).toBe("収率は 65%[[塩の話]]だった。\n残す文[[source:n1|残る一節]]。");
  });

  it("人が `@` を足した段落と同じ題の引用が、ほかの段落にあっても、そちらの資料は落とさない", () => {
    const start = dropReferences(build("前半の文[[source:n1|一節 1]]。\n後半の文[[source:n1|一節 2]]。"));
    const doc = edit(start, (blocks) => fix("後半", replace("後半", "終わり"))(fix("前半", (content) => [...content, { type: "text", text: "@塩の話", styles: { textColor: "blue" } }])(blocks)));
    doc.pages[0].knowledgeLinks.push({ ...doc.pages[0].knowledgeLinks[0], id: "new", targetNoteId: "n10", targetQuote: undefined, createdBy: "human" });
    expect(markdownOf(edit(doc, fix("前半", replace("前半", "始め"))), knownNotes({ n1: "改名した題" })).split("\n")[1]).toBe("終わりの文[[source:n1]]。");
  });

  it("資料と同じ題の別のノートがあるページでは、人が足した `@題` を、資料の引用として書く", () => {
    const doc = build("塩は最後[[source:pdf:f1|消える一節]]。\n水は冷たい[[source:n1|残る一節]]。", "topic", { index: [{ id: "other", title: N1.title }] });
    expect(markdownOf(swap(doc, `@${F1.title}`, "@実験ノート 1", "n1"), knownNotes({ other: N1.title, n1: N1.title }))).toBe("塩は最後[[source:n1]]。\n水は冷たい[[source:n1|残る一節]]。");
  });

  it("名前を引けない相手に、同じ段落のほかの相手の記録を当てない。太字の中の `[[題]]` には、記録を使わない", () => {
    const known = knownNotes({ w1: "醸造", w2: "食塩" });
    const doc = build("低温の話は[[発酵]]にある。", "topic");
    const added = edit(doc, fix("低温", (content) => [...replace("低温", "高温")(content), { type: "text", text: "@知らない題", styles: { textColor: "blue" } }]));
    expect(markdownOf(added, knownNotes({ w1: "発酵" }))).toBe("高温の話は[[発酵]]にある。");
    const bold = build("**太字の[[塩]]** と[[発酵]]の低温。", "topic");
    expect(markdownOf(edit(bold, fix("低温", replace("低温", "高温"))), known)).toBe("太字の と[[発酵]]の高温。");
  });

  it("題の無い資料の引用を、見出しへの参照に替えたときも、前の一節は残さない", () => {
    const doc = build("低温がよい[[source:n1|消える一節]]。", "topic", { sources: [{ ...N1, title: "" }] });
    expect(markdownOf(swap(doc, "@", "@## 条件"))).toBe("低温がよい@## 条件。");
  });

  it("並べ替えた引用は、並べ替えた順に書く", () => {
    const flip = ([a, first, b, second, c]: any[]) => [a, second, b, first, c];
    const lines = ["前半[[source:n1|一節 1]]、後半[[source:pdf:f1|一節 2]]。", "前半[[発酵]]、後半[[塩]]。"];
    const doc = build(lines.join("\n"), "topic", { index: [W1, { id: "w2", title: "塩", isWiki: true }] });
    expect(markdownOf(edit(doc, fix("前半", flip)), knownNotes({ w1: "発酵", w2: "塩" })).split("\n")).toEqual([
      "前半[[source:pdf:f1]]、後半[[source:n1]]。",
      "前半[[塩]]、後半[[発酵]]。",
    ]);
  });

  it("同じ文が並ぶときは、引用と一節のいちばんよく合う行を残す", () => {
    const lines = ["同じ文。[[source:n1|一節 1]][[source:n1|一節 2]]", "同じ文。[[source:n1|一節 3]][[source:n1|一節 2]]", "間の文。", "後の文。"];
    const doc = build(lines.join("\n"));
    expect(markdownOf(edit(doc, ([, ...rest]) => rest))).toBe(lines.slice(1).join("\n"));

    // 引用だけを消した写しが先にあっても、下へ動かした元の行を選ぶ
    const cut = (block: any) => ({ ...block, id: "cut", content: block.content.filter((item: any) => !isMention(item)) });
    const moved = edit(doc, ([first, ...rest]) => [cut(first), ...rest.slice(0, 3), first, ...rest.slice(3)]);
    expect(withVisibleTopicMarkdown(moved)).toBe(moved);
    // 1 つのブロックは、1 回だけ使う
    expect(markdownOf(edit(doc, ([first, , ...rest]) => [cut(first), ...rest]))).toBe(["同じ文。", ...lines.slice(2)].join("\n"));
  });

  it("並んだ引用の後ろに `@題` が増えても、もとの行のまま残す", () => {
    // 参考文献の行を消した資料は、ページでの名前が分からない
    const doc = build("並び。[[source:n1|一節 1]][[source:pdf:f1|一節 2]]");
    const added = edit(doc, (blocks) => fix("並び。", (content) => [...content, content[1]])(blocks).filter((block, i) => i === 0 || !textOf(block).includes(N1.title)));
    expect(textOf(added.pages[0].blocks[0])).toMatch(/^並び。@実験ノート 1@.+pdf@実験ノート 1$/);
    expect(withVisibleTopicMarkdown(added)).toBe(added);
  });

  it("引用だけを消した行は、その文だけを書く。隣に足した文は入れない", () => {
    const doc = edit(build("低温がよい[[source:n1|原文]]。\n残す文。"), ([cited, ...rest]) => [
      { ...cited, content: cited.content.filter((item: any) => !isMention(item)) },
      paragraph("x", "人が足した文"),
      ...rest,
    ]);
    expect(markdownOf(doc)).toBe("低温がよい。\n残す文。");
  });

  it("引用で始まる行を参考文献の下へ動かしても、参考文献の行を書き替えても、本文の引用は変わらない", () => {
    const doc = build("残す文。\n[[source:n1|原文]] によると、低温がよい。");
    const moved = edit(doc, ([kept, cited, ...rest]) => [kept, ...rest, cited]);
    const rewritten = swap(doc, "@実験ノート 1", `@${F1.title}`, "pdf:f1", true);
    for (const same of [moved, rewritten]) expect(withVisibleTopicMarkdown(same)).toBe(same);
  });

  it("題が URL の資料は、参考文献を消しても、URL の文字で見分ける", () => {
    const sources = [{ id: "url:https://example.org/a", title: "https://example.org/a" }];
    const doc = dropReferences(build("記事による[[source:url:https://example.org/a|原文]]。", "topic", { sources }));
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
  });

  it("名前の変わった資料の引用は、ほかに候補が無ければ、見えなくなった行の引用から書く", () => {
    const line = "低温発酵は遅い[[source:n1|一節 1]]。[[発酵]]と、表[[source:pdf:f1|一節 2]]も見る。";
    const doc = edit(dropReferences(build(line)), fix("遅い", replace("遅い", "早い")));
    const media = { mediaIndex: [{ fileId: "f1", name: F1.title, type: "pdf", url: "" } as any] };
    const known: KnownTargets = { ...knownNotes({ n1: "変えた題", w1: "発酵" }), ...media };
    expect(markdownOf(doc, known)).toBe("低温発酵は早い[[source:n1]]。[[発酵]]と、表[[source:pdf:f1|一節 2]]も見る。");

    // 前の題が、いまはほかのノートの題のとき・どちらの資料の名前も変わっているときは、言い切れない
    const taken = structuredClone(doc);
    taken.pages[0].knowledgeLinks.push({ ...taken.pages[0].knowledgeLinks[0], id: "x", targetNoteId: "n9", targetQuote: undefined });
    expect(markdownOf(taken, { ...knownNotes({ n1: "変えた題", w1: "発酵", n9: N1.title }), ...media })).toContain("早い[[実験ノート 1]]。");
    expect(markdownOf(doc, knownNotes({ n1: "変えた題", w1: "発酵" }))).toContain("早い。[[発酵]]と、表[[source:pdf:f1|一節 2]]も見る。");
  });

  it("人が足した、名前の変わった相手は、本文に出ている題で書く。題の一致だけの記録は見ない", () => {
    const index = [W1, { id: "w2", title: "低温発酵", isWiki: true, kind: "topic" }];
    const doc = build("低温発酵は遅い[[source:n1|消える一節]]。", "topic", { index });
    expect(doc.pages[0].knowledgeLinks.map((link) => link.via)).toContain("title-mention");
    const swapped = swap(doc, "@実験ノート 1", "@前の題", "n10");
    expect(markdownOf(swapped, knownNotes({ n1: N1.title, w2: "低温発酵", n10: "変えた題" }))).toBe("低温発酵は遅い[[前の題]]。");
  });

  it("同じ資料を 2 回引いた段落で片方の文を消したら、残った文の一節だけを残す", () => {
    const doc = build("田中さんの分は失敗した[[source:n1|膨らまず]]。ほかは成功した[[source:n1|全員が成功]]。");
    const cut = withVisibleTopicMarkdown(edit(doc, ([block, ...rest]) => [{ ...block, content: block.content.slice(2) }, ...rest]));
    expect(cut.wikiMeta!.topicMarkdown).toBe("。ほかは成功した[[source:n1|全員が成功]]。");
    expect(quotesOf(cut)).toEqual(["全員が成功"]);
    expect(cut.pages[0].knowledgeLinks).toHaveLength(doc.pages[0].knowledgeLinks.length);
  });

  it("同じ題の別のノートに張られた引用も、もとの資料の id で書く", () => {
    const index = [{ id: "other", title: N1.title }, { id: "n1", title: N1.title }];
    const doc = edit(build("収率は 65%[[source:n1|収率 65%]]", "topic", { index }), fix("収率", replace("65%", "70%")));
    expect(doc.pages[0].knowledgeLinks[0].targetNoteId).toBe("other");
    expect(markdownOf(doc)).toBe("収率は 70%[[source:n1]]");
    const halves = build("前半[[source:n1]]、後半[[source:n1]]。", "topic", { index });
    expect(markdownOf(edit(halves, fix("前半", replace("前半", "始め"))))).toBe("始め[[source:n1]]、後半[[source:n1]]。");
    expect(markdownOf(edit(halves, fix("前半", (content) => content.slice(0, 2))))).toBe("前半[[source:n1]]");
  });

  it("同じ題の資料が 2 つあっても、見えなくなった行が引いていたほうを書く", () => {
    const options = { sources: [{ ...N1, title: "記録" }, { ...F1, title: "記録" }], index: [{ id: "other", title: "記録" }] };
    const doc = build("収率は 65%[[source:pdf:f1|収率 65%]]\n残す文[[source:n1]]", "topic", options);
    expect(markdownOf(edit(doc, fix("収率", replace("65%", "70%"))))).toBe("収率は 70%[[source:pdf:f1]]\n残す文[[source:n1]]");
  });

  it("同じ題の資料のどちらを引いた行か分からなくなったら、引用を書かない", () => {
    const options = { sources: [{ ...N1, title: "記録" }, { ...F1, title: "記録" }] };
    const doc = build("前半[[source:pdf:f1|一節 1]]、後半[[source:n1|一節 2]]。", "topic", options);
    const cut = withVisibleTopicMarkdown(edit(doc, fix("前半", (content) => content.slice(0, 2))));
    expect(cut.wikiMeta!.topicMarkdown).toBe("前半");
    expect(quotesOf(cut)).toEqual([]);
  });

  it("名前を引けない資料が同じ段落にあっても、名前の合う資料を選ぶ", () => {
    // f1 は、もう手元の一覧に無い
    const doc = dropReferences(build("前半[[source:pdf:f1|一節 1]]、後半[[source:n1|一節 2]]。"));
    expect(markdownOf(edit(doc, fix("前半", (content) => content.slice(2))), knownNotes({ n1: N1.title }))).toBe("、後半[[source:n1]]。");
  });

  it("題に数式が入っていて、太字の中の引用が途中で分かれていても見分ける", () => {
    const doc = build("**太字[[source:n1|太字の一節]]** の文", "topic", { sources: [{ ...N1, title: "式 $x$ の測定" }] });
    expect(doc.pages[0].blocks[0].content.length).toBeGreaterThan(3);
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
  });

  it("太字の中の引用も、青い引用も、自分の資料と一節だけを持つ", () => {
    const line = "**太字[[source:pdf:f1|太字の一節]]** と[[source:n1|青い一節]]の文。後の文[[発酵]]。";
    for (const [doc, known] of [[build(line)], [dropReferences(build(line)), knownNotes({ n1: "変えた題" })]] as const) {
      expect(markdownOf(edit(doc, fix("後の文", replace("後の文", "後の話"))), known)).toBe(line.replace(/\*/g, "").replace("後の文", "後の話"));
    }
    // 文も名前も変わっていて、どの資料か言い切れない
    const changed = edit(dropReferences(build(line)), fix("の文", replace("の文", "の話")));
    expect(markdownOf(changed, knownNotes({ n1: "変えた題" }))).toBe("太字 との話。後の文[[発酵]]。");
  });

  it("見出し・太字の中の引用は id だけ、ほかのナレッジは題、文字で出た題は文字のまま書く", () => {
    const lines = ["## 見出し [[source:n1|一節]]", "**太字[[source:n1|一節]]** の文", "[[発酵]] を参照", "出典は[[source:pdf:zz|一節]]"];
    const doc = edit(build(lines.join("\n")), mark);
    const known = { noteIndex: { notes: [{ noteId: "w1", title: "変えた題" }] } as any };
    expect(markdownOf(doc, known).split("\n")).toEqual(["## 見出し [[source:n1]]◆", "太字[[source:n1]] の文◆", "[[発酵]] を参照◆", "出典はsource:pdf:zz◆"]);
  });

  it("食い違いの節で付いた日付と、「一節が見つからない」の注記は、正本に入れない", () => {
    const doc = build("## 食い違い\n- [[source:n1|?|写し間違い]] は 30 分、[[source:pdf:f1|一節 2]] は 40 分。塩の量も違う[[source:n1]]。");
    expect(textOf(doc.pages[0].blocks[1])).toMatch(/見つからない）.*\(2025-11\)/);
    const fixed = (from: string, to: string) => markdownOf(edit(doc, fix("30 分", replace(from, to))));
    expect(fixed("塩の量", "水の量")).toBe(doc.wikiMeta!.topicMarkdown!.replace("塩の量", "水の量"));
    expect(fixed("30", "35")).toBe("## 食い違い\n- [[source:n1]] は 35 分、[[source:pdf:f1]] は 40 分。塩の量も違う[[source:n1]]。");
  });

  it("本文に書いてある年は、そのまま残す", () => {
    const fixed = (markdown: string) => markdownOf(edit(build(markdown), fix("報告", replace("報告", "発表"))));
    expect(fixed("田中ら[[source:n1|原文]] (2019) の報告")).toBe("田中ら[[source:n1]] (2019) の発表");
    expect(fixed("*田中ら* (2019) の報告\n## 食い違い\n- 前は 30 分")).toBe("田中ら (2019) の発表\n## 食い違い\n- 前は 30 分");
  });

  it("行を消したあとに、空の行を重ねて残さない", () => {
    expect(markdownOf(edit(build("前の文。\n\n消す文。\n\n後の文。"), without("消す文")))).toBe("前の文。\n\n後の文。");
  });

  it("正本から無くなった一節だけを、リンクの記録から外す", () => {
    const doc = dropReferences(build("消す文[[source:n1|消える一節]][[source:n1|同じ一節]]。\n残す文[[source:n1|同じ一節]]と[[source:pdf:f1|別の一節]]。"));
    doc.pages[0].knowledgeLinks.push({ ...doc.pages[0].knowledgeLinks[0], id: "added", targetQuote: "人が足した一節" });
    expect(quotesOf(doc)).toEqual(["消える一節", "同じ一節", "同じ一節", "別の一節", "人が足した一節"]);
    const cut = withVisibleTopicMarkdown(edit(doc, without("消す文")), knownNotes({ n1: "変えた題" }));
    expect(quotesOf(cut)).toEqual(["同じ一節", "同じ一節", "別の一節", "人が足した一節"]);
  });

  it("直した行と同じ所にある文は、表も含めて入れる。ほかの所に人が足した文は入れない", () => {
    const cell = (text: string) => ({ type: "tableCell", props: {}, content: [{ type: "text", text, styles: {} }] });
    const rows = [["粉", "水\n(g)"], ["300", ""], ["", ""]].map((cells) => ({ cells: cells.map(cell) }));
    const doc = edit(build("## 要点\n残す文。\n直す文。"), ([head, kept, , ...rest]) => [
      head,
      paragraph("a", "人が足した文"),
      kept,
      { ...paragraph("b", "直した文"), type: "numberedListItem" },
      { id: "t", type: "table", props: {}, content: { type: "tableContent", rows }, children: [] },
      paragraph("c", ""),
      ...rest,
    ]);
    expect(markdownOf(doc).split("\n")).toEqual(["## 要点", "残す文。", "1. 直した文", "粉 | 水 (g)", "300 |"]);
  });

  it("隠す相手の題は書かず、id だけで残す（呼んだ側が、あとで外す）", () => {
    const index = [{ id: "hidden", title: "未公開の下書き" }];
    const doc = edit(build("詳しくは[[未公開の下書き]]と[[source:n1|原文]]", "topic", { index }), fix("詳しくは", replace("詳しく", "くわしく")));
    const { topicMarkdown } = withVisibleTopicMarkdown(doc, {}, (id) => id === "hidden" || id === "n1").wikiMeta!;
    expect(topicMarkdown).toBe("くわしくはと[[source:n1]]");
  });

  it("直した正本からページを作ると、同じ文と引用になる", () => {
    // 太字・上付きの中の引用は、書式が落ちて青い引用になる
    const lines = LINES.filter((line) => !/\*\*|<sup>[^<]*\[\[/.test(line));
    const doc = withVisibleTopicMarkdown(edit(build(lines.join("\n")), mark));
    const shape = (d: GraphiumDocument) => ({
      blocks: d.pages[0].blocks.map((block: any) => [block.type, block.props.level, block.props.latex ?? textOf(block)]),
      links: d.pages[0].knowledgeLinks.map((link) => [link.targetNoteId, link.targetQuote]),
    });
    const { topicMarkdown } = doc.wikiMeta!;
    expect(topicMarkdown!.match(/◆/g)).toHaveLength(doc.pages[0].blocks.filter((block) => JSON.stringify(block).includes("◆")).length);
    expect(shape(build(topicMarkdown!))).toEqual(shape(doc));
  });
});

describe("一節を残すのは、受け持つ文が変わっていない引用だけ", () => {
  const line = "前置きの文。低温で発酵させる[[source:n1|一節 1]]。塩は最後に入れる[[source:n1|一節 2]]、と書いてある。続きの文。";
  const doc = build(`上の段落。\n${line}\n下の段落。`);
  /** nth 番目の `@題` を消す */
  const cutMention = (nth: number) => fix("塩", (content) => content.filter((item) => item !== content.filter(isMention)[nth]));

  it.each<[string, (blocks: any[]) => any[], number[]]>([
    ["文の中の値を直す", fix("塩", replace("低温", "高温")), [2]],
    ["引用の後ろの、文の終わりまでを直す", fix("塩", replace("と書いてある", "とあった")), [1]],
    ["前の、引用の無い文を直す", fix("塩", replace("前置きの文", "前置きの話")), [2]],
    ["後ろの、引用の無い文を消す", fix("塩", replace("続きの文。", "")), [1]],
    ["文の頭を消す", fix("塩", replace("塩は最後に", "")), [1]],
    ["文の頭に言葉を足す", fix("塩", replace("塩は", "必ず、塩は")), [1]],
    ["文の終わりに言葉を足す", fix("塩", replace("続きの文。", "続きの文。ではない")), [1, 2]],
    ["2 つの文を 1 つにする", fix("塩", replace("。塩は", "、塩は")), []],
    ["終わりの句点だけを消す", fix("塩", replace("続きの文。", "続きの文")), [1, 2]],
    ["文のあいだの句点を「！」に替える", fix("塩", replace("。塩は", "！塩は")), [1, 2]],
    ["前の引用を消す", cutMention(0), [2]],
    ["後の引用を消す", cutMention(1), [1]],
    ["前の文を引用ごと消す", fix("塩", (content) => content.slice(2)), [2]],
    ["文の間で段落を分ける", enter("塩は"), [1, 2]],
    ["文の途中で段落を分ける", enter("最後に入れる"), [1, 2]],
    ["分けてから、文の頭を消す", (blocks) => without("。塩は")(enter("最後に入れる")(blocks)), []],
    ["前の段落につなぐ", backspace("塩は"), [1, 2]],
    ["後の段落をつなぐ", backspace("下の段落"), [1, 2]],
    ["つないだ所に言葉を足す", (blocks) => fix("塩", replace("上の段落。", "上の段落と"))(backspace("塩は")(blocks)), [2]],
  ])("%s", (_name, change, left) => {
    const next = withVisibleTopicMarkdown(edit(doc, change));
    const want = left.map((n) => `一節 ${n}`);
    expect(next.wikiMeta!.topicMarkdown).not.toBe(doc.wikiMeta!.topicMarkdown);
    expect([...next.wikiMeta!.topicMarkdown!.matchAll(/\|(一節 \d)\]\]/g)].map((m) => m[1])).toEqual(want);
    expect(quotesOf(next)).toEqual(want);
  });

  it("2 段落にまたがる選択を消して残った `@題` に、消した文の一節も資料も付けない", () => {
    const markdown = "室温は四十度にする[[source:pdf:f1|消える一節 1]]。\n塩は最後に入れる[[source:n1|消える一節 2]]。水は冷たい[[source:n1|残る一節]]。";
    const across = ([first, second, ...rest]: any[]) => [
      { ...first, content: [{ ...first.content[0], text: "室温は最後に入れる" }, ...second.content.slice(1)] },
      ...rest.filter((block) => !textOf(block).includes("pdf")),
    ];
    const next = withVisibleTopicMarkdown(edit(build(markdown), across), { mediaIndex: [{ fileId: "f1", name: F1.title, type: "pdf", url: "" } as any] });
    expect(next.wikiMeta!.topicMarkdown).toBe("室温は最後に入れる[[source:n1]]。水は冷たい[[source:n1|残る一節]]。");
    expect(quotesOf(next)).toEqual(["残る一節"]);
  });

  const fixed = (markdown: string, from: string, to: string) => markdownOf(edit(build(markdown), fix(from, replace(from, to))));

  it("1 つの文の引用は、どれもその文の全部を受け持つ。文の終わりの後ろの引用は、前の文のもの", () => {
    const both = "[[source:n1|一節 1]]と[[source:pdf:f1|一節 2]]によると、塩は最後。水は冷たい[[source:n1]]。";
    expect(fixed(both, "冷たい", "熱い")).toBe(both.replace("冷たい", "熱い"));
    expect(fixed(both, "最後", "最初")).toBe("[[source:n1]]と[[source:pdf:f1]]によると、塩は最初。水は冷たい[[source:n1]]。");
    expect(fixed("塩は 5 g[[source:n1|5 g を 2 回]]、2 回[[source:pdf:f1|5 g を 2 回]]。", "5", "6")).toBe("塩は 6 g[[source:n1]]、2 回[[source:pdf:f1]]。");
    const after = "塩は最後。[[source:n1|一節 1]]水は冷たい。[[source:pdf:f1|一節 2]]";
    expect(fixed(after, "冷たい", "熱い")).toBe("塩は最後。[[source:n1|一節 1]]水は熱い。[[source:pdf:f1]]");
  });

  it.each([
    ["5 bar[[source:n1|5 bar]]", "5", "1.5"],
    ["5 bar[[source:n1|5 bar]]", "5", "0．5"],
    ["[[source:n1|4 ℃]] では 4", "4", "40"],
    ["[[source:n1|4 ℃]] では 4", "4", "4.5"],
    ["30 分[[source:n1|30 分]]", "30", "1:30"],
  ])("文の端の数字に書き足した直しも、見逃さない（%s の %s → %s）", (line, from, to) => {
    expect(fixed(line, from, to)).toBe(line.replace(/\|[^\]]*/, "").replace(from, to));
  });

  it.each([
    "vs. Trial 7",
    "と Kim et al. の値",
    ", as in Fig. S1",
    "、J. Smith の値",
    "、U.S. Pat. A の値",
    "、強度 5 a.u. の値",
    ", with 5 wt.% Cu",
    "、data.csv の値",
    "、「低い。」という値",
    " (0.5)",
  ])("略語・小数点・かっこの中の句点を、文の終わりと読み違えない（%s）", (between) => {
    const line = `収率は 65%[[source:n1|65% と 80%]]${between}、純度は 80%[[source:pdf:f1|65% と 80%]]。`;
    const cleared = line.replace(/\|65% と 80%/g, "");
    expect(fixed(line, "65", "70")).toBe(cleared.replace("65", "70"));
    expect(fixed(line, "純度は 80", "純度は 90")).toBe(cleared.replace("純度は 80", "純度は 90"));
  });

  it.each([
    ["It was fired at 900 °C", "The salt is"],
    ["It was pressed at 50 MPa", "The salt is"],
    ["The dough was mixed", "塩は"],
  ])("英文でも、言い切れる文の終わりは見分ける（%s. %s）", (first, second) => {
    const line = `${first}[[source:n1|残る一節]]. ${second} 5 g[[source:n1|消える一節]].`;
    expect(fixed(line, "5 g", "6 g")).toBe(`${first}[[source:n1|残る一節]]. ${second} 6 g[[source:n1]].`);
  });

  it("英文の行の終わりは、次の段落が数字で始まっても、ピリオドを消しても、文の終わり", () => {
    const line = "The salt is 5 g[[source:n1|5 g]]. It was fired at 900 °C[[source:n1|残る一節]].";
    const next = "3 samples cracked[[source:pdf:f1|次の一節]].";
    const want = "The salt is 6 g[[source:n1]]. It was fired at 900 °C[[source:n1|残る一節]].";
    expect(fixed(`${line}\n${next}`, "5 g", "6 g")).toBe(`${want}\n${next}`);
    const cut = (blocks: any[]) => fix("salt", (content) => content.slice(0, -1))(fix("salt", replace("5 g", "6 g"))(blocks));
    expect(markdownOf(edit(build(line), cut))).toBe(want.slice(0, -1));
  });

  it("引用のある文にはさまれた、引用の無い文は、前と後ろの両方の引用が受け持つ", () => {
    const line = "塩は最後[[source:n1|一節 1]]。あいだの文。水は冷たい[[source:n1|一節 2]]。終わりの文[[source:n1|一節 3]]。";
    expect(fixed(line, "あいだの文", "あいだの話").match(/一節 \d/g)).toEqual(["一節 3"]);
  });

  it("引用だけの行（句読点やかっこが付いただけの行も）は、ほかの行を直したページでは、一節を付けない", () => {
    const lines = [
      "収率は 65% だった。",
      "[[source:n1|収率は 65%]] [[発酵]]",
      "- [[source:n1|?|収率 65%]]",
      "（[[source:n1|収率は 65%]]、[[source:pdf:f1|65% の収率]]）。",
      "残す文[[source:pdf:f1|残る一節]]。",
    ];
    const doc = build(lines.join("\n"));
    const want = ["[[source:n1]] [[発酵]]", "- [[source:n1]]", "（[[source:n1]]、[[source:pdf:f1]]）。", lines[4]];
    expect(markdownOf(edit(doc, without("収率")))).toBe(want.join("\n"));
    const next = withVisibleTopicMarkdown(edit(doc, fix("収率", replace("65%", "70%"))));
    expect(next.wikiMeta!.topicMarkdown).toBe(["収率は 70% だった。", ...want].join("\n"));
    expect(quotesOf(next)).toEqual(["残る一節"]);
  });

  it("引用だけの行から引用を 1 つ消しても、残した引用に一節を付けない", () => {
    const doc = build("収率は 65% だった。\n[[source:n1|収率は 65%]]、[[source:pdf:f1|65% の収率]]。");
    const cut = (content: any[]) => content.filter((item) => !(isMention(item) && item.text === "@実験ノート 1"));
    const next = edit(doc, (blocks) => [{ ...blocks[1], content: cut(blocks[1].content) }, ...blocks.slice(2)]);
    expect(markdownOf(next)).toBe("、[[source:pdf:f1]]。");
  });

  it("引用だけの段落には、受け持つ文が無い", () => {
    const doc = build("[[source:n1|消える一節]]\n塩は最後に入れる[[source:n1|残る一節]]。水は冷たい。[[source:pdf:f1|直した文の一節]]");
    expect(markdownOf(edit(doc, (blocks) => fix("水", replace("冷たい", "熱い"))(blocks.slice(1))))).toBe("塩は最後に入れる[[source:n1|残る一節]]。水は熱い。[[source:pdf:f1]]");
  });

  it("ページのいちばん終わりの文も、句点が無くても見分ける", () => {
    const doc = dropReferences(build("上の段落。\n塩は最後に入れる[[source:n1|残る一節]]"));
    expect(markdownOf(edit(doc, backspace("塩は")))).toBe("上の段落。塩は最後に入れる[[source:n1|残る一節]]");
  });

  it("表の 1 行では、直したマスの引用だけが一節を失う", () => {
    const row = "| 温度 35 度[[source:n1|一節 1]] | 80%[[source:n1|一節 2]] |";
    expect(fixed(row, "35", "45")).toBe("| 温度 45 度[[source:n1]] | 80%[[source:n1|一節 2]] |");
    expect(fixed(row, "80", "90")).toBe("| 温度 35 度[[source:n1|一節 1]] | 90%[[source:n1]] |");
  });

  it("段落の頭や終わりの `@題` に、となりの段落の文の一節を付けない", () => {
    const cut = (word: string) => fix(word, (content) => content.filter((item) => !isMention(item)));
    const head = build("塩は最後に入れる[[source:n1|消える一節]]\n[[source:n1|直した文の一節]]水は冷たい");
    expect(markdownOf(edit(head, (blocks) => fix("水", replace("冷たい", "熱い"))(cut("塩")(blocks))))).toBe("塩は最後に入れる\n[[source:n1]]水は熱い");
    const tail = build("塩は最後に入れる[[source:n1|直した文の一節]]\n[[source:n1|消える一節]]水は冷たい");
    expect(markdownOf(edit(tail, (blocks) => fix("塩", replace("最後", "最初"))(cut("水")(blocks))))).toBe("塩は最初に入れる[[source:n1]]\n水は冷たい");
  });

  it("英語の文の終わりと、小数点を見分ける", () => {
    const line = "Salt goes last [[source:n1|p 1]]. It bakes [[source:n1|p 2]] at 7.5 bar. More text [[source:n1|p 3]].";
    const left = (from: string, to: string) => fixed(line, from, to).match(/p \d/g);
    expect(left("More", "Some")).toEqual(["p 1", "p 2"]);
    expect(left("7.5", "7.6")).toEqual(["p 1", "p 3"]);
    expect(left("Salt", "Sugar")).toEqual(["p 2", "p 3"]);
  });

  it("消した文が、残った文の終わりと同じでも、一節を付けない。同じ文が 2 回あれば、となりの文まで同じほうを選ぶ", () => {
    const doc = build("水を入れる[[source:n1|消える一節]]。\n塩も水を入れる[[source:n1|直した文の一節]]。");
    expect(markdownOf(edit(doc, (blocks) => fix("塩", replace("塩", "酢"))(blocks.slice(1))))).toBe("酢も水を入れる[[source:n1]]。");
    const same = build("水を入れる[[source:n1|消える一節]]。\n塩を量る。水を入れる[[source:n1|残る一節]]。後の文[[source:n1]]。");
    expect(markdownOf(edit(same, (blocks) => fix("後の文", replace("後の文", "後の話"))(blocks.slice(1))))).toBe("塩を量る。水を入れる[[source:n1|残る一節]]。後の話[[source:n1]]。");
    const flipped = build("塩を量る。水を入れる[[source:n1|残る一節]]。後の文[[source:n1]]。\n水を入れる[[source:n1|消える一節]]。");
    expect(markdownOf(edit(flipped, ([first, , ...rest]) => fix("後の文", replace("後の文", "後の話"))([first, ...rest])))).toBe("塩を量る。水を入れる[[source:n1|残る一節]]。後の話[[source:n1]]。");
    // 一節まで同じなら、どちらにも付ける
    const twice = "水を入れる[[source:n1|同じ一節]]。後の文[[source:n1]]。\n水を入れる[[source:n1|同じ一節]]。別の後の文[[source:n1]]。";
    expect(fixed(twice, "後の文", "後の話")).toBe(twice.split("後の文").join("後の話"));
  });

  it("続けて書いた引用は、`@題` が同じ数だけ残っていれば、書いた順に残す", () => {
    const doc = build("並び[[source:n1|一節 1]][[source:n1|一節 2]][[source:pdf:f1|一節 3]]、離れて[[source:n1|一節 4]]。後の文[[source:n1]]。");
    const next = edit(doc, fix("後の文", replace("後の文", "後の話")));
    expect(markdownOf(next)).toBe(doc.wikiMeta!.topicMarkdown!.replace("後の文", "後の話"));
    // どちらの `@題` を消したのかは分からない
    const cut = withVisibleTopicMarkdown(edit(next, fix("後の話", (content) => content.filter((_item, i) => i !== 1))));
    expect(cut.wikiMeta!.topicMarkdown).toBe("並び[[source:n1]][[source:pdf:f1|一節 3]]、離れて[[source:n1|一節 4]]。後の話[[source:n1]]。");
    expect(quotesOf(cut)).toEqual(["一節 3", "一節 4"]);
    // 同じ一節なら、どちらでもよい
    const twin = build("並び[[source:n1|一節]][[source:n1|一節]]。");
    expect(markdownOf(edit(twin, fix("並び", (content) => content.filter((_item, i) => i !== 1))))).toBe("並び[[source:n1|一節]]。");
  });

  it("文が同じでも、別の相手に替えた `@題` には付けない。名前の分かる資料は、記録が無くても見分ける", () => {
    const doc = dropReferences(build("塩は最後に入れる[[source:pdf:f1|消える一節]]。後の文[[source:n1]]。\n残す文[[source:n1]]。"));
    const change = (content: any[]) => replace("後の文", "後の話")(content).map((item) => (isMention(item) ? { ...item, text: "@実験ノート 1" } : item));
    const known: KnownTargets = { ...knownNotes({ n1: N1.title }), mediaIndex: [{ fileId: "f1", name: F1.title, type: "pdf", url: "" } as any] };
    expect(markdownOf(edit(doc, fix("後の文", change)), known)).toBe("塩は最後に入れる[[source:n1]]。後の話[[source:n1]]。\n残す文[[source:n1]]。");
  });
});

describe("途中に別行立ての数式がある行（ページでは、数式とその前後で、別のブロックになる）", () => {
  const rows = [
    "- 式は $$k = 1.5$$ とした。[[source:n1|k は 1.5]]",
    "2. 前の文。\\[x = 2\\]と$$y = 3$$を使う[[source:n1|x は 2]]。別の文[[source:pdf:f1|別の一節]]。",
    "$$z = 4$$ [[source:n1|z は 4]]",
    "後の文。",
  ];
  const doc = build(rows.join("\n\n"));
  const math = (from: string, to: string) => (blocks: any[]) =>
    blocks.map((block) => (block.props.latex?.includes(from) ? { ...block, props: { ...block.props, latex: block.props.latex.replace(from, to) } } : block));
  /** 直したあとの正本の行（空の行を除く） */
  const after = (change: (blocks: any[]) => any[]) => markdownOf(edit(doc, change)).split("\n").filter(Boolean);

  it("ほかの行を直しても、もとの 1 行のまま残す", () => {
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
    expect(after(fix("後の文", replace("後の文", "後の話")))).toEqual([...rows.slice(0, 3), "後の話。"]);
    // 金額の `$` を区切りと読んで、数式の中に別の数式が入った行
    const nested = "費用は$200で\\(x\\)は$T$まで。[[source:n1|二百ドル]]";
    expect(markdownOf(edit(build(`${nested}\n後の文。`), fix("後の文", replace("後の文", "後の話"))))).toBe(`${nested}\n後の話。`);
    // 写しをもう一度共有しても同じ（ページに残った数式の目印の番号は、前の行の数式を消すとずれる）
    const once = withVisibleTopicMarkdown(edit(build(`前の式 \\(a\\)。\n${nested}`), without("前の式")));
    expect(once.wikiMeta!.topicMarkdown).toBe(nested);
    expect(withVisibleTopicMarkdown(once)).toBe(once);
  });

  it("数式だけを直しても、同じ行の前や後ろだけを直しても、直す前の一節を残さない", () => {
    const others = rows.slice(1);
    expect(after(math("1.5", "1.7"))).toEqual(["- 式は", "$$ k = 1.7 $$", " とした。[[source:n1]]", ...others]);
    expect(after(fix("式は", replace("式は", "値は")))).toEqual(["- 値は", "$$ k = 1.5 $$", " とした。[[source:n1]]", ...others]);
    expect(after(without("式は"))).toEqual(["$$ k = 1.5 $$", " とした。[[source:n1]]", ...others]);
    expect(after(fix("とした", replace("とした", "と決めた")))).toEqual(["- 式は", "$$ k = 1.5 $$", " と決めた。[[source:n1]]", ...others]);
    expect(after(math("4", "5"))).toEqual([...rows.slice(0, 2), "$$ z = 5 $$", " [[source:n1]]", rows[3]]);
  });

  it("行内の式のすぐ後ろに続く数式を直しても、直す前の一節を残さない", () => {
    const doc = build("前の文。\n\n$a$\\[b = 1\\]は。[[source:n1|b は 1]]");
    expect(markdownOf(edit(doc, math("1", "2")))).toBe("前の文。\n\n$a$\n$$ b = 2 $$\nは。[[source:n1]]");
  });

  it("同じ式や同じ言い回しの行があっても、1 行を消したとき、ほかの行は割れない", () => {
    const rows = [
      "$$k = 2$$",
      "式は $$k = 2$$",
      "式は $$k = 2$$ とした。[[source:n1|一節 1]]",
      "値は $$k = 3$$ とした。[[source:pdf:f1|一節 2]]",
      "$$k = 3$$ とした。[[source:n1|一節 3]]",
      "式は $$k = 3$$ とした。[[source:n1|一節 4]]",
    ];
    const ends = [1, 3, 6, 9, 11, 14];
    const page = build(rows.join("\n"));
    rows.forEach((_, i) => {
      const cut = edit(page, (blocks) => blocks.filter((_block, k) => k < (ends[i - 1] ?? 0) || k >= ends[i]));
      expect(markdownOf(cut).split("\n")).toEqual(rows.filter((_row, k) => k !== i));
    });
  });

  it("受け持つ文は、数式をまたぐ。数式を直しても、別の文の一節は残す", () => {
    const front = ["1. 前の文。", "$$ x = 2 $$", "と", "$$ y = 3 $$"];
    const [first, , ...others] = rows;
    expect(after(math("y = 3", "y = 5"))).toEqual([first, ...front.slice(0, 3), "$$ y = 5 $$", "を使う[[source:n1]]。別の文[[source:pdf:f1|別の一節]]。", ...others]);
    expect(after(fix("別の文", replace("別の文", "別の話")))).toEqual([first, ...front, "を使う[[source:n1|x は 2]]。別の話[[source:pdf:f1]]。", ...others]);
  });
});

describe("リンクの無い、題だけの参考文献（MCP が保存した回答で、手元に無い資料）", () => {
  const F2 = { id: "missing", title: "発酵の記録" };
  const text = "- 塩は最後に入れる[[source:n1|塩は最後]]\n低温がよい[[source:pdf:f1|冷蔵庫で一晩]]。\n室温なら 2 時間[[source:missing|二時間]]。";
  /** src/mcp/save-answer.ts と同じく、`@題` を題だけの文字にして、リンクの記録も外す */
  const names = new Set([F1, F2].map(({ title }) => `@${title}`));
  const answer = (markdown: string) => {
    const page = edit(build(markdown, "answer", { sources: [N1, F1, F2] }), (blocks) =>
      blocks.map((block) => ({ ...block, content: block.content.map((item: any) => (names.has(item.text) ? { type: "text", text: item.text.slice(1) } : item)) })),
    );
    page.pages[0].knowledgeLinks = page.pages[0].knowledgeLinks.filter((link) => link.targetNoteId === "n1");
    return page;
  };
  const doc = answer(text);

  it("手を入れなければ変わらない。本文の行を参考文献の下へ動かしても同じ", () => {
    for (const form of [doc, migrateToLatest(structuredClone(doc), "w0"), saved(doc)]) {
      expect(withVisibleTopicMarkdown(form)).toBe(form);
      const moved = edit(form, ([first, ...rest]) => [...rest, first]);
      expect(withVisibleTopicMarkdown(moved)).toBe(moved);
    }
  });

  it("直した行・消した行だけが変わり、参考文献の題は本文に入らない", () => {
    const [salt, cold, room] = text.split("\n");
    expect(markdownOf(edit(doc, fix("室温", replace("2 時間", "3 時間")))).split("\n")).toEqual([salt, cold, "室温なら 3 時間発酵の記録。"]);
    expect(markdownOf(edit(doc, without("室温"))).split("\n")).toEqual([salt, cold]);
    expect(markdownOf(edit(doc, without("低温"))).split("\n")).toEqual([salt, room]);
    // 参考文献にリンクのある資料なら、題は分かっている。`@題` を消して、ほかの資料の題を書いても、その資料の引用とは見ない
    const swap = (content: any[]) => content.map((item) => (isMention(item) ? { type: "text", text: F2.title } : item));
    expect(markdownOf(edit(doc, fix("塩は", swap))).split("\n")).toEqual([`- 塩は最後に入れる${F2.title}`, cold, room]);
  });

  it("題と同じ文の行が本文にあっても、参考文献の行と取り違えない", () => {
    const rows = [`## ${F2.title}`, `- ${F2.title}`, "- 室温なら 2 時間[[source:missing|二時間]]。", "- 塩は最後[[source:n1|塩]]。"];
    const same = answer(rows.join("\n"));
    expect(withVisibleTopicMarkdown(same)).toBe(same);
    expect(markdownOf(edit(same, fix("塩は", replace("最後", "最初")))).split("\n")).toEqual([...rows.slice(0, 3), "- 塩は最初[[source:n1]]。"]);
  });
});

it("引用の無い行も、参考文献の下へ動かしただけなら残す", () => {
  const doc = build("- 酵母は 10<sup>5</sup> 個\n- 塩は最後[[source:n1|塩]]。");
  const moved = edit(doc, ([first, ...rest]) => [...rest, first]);
  expect(withVisibleTopicMarkdown(moved)).toBe(moved);
});

describe("金額の `$` と `\\(…\\)` が重なって、`\\(…\\)` の中身がページに出ない行", () => {
  const before = "小麦粉は $200\\(前は 80\\)で$ 買う。";
  const after = "小麦粉は $200\\(今は 90\\)で$ 買う。";
  const other = "塩は最後。";

  it("手を入れた行がほかにあっても、そのまま残す", () => {
    const doc = build([before, other].join("\n"));
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
    expect(markdownOf(edit(doc, without("塩")))).toBe(before);
  });

  it.each([
    ["行だけのとき", [before, after]],
    ["後ろに数式が続く行の、数式も消したとき", [before, `${after} $$x$$`]],
  ])("見分けのつかない行の一方を消したら、残った行もページの文にする（%s）", (_name, lines) => {
    const doc = build([...lines, other].join("\n"));
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
    const kept = edit(doc, (blocks) => blocks.filter((block, i) => i !== 0 && block.type !== "math"));
    const shown = markdownOf(kept);
    expect(shown.split("\n")).toEqual([expect.stringMatching(/^小麦粉は \$200\{\{GWMATH_\d\}\}で\$ 買う。$/), other]);
    // もう一度共有しても同じ
    const again = withVisibleTopicMarkdown(kept);
    expect(withVisibleTopicMarkdown(again)).toBe(again);
  });
});

it("正本の無いページは見ない。形の崩れたページでも投げない", () => {
  for (const wikiMeta of [undefined, { kind: "claim" }]) {
    const doc = { ...build("文"), wikiMeta } as any;
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
  }
  for (const pages of [undefined, [], [null]]) {
    const doc = { wikiMeta: { topicMarkdown: "文" }, pages } as any;
    expect(withVisibleTopicMarkdown(doc)).toBe(doc);
  }
  const blocks = [null, {}, { type: "image", content: 1 }, { type: "heading", props: { level: 1e10 }, content: [{ type: "text", text: "題" }] }];
  const broken = { wikiMeta: { topicMarkdown: "文[[source:n1|一節]]" }, pages: [{ blocks, knowledgeLinks: [null, 3, { targetQuote: 1 }] }] } as any;
  expect(markdownOf(broken)).toBe("###### 題");
});

it("行の多いページ・引用の並んだ行でも、時間が伸びすぎない", () => {
  const sources = Array.from({ length: 3 }, (_, i) => ({ id: `n${i}`, title: "同じ題" }));
  const rows = Array.from({ length: 1500 }, (_, i) => `- [[source:n0]]${i} 回目の温度[[source:n${i % 3}|一節 ${i}]]を記録した`);
  const cites = Array.from({ length: 300 }, (_, i) => `[[source:n${i % 3}|並び ${i}]]`).join("");
  const doc = edit(build([...rows, `まとめ${cites}。`].join("\n"), "topic", { sources }), (blocks) =>
    blocks.map((block, i) => (i % 2 ? block : { ...block, content: replace("温度", "湿度")(block.content) })),
  );
  const started = performance.now();
  expect(markdownOf(doc).split("湿度")).toHaveLength(751);
  expect(performance.now() - started).toBeLessThan(5_000);
});
