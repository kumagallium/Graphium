import { describe, expect, it } from "vitest";
import { parseVoiceUtterance as p } from "./commands";

const steps = [{ title: "計量" }, { title: "こねる" }, { title: "Step Three 焼成" }];

describe("parseVoiceUtterance", () => {
  it("次へ（日本語・英語・句読点・全角）", () => {
    for (const t of ["次へ", "次へ。", "次のステップ", "次のステップへ、", "Next", "next step.", "ｎｅｘｔ！", " 次 "]) {
      expect(p(t, steps)).toEqual({ kind: "next" });
    }
  });
  it("取り消し・終わり", () => {
    for (const t of ["取り消し", "取り消して。", "元に戻して", "今のなし", "Undo"]) expect(p(t, steps)).toEqual({ kind: "undo" });
    for (const t of ["終わり", "終了。", "声で書くを終わる", "stop", "Done."]) expect(p(t, steps)).toEqual({ kind: "end" });
    expect(p("止めて", steps)).toEqual({ kind: "text", text: "止めて" });
  });
  it("文の中の「次へ」は text", () => {
    expect(p("次へ進めた", steps)).toEqual({ kind: "text", text: "次へ進めた" });
    expect(p("then go next", steps)).toEqual({ kind: "text", text: "then go next" });
  });
  it("番号で移る", () => {
    expect(p("ステップ3", steps)).toEqual({ kind: "goto", step: 3 });
    expect(p("ステップ 2。", steps)).toEqual({ kind: "goto", step: 2 });
    expect(p("ステップ二", steps)).toEqual({ kind: "goto", step: 2 });
    expect(p("３番目のステップ", steps)).toEqual({ kind: "goto", step: 3 });
    expect(p("step 1", steps)).toEqual({ kind: "goto", step: 1 });
    expect(p("ステップ3、室温は26度", steps)).toEqual({ kind: "goto", step: 3, text: "室温は26度" });
    expect(p("step 2, メモ、水は 200 g", steps)).toEqual({ kind: "goto", step: 2, text: "水は 200 g" });
    expect(p("ステップ 1 塩を足す", steps)).toEqual({ kind: "goto", step: 1, text: "塩を足す" });
  });
  it("範囲外・続きが合図でないものは text", () => {
    expect(p("ステップ9", steps)).toEqual({ kind: "text", text: "ステップ9" });
    expect(p("ステップ0", steps)).toEqual({ kind: "text", text: "ステップ0" });
    expect(p("ステップ3室温", steps)).toEqual({ kind: "text", text: "ステップ3室温" });
  });
  it("漢数字は十以上も読む", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ title: `s${i}` }));
    expect(p("ステップ十二", many)).toEqual({ kind: "goto", step: 12 });
    expect(p("ステップ二十", many)).toEqual({ kind: "goto", step: 20 });
    expect(p("ステップ十", many)).toEqual({ kind: "goto", step: 10 });
  });
  it("名前で移る", () => {
    expect(p("こねるのところに、水を足した", steps)).toEqual({ kind: "goto", step: 2, text: "水を足した" });
    expect(p("計量のところへ 塩 5 g", steps)).toEqual({ kind: "goto", step: 1, text: "塩 5 g" });
    expect(p("こねるに移ります。", steps)).toEqual({ kind: "goto", step: 2 });
    expect(p("計量へ", steps)).toEqual({ kind: "goto", step: 1 });
    expect(p("ｓｔｅｐ　ｔｈｒｅｅ焼成へ", steps)).toEqual({ kind: "goto", step: 3 });
  });
  it("名前が一致しなければ text", () => {
    expect(p("発酵のところに、30分", steps)).toEqual({ kind: "text", text: "発酵のところに、30分" });
    expect(p("発酵に移ります", steps)).toEqual({ kind: "text", text: "発酵に移ります" });
  });
  it("メモの頭を除く", () => {
    expect(p("メモ、室温は26度", steps)).toEqual({ kind: "text", text: "室温は26度" });
    expect(p("メモ 室温は26度", steps)).toEqual({ kind: "text", text: "室温は26度" });
    expect(p("メモリが足りない", steps)).toEqual({ kind: "text", text: "メモリが足りない" });
  });
  it("ステップが無いノートでは next / goto を text にする", () => {
    expect(p("次へ", [])).toEqual({ kind: "text", text: "次へ" });
    expect(p("ステップ3、室温", [])).toEqual({ kind: "text", text: "ステップ3、室温" });
    expect(p("取り消し", [])).toEqual({ kind: "undo" });
    expect(p("終わり", [])).toEqual({ kind: "end" });
  });
});
