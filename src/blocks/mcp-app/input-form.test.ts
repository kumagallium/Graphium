import { describe, expect, it } from "vitest";
import { ARGS_MAX_CHARS, argsTooLarge, buildArguments, fieldKindOf, initialValues, isMultilineString, isSingleLineName, parseStrictNumber, schemaToFields } from "./input-form";

const schema = {
  type: "object",
  required: ["smiles", "n"],
  properties: {
    smiles: { type: "string", description: "分子" },
    mode: { type: "string", enum: ["a", "b"], default: "b" },
    n: { type: "integer" },
    ratio: { type: "number", default: 0.5 },
    flag: { type: "boolean" },
    on: { type: "boolean", default: true },
    names: { type: "array", items: { type: "string" } },
    values: { type: "array", items: { type: "number" } },
    ids: { type: "array", items: { type: "integer" } },
    opts: { type: "object", properties: { x: { type: "number" } } },
    either: { oneOf: [{ type: "string" }, { type: "number" }] },
    nested: { type: "array", items: { type: "object" } },
  },
};

describe("schemaToFields", () => {
  it("型ごとに欄の種類へ変換する（扱えない型は JSON の欄）", () => {
    const kinds = Object.fromEntries(schemaToFields(schema).map((f) => [f.name, f.kind]));
    expect(kinds).toEqual({
      smiles: "string",
      mode: "enum",
      n: "number",
      ratio: "number",
      flag: "boolean",
      on: "boolean",
      names: "list",
      values: "list",
      ids: "list",
      opts: "json",
      either: "json",
      nested: "json",
    });
  });

  it("required と default・説明を拾う", () => {
    const f = schemaToFields(schema);
    expect(f.find((x) => x.name === "smiles")).toMatchObject({ required: true, description: "分子" });
    expect(f.find((x) => x.name === "mode")).toMatchObject({ required: false, defaultText: "b", options: ["a", "b"] });
    expect(f.find((x) => x.name === "n")).toMatchObject({ integer: true });
  });

  it("type が配列（null 許容）でも読み、壊れた schema は空にする", () => {
    expect(fieldKindOf({ type: ["string", "null"] })).toEqual({ kind: "string", multiline: true });
    expect(fieldKindOf({ type: ["string", "number"] })).toEqual({ kind: "json" });
    expect(fieldKindOf(null)).toEqual({ kind: "json" });
    expect(schemaToFields(null)).toEqual([]);
    expect(schemaToFields({ type: "object" })).toEqual([]);
  });
});

describe("isMultilineString（文字列の欄を複数行にするか）", () => {
  it("既定は複数行（楽譜・コード・長い文章を入れられる）", () => {
    expect(fieldKindOf({ type: "string", description: "ABC notation" })).toEqual({ kind: "string", multiline: true });
    expect(isMultilineString({ type: "string", maxLength: 100000 })).toBe(true);
  });
  it("enum は選択なので複数行にしない", () => {
    expect(fieldKindOf({ type: "string", enum: ["a", "b"] })).toEqual({ kind: "enum", options: ["a", "b"] });
    expect(isMultilineString({ type: "string", enum: ["a"] })).toBe(false);
  });
  it("format（uri・date・email など）は 1 行", () => {
    for (const format of ["uri", "date", "date-time", "email"]) {
      expect(isMultilineString({ type: "string", format })).toBe(false);
    }
  });
  it("maxLength が 200 以下なら 1 行、それより長ければ複数行", () => {
    expect(isMultilineString({ type: "string", maxLength: 64 })).toBe(false);
    expect(isMultilineString({ type: "string", maxLength: 200 })).toBe(false);
    expect(isMultilineString({ type: "string", maxLength: 201 })).toBe(true);
  });
  it("pattern・const のある欄は 1 行", () => {
    expect(isMultilineString({ type: "string", pattern: "^[A-Z]+$" })).toBe(false);
    expect(isMultilineString({ type: "string", const: "x" })).toBe(false);
  });
  it("名前が url・パス・ID・名前・題などを示す欄は 1 行（語として。大文字小文字は問わない）", () => {
    for (const n of ["url", "sourceUrl", "file_path", "Title", "user-email", "filename", "ids", "queryText", "slug", "API_KEY", "dirs"]) {
      expect(isSingleLineName(n), n).toBe(true);
      expect(isMultilineString({ type: "string" }, n), n).toBe(false);
    }
    // 語の一部に id などが入っているだけなら巻き込まない
    for (const n of ["abcNotation", "video", "width", "description", "code", "text", "instrument"]) {
      expect(isSingleLineName(n), n).toBe(false);
      expect(isMultilineString({ type: "string" }, n), n).toBe(true);
    }
  });
  it("schemaToFields は名前を判定に使う", () => {
    const f = schemaToFields({ type: "object", properties: { title: { type: "string" }, body: { type: "string" } } });
    expect(f.map((x) => (x as { multiline?: boolean }).multiline)).toEqual([false, true]);
  });
  it("前後の改行は落とし、途中の改行は残す（末尾の Enter・貼り付けの改行）", () => {
    const fields = schemaToFields({ type: "object", properties: { body: { type: "string" } }, required: ["body"] });
    expect(buildArguments(fields, { body: "X:1\nK:C\n" })).toEqual({ ok: true, args: { body: "X:1\nK:C" } });
    expect(buildArguments(fields, { body: "\r\n\r\nabc\r\ndef\r\n" })).toEqual({ ok: true, args: { body: "abc\r\ndef" } });
    expect(buildArguments(fields, { body: "\n\n" })).toMatchObject({ ok: false });
  });
  it("複数行の値は改行を保ったまま arguments になる", () => {
    const fields = schemaToFields({
      type: "object",
      properties: { abcNotation: { type: "string" } },
      required: ["abcNotation"],
    });
    expect(fields[0]).toMatchObject({ kind: "string", multiline: true });
    const abc = "X:1\nT:Test\nK:C\nCDEF|GABc|";
    expect(buildArguments(fields, { abcNotation: abc })).toEqual({ ok: true, args: { abcNotation: abc } });
  });
});

