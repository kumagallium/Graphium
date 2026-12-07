import { describe, it, expect } from "vitest";
import { checkFilledArgs, parseAiFill, stringifyAiFill } from "./mcp-app-fill";

const schema = {
  type: "object",
  properties: {
    name: { type: "string" },
    n: { type: "integer" },
    x: { type: ["number", "null"] },
    on: { type: "boolean" },
    style: { type: "string", enum: ["a", "b"] },
    list: { type: "array", items: { type: "string" } },
    nums: { type: "array", items: { type: "number" } },
    opts: { type: "object" },
    any: { anyOf: [{ type: "string" }, { type: "number" }] },
  },
  required: ["name", "n"],
};

describe("checkFilledArgs", () => {
  it("宣言どおりの値は通し、必須の欠けを missing に入れる", () => {
    const r = checkFilledArgs({ n: 3, x: 1.5, on: true, style: "a", list: ["p"], nums: [1, 2], opts: { k: 1 }, any: 4 }, schema);
    expect(r).toEqual({ ok: true, args: { n: 3, x: 1.5, on: true, style: "a", list: ["p"], nums: [1, 2], opts: { k: 1 }, any: 4 }, missing: ["name"] });
  });
  it("null の項目は埋めなかったとして落とす", () => {
    expect(checkFilledArgs({ name: "a", n: 1, x: null }, schema)).toEqual({ ok: true, args: { name: "a", n: 1 }, missing: [] });
  });
  it("schema に無い項目は全体を捨てる（prototype の名前も）", () => {
    expect(checkFilledArgs({ name: "a", extra: 1 }, schema)).toEqual({ ok: false, reason: "unknown_key", key: "extra" });
    expect(checkFilledArgs(JSON.parse('{"__proto__":{"a":1}}'), schema)).toEqual({ ok: false, reason: "unknown_key", key: "__proto__" });
    expect(checkFilledArgs({ constructor: "x" }, schema)).toMatchObject({ ok: false, reason: "unknown_key" });
  });
  it("型・選択肢・配列の中身が合わなければ捨てる", () => {
    expect(checkFilledArgs({ n: 1.5 }, schema)).toMatchObject({ ok: false, reason: "type", key: "n" });
    expect(checkFilledArgs({ name: 1 }, schema)).toMatchObject({ ok: false, key: "name" });
    expect(checkFilledArgs({ style: "c" }, schema)).toMatchObject({ ok: false, key: "style" });
    expect(checkFilledArgs({ list: ["a", 2] }, schema)).toMatchObject({ ok: false, key: "list" });
    expect(checkFilledArgs({ on: "true" }, schema)).toMatchObject({ ok: false, key: "on" });
    expect(checkFilledArgs({ opts: [1] }, schema)).toMatchObject({ ok: false, key: "opts" });
  });
  it("オブジェクトでない・大きすぎるものは捨てる", () => {
    expect(checkFilledArgs([1], schema)).toEqual({ ok: false, reason: "not_object" });
    expect(checkFilledArgs("x", schema)).toEqual({ ok: false, reason: "not_object" });
    expect(checkFilledArgs({ name: "x".repeat(300 * 1024) }, schema)).toEqual({ ok: false, reason: "too_large" });
  });
  it("properties の無い道具は空だけ通す", () => {
    expect(checkFilledArgs({}, { type: "object" })).toEqual({ ok: true, args: {}, missing: [] });
    expect(checkFilledArgs({ a: 1 }, { type: "object" })).toMatchObject({ ok: false, reason: "unknown_key" });
  });
});

describe("parseAiFill", () => {
  const fill = { request: "カフェインを描いて", model: "light", args: { smiles: "C" }, at: "2026-12-07T00:00:00.000Z" };
  it("往復できる", () => {
    expect(parseAiFill(stringifyAiFill(fill))).toEqual(fill);
  });
  it("壊れた・形の違う・長すぎる記録は null", () => {
    expect(parseAiFill("")).toBeNull();
    expect(parseAiFill("{")).toBeNull();
    expect(parseAiFill(42)).toBeNull();
    expect(parseAiFill(JSON.stringify({ ...fill, request: "" }))).toBeNull();
    expect(parseAiFill(JSON.stringify({ ...fill, request: "x".repeat(501) }))).toBeNull();
    expect(parseAiFill(JSON.stringify({ ...fill, args: [1] }))).toBeNull();
    expect(parseAiFill(JSON.stringify({ ...fill, model: 1 }))).toBeNull();
  });
});

describe("点検で直した点", () => {
  it("中の項目を宣言した object は、宣言に無い入れ子のキーを通さない", () => {
    const s = { type: "object", properties: { opts: { type: "object", properties: { color: { type: "string" } } } } };
    expect(checkFilledArgs({ opts: { color: "red" } }, s)).toMatchObject({ ok: true });
    expect(checkFilledArgs({ opts: { color: "red", token: "x" } }, s)).toMatchObject({ ok: false, reason: "type", key: "opts" });
    expect(checkFilledArgs({ opts: { color: 1 } }, s)).toMatchObject({ ok: false, key: "opts" });
  });
  it("記録の args が深すぎれば null（描画で JSON.stringify が落ちないように）", () => {
    let deep: unknown = 1;
    for (let i = 0; i < 20; i++) deep = [deep];
    const text = JSON.stringify({ request: "x", model: "m", args: { a: deep }, at: "t" });
    expect(parseAiFill(text)).toBeNull();
    const huge = `{"request":"x","model":"m","at":"t","args":{"a":${"[".repeat(120000)}${"]".repeat(120000)}}}`;
    expect(parseAiFill(huge)).toBeNull();
  });
});
