import { PythonBlock } from "./view";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { Terminal } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import { markOpenOnInsert, newBlockId } from "../open-editor-on-insert";

// ブロック登録エントリー
export const pythonBlock: CustomBlockEntry = {
  type: "python",
  spec: PythonBlock,
};

// スラッシュメニュー用アイテム（カーソル位置に空の Python ブロックを挿入）
export const pythonSlashItem = {
  // ラベルは getter で遅延評価する（言語を切り替えても追従させるため）。
  get title() { return t("slash.python"); },
  get subtext() { return t("slash.pythonSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(Terminal),
  onItemClick: (editor: any) => {
    const currentBlock = editor.getTextCursorPosition().block;
    // 入力欄にフォーカスした状態で出す。挿入の中で最初の描画が走るので、id を先に決めて印を付けてから入れる
    const id = newBlockId();
    markOpenOnInsert(id);
    editor.insertBlocks([{ id, type: "python", props: { code: "" } }], currentBlock, "after");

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
  aliases: ["python", "py", "パイソン", "ぱいそん", "計算", "けいさん", "コード実行", "script", "スクリプト"],
};
