// `{{GWMATH_0}}` のような番号つきの目印が、本文にもともとある同じ形の文字とぶつからないようにする。
//
// 目印の番号は、退避した中身の配列の添字。本文に同じ番号の目印が書いてあると、その文字まで別の中身に
// 化け、並べて書けば中身が何千回も複製される。そこで、本文にある番号は使わずに空けておく
// （配列のその位置は空のまま。戻すときに中身が見つからず、本文の文字がそのまま残る）。

/** 本文に書かれている、この種類の目印の番号。`\_` のように書かれたものも、後で `_` に戻るので数える */
export function takenSlots(text: string, name: "GWMATH" | "GWCODE" | "GWLINK" | "GWCITE" | "GWIMG" | "GWURL"): ReadonlySet<number> {
  const taken = new Set<number>();
  if (!text.includes(name)) return taken;
  for (const m of text.matchAll(new RegExp(`${name}\\\\*_(\\d+)`, "g"))) taken.add(Number(m[1]));
  return taken;
}

/** 本文にある番号を飛ばして list に積み、その番号を返す */
export function pushToFreeSlot<T>(list: T[], item: T, taken: ReadonlySet<number>): number {
  while (taken.has(list.length)) list.length += 1;
  return list.push(item) - 1;
}
