import { CalcBlock } from "./view";
import { CALC_SCOPE_NOTE } from "./chain";
import { CALC_UNITS_HEADER } from "./header-unit";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { Calculator } from "lucide-react";
import { markOpenOnInsert, newBlockId } from "../open-editor-on-insert";
import { slashIcon } from "../../base/slash-menu-icon";

// ブロック登録エントリー
export const calcBlock: CustomBlockEntry = {
  type: "calc",
  spec: CalcBlock,
};

// スラッシュメニュー用アイテム（カーソル位置に空の計算ブロックを挿入）
export const calcSlashItem = {
  // ラベルは getter で遅延評価する。トップレベルで t() を呼ぶと最初の読み込み時の
  // 言語で固定され、言語を切り替えても古いラベルが残る（項目は作り直されないため）。
  get title() { return t("slash.calc"); },
  get subtext() { return t("slash.calcSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(Calculator),
  onItemClick: (editor: any) => {
    const currentBlock = editor.getTextCursorPosition().block;
    const id = newBlockId();
    markOpenOnInsert(id);
    editor.insertBlocks(
      [{ id, type: "calc", props: { source: "", results: "", scope: CALC_SCOPE_NOTE, units: CALC_UNITS_HEADER } }],
      currentBlock,
      "after",
    );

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
  aliases: [
    "calc",
    "calculator",
    "calculation",
    "numi",
    "計算",
    "計算式",
    "けいさん",
    "電卓",
    "秤量",
    "ひょうりょう",
  ],
};
