import { AppWindow } from "lucide-react";
import { McpAppBlock } from "./view";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { slashIcon } from "../../base/slash-menu-icon";

// ブロック登録エントリー。
// 入口は 2 つ: チャットのパネルの「ノートに残す」と、スラッシュメニューの「カスタムブロック」
// （server が空のブロックを置き、ブロックの設定の状態でサーバーと道具を選ぶ）。
export const mcpAppBlock: CustomBlockEntry = {
  type: "mcpApp",
  spec: McpAppBlock,
};

// スラッシュメニュー用アイテム（カーソル位置に、server が空の mcpApp ブロックを置く）
export const mcpAppSlashItem = {
  // ラベルは getter で遅延評価する（言語を切り替えても古いラベルが残らないように）
  get title() { return t("slash.mcpApp"); },
  get subtext() { return t("slash.mcpAppSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(AppWindow),
  onItemClick: (editor: any) => {
    const currentBlock = editor.getTextCursorPosition().block;
    editor.insertBlocks([{ type: "mcpApp" }], currentBlock, "after");
    // 現在のブロックが空（スラッシュだけ）なら削除して置き換える
    const content = currentBlock.content;
    const isEmpty =
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] || (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""));
    if (isEmpty) editor.removeBlocks([currentBlock]);
  },
  aliases: ["custom", "custom block", "html", "カスタム", "カスタムブロック", "かすたむ", "mcp", "mcp app", "tool", "panel", "app", "MCP アプリ", "アプリ", "道具", "道具の画面", "どうぐ", "パネル"],
};

export { McpAppAutoLoadContext } from "./auto-load";
export { setMcpAppAskAiCallback, setMcpAppTableCaptionCallback, setMcpAppUploadCallback } from "./callbacks";
export { buildMcpAppBlockProps, buildMcpAppNoteDocument, mcpAppBlockFor, mcpAppNoteTitle } from "./panel-props";
