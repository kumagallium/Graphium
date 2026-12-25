// 「一言で頼む」: AI が埋めた道具の引数を、その道具の inputSchema で確かめる（純ロジック。サーバーと画面で共有）
//
// AI の出力は信頼しない。道具の説明や schema は外のサーバーが書いたもので、そこに仕込まれた文で
// 別の値へ誘導されうる。ここで通すのは「schema にある項目名」で「宣言どおりの型」の値だけ。
// 1 つでも合わなければ全体を捨てる（呼ばない・欄にも入れない）。
// 必須の項目が欠けているのは許す（欄に空で出し、利用者が埋めるまで「描く」は押せない）。
// ブロックに残す記録（どの一言から・どのモデルが・どの引数を埋めたか）の形の検査もここに置く。

import { ownGet } from "./own-table";

/** 一言の長さの上限 */
export const FILL_REQUEST_MAX_CHARS = 500;

/** 埋めた引数の JSON の上限（画面から送る arguments の上限と同じ） */
export const FILL_ARGS_MAX_CHARS = 256 * 1024;

export type FillArgsFailure = "not_object" | "unknown_key" | "type" | "too_large";

export type FillArgsCheck =
  | { ok: true; args: Record<string, unknown>; missing: string[] }
  | { ok: false; reason: FillArgsFailure; key?: string };

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function has(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** type が ["string", "null"] のような配列でも、null を除いた 1 つを取る（決めきれなければ null） */
function primaryType(schema: Record<string, unknown>): string | null {
  const t = schema.type;
  if (typeof t === "string") return t;
  if (Array.isArray(t)) {
    const rest = t.filter((x): x is string => typeof x === "string" && x !== "null");
    if (rest.length === 1) return rest[0];
  }
  return null;
}

/** 1 つの値が、その項目の schema の型に合うか。型を決めきれない項目（合成・型なし）は JSON の値なら通す */
function valueFits(prop: unknown, value: unknown, depth = 0): boolean {
  if (!isObject(prop)) return true;
  if (prop.oneOf !== undefined || prop.anyOf !== undefined || prop.allOf !== undefined) return true;
  const type = primaryType(prop);
  const enumList = Array.isArray(prop.enum) ? prop.enum : null;
  if (enumList && !enumList.some((e) => e === value)) return false;
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      if (!Array.isArray(value)) return false;
      // 中身の型は 1 段だけ見る（それより深い入れ子は道具に任せる）
      return depth > 0 || value.every((v) => valueFits(prop.items, v, depth + 1));
    case "object": {
      if (!isObject(value)) return false;
      // 中の項目を宣言している object は、宣言に無いキーを通さない（説明文で隠し引数を入れ子に入れさせない）。
      // 深さは 3 段まで見て、それより深いものは捨てる
      if (!isObject(prop.properties)) return true;
      if (depth >= 3) return false;
      const inner = prop.properties;
      return Object.entries(value).every(([k, v]) => has(inner, k) && (v === null || valueFits(ownGet(inner, k), v, depth + 1)));
    }
    case "null":
      return value === null;
    default:
      return true;
  }
}

/**
 * AI が埋めた引数を確かめる。
 * - オブジェクトでない → not_object
 * - schema の properties に無い項目がある → unknown_key（道具の説明に仕込んだ「隠し引数」を通さない）
 * - 型・選択肢が合わない → type
 * - 大きすぎる → too_large
 * null の項目は「埋めなかった」として落とす。必須で欠けた項目の名前は missing に入れる
 */
export function checkFilledArgs(args: unknown, schema: unknown): FillArgsCheck {
  if (!isObject(args)) return { ok: false, reason: "not_object" };
  const props = isObject(schema) && isObject(schema.properties) ? schema.properties : {};
  const out: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(args)) {
    if (!has(props, key)) return { ok: false, reason: "unknown_key", key };
    if (value === null || value === undefined) continue;
    if (!valueFits(ownGet(props, key), value)) return { ok: false, reason: "type", key };
    out[key] = value;
  }
  let size = Infinity;
  try {
    size = JSON.stringify(out).length;
  } catch {
    // 直列化できないものは大きすぎ扱い
  }
  if (size > FILL_ARGS_MAX_CHARS) return { ok: false, reason: "too_large" };
  const required = isObject(schema) && Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === "string") : [];
  const missing = required.filter((name) => has(props, name) && !has(out, name));
  return { ok: true, args: { ...out }, missing };
}

/** ブロックに残す記録: どの一言から・どのモデルが・どの引数を埋めたか */
export type McpAppAiFill = {
  /** 利用者の一言 */
  request: string;
  /** 埋めたモデルの名前（サーバーが返した名前。分からなければ ""） */
  model: string;
  /** AI が埋めた引数（利用者がそのあと直した値は input の側にある） */
  args: Record<string, unknown>;
  /** 埋めた時刻（ISO 8601） */
  at: string;
};

const MAX_MODEL_CHARS = 200;
/** 記録の args の入れ子の深さの上限（深すぎる値で JSON.stringify や描画が落ちないように） */
const MAX_RECORD_DEPTH = 8;

/** 値の入れ子が上限より深いか（再帰せずに数える） */
export function nestedTooDeep(value: unknown, maxDepth = MAX_RECORD_DEPTH): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length > 0) {
    const [v, d] = stack.pop()!;
    if (!v || typeof v !== "object") continue;
    if (d >= maxDepth) return true;
    for (const child of Object.values(v as Record<string, unknown>)) stack.push([child, d + 1]);
  }
  return false;
}
const MAX_RECORD_CHARS = FILL_ARGS_MAX_CHARS + 4096;

/**
 * ブロックの props（JSON 文字列）→ 記録。他人のノートから来うるので形と長さを確かめ、
 * 合わなければ null（記録の行を出さないだけで、パネルの表示には影響しない）
 */
export function parseAiFill(text: unknown): McpAppAiFill | null {
  if (typeof text !== "string" || text === "" || text.length > MAX_RECORD_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  const { request, model, args, at } = raw;
  if (typeof request !== "string" || request.trim() === "" || request.length > FILL_REQUEST_MAX_CHARS) return null;
  if (typeof model !== "string" || model.length > MAX_MODEL_CHARS) return null;
  if (!isObject(args) || nestedTooDeep(args)) return null;
  if (typeof at !== "string" || at.length > 40) return null;
  return { request, model, args, at };
}

/** 記録 → ブロックの props（JSON 文字列） */
export function stringifyAiFill(fill: McpAppAiFill): string {
  return JSON.stringify({ request: fill.request, model: fill.model.slice(0, MAX_MODEL_CHARS), args: fill.args, at: fill.at });
}
