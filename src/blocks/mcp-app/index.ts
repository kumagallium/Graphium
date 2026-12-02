import { McpAppBlock } from "./view";
import type { CustomBlockEntry } from "../../base/schema";

// ブロック登録エントリー。
// スラッシュメニューには出さない（次の段で「AI なしで道具を呼ぶ」入口として足す）。
// ここへ入るのは、チャットのパネルの「ノートに残す」からだけ。
export const mcpAppBlock: CustomBlockEntry = {
  type: "mcpApp",
  spec: McpAppBlock,
};

export { McpAppAutoLoadContext } from "./auto-load";
export { buildMcpAppBlockProps, buildMcpAppNoteDocument, mcpAppBlockFor, mcpAppNoteTitle } from "./panel-props";
