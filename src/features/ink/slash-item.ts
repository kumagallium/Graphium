// スラッシュメニューの「手書き」。カーソルの場所に、手書きの欄を入れる

import { PenLine } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import type { SlashMenuItem } from "../../base/slash-menu-types";
import { t } from "../../i18n";
import { insertInkBlock } from "./insert-ink-image";

export const inkSlashItem: SlashMenuItem = {
  // ラベルは getter で遅延評価する（言語を切り替えても追従させるため）
  get title() { return t("slash.ink"); },
  get subtext() { return t("slash.inkSub"); },
  get group() { return t("asset.slashGroup"); },
  icon: slashIcon(PenLine),
  aliases: ["handwriting", "ink", "draw", "sketch", "pen", "pencil", "手書き", "てがき", "スケッチ", "ペン", "書く", "かく"],
  onItemClick: (editor: any) => {
    insertInkBlock(editor, "cursor");
    // 出ているキーボードを引っ込める（書き始めに画面の大きさが変わらないように）
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (typeof HTMLElement !== "undefined" && active instanceof HTMLElement) active.blur();
  },
};
