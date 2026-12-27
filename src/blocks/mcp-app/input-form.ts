// 道具の inputSchema → 入力欄の型、入力欄の値 → 道具に渡す arguments（純ロジック）
//
// ノートから AI を使わずに道具を呼ぶとき、利用者が値を見て押す。扱える型は次のとおり。
//   string（enum なら選択）／number・integer／boolean／string か number の配列（1 行 1 値）
// それ以外（object・入れ子・oneOf / anyOf 等）は、その項目だけ JSON を直接書く欄にする。
// 欄の値はすべて文字列で持ち（boolean は "true" / "false"）、送る直前に型へ直す。

import { normalizeNumericText } from "../chart/chart-data";

export type FieldKind =
  /** multiline は、複数行の値（楽譜・コード・長い文章など）を入れうる欄（自動で伸びる textarea）。1 行の欄は false */
  | { kind: "string"; multiline: boolean }
  | { kind: "enum"; options: string[] }
  | { kind: "number"; integer: boolean }
  | { kind: "boolean" }
  /** 1 行 1 値の複数行の欄。item は各行を読む型 */
  | { kind: "list"; item: "string" | "number" | "integer" }
  /** 型を決めきれない項目。JSON をそのまま書く */
  | { kind: "json" };

export type FormField = {
  name: string;
  /** schema の title（無ければ ""） */
  title: string;
  description: string;
  required: boolean;
  /** 欄の初期値（default があれば文字列にしたもの。無ければ ""） */
  defaultText: string;
  /** schema に default があったか（boolean の送り分けに使う） */
  hasDefault: boolean;
} & FieldKind;

export type FormValues = Record<string, string>;

/** 送る arguments の JSON の上限（これを超えたら送らない） */
export const ARGS_MAX_CHARS = 256 * 1024;

/** 項目名が __proto__ / constructor などでも prototype を拾わない読み出し */
export function getValue(values: FormValues, name: string): string {
  return Object.prototype.hasOwnProperty.call(values, name) ? values[name] : "";
}

/** 送る arguments が大きすぎるか（JSON にできないものも大きすぎ扱い） */
export function argsTooLarge(args: Record<string, unknown>): boolean {
  try {
    return JSON.stringify(args).length > ARGS_MAX_CHARS;
  } catch {
    return true;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** type が ["string", "null"] のような配列でも、null を除いた先頭の 1 つを取る */
function primaryType(schema: Record<string, unknown>): string | null {
  const t = schema.type;
  if (typeof t === "string") return t;
  if (Array.isArray(t)) {
    const rest = t.filter((x): x is string => typeof x === "string" && x !== "null");
    if (rest.length === 1) return rest[0];
  }
  return null;
}

function stringOptions(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  return v.every((x) => typeof x === "string") ? (v as string[]) : null;
}

/** この長さ以下の maxLength が付いた文字列は 1 行の値（名前・ID・短い設定）とみなす */
export const SINGLE_LINE_MAX_LENGTH = 200;

/**
 * 文字列の項目を複数行の欄にするか。既定は複数行（自動で伸びる欄は 1 行から始まるので、短い値でも邪魔にならない）。
 * 次のものは 1 行のまま: enum（選択）／format の付くもの（uri・date・email など、改行が入らない値）／
 * maxLength が短いもの（200 文字以下）
 */
export function isMultilineString(schema: Record<string, unknown>, name = ""): boolean {
  if (Array.isArray(schema.enum)) return false;
  if (Object.prototype.hasOwnProperty.call(schema, "const")) return false;
  if (typeof schema.pattern === "string" && schema.pattern !== "") return false;
  if (typeof schema.format === "string" && schema.format !== "") return false;
  if (typeof schema.maxLength === "number" && schema.maxLength <= SINGLE_LINE_MAX_LENGTH) return false;
  if (isSingleLineName(name)) return false;
  return true;
}

/** 名前に含まれたら 1 行の値とみなす語（URL・パス・ID・名前・題など） */
const SINGLE_LINE_WORDS = ["url", "uri", "link", "href", "path", "file", "dir", "id", "key", "email", "query", "name", "title", "slug"];

/**
 * 欄の名前が 1 行の値を示すか。名前を語に分け（camelCase・snake_case・kebab-case・空白）、
 * 語が上の語（複数形も）そのものか、3 文字以上の語で終わる複合語（filename・userEmail の email など）なら真。
 * "id" は語そのものだけ（video・width を巻き込まない）。大文字小文字は問わない
 */
export function isSingleLineName(name: string): boolean {
  const tokens = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((x) => x.toLowerCase())
    .filter(Boolean);
  return tokens.some((tok) =>
    SINGLE_LINE_WORDS.some(
      (w) => tok === w || tok === `${w}s` || (w.length >= 3 && tok.length > w.length && tok.endsWith(w)),
    ),
  );
}

/** 1 つの項目の schema から欄の型を決める */
export function fieldKindOf(schema: unknown, name = ""): FieldKind {
  if (!isObject(schema)) return { kind: "json" };
  // 選択肢が 2 通り以上の合成（oneOf / anyOf / allOf）は JSON の欄に任せる
  if (schema.oneOf !== undefined || schema.anyOf !== undefined || schema.allOf !== undefined) return { kind: "json" };
  const type = primaryType(schema);
  switch (type) {
    case "string": {
      const options = stringOptions(schema.enum);
      return options ? { kind: "enum", options } : { kind: "string", multiline: isMultilineString(schema, name) };
    }
    case "number":
      return { kind: "number", integer: false };
    case "integer":
      return { kind: "number", integer: true };
    case "boolean":
      return { kind: "boolean" };
    case "array": {
      const items = isObject(schema.items) ? schema.items : null;
      const itemType = items ? primaryType(items) : null;
      if (items && itemType === "string" && !items.enum) return { kind: "list", item: "string" };
      if (items && itemType === "number") return { kind: "list", item: "number" };
      if (items && itemType === "integer") return { kind: "list", item: "integer" };
      return { kind: "json" };
    }
    default:
      return { kind: "json" };
  }
}

/** 値（default や前回の入力）を欄の文字列にする */
export function valueToText(kind: FieldKind, value: unknown): string {
  if (value === undefined || value === null) return "";
  switch (kind.kind) {
    case "string":
    case "enum":
      return typeof value === "string" ? value : String(value);
    case "number":
      return typeof value === "number" ? String(value) : String(value);
    case "boolean":
      return value === true ? "true" : value === false ? "false" : "";
    case "list":
      return Array.isArray(value) ? value.map((v) => String(v)).join("\n") : "";
    case "json":
      try {
        return JSON.stringify(value, null, 2) ?? "";
      } catch {
        return "";
      }
  }
}

/** inputSchema（type: object）から、入力欄の一覧を作る。properties の並びのまま */
export function schemaToFields(schema: unknown): FormField[] {
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === "string") : []);
  const fields: FormField[] = [];
  for (const [name, raw] of Object.entries(schema.properties)) {
    const prop = isObject(raw) ? raw : {};
    const kind = fieldKindOf(prop, name);
    // enum の default が選択肢に無いときは使わない（未選択扱い）
    const hasDefault =
      Object.prototype.hasOwnProperty.call(prop, "default") &&
      prop.default !== null &&
      prop.default !== undefined &&
      !(kind.kind === "enum" && !kind.options.includes(String(prop.default)));
    fields.push({
      ...kind,
      name,
      title: typeof prop.title === "string" ? prop.title : "",
      description: typeof prop.description === "string" ? prop.description : "",
      required: required.has(name),
      defaultText: hasDefault ? valueToText(kind, prop.default) : "",
      hasDefault,
    });
  }
  return fields;
}

