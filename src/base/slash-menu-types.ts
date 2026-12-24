import type { ReactNode } from "react";

export type SlashMenuItem = {
  /** 並べ替えで項目を指すための名前（BlockNote 既定の項目が持つ辞書キーと同じ使い方） */
  key?: string;
  title: string;
  subtext?: string;
  group: string;
  aliases?: string[];
  /**
   * 項目の左に出すアイコン（base/slash-menu-icon の slashIcon で作る）。
   * BlockNote 既定の項目は全てアイコンを持つので、独自項目にも必ず付けて見た目を揃える
   * （無いと題名が左端に寄り、グループ見出しと見分けが付かない）
   */
  icon?: ReactNode;
  onItemClick: (editor: any) => void;
  /** カーソルの場所によって出し分ける項目だけが持つ。false なら一覧に出さない */
  isAvailable?: (editor: any) => boolean;
  /**
   * 打った言葉で中身を変える項目が、その言葉に合わせた自分を返す（項目の数は増やさない）。
   * query は小文字にした「/」の後ろの文字
   */
  forQuery?: (query: string) => SlashMenuItem;
};
