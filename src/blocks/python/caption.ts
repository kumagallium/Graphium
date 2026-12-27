// Python ブロックのキャプション（props.caption）の読み取り。画面・書き出し・MCP・PROV が同じ読み方を使う（React に頼らない）

/** キャプションの長さの上限（文字） */
export const PYTHON_CAPTION_MAX_CHARS = 2000;

/** props.caption を読む（他人のノートから来うるので、文字列だけ・上限まで） */
export function pythonCaptionOf(props: { caption?: unknown } | null | undefined): string {
  return typeof props?.caption === "string" ? props.caption.slice(0, PYTHON_CAPTION_MAX_CHARS) : "";
}
