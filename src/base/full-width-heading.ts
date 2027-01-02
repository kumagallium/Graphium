// 全角の「＃」でも見出しにする
//
// BlockNote の「# ＋空白」で見出しになる規則は、半角の # だけを見る（空白は全角でもよい）。
// 日本語入力のまま打つと「＃」になり、何も起きない。入力を切り替えなくても見出しを書けるようにする。

import { createExtension } from "@blocknote/core";

const LEVELS = [1, 2, 3] as const;

/** 全角の ＃ を 1 つ以上含む level 個の印＋空白（半角だけのときは BlockNote の規則に任せる） */
export function fullWidthHeadingPattern(level: number): RegExp {
  return new RegExp(`^(?=#*＃)([#＃]{${level}})\\s$`);
}

export const fullWidthHeadingExtension = createExtension({
  key: "full-width-heading",
  inputRules: LEVELS.map((level) => ({
    find: fullWidthHeadingPattern(level),
    replace: () => ({ type: "heading", props: { level } }),
  })),
});
