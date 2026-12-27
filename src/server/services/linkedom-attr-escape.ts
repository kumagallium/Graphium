// linkedom の属性の書き出しを、読み直しても値が変わらない形にする。
//
// 本文の抽出（Readability）は、書き出して読み直すことがある。読み直しても属性の値が変わらないように、
// ブラウザと同じく `&` も実体参照にして出す。
//
// linkedom の Attr は 1 つのクラスなので、prototype の toString を置き換える（要素の書き出しは、属性を
// 文字列にするときにこれを呼ぶ）。内部の形に頼るので、版を上げて効かなくなれば試験が落ちる。

import { Attr } from "linkedom";

type AttrNode = { name: string; value: unknown };
type AttrToString = ((this: AttrNode) => string) & { [ORIGINAL]?: AttrToString };

/** 置き換えた関数に、元の関数を覚えさせる印（このファイルが 2 回読み込まれても、元をたどれるように） */
const ORIGINAL = Symbol.for("graphium.linkedom.attr-to-string");

const proto = (Attr as unknown as { prototype: { toString: AttrToString } }).prototype;
const installed = proto.toString;
const original: AttrToString = installed[ORIGINAL] ?? installed;

const escaped: AttrToString = function (this: AttrNode) {
  const out = original.call(this);
  const value = this.value;
  if (typeof value !== "string" || !value.includes("&")) return out;
  // linkedom が & をそのまま出したときだけ書き直す（直った版や XML 文書の出力は、二重に変えない）
  if (out !== `${this.name}="${value.replace(/"/g, "&quot;")}"`) return out;
  return `${this.name}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
};
escaped[ORIGINAL] = original;

/** 既定で入れてある。外すのは、これが効かなくなったときの守りを確かめる試験だけ */
export function escapeAmpersandsInAttributes(on: boolean): void {
  proto.toString = on ? escaped : original;
}

escapeAmpersandsInAttributes(true);