/** 欄の初期値。前回の入力（「入力を変える」）があればそれを、無ければ default を使う */
export function initialValues(fields: FormField[], previous?: Record<string, unknown> | null): FormValues {
  const out: FormValues = Object.create(null);
  for (const f of fields) {
    if (previous && Object.prototype.hasOwnProperty.call(previous, f.name)) {
      out[f.name] = valueToText(f, previous[f.name]);
    } else if (f.kind === "boolean") {
      out[f.name] = f.defaultText === "true" ? "true" : "false";
    } else {
      out[f.name] = f.defaultText;
    }
  }
  return out;
}

/** 欄ごとの失敗の理由（画面が文言にする） */
export type FieldError = "required" | "number" | "integer" | "json";

export type BuildResult =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; errors: Record<string, FieldError> };

/** 全角・桁区切りを直したうえで、全体が数として読める文字列だけ数にする（"12 mm" は数にしない） */
export function parseStrictNumber(raw: string): number | null {
  const s = normalizeNumericText(raw);
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 複数行の欄を、空行を除いた値の並びにする */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

/**
 * 欄の値 → arguments。必須の空・数の変換の失敗・JSON の読み取り失敗は errors に積む（1 つでもあれば ok: false）。
 * 必須でない空の欄は送らない。boolean は必須か、default と違うときだけ送る
 */
export function buildArguments(fields: FormField[], values: FormValues): BuildResult {
  const args: Record<string, unknown> = Object.create(null);
  const errors: Record<string, FieldError> = Object.create(null);
  for (const f of fields) {
    const text = getValue(values, f.name);
    switch (f.kind) {
      case "string":
      case "enum": {
        // 前後の改行は常に落とす（貼り付けや末尾の Enter が値に混ざらないように）。途中の改行は残す
        const value = text.replace(/^[\r\n]+|(?<![\r\n])[\r\n]+$/g, "");
        if (value.trim() === "") {
          if (f.required) errors[f.name] = "required";
        } else args[f.name] = value;
        break;
      }
      case "number": {
        if (text.trim() === "") {
          if (f.required) errors[f.name] = "required";
          break;
        }
        const n = parseStrictNumber(text);
        if (n === null) errors[f.name] = "number";
        else if (f.integer && !Number.isInteger(n)) errors[f.name] = "integer";
        else args[f.name] = n;
        break;
      }
      case "boolean": {
        const on = text === "true";
        const defaultOn = f.defaultText === "true";
        if (f.required || on !== defaultOn) args[f.name] = on;
        break;
      }
      case "list": {
        const lines = splitLines(text);
        if (lines.length === 0) {
          if (f.required) errors[f.name] = "required";
          break;
        }
        if (f.item === "string") {
          args[f.name] = lines;
          break;
        }
        const nums: number[] = [];
        let bad: FieldError | null = null;
        for (const line of lines) {
          const n = parseStrictNumber(line);
          if (n === null) {
            bad = "number";
            break;
          }
          if (f.item === "integer" && !Number.isInteger(n)) {
            bad = "integer";
            break;
          }
          nums.push(n);
        }
        if (bad) errors[f.name] = bad;
        else args[f.name] = nums;
        break;
      }
      case "json": {
        if (text.trim() === "") {
          if (f.required) errors[f.name] = "required";
          break;
        }
        try {
          args[f.name] = JSON.parse(text);
        } catch {
          errors[f.name] = "json";
        }
        break;
      }
    }
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, args };
}
