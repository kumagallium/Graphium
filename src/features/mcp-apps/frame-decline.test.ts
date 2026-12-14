import { describe, expect, it } from "vitest";
import { createFrameDecline, savedResultText, shortToolLabel } from "./frame-decline";

describe("createFrameDecline", () => {
  it("断る前は止めない。断ったら確認の要る呼び出しだけ止め、回数を数える", () => {
    const d = createFrameDecline();
    expect(d.skip(true)).toBe(false);
    d.declined("Write");
    expect(d.isDeclined).toBe(true);
    expect(d.skip(false)).toBe(false);
    expect(d.skip(true)).toBe(true);
    expect(d.skip(true)).toBe(true);
    expect(d.skipped).toBe(2);
    expect(d.tool).toBe("Write");
  });

  it("断ると今の signal を abort し、reset で新しい signal にしてまた聞く", () => {
    const d = createFrameDecline();
    const s = d.signal;
    d.declined("a");
    expect(s.aborted).toBe(true);
    // 2 回目の断りでも、最初の道具の名前を保つ
    d.declined("b");
    expect(d.tool).toBe("a");
    d.reset();
    expect(d.isDeclined).toBe(false);
    expect(d.signal.aborted).toBe(false);
    expect(d.skip(true)).toBe(false);
    expect(d.skipped).toBe(0);
  });

  it("何も実行せず触れてもいなければ saved、どちらかがあれば row", () => {
    const d = createFrameDecline();
    expect(d.view(false)).toBe("saved");
    expect(d.view(true)).toBe("row");
    d.ran();
    expect(d.view(false)).toBe("row");
  });

  it("dispose で待っているダイアログを取り下げる", () => {
    const d = createFrameDecline();
    const s = d.signal;
    d.dispose();
    expect(s.aborted).toBe(true);
  });
});

describe("savedResultText", () => {
  it("text だけをつなぎ、上限で切る", () => {
    expect(savedResultText({ content: [{ type: "text", text: " a " }, { type: "image", data: "x" }, { type: "text", text: "b" }] })).toBe("a\nb");
    expect(savedResultText({ content: [{ type: "text", text: "x".repeat(10) }] }, 4)).toBe("xxxx…");
  });

  it("形の違う値は空", () => {
    expect(savedResultText(undefined)).toBe("");
    expect(savedResultText("x")).toBe("");
    expect(savedResultText({ content: "x" })).toBe("");
    expect(savedResultText({ content: [null, { type: "text", text: 1 }] })).toBe("");
  });
});

describe("shortToolLabel", () => {
  it("制御文字・向きの制御を除き、長い名前を切る", () => {
    expect(shortToolLabel("a\u202eb\nc")).toBe("abc");
    expect(shortToolLabel("x".repeat(70), 60)).toBe(`${"x".repeat(60)}…`);
  });
});
