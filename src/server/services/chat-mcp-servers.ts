// チャット（agent.ts）とパネル用ルート（mcp-apps.ts）が共有する、接続先 MCP サーバー一覧の組み立て。
// 手動登録（X-MCP-Servers）＋環境変数の Registry 既定を合わせ、同名は手動登録を優先する。

import type { Context } from "hono";
import { fetchRegistryServers, buildMCPUrl, detectTransport } from "./registry.js";
import type { MCPServerInfo } from "./mcp.js";
import { getRegistryUrl, getRegistryKey, getManualMcpServers } from "./env.js";

type RegistryServer = Awaited<ReturnType<typeof fetchRegistryServers>>[number];

export type ChatMcpServers = {
  /** 接続先（同名は手動登録が勝つ） */
  servers: MCPServerInfo[];
  /** 手動登録（承認の免除設定など、呼び出し側が使う） */
  manualServers: ReturnType<typeof getManualMcpServers>;
  /** Registry から取れたサーバー（Skill の注入に使う） */
  registryServers: RegistryServer[];
};

/**
 * server_names（許可リスト）/ disabled_tools（除外リスト）は Registry 由来・手動登録の
 * 両方に同じ規約で適用する。パネル用ルートでは省く。
 */
export async function buildChatMcpServers(
  c: Context,
  filter: { serverNames?: string[]; disabledTools?: string[]; /** true なら MCP の道具を 1 つも渡さない */ none?: boolean } = {},
): Promise<ChatMcpServers> {
  const manualServers = getManualMcpServers(c);
  const envRegistryUrl = getRegistryUrl(c).replace(/\/$/, "");
  const registryServers = envRegistryUrl
    ? await fetchRegistryServers(envRegistryUrl, getRegistryKey())
    : [];

  const allowedNames = filter.serverNames && filter.serverNames.length > 0 ? new Set(filter.serverNames) : null;
  const disabledNames = new Set(filter.disabledTools ?? []);
  const passesFilter = (name: string): boolean =>
    !filter.none && (!allowedNames || allowedNames.has(name)) && !disabledNames.has(name);

  // (1) Crucible Registry 由来のサーバー。すべて remote 接続。
  const registryEndpoints: MCPServerInfo[] = registryServers
    .filter((s) => s.tool_type === "mcp_server" && s.status === "running")
    .filter((s) => passesFilter(s.name))
    .map((s): MCPServerInfo => ({
      id: `registry:${envRegistryUrl}:${s.name}`,
      type: "remote",
      name: s.name,
      url: buildMCPUrl(s, envRegistryUrl),
      transport: detectTransport(s),
    }));

  // (2) ユーザーが直接登録した MCP サーバー（stdio / remote）。
  const manualEndpoints: MCPServerInfo[] = manualServers
    .filter((s) => passesFilter(s.name))
    .map((s): MCPServerInfo =>
      s.type === "stdio"
        ? { id: s.id, type: "stdio", name: s.name, command: s.command, args: s.args, env: s.env, ...(s.cwd ? { cwd: s.cwd } : {}) }
        : { id: s.id, type: "remote", name: s.name, url: s.url, transport: s.transport, apiKey: s.apiKey, headers: s.headers },
    );

  const byName = new Map<string, MCPServerInfo>();
  for (const e of registryEndpoints) byName.set(e.name, e);
  for (const e of manualEndpoints) byName.set(e.name, e);
  return { servers: [...byName.values()], manualServers, registryServers };
}
