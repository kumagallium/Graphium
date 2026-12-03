import { HtmlPreviewBlock } from "./view";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { AppWindow } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import { markOpenOnInsert, newBlockId } from "../open-editor-on-insert";

// ブロック登録エントリー
export const htmlPreviewBlock: CustomBlockEntry = {
  type: "htmlPreview",
  spec: HtmlPreviewBlock,
};

export { buildHtmlPreviewNoteDocument, htmlPreviewBlockFor, htmlPreviewNoteTitle } from "./keep";

// スラッシュメニュー用アイテム（カーソル位置に空の HTML の画面ブロックを挿入）
export const htmlPreviewSlashItem = {
  // ラベルは getter で遅延評価する（言語を切り替えても追従させるため）。
  get title() { return t("slash.htmlPreview"); },
  get subtext() { return t("slash.htmlPreviewSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(AppWindow),
  onItemClick: (editor: any) => {
    const currentBlock = editor.getTextCursorPosition().block;
    // 空のまま表示から始めず、入力欄を開いた状態で出す。
    // 挿入の中で最初の描画が走るので、id を先に決めて印を付けてから入れる
    const id = newBlockId();
    markOpenOnInsert(id);
    editor.insertBlocks([{ id, type: "htmlPreview", props: { source: "" } }], currentBlock, "after");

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
  aliases: ["html", "preview", "iframe", "web", "画面", "がめん", "ウェブ", "エイチティーエムエル"],
};
