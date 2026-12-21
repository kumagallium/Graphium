// スラッシュメニューの「手書き」と、書く画面を開く口
//
// 書く画面（InkPad）はアプリ側（note-app / SidePeek）が持つ画面で、スラッシュ項目からは
// 直接開けない。素材ピッカーと同じく、エディタ単位で登録したコールバックを引く
// （押されたエディタのノートに入れるため。モジュール変数 1 つにすると、SidePeek で押した
// 結果がメイン側のノートに入る）。

import { PenLine } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import type { SlashMenuItem } from "../../base/slash-menu-types";
import { t } from "../../i18n";

/** 書く画面を開く。anchorBlockId は、押したときにカーソルがあったブロック（その下に入れる） */
export type InkPadOpener = (anchorBlockId: string | null) => void;

const openers = new WeakMap<object, InkPadOpener>();

export function setInkPadCallback(editor: object | null | undefined, fn: InkPadOpener | null): void {
  if (!editor) return;
  if (fn) openers.set(editor, fn);
  else openers.delete(editor);
}

export const inkSlashItem: SlashMenuItem = {
  // ラベルは getter で遅延評価する（言語を切り替えても追従させるため）
  get title() { return t("slash.ink"); },
  get subtext() { return t("slash.inkSub"); },
  get group() { return t("asset.slashGroup"); },
  icon: slashIcon(PenLine),
  aliases: ["handwriting", "ink", "draw", "sketch", "pen", "pencil", "手書き", "てがき", "スケッチ", "ペン", "書く", "かく"],
  onItemClick: (editor: any) => {
    const block = editor.getTextCursorPosition?.()?.block;
    openers.get(editor)?.(typeof block?.id === "string" ? block.id : null);
  },
};
