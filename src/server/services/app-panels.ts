// MCP Apps のパネル（app_panels）の組み立て。チャットの結果に載せて画面へ渡す。

import type { MCPToolInfo } from "./mcp.js";
import { stringifyJsonProps } from "./tool-input-strings.js";

/**
 * パネルの result を載せる上限（JSON 文字列の長さ）。
 * チャットはノートの JSON の中に保存されるので、大きな結果（画像など）を載せるとノートが膨らむ。
 * 超えたら result を省いて result_omitted を立て、画面側はパネルを開き直して取り直す。
 */
export const APP_PANEL_RESULT_MAX_CHARS = 512 * 1024;

export type AppPanel = {
  server: string;
  tool: string;
  resource_uri: string;
  input: Record<string, unknown>;
  result?: unknown;
  result_omitted?: true;
};

export function buildAppPanels(
  toolCalls: Array<{ tool_name: string; input: Record<string, unknown>; output: Record<string, unknown> }>,
  toolInfo: Record<string, MCPToolInfo>,
): AppPanel[] {
  const panels: AppPanel[] = [];
  for (const tc of toolCalls) {
    // 道具名が "constructor" などでも prototype を拾わない
    const info = Object.prototype.hasOwnProperty.call(toolInfo, tc.tool_name) ? toolInfo[tc.tool_name] : undefined;
    if (!info?.ui) continue;
    const out = tc.output as { content?: unknown; isError?: unknown } | null;
    if (!out || !Array.isArray(out.content) || out.isError === true) continue;
    // 画面にも、サーバーへ送ったのと同じ形（文字列の欄は文字列）で渡す
    const panel: AppPanel = { server: info.server, tool: tc.tool_name, resource_uri: info.ui.resourceUri, input: stringifyJsonProps(tc.input, info.stringProps) };
    let size = Infinity;
    try {
      size = JSON.stringify(tc.output).length;
    } catch {
      // 直列化できないものは省く側に倒す
    }
    if (size > APP_PANEL_RESULT_MAX_CHARS) panel.result_omitted = true;
    else panel.result = tc.output;
    panels.push(panel);
  }
  return panels;
}
