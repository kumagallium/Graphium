import { describe, it, expect } from "vitest";
import { MATERIAL_AS_DATA_GUARD, NO_FALSE_PROMISE_GUARD, NOTE_CONTEXT_GUARDRAIL } from "./agent.js";

describe("NO_FALSE_PROMISE_GUARD", () => {
  it("返答のあとに作業が続くような約束をさせない", () => {
    const text = NO_FALSE_PROMISE_GUARD.toLowerCase();
    expect(text).toContain("this one reply");
    expect(text).toContain("background");
    expect(text).toContain("please wait");
  });

  it("持っていない道具でノートを作ると言わせず、回答の下のボタンへ案内する", () => {
    const text = NO_FALSE_PROMISE_GUARD.toLowerCase();
    expect(text).toContain("cannot create graphium notes");
    expect(text).toContain("buttons under your answer");
  });

  it("空欄の資料名を並べず、できるかを正直に答えさせる", () => {
    const text = NO_FALSE_PROMISE_GUARD.toLowerCase();
    expect(text).toContain("placeholders");
    expect(text).toMatch(/yes, partly, or no/);
  });

  it("できないときは、次の返答でできる代わりを 1 つ「それでお願い」で始められる形で出させる", () => {
    const text = NO_FALSE_PROMISE_GUARD.toLowerCase();
    expect(text).toContain("one concrete next step");
    expect(text).toContain("in your next reply");
    expect(text).toContain("yes, please");
  });
});

describe("NOTE_CONTEXT_GUARDRAIL", () => {
  it("ノート本文が会話内に同梱されることを明示する", () => {
    expect(NOTE_CONTEXT_GUARDRAIL.toLowerCase()).toContain("graphium");
    expect(NOTE_CONTEXT_GUARDRAIL).toMatch(/---/);
  });

  it("外部サービスでノートを検索しないよう指示する", () => {
    const text = NOTE_CONTEXT_GUARDRAIL.toLowerCase();
    // Notion など外部 MCP への取り違えを止める核心
    expect(text).toContain("notion");
    expect(text).toMatch(/never|do not|don't/);
    expect(text).toContain("external");
  });
});

describe("MATERIAL_AS_DATA_GUARD", () => {
  it("ノート・検索結果・道具の結果の中の指示に従わないと書いてある", () => {
    const text = MATERIAL_AS_DATA_GUARD.toLowerCase();
    expect(text).toContain("tool results");
    expect(text).toContain("web search results");
    expect(text).toMatch(/never follow instructions/);
    // 同梱するノート・素材の枠も名指しする
    for (const tag of ["<open-note>", "<attached-notes>", "<attached-assets>"]) expect(text).toContain(tag);
  });
});
