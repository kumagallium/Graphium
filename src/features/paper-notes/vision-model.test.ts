import { describe, it, expect } from "vitest";
import { pickVisionModel, type VisionCandidate } from "./vision-model";

const textOnly = (name: string): VisionCandidate => ({ name, provider: "openai-compatible", modelId: "gpt-oss-120b" });
const gemma = (name: string): VisionCandidate => ({ name, provider: "openai-compatible", modelId: "preview/gemma-4-31B-it" });
const claude = (name: string): VisionCandidate => ({ name, provider: "anthropic", modelId: "claude-sonnet-5-5" });

describe("pickVisionModel", () => {
  it("高度な処理のモデルが画像を読めれば、そのまま使う", () => {
    const list = [textOnly("light"), claude("precise")];
    expect(pickVisionModel(list, ["precise", "precise", "light"])).toEqual({ model: list[1], fellBackFrom: null });
  });

  it("読めなければ 標準 → 軽い → ほかの登録順 で、画像を読めるものへ回す", () => {
    const list = [claude("other"), textOnly("precise"), gemma("standard"), gemma("light")];
    expect(pickVisionModel(list, ["precise", "standard", "light"])).toEqual({ model: list[2], fellBackFrom: "precise" });
    // 標準も読めなければ軽い
    const list2 = [claude("other"), textOnly("precise"), textOnly("standard"), gemma("light")];
    expect(pickVisionModel(list2, ["precise", "standard", "light"]).model).toBe(list2[3]);
    // 段のどれも読めなければ、ほかの登録順の先頭
    const list3 = [textOnly("precise"), gemma("x"), claude("y")];
    expect(pickVisionModel(list3, ["precise", "precise", "precise"])).toEqual({ model: list3[1], fellBackFrom: "precise" });
  });

  it("利用者が決めた値に従う（名前では読めなくても、読めると決めたモデルへ回す）", () => {
    const mine = { ...textOnly("mine"), vision: true };
    const list = [{ ...claude("precise"), vision: false }, mine];
    expect(pickVisionModel(list, ["precise"])).toEqual({ model: mine, fellBackFrom: "precise" });
  });

  it("どれも読めなければ元のモデルのまま（サーバーが今の案内を出す）", () => {
    const list = [textOnly("precise"), textOnly("b")];
    expect(pickVisionModel(list, ["precise", "b"])).toEqual({ model: list[0], fellBackFrom: null });
  });

  it("段の名前が空なら一覧の先頭。登録が無ければ null", () => {
    const list = [gemma("a")];
    expect(pickVisionModel(list, ["", "", ""])).toEqual({ model: list[0], fellBackFrom: null });
    expect(pickVisionModel([], ["a"])).toEqual({ model: null, fellBackFrom: null });
  });

  it("選ばれている名前が一覧に無ければ回さない（黙って別のモデルにしない）", () => {
    expect(pickVisionModel([gemma("a")], ["gone"])).toEqual({ model: null, fellBackFrom: null });
  });
});
