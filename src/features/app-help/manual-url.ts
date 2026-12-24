// 公開マニュアル（GitHub Pages）の URL。同梱マニュアルの節の URL もここを起点に組む。
// 本体（note-app）が静的に読むので、マニュアル本文（遅延読み込み）とは別のファイルに置く。

export const MANUAL_BASE_URL = "https://kumagallium.github.io/Graphium/manual/";

/** マニュアルの入口。日本語の UI なら日本語版、それ以外は英語版（韓国語のマニュアルは無い） */
export function manualHomeUrl(locale: string): string {
  return locale === "ja" ? `${MANUAL_BASE_URL}ja/` : MANUAL_BASE_URL;
}

/** 使い方の画面に並べる、やりたいこと別の章（manual/ と manual/ja/ にあるページ） */
export const MANUAL_TOPICS = [
  { page: "notes-and-editor", labelKey: "standaloneChat.manual.write" },
  { page: "materials-and-citations", labelKey: "standaloneChat.manual.materials" },
  { page: "labels-and-provenance", labelKey: "standaloneChat.manual.provenance" },
  { page: "ai-setup", labelKey: "standaloneChat.manual.ai" },
  { page: "mobile", labelKey: "standaloneChat.manual.mobile" },
] as const;

/** マニュアルの 1 ページの URL */
export function manualPageUrl(locale: string, page: string): string {
  return `${manualHomeUrl(locale)}${page}`;
}

/** 知見・洞察の値打ちを測った記録のページ（設定のスイッチの下から開く） */
export function claimsMeasurementUrl(locale: string): string {
  return `${manualHomeUrl(locale)}evaluations/claims-and-insights-value`;
}
