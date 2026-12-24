import { StepBlock, buildDefaultStepTitle, selectStepTitle } from "./view";
import {
  canRemoveEmptyLine,
  planInnerStep,
  planNextStep,
  requestPreviousStep,
  type StepInsertPlan,
} from "./insert-step";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { ListTree, Workflow } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";

// ブロック登録エントリー
// ⚠️ registry.ts の customBlockEntries に必ず登録すること（CUSTOM_BLOCK_TYPES は
// そこから導出される）。未登録だと sanitizeBlocks（note-app.tsx / side-peek.tsx）が
// 未知ブロックとして step を除去したまま自動保存し、ユーザーのデータが失われる。
// step は children を持つので、除去されると中の本文・表・画像も道連れになる。
export const stepBlock: CustomBlockEntry = {
  type: "step",
  spec: StepBlock,
};

function cursorBlockId(editor: any): string {
  return editor.getTextCursorPosition().block.id;
}

function insertStep(editor: any, plan: StepInsertPlan): void {
  const currentBlock = editor.getTextCursorPosition().block;
  // タイトルは「ステップ N」を実テキストで入れる（空だとグラフにノードが
  // 立たない）。空の子を 1 つ持たせて、すぐ中身を書き始められるようにする
  // 差し込むとその場で描かれるので、つなぐ相手は差し込む前に預ける（後だと受け取られない）
  const newId = crypto.randomUUID();
  if (plan.previousStepId) requestPreviousStep(newId, plan.previousStepId);
  const run = () => {
    editor.insertBlocks(
      [
        {
          id: newId,
          type: "step",
          content: [
            { type: "text", text: buildDefaultStepTitle(editor.document ?? []), styles: {} },
          ],
          children: [{ type: "paragraph" }],
        },
      ],
      plan.referenceId,
      "after",
    );

    // 現在のブロックが空（スラッシュだけ）なら削除して置き換える
    const content = currentBlock.content;
    const isEmpty =
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] ||
        (content[0].type === "text" &&
          content[0].text.replace("/", "").trim() === ""));
    if (isEmpty && canRemoveEmptyLine(editor.document ?? [], currentBlock.id)) {
      editor.removeBlocks([currentBlock]);
    }
  };
  // 取り消し（⌘Z）1 回で、足す前に戻るようにまとめる
  if (typeof editor.transact === "function") editor.transact(run);
  else run();

  // 挿入した step のタイトルを全選択で渡す（打てばそのまま置き換わる）
  selectStepTitle(editor, newId);
}

// スラッシュメニュー用アイテム（次のステップを足す）
export const stepSlashItem = {
  // ラベルは getter で遅延評価する。トップレベルで t() を呼ぶと最初の読み込み時の
  // 言語で固定され、言語を切り替えても古いラベルが残る（項目は作り直されないため）。
  get title() { return t("slash.step"); },
  get subtext() { return t("slash.stepSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(Workflow),
  // 中のステップと取り違えないよう、ステップの中でも同じ階層に足して前のステップとつなぐ
  onItemClick: (editor: any) => insertStep(editor, planNextStep(editor.document ?? [], cursorBlockId(editor))),
  aliases: ["step", "procedure", "ステップ", "手順", "工程", "てじゅん"],
};

// ステップの中にさらにステップを入れる（大きな作業の内訳）。ステップの中にいるときだけ出す
export const innerStepSlashItem = {
  get title() { return t("slash.innerStep"); },
  get subtext() { return t("slash.innerStepSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(ListTree),
  isAvailable: (editor: any) => planInnerStep(editor.document ?? [], cursorBlockId(editor)) !== null,
  onItemClick: (editor: any) => {
    const plan = planInnerStep(editor.document ?? [], cursorBlockId(editor));
    if (plan) insertStep(editor, plan);
  },
  aliases: ["substep", "inner step", "中のステップ", "サブステップ", "内訳"],
};
