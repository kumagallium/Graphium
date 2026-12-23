// 段階の表があるときの欄の並びと、値の折り方

import type { Stages } from "./step-fields";

/** 文字の幅の目安（全角は 2） */
function textWidth(value: string): number {
  return [...value].reduce((n, c) => n + (c.charCodeAt(0) > 0xff ? 2 : 1), 0);
}

/**
 * 段階の表のセルの折り方。短い値（「600 ℃」「12 時間」など）は折らない。空白の無い長い語
 * （型番や URL）があるときだけ、語の途中でも折れるようにする（列からはみ出さないため）
 */
export function stageCellClass(value: string): string | undefined {
  if (textWidth(value) <= 7) return "gph-step-nowrap";
  return /[\x21-\x7e\u00b0\u2103]{13,}/.test(value) ? "gph-step-breakable" : undefined;
}

/** 欄の並びの class。段階の表があるときは条件の欄を広く取る */
export function columnsClass(stages: Stages | null): string {
  if (!stages) return "gph-step-columns";
  // 3 項目以上か長い値があるときは、2 列の幅でも条件を横いっぱいの行にする
  const wide = stages.headers.length >= 3 || stages.rows.some((row) => row.some((v) => textWidth(v) > 10));
  return `gph-step-columns gph-step-columns--stages${wide ? " gph-step-columns--wide" : ""}`;
}
