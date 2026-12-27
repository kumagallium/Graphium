// @vitest-environment jsdom
// 回答の引用を、番号と参考一覧で見せる。渡した文とその場所へ戻れることのテスト。

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import type { ChatMessage } from "../../lib/document-types";
import { rememberInjectedPassage } from "../wiki/injected-passages";
import { closestLine, collectAnswerCitations, prepareAnswerCitations } from "./answer-citations";
import { appendKnowledgeReferenced, normalizeWikiCitations } from "./citation-normalize";
import { ChatBubble, type SourceLinkHandlers } from "./panel";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const PASSAGE = "## 焼成\n加水率 85% では側面が割れた。\n蒸気は最初の 10 分だけ入れた。";
const visible = (text: string) => text.replace(/\uE000(\d+)\uE001/g, "<$1>").replace(/\uFEFF/g, "");

/** AI の答えを、保存するときと同じ順に通す */
function answerOf(raw: string, context: string): ChatMessage {
  const { message, sources, cited } = normalizeWikiCitations(raw, context);
  return {
    role: "assistant",
    timestamp: "2026-01-01T00:00:00Z",
    content: appendKnowledgeReferenced(message, sources, "ノート内の知識"),
    citations: collectAnswerCitations(message, cited, context),
  };
}

describe("渡した文を答えに残す", () => {
  it("番号から、渡した断片へ戻れる", () => {
    rememberInjectedPassage({ title: "試作", text: PASSAGE, ref: "note:n1", blockId: "b1" });
    const m = answerOf("85% では側面が割れました [#3]。", `[#3 | "試作"] (note)\n${PASSAGE}\n\n`);
    expect(m.citations).toEqual({ passages: [{ title: "試作", ref: "note:n1", blockId: "b1", text: PASSAGE }], marks: [0] });
  });

  it("引用されなかった断片は残さない", () => {
    rememberInjectedPassage({ title: "使わない", text: "関係の無い文です。", ref: "note:x" });
    const m = answerOf("答えです。", '[#1 | "使わない"] (note)\n関係の無い文です。\n');
    expect(m.citations).toBeUndefined();
  });

  it("同じ題・同じ文の別のノートがあるときは、決めつけない", () => {
    for (const id of ["a", "b"]) rememberInjectedPassage({ title: "写し", text: "同じ文が入っている。", ref: `note:${id}` });
    expect(answerOf("答え [#1]。", '[#1 | "写し"] (note)\n同じ文が入っている。\n').citations).toBeUndefined();
  });

  it("「知見（#4）」も引用になり、「試料（#4）」は番号のまま", () => {
    rememberInjectedPassage({ title: "水分", text: "水分が多いと割れる。", ref: "w4" });
    const m = answerOf("**知見**（#4）によると、試料（#4）は割れます。", '[#4 | Claim | "水分"]\n水分が多いと割れる。\n');
    expect(m.content).toContain('**知見**[Source: "水分"]によると、試料（#4）は');
    expect(m.citations?.marks).toEqual([0]);
  });

  it("長いページは、答えに近い所だけを残す", () => {
    const long = Array.from({ length: 80 }, (_, i) => `手順 ${i} の記録は、とくに変わりなし。`);
    long[60] = "発酵を 18 時間に延ばすと酸味が強くなった。";
    const text = long.join("\n");
    rememberInjectedPassage({ title: "長い", text, ref: "note:long" });
    const m = answerOf("発酵を 18 時間に延ばすと酸味が強くなります [#1]。", `[#1 | "長い"]\n${text}\n`);
    expect(m.citations!.passages[0].text).toContain("18 時間");
    expect(m.citations!.passages[0].text.length).toBeLessThanOrEqual(700);
  });
});

describe("番号を振る", () => {
  it("出てきた順に振り、末尾の一覧は参考一覧へ移す。ほかの節は残す", () => {
    const content =
      'A です [Source: "甲"]。B です [Source: "乙"][Source: "甲"]。\n\n---\n**ノート内の知識**\n  - [Source: "甲"]\n  - [Source: "乙"]\n  - [Source: "丙"]\n\n---\n**ウェブ**\n  - [x](https://example.com)';
    const p = prepareAnswerCitations(content);
    expect(visible(p.text)).toContain("A です<0>。B です<1><2>。");
    expect(p.marks.map((m) => m.number)).toEqual([1, 2, 1]);
    expect(p.references.map((r) => r.title)).toEqual(["甲", "乙", "丙"]);
    expect(p.text).not.toContain("ノート内の知識");
    expect(p.text).toContain("**ウェブ**");
  });

  it("コードの中の引用は変えない", () => {
    const code = '```\nprint("[Source: "甲"]")\n```';
    const p = prepareAnswerCitations(`${code}\n\n本文 [Source: "甲"]`);
    expect(p.text).toContain('[Source: "甲"]")');
    expect(p.marks).toHaveLength(1);
  });

  it("引用の無い回答は、1 文字も変えない", () => {
    expect(prepareAnswerCitations("ふつうの答え  \n\n---\nおわり\n").text).toBe("ふつうの答え  \n\n---\nおわり\n");
  });

  it("答えに近い行を選び、近い行が無ければ選ばない", () => {
    expect(closestLine(PASSAGE, "蒸気は最初の 10 分だけにした").index).toBe(2);
    expect(closestLine(PASSAGE, "まったく別の話題").index).toBe(-1);
  });
});

