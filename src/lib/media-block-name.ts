// メディアのブロック（image / video / audio / file / pdf）の url と表示名を読む。
//
// 本文は他人の JSON（共有ノート・テンプレート・取り込み）からも来る。url・name が文字列でない
// ブロックと、復号できない `%` を含む url（"50%off.png" のような、ふつうにある名前も含む）で
// 投げると、索引づくり・来歴の生成・ステップの欄がノートごと止まる。ここでは投げずに読む。
// エディタや DOM に依存しない純関数（MCP サーバーからも使う）。

/** メディアのブロックの url。文字列でなければ空 */
export function mediaBlockUrl(block: any): string {
  const url = block?.props?.url;
  return typeof url === "string" ? url : "";
}

/** url の末尾（ファイル名）。`%` の並びが壊れていて復号できなければ、そのまま返す */
export function urlBasename(url: string): string {
  const last = url.split("/").pop()?.split("?")[0] ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * メディアのブロックの表示名: props.name → url の末尾 → id の先頭 8 文字。
 * 文字列でない name・url・id は、無いものとして次の候補へ進む
 */
export function mediaBlockName(block: any): string {
  const name = block?.props?.name;
  if (typeof name === "string" && name) return name;
  const url = mediaBlockUrl(block);
  return (url ? urlBasename(url) : "") || (typeof block?.id === "string" ? block.id.slice(0, 8) : "");
}
