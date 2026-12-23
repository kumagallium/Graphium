// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { REVEAL_TABLE_EVENT, revealStepTable } from "./reveal";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("revealStepTable", () => {
  it("隠した表の中が飛び先なら、その表を知らせる。それ以外は黙る", () => {
    document.body.innerHTML = `<div class="gph-step-field-hidden" id="t"><span id="in">x</span></div><p id="p">y</p>`;
    const listener = vi.fn();
    window.addEventListener(REVEAL_TABLE_EVENT, listener);
    revealStepTable(document.getElementById("p"));
    revealStepTable(null);
    expect(listener).not.toHaveBeenCalled();
    revealStepTable(document.getElementById("in"));
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toBe(document.getElementById("t"));
    window.removeEventListener(REVEAL_TABLE_EVENT, listener);
  });
});
