// 画面に内部の名前（paragraph など）を出さないため、全部の種類に名前があることを確かめる
import { describe, expect, it } from "vitest";
import schema from "../../blocks/block-props.snapshot.json";
import { en } from "../../i18n/en";
import { ja } from "../../i18n/ja";
import { ko } from "../../i18n/ko";
import { blockKindNameKey } from "./block-kind-name";

describe("blockKindNameKey", () => {
  it("定義のある種類は、レイアウトの器のほかは全部名前を持つ", () => {
    const types = Object.keys(schema.blocks).map((k) => k.replace(/^std:/, "")).filter((k) => k !== "column" && k !== "columnList");
    for (const type of types) {
      const key = blockKindNameKey(type);
      expect(key, type).toBe(`blockKind.${type}`);
      for (const dict of [ja, en, ko] as Record<string, string>[]) expect(dict[key], key).toBeTruthy();
    }
  });
  it("知らない種類は「ブロック」", () => expect(blockKindNameKey("constructor")).toBe("blockKind.other"));
});
