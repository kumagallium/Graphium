// 端末に控える派生データ（索引・工程の索引・共有ノートの投影）を、型どおりに整えるための小さな部品。
//
// 控えの元になるノートやテンプレートの JSON は、欄の型が合っていないことがある。画面が文字列として
// 描く欄にオブジェクトが入ると描画が落ちるので、控えを作るときと読むときの両方でここを通す。
//
// - 整えた結果が入力と同じなら、同じ参照を返す（正しいデータは 1 文字も変えない）
// - 入力が持っていたキーの順と「値が undefined のキー」は保つ
// - 型に無いキーは落とす

/** 値を型どおりに整える。合わなければ undefined */
export type Shaper<T> = (value: unknown) => T | undefined;

/** 型の全部の欄に整え方を書かせる（型に欄を足すと、ここで型エラーになる） */
export type Shapers<T> = { [K in keyof Required<T>]: Shaper<Required<T>[K]> };

/**
 * 必須の欄。関数は欠けた・型違いのときの既定値を返す。
 * null は既定が作れない欄（欠けていたら、そのまとまりごと捨てる）。
 */
export type RequiredFields<T> = { [K in keyof T]?: (() => T[K]) | null };

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const has = (table: object, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);

export const str: Shaper<string> = (v) => (typeof v === "string" ? v : undefined);
export const nonEmptyStr: Shaper<string> = (v) => (typeof v === "string" && v !== "" ? v : undefined);
export const num: Shaper<number> = (v) => (typeof v === "number" ? v : undefined);
export const bool: Shaper<boolean> = (v) => (typeof v === "boolean" ? v : undefined);
export const literalTrue: Shaper<true> = (v) => (v === true ? true : undefined);

/** 列挙。値の一覧は Record<型, true> で渡す（型に値を足し引きすると型エラーになる） */
export function oneOf<T extends string>(table: Record<T, true>): Shaper<T> {
  return (v) => (typeof v === "string" && has(table, v) ? (v as T) : undefined);
}

/** 配列。形の合う要素だけ残す */
export function arrayOf<T>(item: Shaper<T>): Shaper<T[]> {
  return (v) => {
    if (!Array.isArray(v)) return undefined;
    const out: T[] = [];
    let same = true;
    for (let i = 0; i < v.length; i++) {
      const next = item(v[i]);
      if (next !== v[i] || next === undefined) same = false;
      if (next !== undefined) out.push(next);
    }
    return same ? (v as T[]) : out;
  };
}

/** オブジェクト。欄ごとに整える */
export function objectOf<T>(shapers: Shapers<T>, required: RequiredFields<T> = {}): Shaper<T> {
  const table = shapers as unknown as Record<string, Shaper<unknown>>;
  const requiredEntries = Object.entries(required) as [string, (() => unknown) | null][];
  return (v) => {
    if (!isPlainObject(v)) return undefined;
    const out: Record<string, unknown> = {};
    let same = true;
    for (const key of Object.keys(v)) {
      if (!has(table, key)) {
        same = false;
        continue;
      }
      const value = v[key];
      const next = value === undefined ? undefined : table[key](value);
      if (next !== value) same = false;
      out[key] = next;
    }
    for (const [key, fallback] of requiredEntries) {
      if (out[key] !== undefined) continue;
      if (!fallback) return undefined;
      out[key] = fallback();
      same = false;
    }
    return (same ? v : out) as T;
  };
}

export const strArray: Shaper<string[]> = arrayOf(str);