describe("取り違えない・壊さない", () => {
  it("書き出しが同じ断片は、全文で見分ける", () => {
    const head = "| 試料 | 温度 | 時間 | 雰囲気 | 昇温速度 | 冷却 | 保持 | 容器 | 圧力 | 備考 | 担当 | 装置 | 日付 | 場所 | 質量 | 直径 | 厚み | 色 | 硬さ | 密度 |\n";
    rememberInjectedPassage({ title: "表", text: `${head}S1 は 500 度`, ref: "note:t", blockId: "r1" });
    rememberInjectedPassage({ title: "表", text: `${head}S2 は 900 度`, ref: "note:t", blockId: "r2" });
    const m = answerOf("500 度です [#1]。", `[#1 | "表"] (note)\n${head}S1 は 500 度\n\n[#2 | "表"] (note)\n${head}S2 は 900 度\n\n`);
    expect(m.citations?.passages.map((p) => p.blockId)).toEqual(["r1"]);
  });

  it("同じ題の別の資料かもしれない引用は、番号を分け、開かない", () => {
    const p = prepareAnswerCitations('甲は 500 度 [Source: "同題"]。乙は 900 度 [Source: "同題"]。', {
      passages: [{ title: "同題", ref: "note:a", text: "甲は 500 度" }],
      marks: [0, -1],
    });
    expect(p.marks.map((m) => [m.number, m.ref, m.unsure])).toEqual([[1, "note:a", undefined], [2, undefined, true]]);
    expect(p.marks[1].passage).toBeUndefined();
  });

  it("題だけの引用は、添えたノート・別の参照と同じ題なら文を付けず、決めつけない", () => {
    rememberInjectedPassage({ title: "要約", text: "渡した文その一。", ref: "note:s" });
    const cited = [{ title: "要約" }];
    const context = '[#1 | "要約"] (note)\n渡した文その一。\n';
    const content = '答え [Source: "要約"]。';
    expect(collectAnswerCitations(content, cited, context)?.marks).toEqual([0]);
    expect(collectAnswerCitations(content, cited, context, { attached: ["要約"] })).toEqual({ passages: [{ title: "要約", text: "" }], marks: [-1] });
    expect(collectAnswerCitations(content, cited, context, { refs: new Map([["要約", "w9"]]) })?.marks).toEqual([-1]);
    const p = prepareAnswerCitations(content, { passages: [{ title: "要約", text: "" }], marks: [-1] });
    expect(p.marks[0].unsure).toBe(true);
  });

  it("控えの無い番号も、同じ記録と分かれば同じ番号にする", () => {
    rememberInjectedPassage({ title: "来歴", text: "控えのある文です。", ref: "note:l" });
    const context = '[#1 | "来歴"] (note)\n控えのある文です。\n\n[#2 | "来歴"]\n道具が返した別の形\n';
    const { message, cited } = normalizeWikiCitations("前 [#1]。後 [#2]。", context);
    const p = prepareAnswerCitations(message, collectAnswerCitations(message, cited, context, { refs: new Map([["来歴", "note:l"]]) }));
    expect(p.references).toEqual([{ number: 1, title: "来歴", ref: "note:l" }]);
    expect(p.marks.map((m) => !!m.passage)).toEqual([true, false]);
  });

  it("~~~ の囲みの中の引用は、番号を使わない", () => {
    const p = prepareAnswerCitations('~~~\n[Source: "い"]\n~~~\n本文 [Source: "あ"]');
    expect(p.references.map((r) => r.title)).toEqual(["あ"]);
  });

  it("AI が途中に引用だけの節を書いても、番号と文がずれず、その一覧も残る", () => {
    const p = prepareAnswerCitations(
      '前 [Source: "あ"]。\n\n---\n**参考**\n  - [Source: "あ"]\n\n後 [Source: "い"]。\n\n---\n**ノート内の知識**\n  - [Source: "あ"]\n  - [Source: "い"]',
      { passages: [{ title: "あ", ref: "note:a", text: "あの文" }, { title: "い", ref: "note:b", text: "いの文" }], marks: [0, 0, 1] },
    );
    expect(p.marks.map((m) => m.passage?.text)).toEqual(["あの文", "あの文", "いの文"]);
    expect(p.text).toContain("参考");
    expect(p.text).not.toContain("ノート内の知識");
    expect(p.text).toContain("後");
    expect(p.references).toHaveLength(2);
  });

  it("長い空白や記号の並びでも、すぐ終わる", () => {
    const start = performance.now();
    for (const pad of [" ", ">", "://", "。", "* ", "a"]) prepareAnswerCitations(`${pad.repeat(60000)} [Source: "あ"]x`);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

const bubble = (message: ChatMessage, sourceLinks: SourceLinkHandlers) =>
  render(
    <LocaleProvider>
      <ChatBubble message={message} sourceLinks={sourceLinks} />
    </LocaleProvider>,
  );

describe("画面", () => {
  const message: ChatMessage = {
    role: "assistant",
    timestamp: "2026-01-01T00:00:00Z",
    content: '**「85%」**[Source: "試作"]では側面が割れました [Source: "試作"]。',
    citations: { passages: [{ title: "試作", ref: "note:n1", blockId: "b1", text: PASSAGE }], marks: [0, 0] },
  };
  const links = (over: Partial<SourceLinkHandlers> = {}): SourceLinkHandlers => ({
    titleToRef: new Map([["試作", "note:n1"]]),
    onOpenWiki: vi.fn(),
    onOpenNote: vi.fn(),
    ...over,
  });

  it.each([
    ['~~消した [Source: "試作"]~~', 1],
    ['~~~\nx = [Source: "試作"]\n~~~', 0],
    ['字下げ:\n\n    x = [Source: "試作"]', 0],
    ['`改行を\nまたぐ [Source: "試作"]`', 0],
    ['<div>[Source: "試作"]</div>', 0],
    ['詳しくは www.example.com [Source: "試作"]', 1],
    ['詳しくは www.example.com[Source: "試作"]', 1],
    ['宛先 a@example.com [Source: "試作"]', 1],
    ['## 見出し [Source: "試作"]\n\n| 表 |\n|---|\n| [Source: "試作"] |', 2],
  ])("印の文字を画面にもリンク先にも残さない: %s", (content, count) => {
    const { container } = bubble({ ...message, content, citations: undefined }, links());
    expect(screen.queryAllByTestId("citation-mark")).toHaveLength(count);
    expect(container.innerHTML).not.toMatch(/[\uE000\uE001]|%EE%80/i);
    for (const a of container.querySelectorAll("a")) expect(a.querySelector("button")).toBeNull();
    if (count === 0) expect(container.querySelector("code, p, div")?.parentElement?.textContent).toContain('[Source: "試作"]');
  });

  it("リンクの中の番号を押しても、リンク先は開かない", () => {
    bubble({ ...message, content: '[詳しくは [Source: "試作"]](https://example.com)', citations: undefined }, links());
    expect(fireEvent.click(screen.getByTestId("citation-mark"))).toBe(false);
  });

  it("消したノートの代わりに、同じ題の別のノートを開かない", () => {
    const h = links({ titleToRef: new Map([["試作", "note:other"]]), isKnownRef: (ref) => ref === "note:other" });
    bubble(message, h);
    fireEvent.click(screen.getAllByTestId("citation-mark")[0]);
    expect(h.onOpenNote).not.toHaveBeenCalled();
  });

  it("番号を押すとノートが開く。太字の記号は残らない", () => {
    const h = links();
    const { container } = bubble(message, h);
    expect(container.querySelector("strong")?.textContent).toBe("「85%」");
    const marks = screen.getAllByTestId("citation-mark");
    expect(marks.map((m) => m.textContent)).toEqual(["[1]", "[1]"]);
    fireEvent.click(marks[1]);
    expect(h.onOpenNote).toHaveBeenCalledWith("n1");
  });

  it("マウスを乗せると、渡した文と近い行が出る", () => {
    vi.useFakeTimers();
    bubble(message, links());
    fireEvent.pointerMove(screen.getAllByTestId("citation-mark")[1], { pointerType: "mouse" });
    act(() => void vi.advanceTimersByTime(300));
    const popup = screen.getByTestId("citation-popup");
    expect(popup.textContent).toContain("蒸気は最初の 10 分");
    expect(within(popup).getByTestId("citation-near-line").textContent).toContain("側面が割れた");
  });

  it("親が描き直されても、番号は作り直さない", () => {
    const { rerender } = bubble(message, links());
    const before = screen.getAllByTestId("citation-mark")[0];
    rerender(
      <LocaleProvider>
        <ChatBubble message={message} sourceLinks={links()} />
      </LocaleProvider>,
    );
    expect(screen.getAllByTestId("citation-mark")[0]).toBe(before);
  });

  it("指では、1 回目は小窓だけを出す", () => {
    const h = links();
    bubble(message, h);
    const mark = screen.getAllByTestId("citation-mark")[0];
    fireEvent.pointerDown(mark, { pointerType: "touch" });
    fireEvent.click(mark);
    expect(h.onOpenNote).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("citation-popup")).getByRole("button"));
    expect(h.onOpenNote).toHaveBeenCalledWith("n1");
  });

  it("消したノートは開かず、題だけを出す", () => {
    const h = links({ titleToRef: new Map(), isKnownRef: () => false });
    bubble(message, h);
    expect(within(screen.getByTestId("citation-references")).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getAllByTestId("citation-mark")[0]);
    expect(h.onOpenNote).not.toHaveBeenCalled();
    expect(screen.getByTestId("citation-popup")).toBeTruthy();
  });
});
