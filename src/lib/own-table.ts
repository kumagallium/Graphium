// 外から来た文字列をキーにして、ふつうのオブジェクトを表として使うための部品。
//
// `table[key]` は、key が "constructor"・"toString"・"__proto__" などのとき、表の中身ではなく
// Object.prototype の持ち物を返す。その先に書き込めば、アプリ全体のオブジェクトが書き換わる。
// `table[key] = v` は、key が "__proto__" のとき表の原型を差し替える。
// 題・ラベル・列名・拡張子・id のように、ノートや取り込んだファイルが決める文字列で表を引く所は、
// ここの部品を通して「自前のキーだけ」を見る。

const has = Object.prototype.hasOwnProperty;

/** Object.prototype が持っている名前か（"__proto__"・"constructor"・"toString" など） */
export function isPrototypeKey(key: string): boolean {
  return key in Object.prototype;
}

/** 表が、そのキーを自前で持っているか */
export function ownHas(table: object | null | undefined, key: string): boolean {
  return table != null && has.call(table, key);
}

/** 表が自前で持っている値だけを返す。無ければ undefined */
export function ownGet<T>(table: { readonly [key: string]: T } | null | undefined, key: string): T | undefined {
  return table != null && has.call(table, key) ? table[key] : undefined;
}

/** 表に、自前のキーとして置く（"__proto__" でも原型を差し替えない） */
export function ownSet<T>(table: { [key: string]: T }, key: string, value: T): void {
  if (key in Object.prototype) {
    Object.defineProperty(table, key, { value, writable: true, enumerable: true, configurable: true });
  } else {
    table[key] = value;
  }
}

/**
 * 定数の表を、原型を持たない凍った表にする。"constructor" などで引いても undefined になる。
 * 中身・キーの順・`Object.keys` の結果は元のまま。
 */
export function ownTable<T extends object>(table: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null) as T, table));
}

/**
 * Object.prototype の名前のキーを除いた表を返す。そういうキーが無ければ、渡された表をそのまま返す。
 * JSON から読んだ表は "__proto__" を自前のキーとして持てるので、id で引く表を外から受け取る所で通す。
 */
export function withoutPrototypeKeys<T extends object>(table: T): T {
  let out: Record<string, unknown> | null = null;
  for (const key of Object.keys(table)) {
    if (!(key in Object.prototype)) continue;
    out ??= { ...(table as Record<string, unknown>) };
    delete out[key];
  }
  return (out as T | null) ?? table;
}

/** 表が自前で持っていなければ（または null・undefined なら）作って置き、持っている値を返す */
export function ownEnsure<T>(table: { [key: string]: T }, key: string, create: () => T): T {
  const current = ownGet(table, key);
  if (current !== undefined && current !== null) return current;
  const made = create();
  ownSet(table, key, made);
  return made;
}
