// Cytoscape のグラフを暗い表示に合わせる。
//
// Cytoscape は canvas に描くので CSS の変数が届かない。スタイル定義は明るい表示の色のまま
// 1 組だけ持ち、暗い表示では背景に沈む色だけをここの表で読み替える。
// 種類の色（手順の青・材料の緑など）は、どちらの背景でも見分けられるので読み替えない。
import type cytoscape from "cytoscape";
import { isDarkTheme, subscribeTheme } from "../../lib/theme";

const DARK: Record<string, string> = {
  "#4a6350": "#a9b5ab", // 題の文字
  "#4b7a52": "#7cbd89", // 選択・強調
  "#b8d4bb": "#4a6150", // 線
  "#c7b389": "#7a6c4c", // 派生の線
  // 全体グラフのシンプル色（濃い＝ノート / 薄い＝ほか、の順を背景との差で保つ）
  "#3d3b38": "#e4e2dd",
  "#45433f": "#d3d1cb",
  "#adaba6": "#75736f",
  "#bebdb8": "#5f5d5a",
  "#8f8c86": "#95928c",
  "#b4b2ad": "#6b6966",
  // チャットで使った・読んだノートの色
  "#a9bfad": "#4f6b55",
  "#2f6b3a": "#8fd39c",
  "#6c9573": "#6c9573",
  "#4f8a5c": "#6fae7d",
  "#c9e2ce": "#2f4a36",
  "#534ab7": "#a7a0f0",
  "#c0392b": "#ef8a7e",
};
const HEX = /#[0-9a-fA-F]{6}\b/g;

/** 明るい表示の色を、いまの表示での色にする。表に無い色はそのまま返す */
export function graphColor(color: string, dark: boolean = isDarkTheme()): string {
  return dark ? color.replace(HEX, (h) => DARK[h.toLowerCase()] ?? h) : color;
}

/** スタイル定義の色を、いまの表示に合わせて読み替える */
export function themedGraphStyle(
  style: cytoscape.StylesheetStyle[],
  dark: boolean = isDarkTheme(),
): cytoscape.StylesheetStyle[] {
  if (!dark) return style;
  return style.map((rule) => {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rule.style as Record<string, unknown>)) {
      if (key === "text-background-color") next[key] = "#151a16"; // 題の下に敷く紙の色
      else if (key === "overlay-color" && value === "#000") next[key] = "#fff";
      else next[key] = typeof value === "string" ? graphColor(value, true) : value;
    }
    return { ...rule, style: next } as cytoscape.StylesheetStyle;
  });
}

/** 開いているグラフを明暗の切り替えに追従させる。並びと視点は変えない。cy を破棄すると外れる */
export function followGraphTheme(cy: cytoscape.Core, style: cytoscape.StylesheetStyle[]): void {
  const stop = subscribeTheme(() => {
    if (!cy.destroyed()) cy.style(themedGraphStyle(style));
  });
  cy.one("destroy", stop);
}
