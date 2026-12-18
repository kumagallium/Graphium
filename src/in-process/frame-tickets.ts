// 隔離ページの切符を Rust の口（src-tauri/src/sandbox_host.rs）からもらう（iPad）。
// 出せるのは自作の HTML・MCP アプリの画面・Python の実行ページ（実行環境はアプリに同梱したものを同じ口が配る）。

import { invoke } from "@tauri-apps/api/core";
import type { FrameTicket, FrameTicketIssuer } from "../lib/isolated-frame-tickets";

/** これより長いホスト名は Rust が切符ごと断るので、先に落とす（スキームと番号も含めて数える。少し厳しい側） */
const MAX_DECLARATION_CHARS = 253;
const short = (list: string[]) => list.filter((d) => d.length <= MAX_DECLARATION_CHARS);

export const tauriFrameTickets: FrameTicketIssuer = {
  surfaces: new Set(["html", "mcp", "python"]),
  // 宣言はここで整える（デスクトップ版の専用オリジンと同じ厳しい規則。駄目な 1 件だけを落とす）。
  // Rust は形をもう一度見るだけで、1 件でも外れていれば切符を出さない
  issue: async ({ connect, resource }) => {
    // 大きな表（公開サフィックス）を連れてくるので、使うときに読む。main.tsx から静的に辿ると本体の束が太る
    const { sanitizeDeclaration } = await import("../server/services/panel-domains");
    const kept = sanitizeDeclaration({ connectDomains: connect, resourceDomains: resource });
    return invoke<FrameTicket>("sandbox_ticket", {
      kind: "panel",
      connect: short(kept.connectDomains),
      resource: short(kept.resourceDomains),
    });
  },
  issuePython: () => invoke<FrameTicket>("sandbox_ticket", { kind: "python", connect: [], resource: [] }),
};
