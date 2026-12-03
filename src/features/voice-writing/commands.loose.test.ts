// 合図の言い方の揺れ（2026-12-03 の実機で文として入ったもの）と、合図にしてはいけない文
import { describe, it, expect } from "vitest";
import { parseVoiceUtterance } from "./commands";
import { isLikelyHallucination } from "./controller";

const steps = [{ title: "計量" }, { title: "こねる" }, { title: "焼成" }];
const kind = (t: string, s = steps) => parseVoiceUtterance(t, s).kind;

describe("合図の言い方の揺れ", () => {
  it.each(["取り消す", "取り消し", "取り消して", "とり消し", "トリケシ", "取消して", "元に戻して", "今のを取り消して", "やり直し", "取り消してください"])(
    "「%s」は取り消し",
    (t) => expect(kind(t)).toBe("undo"),
  );
  it.each(["全て取り消して", "全部取り消して", "すべて取り消し", "全部元に戻して"])("「%s」は全部取り消し", (t) =>
    expect(kind(t)).toBe("undoAll"),
  );
  it.each(["終わり", "終わりです", "終わります", "終わりにします", "終了", "おしまい", "終わりにしてください"])("「%s」は終える", (t) =>
    expect(kind(t)).toBe("end"),
  );
  it.each(["次へ", "次のステップ", "次のステップへ", "次に進んで", "次へ進んでください"])("「%s」は次へ", (t) =>
    expect(kind(t)).toBe("next"),
  );
  it.each(["最後へ", "末尾へ", "ノートの末尾に移動して", "ノートの末尾に移動して書き込んでほしいです", "一番下に移動して"])(
    "「%s」は末尾へ",
    (t) => expect(kind(t)).toBe("bottom"),
  );
  it("ステップの無いノートでも、取り消し・終える・末尾へは効く", () => {
    expect(kind("取り消す", [])).toBe("undo");
    expect(kind("終わりです", [])).toBe("end");
    expect(kind("最後へ", [])).toBe("bottom");
    expect(kind("次へ", [])).toBe("text");
  });
});

describe("合図にしてはいけない文", () => {
  it.each([
    "反応が終了した",
    "取り消し線を引いた",
    "最後に温度を測った",
    "次の試料を準備した",
    "元に戻してから測り直した",
    "全部で 5 回測った",
    "そういうことはできるんですかね",
  ])("「%s」は文", (t) => expect(kind(t)).toBe("text"));
});

describe("幻聴の除去", () => {
  it.each(["Closed Captioning by:P", "c'étaitoco Col � weren't à gw", "ご視聴ありがとうございました", "Subtitles by the Amara.org community"])(
    "「%s」は捨てる",
    (t) => expect(isLikelyHallucination(t, "ja")).toBe(true),
  );
  it.each(["Step 3 の温度", "CuGaTe2 を 250 g", "室温は 26 度", "OK"])("「%s」は残す", (t) =>
    expect(isLikelyHallucination(t, "ja")).toBe(false),
  );
});
