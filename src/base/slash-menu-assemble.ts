// 「/」メニューの項目の組み立て（エディタ本体とテストが同じものを通る）
//
// 結合と並べ替えそのものは slash-menu-merge の純関数。ここは BlockNote の既定の項目を
// 取り出して、追加の項目と 1 本にするところまでを受け持つ。

import { getDefaultReactSlashMenuItems, getPageBreakReactSlashMenuItems } from "@blocknote/react";
import type { Dictionary } from "@blocknote/core";
import { mergeSlashMenuItems, type SlashMenuFront } from "./slash-menu-merge";
import type { SlashMenuItem } from "./slash-menu-types";

/** BlockNote の既定の項目。excludeKeys は差し替える項目の辞書キー（"image" 等） */
export function getDefaultSlashItems(editor: any, excludeKeys?: readonly string[]) {
  // 改ページは既定の項目に含まれない（スキーマに足したときだけ使える別の関数）
  const items = [...getDefaultReactSlashMenuItems(editor), ...getPageBreakReactSlashMenuItems(editor)];
  if (!excludeKeys?.length) return items;
  // 既定アイテムは辞書キーを持つ。タイトルは言語で変わるのでキーで除外する
  return items.filter((item: any) => !excludeKeys.includes(item.key));
}

/** 既定の項目と追加の項目を、エディタの言語の並びで 1 本にする */
export function assembleSlashItems(
  editor: any,
  defaults: ReturnType<typeof getDefaultSlashItems>,
  extras: readonly SlashMenuItem[],
  groupOrder?: (dict: Dictionary["slash_menu"]) => string[],
  front?: (dict: Dictionary["slash_menu"]) => SlashMenuFront,
): ReturnType<typeof getDefaultSlashItems> {
  const dict: Dictionary["slash_menu"] = editor.dictionary.slash_menu;
  return mergeSlashMenuItems<{ title: string; group?: string }>(
    defaults,
    extras,
    groupOrder?.(dict) ?? [],
    front?.(dict),
  ) as unknown as ReturnType<typeof getDefaultSlashItems>;
}
