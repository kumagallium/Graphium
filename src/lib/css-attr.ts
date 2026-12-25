// セレクターの中に、保存された値（ブロックの id など）を書くときの部品。
//
// ブロックの id・リンクの端・ラベルの持ち主は、他人のノート（共有フォルダ・テンプレート・取り込んだ JSON）からも来る。
// `[data-id="${id}"]` のようにそのまま埋め込むと、id の中の引用符や改行でセレクターを抜けられる。
// - querySelector に渡す文: 読めない文になって例外になる（層の計算が止まり、印や題が出なくなる）
// - <style> に入れる文: 意図しない範囲や規則に化ける
// 値はここを通してから埋め込む。

/**
 * 値を、セレクターの属性の値として書ける引用符つきの文字列にする（CSSOM の「文字列の直列化」と同じ決まり）。
 * 英数字と - _ だけの値は `"値"` になる（そのまま埋め込んだときと同じ文字列）。
 *
 * 使い方: `[data-id=${cssAttrValue(blockId)}]`（引用符は自分で付けない）
 */
export function cssAttrValue(value: unknown): string {
  const text =
    typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "";
  let out = '"';
  let copied = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let escaped: string;
    if (code === 0) escaped = "\uFFFD";
    else if (code <= 0x1f || code === 0x7f) escaped = `\\${code.toString(16)} `;
    else if (code === 0x22 || code === 0x5c) escaped = `\\${text[i]}`;
    else continue;
    out += text.slice(copied, i) + escaped;
    copied = i + 1;
  }
  return `${out}${text.slice(copied)}"`;
}

/**
 * 色として見た目に入れてよい値だけを返す（#hex / rgb() / hsl() / 色名）。それ以外は null。
 * 色の欄は取り込んだノート由来の任意の文字列で、`url(…)` を入れると外へ画像を取りに行き、
 * `;` を含めると宣言を足せる。
 * 括弧の直後の空白は文字クラスが受ける（\s* を重ねると、長い空白の色で時間が 2 乗になる）
 */
export function safeCssColor(color: unknown): string | null {
  if (typeof color !== "string") return null;
  const c = color.trim();
  return /^#[0-9a-f]{3,8}$/i.test(c) || /^(rgb|hsl)a?\([0-9.,%\s/deg-]+\)$/i.test(c) || /^[a-z]{3,30}$/i.test(c)
    ? c
    : null;
}
