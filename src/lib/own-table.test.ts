import { describe, expect, it } from "vitest";
import { isPrototypeKey, ownGet, ownHas, ownSet, ownTable, withoutPrototypeKeys } from "./own-table";

// Object.prototype の名前（表のキーに使うと、表の中身でなく原型の持ち物が返る）
const PROTO_NAMES = ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "toLocaleString"];

describe("own-table", () => {
  it("Object.prototype の名前を見分ける", () => {
    for (const name of PROTO_NAMES) expect(isPrototypeKey(name)).toBe(true);
    for (const name of ["", "label", "proto", "Constructor", "9d1c0b3e-0000-4000-8000-000000000000"]) {
      expect(isPrototypeKey(name)).toBe(false);
    }
  });

  it("ownGet・ownHas は、自前のキーだけを見る", () => {
    const table: Record<string, number> = { a: 1 };
    expect(ownGet(table, "a")).toBe(1);
    expect(ownHas(table, "a")).toBe(true);
    for (const name of [...PROTO_NAMES, "b"]) {
      expect(ownGet(table, name)).toBeUndefined();
      expect(ownHas(table, name)).toBe(false);
    }
    expect(ownGet(null, "a")).toBeUndefined();
    expect(ownHas(undefined, "a")).toBe(false);
  });

  it("JSON から読んだ表の、自前の __proto__ は値として読める", () => {
    const table = JSON.parse('{"__proto__": 5, "constructor": 6}') as Record<string, number>;
    expect(ownGet(table, "__proto__")).toBe(5);
    expect(ownGet(table, "constructor")).toBe(6);
  });

  it("ownSet は、どの名前でも自前のキーとして置き、原型を差し替えない", () => {
    for (const name of [...PROTO_NAMES, "plain"]) {
      const table: Record<string, { n: number }> = {};
      ownSet(table, name, { n: 1 });
      expect(Object.getPrototypeOf(table)).toBe(Object.prototype);
      expect(Object.keys(table)).toEqual([name]);
      expect(ownGet(table, name)).toEqual({ n: 1 });
    }
    // 何も足していないオブジェクトには見えない
    expect(({} as Record<string, unknown>).n).toBeUndefined();
  });

  it("ownTable は、中身とキーの順を保ち、原型の名前では何も返さない", () => {
    const table = ownTable({ png: "image/png", jpg: "image/jpeg" } as Record<string, string>);
    expect(Object.keys(table)).toEqual(["png", "jpg"]);
    expect(table.png).toBe("image/png");
    for (const name of PROTO_NAMES) {
      expect(table[name]).toBeUndefined();
      expect(name in table).toBe(false);
    }
    expect(Object.isFrozen(table)).toBe(true);
  });

  it("withoutPrototypeKeys は、原型の名前のキーだけを除き、無ければ同じ表を返す", () => {
    const clean = { a: 1, b: 2 };
    expect(withoutPrototypeKeys(clean)).toBe(clean);

    const dirty = JSON.parse('{"a": 1, "__proto__": {"x": 1}, "constructor": 2, "toString": 3}') as Record<string, unknown>;
    const out = withoutPrototypeKeys(dirty);
    expect(out).not.toBe(dirty);
    expect(Object.keys(out)).toEqual(["a"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    // 元の表は書き換えない
    expect(Object.keys(dirty).sort()).toEqual(["__proto__", "a", "constructor", "toString"]);
  });
});
