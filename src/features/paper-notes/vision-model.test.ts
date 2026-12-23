import { describe, it, expect } from "vitest";
import { pickVisionModel, type VisionCandidate } from "./vision-model";

const textOnly = (name: string): VisionCandidate => ({ name, provider: "openai-compatible", modelId: "gpt-oss-120b" });
const gemma = (name: string): VisionCandidate => ({ name, provider: "openai-compatible", modelId: "preview/gemma-4-31B-it" });
const claude = (name: string): VisionCandidate => ({ name, provider: "anthropic", modelId: "claude-sonnet-5-5" });

describe("pickVisionModel", () => {
  it("高度な処理のモデルが画像を読めれば、そのまま使う", () => {
    const list = [textOnly("light"), claude("precise")];
    expect(pickVisionModel(list, ["precise", "precise", "light"])).toEqual({
      model: list[1],
      fellBackFrom: null,
      tierModels: ["precise", "light"],
    });
  });

  it("読めなければ 標準 → 軽い の順で、画像を読める段のモデルへ回す", () => {
    const list = [claude("other"), textOnly("precise"), gemma("standard"), gemma("light")];
    expect(pickVisionModel(list, ["precise", "standard", "light"])).toMatchObject({ model: list[2], fellBackFrom: "precise" });
    const list2 = [claude("other"), textOnly("precise"), textOnly("standard"), gemma("light")];
    expect(pickVisionModel(list2, ["precise", "standard", "light"]).model).toBe(list2[3]);
  });

  it("段に割り当てていないモデルへは回さない（画像を読めても）", () => {
    const list = [textOnly("precise"), gemma("x"), claude("y")];
    expect(pickVisionModel(list, ["precise", "precise", "precise"])).toEqual({
      model: list[0],
      fellBackFrom: null,
      tierModels: ["precise"],
    });
  });

  it("利用者が決めた値に従う（名前では読めなくても、読めると決めた段のモデルへ回す）", () => {
    const mine = { ...textOnly("mine"), vision: true };
    const list = [{ ...claude("precise"), vision: false }, mine];
    expect(pickVisionModel(list, ["precise", "mine"])).toMatchObject({ model: mine, fellBackFrom: "precise" });
  });

  it("どの段も読めなければ元のモデルのまま。段のモデル名を返す（案内に使う）", () => {
    const list = [textOnly("precise"), textOnly("b"), claude("other")];
    expect(pickVisionModel(list, ["precise", "b"])).toEqual({ model: list[0], fellBackFrom: null, tierModels: ["precise", "b"] });
  });

  it("段の名前が空なら一覧の先頭。登録が無ければ null", () => {
    const list = [gemma("a")];
    expect(pickVisionModel(list, ["", "", ""])).toEqual({ model: list[0], fellBackFrom: null, tierModels: ["a"] });
    expect(pickVisionModel([], ["a"])).toEqual({ model: null, fellBackFrom: null, tierModels: [] });
  });

  it("この用途に選んだモデルを先頭に置けば、それで読む。画像を読めなければ段のモデルへ回す", () => {
    const list = [claude("picked"), gemma("precise"), textOnly("light")];
    expect(pickVisionModel(list, ["picked", "precise", "precise", "light"])).toMatchObject({ model: list[0], fellBackFrom: null });
    const list2 = [textOnly("picked"), gemma("precise"), textOnly("light")];
    expect(pickVisionModel(list2, ["picked", "precise", "precise", "light"])).toMatchObject({ model: list2[1], fellBackFrom: "picked" });
  });

  it("選ばれている名前が一覧に無ければ回さない（黙って別のモデルにしない）", () => {
    expect(pickVisionModel([gemma("a")], ["gone"])).toEqual({ model: null, fellBackFrom: null, tierModels: [] });
  });
});
