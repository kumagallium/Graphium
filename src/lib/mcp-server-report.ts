// MCP サーバーが接続のとき（initialize）に名乗る名前と版（serverInfo）を、ブロックに残す形にする（純ロジック）
//
// 名乗りは相手が自由に書くので、文字列だけを短く切って残す（制御文字は落とす）。
// 版を名乗らないサーバー・空の版のサーバーもあるので、無ければ残さない。
// 共有フォルダの他人のノートからも来うるので、読むときも同じ検査を通す。

export type McpServerReport = {
  /** 相手が名乗った名前（設定で付けた接続の名前とは別） */
  name: string;
  /** 相手が名乗った版 */
  version: string;
};

const MAX_CHARS = 100;

function clean(v: unknown): string {
  if (typeof v !== "string") return "";
  // 制御文字（C0・DEL・C1）と、表示の順や見え方を変える文字（幅のない文字・双方向の上書き・行と段落の区切り）を落とす
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").trim().slice(0, MAX_CHARS);
}

/** 名乗り（serverInfo など）→ 残す形。版が無ければ null */
export function toServerReport(info: unknown): McpServerReport | null {
  if (!info || typeof info !== "object") return null;
  const name = clean((info as { name?: unknown }).name);
  const version = clean((info as { version?: unknown }).version);
  return version ? { name, version } : null;
}

/** props.serverReport（JSON 文字列）→ 名乗り。読めない・形が合わないときは null */
export function parseServerReport(raw: unknown): McpServerReport | null {
  if (typeof raw !== "string" || raw === "" || raw.length > 1024) return null;
  try {
    return toServerReport(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 名乗り → props.serverReport。無ければ "" */
export function stringifyServerReport(report: McpServerReport | null | undefined): string {
  return report ? JSON.stringify({ name: report.name, version: report.version }) : "";
}
