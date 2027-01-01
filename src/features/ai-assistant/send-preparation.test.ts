import { describe, expect, it } from "vitest";
import { createSendPreparations } from "./send-preparation";

describe("質問を送る前の準備の停止", () => {
  it("準備の途中で止めると、その準備は送らない側になる", () => {
    const preparations = createSendPreparations();
    const first = preparations.begin("chat-1");
    expect(first.stopped).toBe(false);
    expect(preparations.stop("chat-1")).toBe(true);
    expect(first.stopped).toBe(true);
  });

  it("止めてすぐ送り直した分と、別の会話の分は止まらない", () => {
    const preparations = createSendPreparations();
    const first = preparations.begin("chat-1");
    const other = preparations.begin("chat-2");
    preparations.stop("chat-1");
    const again = preparations.begin("chat-1");
    expect([first.stopped, other.stopped, again.stopped]).toEqual([true, false, false]);
  });

  it("送ったあとの停止は、準備ではなく実行中の回答の停止に任せる", () => {
    const preparations = createSendPreparations();
    preparations.begin("chat-1").end();
    expect(preparations.stop("chat-1")).toBe(false);
  });
});
