// 壊れた JSON の直しは、長すぎると重くなるので、上限を超えたら直さずに失敗にする。正しい JSON は呼ぶ側の JSON.parse が先に読む。

import { jsonrepair as repair } from "jsonrepair";

/** 直しを試みる長さの上限。この長さなら最悪の形でも数秒で終わる */
export const MAX_REPAIR_CHARS = 200_000;

export function jsonrepair(text: string): string {
  if (text.length > MAX_REPAIR_CHARS) throw new Error(`JSON が長すぎて直せません（${text.length} 字）`);
  return repair(text);
}
