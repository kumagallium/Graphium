import { describe, expect, it } from "vitest";
import { commonTrust, nextTrust, resolveFolderTrust, type SourceTrust } from "./trust";

const marks = new Map<string, SourceTrust>([
  ["文献", "trusted"],
  ["過去の記録", "excluded"],
  ["過去の記録/確かめた結果", "trusted"],
]);

describe("resolveFolderTrust", () => {
  it("自分の印を返す", () => {
    expect(resolveFolderTrust("文献", marks)).toEqual({ trust: "trusted", inherited: false });
  });

  it("印が無ければ親の印が効く", () => {
    expect(resolveFolderTrust("過去の記録/2023_試作", marks)).toEqual({ trust: "excluded", inherited: true });
  });

  it("子に自分の印があれば、親より子の印が勝つ", () => {
    expect(resolveFolderTrust("過去の記録/確かめた結果", marks)).toEqual({ trust: "trusted", inherited: false });
  });

  it("どこにも印が無ければ null（印なし）", () => {
    expect(resolveFolderTrust("自分の実験", marks)).toBeNull();
    expect(resolveFolderTrust("自分の実験/条件出し", marks)).toBeNull();
  });

  it("大文字小文字と前後の空白の違いは同じフォルダとして扱う", () => {
    const m = new Map<string, SourceTrust>([["papers", "trusted"]]);
    expect(resolveFolderTrust(" Papers ", m)).toEqual({ trust: "trusted", inherited: false });
    expect(resolveFolderTrust("Papers/2024", m)).toEqual({ trust: "trusted", inherited: true });
  });

  it("名前が前方一致するだけの別フォルダには効かない", () => {
    expect(resolveFolderTrust("文献メモ", marks)).toBeNull();
  });

  it("印の表が無い・空なら null", () => {
    expect(resolveFolderTrust("文献", undefined)).toBeNull();
    expect(resolveFolderTrust("文献", new Map())).toBeNull();
  });
});

describe("commonTrust", () => {
  it("全部が同じ印なら、その印", () => {
    expect(commonTrust(["trusted", "trusted"])).toBe("trusted");
    expect(commonTrust(["excluded"])).toBe("excluded");
  });

  it("印が混ざっていれば null", () => {
    expect(commonTrust(["trusted", "excluded"])).toBeNull();
    expect(commonTrust(["trusted", null])).toBeNull();
    expect(commonTrust([undefined, "excluded"])).toBeNull();
  });

  it("全部が印なし・何も選んでいないときは null", () => {
    expect(commonTrust([null, undefined])).toBeNull();
    expect(commonTrust([])).toBeNull();
  });
});

describe("nextTrust", () => {
  it("印なしから押すと、その印が付く", () => {
    expect(nextTrust(null, "trusted")).toBe("trusted");
    expect(nextTrust(undefined, "excluded")).toBe("excluded");
  });

  it("同じ印をもう一度押すと印なしに戻る", () => {
    expect(nextTrust("trusted", "trusted")).toBeNull();
    expect(nextTrust("excluded", "excluded")).toBeNull();
  });

  it("別の印を押すと付け替わる", () => {
    expect(nextTrust("trusted", "excluded")).toBe("excluded");
    expect(nextTrust("excluded", "trusted")).toBe("trusted");
  });
});
