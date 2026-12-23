// カスタムブロック（自作の HTML）の枠の中に当てる「既定の見た目」（純関数＋テーマの読み取り）
//
// 合意した見本は src/blocks/mcp-app/frame-style-proposals.stories.tsx の「案 1 線の入力欄」。
//  - 既定のスタイルは「描くときにだけ」HTML に差し込む。保存してある HTML・htmlSha256 は変えない
//  - セレクタはすべて :where(...)（詳細度 0）。HTML の作者が書いたスタイルが必ず勝つ
//  - 色・書体はホストが今のテーマの値を渡す（--gb-*）。枠の中は外部の読み込みを遮断しているので Web フォントは渡さない
//  - 範囲は絞る: 文字を打つ入力欄・ボタン・.gb-result の表などにだけ当て、作者のレイアウトを崩さない

import { isDarkTheme } from "../../lib/theme";

/** 渡す変数（--gb- の後ろの名前） */
export const GB_VAR_NAMES = [
  "fg",
  "muted",
  "faint",
  "border",
  "surface",
  "bg",
  "accent",
  "accent-soft",
  "accent-ink",
  "warn",
  "danger",
  "radius",
  "font",
] as const;
export type GbVarName = (typeof GB_VAR_NAMES)[number];
export type GbVars = Partial<Record<GbVarName, string>>;

/** 見本の VARS の値（値が渡らない変数はこれを使う） */
export const DEFAULT_GB_VARS: Record<GbVarName, string> = {
  fg: "#1a2e1d",
  muted: "#4a6350",
  faint: "#8fa394",
  border: "#d5e0d7",
  surface: "#f5f8f4",
  bg: "#ffffff",
  accent: "#4b7a52",
  "accent-soft": "#e6f1e7",
  "accent-ink": "#2c5233",
  warn: "#8a4a0a",
  danger: "#9b2c24",
  radius: "8px",
  font: 'Inter, -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic UI", system-ui, sans-serif',
};

/**
 * 値として通す文字: 英数・半角空白・# % . , - _ ( ) / " ' だけ。
 * < > { } ; \ 改行・コメント記号・url( / expression( / @import などは通さない
 * （色・長さ・書体の並びとして無害な形だけ）
 */
