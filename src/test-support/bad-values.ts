// 総当たりの試験用。見本の値の全部のパスに、型の違う値を 1 つずつ入れた写しを作る。

export const BAD_VALUES: unknown[] = [
  5,
  0,
  true,
  null,
  { a: 1 },
  [],
  ["x"],
  [null],
  [{ a: 1 }],
  "",
  "abc",
  "__proto__",
  "constructor",
  "toString",
  "hasOwnProperty",
  // 欠けた欄
  undefined,
];

type Path = (string | number)[];

function paths(value: unknown, prefix: Path = []): Path[] {
  if (typeof value !== "object" || value === null) return [];
  const keys: (string | number)[] = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value);
  return keys.flatMap((k) => {
    const next = [...prefix, k];
    return [next, ...paths((value as any)[k], next)];
  });
}

/** 1 か所だけ差し替えた写しを順に返す */
export function* mutations<T>(sample: T): Generator<{ label: string; value: T }> {
  for (const path of paths(sample)) {
    for (const bad of BAD_VALUES) {
      const copy = structuredClone(sample) as any;
      let node = copy;
      for (const key of path.slice(0, -1)) node = node[key];
      const last = path[path.length - 1];
      if (bad === undefined) delete node[last];
      else node[last] = structuredClone(bad);
      yield { label: `${path.join(".")}=${JSON.stringify(bad) ?? "欠け"}`, value: copy as T };
    }
  }
}
