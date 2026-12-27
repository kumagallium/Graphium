// MCP の道具の引数（inputSchema）の長さの上限。ふつうの使い方は断らない大きさにする。
// 超えた呼び出しは zod の検査で -32602 になる

/** 題・名前・フォルダ名・ラベル・id・モデル名 */
export const MAX_ARG_NAME = 500;
/** 検索語・短い説明 */
export const MAX_ARG_QUERY = 2000;
/** URL を含みうる資料の id（url:<URL>）とファイルの絶対パス */
export const MAX_ARG_PATH = 4096;
/** 本文・Markdown・課題の提出 */
export const MAX_ARG_BODY = 2_000_000;
/** 配列の引数の件数 */
export const MAX_ARG_ITEMS = 1000;