const SAFE_VALUE = /^[A-Za-z0-9 #%.,\-_()/"']+$/;

/** 引用符を左から読み、開いたのと同じ種類で閉じているか（閉じていない・交差しているなら false） */
function quotesBalanced(v: string): boolean {
  let open = "";
  for (const ch of v) {
    if (ch !== '"' && ch !== "'") continue;
    if (open === "") open = ch;
    else if (open === ch) open = "";
    // 引用符の中の別種の引用符は文字として読む
  }
  return open === "";
}

/** 値が CSS や <style> を壊さない形か（だめなら false） */
export function isSafeCssValue(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (v.length === 0 || v.length > 300) return false;
  if (!SAFE_VALUE.test(v)) return false;
  if (/\/\*|\*\//.test(v)) return false;
  if (/url\s*\(|expression\s*\(|@import|javascript:/i.test(v)) return false;
  if (!quotesBalanced(v)) return false;
  if ((v.match(/\(/g)?.length ?? 0) !== (v.match(/\)/g)?.length ?? 0)) return false;
  return true;
}

/** 渡された値を検査し、足りない・危ない値は既定値にした全変数 */
export function resolveGbVars(vars?: GbVars): Record<GbVarName, string> {
  const out = { ...DEFAULT_GB_VARS };
  if (!vars) return out;
  for (const name of GB_VAR_NAMES) {
    const v = vars[name];
    if (isSafeCssValue(v)) out[name] = v.trim();
  }
  return out;
}

// --- 規則（すべて :where で始まる） ---

/** 文字を打つ入力欄（checkbox・radio・range・color・file は含めない） */
const TEXT_TYPES = ["text", "number", "email", "url", "tel", "search", "password", "date", "time", "datetime-local", "month", "week"];
const TEXT_INPUTS = ["input:not([type])", ...TEXT_TYPES.map((t) => `input[type="${t}" i]`)];
/** 押すもの（button と同じ見た目） */
const BUTTON_LIKE = ["button", 'input[type="submit" i]', 'input[type="button" i]', 'input[type="reset" i]'];

const list = (sels: string[]) => sels.join(", ");
const within = (parents: string[], child: string) => parents.map((p) => `${p} ${child}`).join(", ");
/** 既定の表の範囲（.gb-result の中の表と、table.gb-table だけ） */
const TABLES = [".gb-result table", "table.gb-table"];

const BASE_RULES = `
:where(html) { color-scheme: light; accent-color: var(--gb-accent); }
:where(body) { margin: 0; padding: 4px 2px; box-sizing: border-box; background: transparent; color: var(--gb-fg);
  font-family: var(--gb-font); font-size: 14px; line-height: 1.6; }
:where(h1, h2, h3) { margin: 0 0 8px; font-weight: 600; }
:where(h1) { font-size: 16px; }
:where(h2) { font-size: 15px; }
:where(h3) { font-size: 14px; }
:where(label) { color: var(--gb-muted); font-size: 13px; }
:where(small, .gb-note) { color: var(--gb-faint); font-size: 12px; }
:where(table) { font-size: 13px; }
:where(${list(TABLES)}) { border-collapse: collapse; width: 100%; }
:where(${within(TABLES, "th")}) { text-align: left; font-weight: 500; color: var(--gb-muted); border-bottom: 1px solid var(--gb-border); padding: 4px 8px; }
:where(${within(TABLES, "td")}) { border-bottom: 1px solid var(--gb-border); padding: 5px 8px; font-variant-numeric: tabular-nums; }
:where(${within(TABLES, "tr:last-child td")}) { border-bottom: none; }
:where(.gb-row) { display: grid; grid-template-columns: 1fr 120px 76px; gap: 8px; align-items: center; margin-bottom: 8px; }
:where(${list(BUTTON_LIKE)}) { font: inherit; font-size: 13px; border-radius: var(--gb-radius); padding: 5px 12px; cursor: pointer;
  border: 1px solid var(--gb-border); background: var(--gb-bg); color: var(--gb-fg); }
:where(button.gb-primary, input.gb-primary) { border-color: var(--gb-accent); background: var(--gb-accent); color: #fff; }
:where(${list([...TEXT_INPUTS, "select", "textarea"])}) { font: inherit; font-size: 13px; color: var(--gb-fg); background: var(--gb-bg);
  border: 1px solid var(--gb-border); border-radius: var(--gb-radius); padding: 5px 8px; box-sizing: border-box; }
:where(${list([...TEXT_INPUTS.map((s) => `.gb-row > ${s}`), ".gb-row > select", ".gb-row > textarea", "textarea"])}) { width: 100%; }
:where(input, select, textarea, button, a, [tabindex]):focus-visible { outline: 2px solid var(--gb-accent); outline-offset: 1px; }
:where(.gb-result) { margin-top: 12px; padding: 10px 12px; background: var(--gb-surface); border-radius: var(--gb-radius); }
:where(${BUTTON_LIKE.map((s) => `${s}:disabled`).join(", ")}) { opacity: .5; cursor: default; }
:where(a) { color: var(--gb-accent-ink); }
:where(code, pre) { font-size: 12px; }
:where(hr) { border: none; border-top: 1px solid var(--gb-border); }
`;

/** 既定のスタイルの CSS 文字列（:root の変数＋本体）。vars の危ない値・欠けた値は既定値になる */
export function customBlockBaseCss(vars?: GbVars): string {
  const r = resolveGbVars(vars);
  const decls = GB_VAR_NAMES.map((n) => `--gb-${n}: ${r[n]};`).join(" ");
  return `:root { ${decls} }${BASE_RULES}`;
}

/** 差し込む <style> の頭（二重に入れない印。差し込む位置の直後にこれがあるときだけ飛ばす） */
const STYLE_OPEN = "<style data-graphium-base>";

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

/**
 * 差し込む位置。文書の先頭から BOM・空白・HTML コメント・XML 宣言を読み飛ばし、
 * そこが doctype ならその閉じ > の直後、doctype が無ければ読み飛ばした位置。
 * 閉じていないコメント・宣言は、その手前。doctype の閉じ > が無ければ先頭。
 * <head> も <html> も探さない（コメントやスクリプトの文字列の中を誤って選ばない）。
 * indexOf と 1 文字ずつの前進だけで、文書の長さに比例する時間で終わる
 */
export function baseStyleInsertIndex(html: string): number {
  let i = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (i < html.length && isSpace(html[i])) i++;
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      if (end === -1) return i;
      i = end + 3;
    } else if (html.startsWith("<?", i)) {
      const end = html.indexOf("?>", i + 2);
      if (end === -1) return i;
      i = end + 2;
    } else {
      break;
    }
  }
  if (html.slice(i, i + 9).toLowerCase() === "<!doctype") {
    const gt = html.indexOf(">", i);
    return gt === -1 ? 0 : gt + 1;
  }
  return i;
}

/**
 * HTML に既定のスタイルを差し込む（描くときだけ。保存した HTML は変えない）。
 * 位置は baseStyleInsertIndex。<style> が <html> より前でも、HTML の構文解析が head に入れる。
 * 作者の <style> より前に来るので、同じ詳細度でも作者が勝つ。差し込む位置の直後に自分の <style> があれば何もしない
 */
export function withCustomBlockBaseStyle(html: string, css: string): string {
  const at = baseStyleInsertIndex(html);
  if (html.startsWith(STYLE_OPEN, at)) return html;
  // </style> が混ざっても枠を壊さないよう、css 側の < は落とす（値は検査済みだが念のため）
  const tag = `${STYLE_OPEN}${css.replace(/</g, "")}</style>`;
  return html.slice(0, at) + tag + html.slice(at);
}

/** 端末の書体の並び（枠の中は Web フォントを読めない） */
export const HOST_FONT_STACK = DEFAULT_GB_VARS.font;

/** アプリの CSS 変数 → --gb-*（読み取り元の変数名） */
const THEME_SOURCES: Record<Exclude<GbVarName, "font">, string> = {
  fg: "--color-foreground",
  muted: "--color-muted-foreground",
  faint: "--color-text-tertiary",
  border: "--color-border",
  surface: "--color-muted",
  bg: "--color-card",
  accent: "--color-primary",
  "accent-soft": "--forest-soft",
  "accent-ink": "--forest-ink",
  warn: "--amber-ink",
  danger: "--rose-ink",
  radius: "--r-2",
};

/** 計算済みの CSS 変数の読み方（テストで差し替える） */
export type CssVarReader = (name: string) => string;

/** 今のテーマの値を --gb-* にする。読めない・危ない値は入れない（既定値になる）。DOM には触らない */
export function gbVarsFromReader(read: CssVarReader): GbVars {
  const out: GbVars = { font: HOST_FONT_STACK };
  for (const [gb, source] of Object.entries(THEME_SOURCES) as [Exclude<GbVarName, "font">, string][]) {
    const v = read(source).trim();
    if (isSafeCssValue(v)) out[gb] = v;
  }
  return out;
}

/**
 * ホストのテーマから値を読む（DOM に触る部分）。描いた時点の値を読む。
 * 開いたまま色のモード（ダーク・高コントラスト）を切り替えても枠の中は変わらず、開き直すと反映される
 */
export function readHostGbVars(): GbVars {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return {};
  const style = getComputedStyle(document.documentElement);
  const vars = gbVarsFromReader((name) => style.getPropertyValue(name));
  // 枠の中は暗い表示でも白い紙のまま（印刷・書き出しと同じ見え方）。暗い表示の色は渡さず、明るい既定の色を使う
  return isDarkTheme() ? { font: vars.font, radius: vars.radius } : vars;
}

/** 描くときに差し込む CSS（今のテーマの値で） */
export function currentCustomBlockBaseCss(): string {
  return customBlockBaseCss(readHostGbVars());
}

/** 今のテーマの既定のスタイルを差し込んだ HTML（描くときだけ使う） */
export function styledCustomBlockHtml(html: string): string {
  return withCustomBlockBaseStyle(html, currentCustomBlockBaseCss());
}

/**
 * パネルが枠に送る HTML。自作の HTML（htmlText がある）だけ既定の見た目を差し込む。
 * つないだサーバーの画面（htmlText が無い）は undefined（呼び出し側がサーバーから取る）
 */
export function panelHtmlFor(htmlText: string | undefined): string | undefined {
  return htmlText === undefined ? undefined : styledCustomBlockHtml(htmlText);
}

/**
 * MCP Apps の標準のスタイル変数（McpUiHostStyles.variables。ext-apps の spec.types の McpUiStyleVariableKey）に
 * 対応する Graphium の値だけ入れる。対応が無い標準の変数は入れない
 */
export function hostStyleVariablesFor(vars?: GbVars): Record<string, string> {
  const r = resolveGbVars(vars);
  return {
    "--color-background-primary": r.bg,
    "--color-background-secondary": r.surface,
    "--color-text-primary": r.fg,
    "--color-text-secondary": r.muted,
    "--color-text-tertiary": r.faint,
    "--color-border-primary": r.border,
    "--color-ring-primary": r.accent,
    "--font-sans": r.font,
    "--border-radius-md": r.radius,
  };
}

/** hostContext.styles（現在のテーマの値で） */
export function hostContextStyles(vars: GbVars = readHostGbVars()): { variables: Record<string, string> } {
  return { variables: hostStyleVariablesFor(vars) };
}