describe("initialValues", () => {
  it("default を初期値にし、boolean は false 始まり", () => {
    const v = initialValues(schemaToFields(schema));
    expect(v).toMatchObject({ smiles: "", mode: "b", ratio: "0.5", flag: "false", on: "true", names: "" });
  });
  it("前回の入力があればそれを使う（配列は 1 行 1 値、JSON は整形）", () => {
    const v = initialValues(schemaToFields(schema), { smiles: "CCO", values: [1, 2.5], opts: { x: 1 }, flag: true });
    expect(v.smiles).toBe("CCO");
    expect(v.values).toBe("1\n2.5");
    expect(v.flag).toBe("true");
    expect(JSON.parse(v.opts)).toEqual({ x: 1 });
  });
});

describe("buildArguments", () => {
  const fields = schemaToFields(schema);
  const base = { ...initialValues(fields), smiles: "CCO", n: "3" };

  it("必須が空なら失敗にする", () => {
    const r = buildArguments(fields, initialValues(fields));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual({ smiles: "required", n: "required" });
  });

  it("数を数にし、任意の空は送らない・default のままの boolean は送らない", () => {
    const r = buildArguments(fields, base);
    expect(r).toEqual({ ok: true, args: { smiles: "CCO", mode: "b", n: 3, ratio: 0.5 } });
  });

  it("boolean は default と違うときだけ送る", () => {
    const r = buildArguments(fields, { ...base, flag: "true", on: "false" });
    expect(r.ok && r.args).toMatchObject({ flag: true, on: false });
  });

  it("配列は 1 行 1 値（空行除く）。数の配列は数にし、全角・桁区切りも直す", () => {
    const r = buildArguments(fields, { ...base, names: "a\n\n b \n", values: "1\n2,500\n３.5", ids: "1\n2" });
    expect(r.ok && r.args).toMatchObject({ names: ["a", "b"], values: [1, 2500, 3.5], ids: [1, 2] });
  });

  it("数として読めない値・整数でない値は失敗にする", () => {
    const r = buildArguments(fields, { ...base, n: "3.5", values: "1\nabc", ids: "1.5", ratio: "12 mm" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual({ n: "integer", values: "number", ids: "integer", ratio: "number" });
  });

  it("JSON の欄は読めれば値に、読めなければ失敗にする", () => {
    expect(buildArguments(fields, { ...base, opts: '{"x": 2}' })).toMatchObject({ ok: true, args: { opts: { x: 2 } } });
    const bad = buildArguments(fields, { ...base, opts: "{x:" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors).toEqual({ opts: "json" });
  });

  it("必須の配列は 1 行も無ければ失敗にする", () => {
    const f = schemaToFields({ type: "object", required: ["xs"], properties: { xs: { type: "array", items: { type: "number" } } } });
    const r = buildArguments(f, { xs: "\n \n" });
    expect(r.ok).toBe(false);
  });
});

describe("項目名が __proto__ などのとき", () => {
  const sch = {
    type: "object",
    required: ["__proto__"],
    properties: { __proto__: { type: "string" }, constructor: { type: "integer" }, prototype: { type: "array", items: { type: "number" } } },
  };
  // JSON.parse で own プロパティとして作る（リテラルの __proto__ は prototype を変えてしまう）
  const schema2 = JSON.parse(JSON.stringify({ ...sch, properties: {} }).replace('"properties":{}', '"properties":{"__proto__":{"type":"string"},"constructor":{"type":"integer"},"prototype":{"type":"array","items":{"type":"number"}}}'));
  it("落ちずに欄になり、値が arguments に入る", () => {
    const fields = schemaToFields(schema2);
    expect(fields.map((f) => f.name)).toEqual(["__proto__", "constructor", "prototype"]);
    const v = initialValues(fields);
    expect(buildArguments(fields, v).ok).toBe(false);
    const values = Object.assign(Object.create(null), v, { ["__proto__"]: "x", constructor: "3", prototype: "1\n2" });
    const r = buildArguments(fields, values);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(JSON.parse(JSON.stringify(r.args))).toEqual(JSON.parse('{"__proto__":"x","constructor":3,"prototype":[1,2]}'));
      expect(Object.getPrototypeOf(r.args)).toBeNull();
    }
  });
});

describe("enum の default", () => {
  it("選択肢に無い default は使わない（未選択扱い）", () => {
    const f = schemaToFields({ type: "object", properties: { m: { type: "string", enum: ["a", "b"], default: "zzz" } } });
    expect(f[0]).toMatchObject({ hasDefault: false, defaultText: "" });
    expect(initialValues(f).m).toBe("");
  });
});

describe("argsTooLarge", () => {
  it("256 KB を超えると true", () => {
    expect(argsTooLarge({ a: "x" })).toBe(false);
    expect(argsTooLarge({ a: "x".repeat(ARGS_MAX_CHARS) })).toBe(true);
  });
});

describe("parseStrictNumber", () => {
  it("全体が数のときだけ数にする", () => {
    expect(parseStrictNumber("1,200")).toBe(1200);
    expect(parseStrictNumber("-3.5e2")).toBe(-350);
    expect(parseStrictNumber("12 mm")).toBeNull();
    expect(parseStrictNumber("")).toBeNull();
    expect(parseStrictNumber("abc")).toBeNull();
  });
});
