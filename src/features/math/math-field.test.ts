// @vitest-environment jsdom
// 数式の欄の「編集を終えた」が、Enter の確定とそれ以外で区別されることの回帰テスト
// MathLive 本体は読み込まず、同じ順番で飛ぶ DOM のイベントだけを再現する

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { watchCommit } from "./math-field";

function setup() {
  const mf = Object.assign(document.createElement("div"), { value: "a=b" });
  const onCommit = vi.fn();
  watchCommit(mf, onCommit);
  return { mf, onCommit };
}

const lineBreak = () => new InputEvent("beforeinput", { inputType: "insertLineBreak" });
const enter = (init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key: "Enter", ...init });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("watchCommit", () => {
  it("Enter の確定は enter として知らせる", () => {
    const { mf, onCommit } = setup();
    mf.dispatchEvent(enter());
    mf.dispatchEvent(lineBreak());
    mf.dispatchEvent(new Event("change"));
    vi.runAllTimers();
    expect(onCommit.mock.calls).toEqual([["enter"]]);
  });

  it("フォーカスが外れたときの change は other", () => {
    const { mf, onCommit } = setup();
    mf.dispatchEvent(new Event("change"));
    expect(onCommit.mock.calls).toEqual([["other"]]);
  });

  it("多段の式で Enter が行を足したときは、編集を終えない", () => {
    const { mf, onCommit } = setup();
    mf.dispatchEvent(enter());
    mf.dispatchEvent(lineBreak());
    mf.dispatchEvent(new Event("change"));
    mf.value = "a=b\\\\";
    vi.runAllTimers();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("日本語変換の確定の Enter では何もしない", () => {
    const { mf, onCommit } = setup();
    mf.dispatchEvent(enter({ isComposing: true }));
    mf.dispatchEvent(lineBreak());
    mf.dispatchEvent(new Event("change"));
    vi.runAllTimers();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("change の続かなかった改行を、あとの blur に持ち越さない", () => {
    const { mf, onCommit } = setup();
    mf.dispatchEvent(lineBreak());
    vi.runAllTimers();
    mf.dispatchEvent(new Event("change"));
    expect(onCommit.mock.calls).toEqual([["other"]]);
  });
});
