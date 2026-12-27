// 共有フォルダから読んだ封筒（SharedEntry）の形を確かめて整える（純関数）。
//
// 共有フォルダのファイルは、フォルダに書ける相手なら誰でも細工できる。型の違う値が描画や
// 並べ替えまで届くと画面が落ちるので、読む入口でここを通す。
// - 必須の欄（id・種類）が期待の型でなければ null（その封筒は読まない）
// - それ以外の欄は、期待の型でなければその欄だけ捨てる（型の上で必須の欄は空の値にする）
// - 形の合っている封筒は、同じ参照のまま返す。知らない欄にも触らない
//   （hash は封筒の中身から計算するので、正しい封筒を 1 文字も変えないこと）

import type { SharedEntry, SharedEntryType } from "./types";
import { isPrototypeKey, ownGet, ownHas, ownSet } from "../../own-table";
import { clipText } from "../../normalize-text";

/** 文字列の長さの上限。超えるものは先頭だけ残す */
export const ENVELOPE_LIMITS = {
  name: 200,
  email: 320,
  date: 64,
  /** id・hash・版の種類などの短い識別子 */
  token: 200,
  title: 2000,
} as const;

// 型に種類を足したら型エラーになる
const ENTRY_TYPES: Record<SharedEntryType, true> = {
  note: true,
  reference: true,
  "data-manifest": true,
  template: true,
  knowledge: true,
  report: true,
  comment: true,
  proposal: true,
};

type Rec = Record<string, unknown>;

export function isPlainRecord(v: unknown): v is Rec {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** 欄を整える関数。undefined を返すと「欄を捨てる」 */
type Fix = (v: unknown) => unknown;

const text =
  (max: number): Fix =>
  (v) =>
    typeof v === "string" ? clipText(v, max) : undefined;

const date: Fix = (v) =>
  typeof v === "string" && v.length <= ENVELOPE_LIMITS.date && !Number.isNaN(Date.parse(v)) ? v : undefined;

const num: Fix = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/**
 * record の欄を fixes で整える。変わる欄が無ければ同じ参照を返す。
 * defaults にある欄は、捨てる代わりに（無いときも）その値にする
 */
function fixFields(record: Rec, fixes: Record<string, Fix>, defaults: Record<string, () => unknown> = {}): Rec {
  let out: Rec | null = null;
  for (const [key, fix] of Object.entries(fixes)) {
    const has = Object.prototype.hasOwnProperty.call(record, key);
    const before = has ? record[key] : undefined;
    let after = has ? fix(before) : undefined;
    if (after === undefined && ownHas(defaults, key)) after = ownGet(defaults, key)!();
    if (after === before) continue;
    out ??= { ...record };
    if (after === undefined) delete out[key];
    else ownSet(out, key, after);
  }
  return out ?? record;
}

/** 配列の要素を整える。合わない要素は落とす。変化が無ければ同じ参照 */
const list =
  (item: Fix): Fix =>
  (v) => {
    if (!Array.isArray(v)) return undefined;
    let changed = false;
    const out: unknown[] = [];
    for (const x of v) {
      const y = item(x);
      if (y !== x) changed = true;
      if (y !== undefined) out.push(y);
    }
    return changed ? out : v;
  };

const record =
  (fixes: Record<string, Fix>, defaults?: Record<string, () => unknown>): Fix =>
  (v) =>
    isPlainRecord(v) ? fixFields(v, fixes, defaults) : undefined;

const emptyAuthor = () => ({ name: "", email: "" });

const author: Fix = record(
  {
    name: text(ENVELOPE_LIMITS.name),
    email: text(ENVELOPE_LIMITS.email),
    public_key: text(ENVELOPE_LIMITS.title),
    signature: text(ENVELOPE_LIMITS.title),
  },
  { name: () => "", email: () => "" },
);

const history: Fix = list(
  record(
    {
      hash: text(ENVELOPE_LIMITS.token),
      updated_at: date,
      updated_by: author,
      change_kind: text(ENVELOPE_LIMITS.token),
      note: text(ENVELOPE_LIMITS.title),
    },
    { hash: () => "", updated_at: () => "", updated_by: emptyAuthor },
  ),
);

const prov: Fix = record(
  { derived_from: list(text(ENVELOPE_LIMITS.token)), local_origin: text(ENVELOPE_LIMITS.title) },
  { derived_from: () => [] },
);

/** extra のうち、画面が中身を直接描くもの（ほかの欄は、使う側が型を確かめる） */
const extra: Fix = record({
  title: text(ENVELOPE_LIMITS.title),
  targetTitle: text(ENVELOPE_LIMITS.title),
  updatedBy: author,
  blobs: list(
    record({ filename: text(ENVELOPE_LIMITS.title), size: num, hash: text(ENVELOPE_LIMITS.token) }),
  ),
});

/** 封筒を整えて返す。読めない形なら null */
export function normalizeEnvelope(raw: unknown): SharedEntry | null {
  if (!isPlainRecord(raw)) return null;
  const { id, type } = raw;
  if (typeof id !== "string" || !id || id.length > ENVELOPE_LIMITS.token) return null;
  // 共有 id は控えのキーになる。"constructor" などは引くと別物が返るので受け付けない
  if (isPrototypeKey(id)) return null;
  if (typeof type !== "string" || !Object.prototype.hasOwnProperty.call(ENTRY_TYPES, type)) return null;
  return fixFields(
    raw,
    {
      author,
      created_at: date,
      updated_at: date,
      hash: text(ENVELOPE_LIMITS.token),
      prov,
      history,
      version: num,
      supersedes: text(ENVELOPE_LIMITS.token),
      superseded_by: text(ENVELOPE_LIMITS.token),
      attestations: list((v) => (isPlainRecord(v) ? v : undefined)),
      status: text(ENVELOPE_LIMITS.token),
      unshared_at: date,
      unshared_by: author,
      extra,
    },
    {
      author: emptyAuthor,
      created_at: () => "",
      updated_at: () => "",
      hash: () => "",
      prov: () => ({ derived_from: [] }),
    },
  ) as unknown as SharedEntry;
}
