import { describe, expect, it, vi } from "vitest";
import {
  isStaleCompletion,
  pruneMcpAppDrafts,
  resolveDraftDelivery,
  type DraftEntry,
  clearMcpAppDraft,
  draftTargetKind,
  findMcpAppDraftBlock,
  getMcpAppDraft,
  htmlFencesOf,
  lastCustomBlockHtml,
  setMcpAppDraft,
  subscribeMcpAppDraft,
} from "./draft";

const BLOCK = (name: string) => `<script type="application/json" id="graphium-block">{"name":"${name}"}</script><p>${name}</p>`;

describe("下書きの置き場", () => {
  it("置く・読む・消す。エディタごとに別。購読に知らせる", () => {
    const a = {};
    const b = {};
    const spy = vi.fn();
    const off = subscribeMcpAppDraft(spy);
    expect(setMcpAppDraft(a, "b1", BLOCK("換算表"))).toBe(true);
    expect(getMcpAppDraft(a, "b1")).toEqual({ html: BLOCK("換算表"), name: "換算表", kind: "ai" });
    expect(getMcpAppDraft(b, "b1")).toBeUndefined();
    expect(findMcpAppDraftBlock(a, BLOCK("換算表"))).toBe("b1");
    expect(findMcpAppDraftBlock(a, "x")).toBeNull();
    clearMcpAppDraft(a, "b1");
    expect(getMcpAppDraft(a, "b1")).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(2);
    off();
    setMcpAppDraft(a, "b1", BLOCK("x"));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("書き置きの無い HTML・512 KB 超は下書きにしない", () => {
    const e = {};
    expect(setMcpAppDraft(e, "b1", "<p>x</p>")).toBe(false);
    expect(setMcpAppDraft(e, "b1", BLOCK("a") + "x".repeat(513 * 1024))).toBe(false);
    expect(getMcpAppDraft(e, "b1")).toBeUndefined();
  });

  it("expected を渡すと、上書きされた新しい下書きは消さない", () => {
    const e = {};
    setMcpAppDraft(e, "b1", BLOCK("a"));
    const old = getMcpAppDraft(e, "b1")!;
    setMcpAppDraft(e, "b1", BLOCK("b"));
    clearMcpAppDraft(e, "b1", old);
    expect(getMcpAppDraft(e, "b1")?.name).toBe("b");
  });
});

describe("届け先の判定", () => {
  const doc = [
    { id: "empty", type: "mcpApp", props: { server: "", source: "" }, children: [] },
    { id: "html", type: "mcpApp", props: { server: "", source: "html", htmlFileId: "f1" }, children: [] },
    { id: "tool", type: "mcpApp", props: { server: "s", source: "" }, children: [] },
    { id: "para", type: "paragraph", props: {}, children: [{ id: "nested", type: "mcpApp", props: { source: "html", htmlFileId: "f2" }, children: [] }] },
  ];
  it("空・html・入れ子は届け先。消えた・別の種類・ツールのブロックは null", () => {
    expect(draftTargetKind(doc, "empty")).toBe("empty");
    expect(draftTargetKind(doc, "html")).toBe("html");
    expect(draftTargetKind(doc, "nested")).toBe("html");
    expect(draftTargetKind(doc, "tool")).toBeNull();
    expect(draftTargetKind(doc, "para")).toBeNull();
    expect(draftTargetKind(doc, "gone")).toBeNull();
    expect(draftTargetKind(doc, null)).toBeNull();
  });
});

describe("回答からの取り出し", () => {
  it("最後の、書き置きのある ```html を取る。書き置きの無いものは飛ばす", () => {
    const md = ["説明", "```html", BLOCK("一つ目"), "```", "", "```html", "<p>書き置きなし</p>", "```", "", "```html", BLOCK("二つ目"), "```", "", "```html", "<p>最後だが書き置きなし</p>", "```"].join("\n");
    expect(htmlFencesOf(md)).toHaveLength(4);
    expect(lastCustomBlockHtml(md)).toBe(BLOCK("二つ目"));
  });
  it("書き置きのある HTML が無ければ null。html 以外の言語は見ない", () => {
    expect(lastCustomBlockHtml("```html\n<p>x</p>\n```")).toBeNull();
    expect(lastCustomBlockHtml("```js\n" + BLOCK("a") + "\n```")).toBeNull();
    expect(lastCustomBlockHtml("")).toBeNull();
  });
  it("閉じていない fence（途中で切れた回答）は下書きにしない。閉じた前の囲みは使える", () => {
    expect(lastCustomBlockHtml("```html\n" + BLOCK("a"))).toBeNull();
    expect(htmlFencesOf("```html\n" + BLOCK("a"))).toEqual([]);
    expect(lastCustomBlockHtml("```html\n" + BLOCK("ok") + "\n```\n\n```html\n" + BLOCK("cut"))).toBe(BLOCK("ok"));
  });
});

describe("入口の判定 resolveDraftDelivery", () => {
  const doc = [
    { id: "empty", type: "mcpApp", props: { server: "", source: "" }, children: [] },
    { id: "html", type: "mcpApp", props: { server: "", source: "html", htmlFileId: "f1", tool: "換算表" }, children: [] },
    { id: "tool", type: "mcpApp", props: { server: "s", source: "" }, children: [] },
  ];
  const entry = (blockId: string, chatId: string | null = "c1"): DraftEntry => ({ blockId, fileId: "n1", chatId });
  const run = (e: DraftEntry | null, over: Partial<Parameters<typeof resolveDraftDelivery>[0]> = {}) =>
    resolveDraftDelivery({ entry: e, runChatId: "c1", readOnly: false, html: BLOCK("換算表"), document: doc, ...over });

  it("会話が一致していて、空のブロックなら届ける（名前は問わない）", () => {
    expect(run(entry("empty"), { html: BLOCK("別の名前") })).toEqual({ deliver: true, entry: entry("empty") });
  });
  it("html のブロックは、名前（前後の空白を落として）が同じときだけ。違えば届けず入口は覚えたまま", () => {
    expect(run(entry("html")).deliver).toBe(true);
    expect(run(entry("html"), { html: BLOCK(" 換算表 ") }).deliver).toBe(true);
    const other = run(entry("html"), { html: BLOCK("別件") });
    expect(other).toEqual({ deliver: false, entry: entry("html") });
  });
  it("別の会話の回答は届けない（入口はそのまま）", () => {
    expect(run(entry("empty"), { runChatId: "c2" })).toEqual({ deliver: false, entry: entry("empty") });
  });
  it("待ち受け（chatId が null）は、この回答の会話に結びつけて届ける。結びつけ後は別の会話を届けない", () => {
    expect(run(entry("empty", null))).toEqual({ deliver: true, entry: entry("empty", "c1") });
    expect(run(entry("empty", null), { runChatId: "c9" })).toEqual({ deliver: true, entry: entry("empty", "c9") });
    // 待ち受けのまま名前が合わなくても、会話の結びつけは残す
    expect(run(entry("html", null), { html: BLOCK("別件") })).toEqual({ deliver: false, entry: entry("html", "c1") });
  });
  it("読み取り専用は届けず入口を保つ。消えた・別の種類は入口を忘れる。入口が無ければ何もしない", () => {
    expect(run(entry("empty"), { readOnly: true })).toEqual({ deliver: false, entry: entry("empty") });
    expect(run(entry("gone"))).toEqual({ deliver: false, entry: null });
    expect(run(entry("tool"))).toEqual({ deliver: false, entry: null });
    expect(run(null)).toEqual({ deliver: false, entry: null });
  });
});

describe("掃除・遅れた完了", () => {
  it("ブロックの無くなった下書きだけ捨てる", () => {
    const e = {};
    setMcpAppDraft(e, "a", BLOCK("a"));
    setMcpAppDraft(e, "b", BLOCK("b"));
    expect(pruneMcpAppDrafts(e, (id) => id === "a")).toBe(1);
    expect(getMcpAppDraft(e, "a")).toBeDefined();
    expect(getMcpAppDraft(e, "b")).toBeUndefined();
    expect(pruneMcpAppDrafts({}, () => false)).toBe(0);
  });
  it("完了から 60 秒を超えたものは遅れた完了。時刻が読めなければ違う", () => {
    const now = Date.parse("2026-12-08T00:10:00Z");
    expect(isStaleCompletion("2026-12-08T00:09:30Z", now)).toBe(false);
    expect(isStaleCompletion("2026-12-08T00:08:00Z", now)).toBe(true);
    expect(isStaleCompletion(undefined, now)).toBe(false);
    expect(isStaleCompletion("xx", now)).toBe(false);
  });
});
