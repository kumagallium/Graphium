import { DiagramBlock } from "./view";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { Workflow } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";

// ブロック登録エントリー
export const diagramBlock: CustomBlockEntry = {
  type: "diagram",
  spec: DiagramBlock,
};

export { DiagramAutoLoadContext } from "./auto-load";
export { buildDiagramNoteDocument, diagramBlockFor, diagramNoteTitle } from "./keep";

// スラッシュメニュー用アイテム（カーソル位置に空の図ブロックを挿入）
export const diagramSlashItem = {
  // ラベルは getter で遅延評価する（言語を切り替えても追従させるため）。
  get title() { return t("slash.diagram"); },
  get subtext() { return t("slash.diagramSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(Workflow),
  onItemClick: (editor: any) => {
    const currentBlock = editor.getTextCursorPosition().block;
    editor.insertBlocks([{ type: "diagram", props: { source: "", kind: "mermaid" } }], currentBlock, "after");

    // 現在のブロックが空（スラッシュだけ）なら削除して置き換える
    const content = currentBlock.content;
    const isEmpty =
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] ||
        (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""));
    if (isEmpty) {
      editor.removeBlocks([currentBlock]);
    }
  },
  aliases: ["diagram", "mermaid", "flowchart","図", "ず", "フローチャート", "図解", "ずかい"],
};
