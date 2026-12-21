// スキルの編集ダイアログが返す「使う場面」の決め方（純関数）
//
// 題だけ直した昔のスキル（purposes が無い）が、保存で黙って範囲を広げないよう、
// 「利用者がチェックを変えた」か「元のスキルに purposes があった」ときだけ purposes を返す。

import { effectiveSkillPurposes, SKILL_PURPOSES, type SkillPurpose } from "./skill-purpose";

/** 新規作成の初期値（チャットとナレッジ。昔の「自動適用オン」と同じ範囲） */
export const DEFAULT_NEW_SKILL_PURPOSES: readonly SkillPurpose[] = ["chat", "knowledge"];

/** ダイアログの初期チェック。編集なら元のスキルの有効な用途、新規ならチャットとナレッジ */
export function initialFormPurposes(
  initial: { availableForIngest: boolean; purposes?: readonly SkillPurpose[] } | undefined,
): SkillPurpose[] {
  if (!initial) return [...DEFAULT_NEW_SKILL_PURPOSES];
  return effectiveSkillPurposes(initial);
}

/**
 * 送信する値を決める。purposes を返すときは availableForIngest を旧い版向けに合わせる。
 * 返さないときは元の値のまま（新規作成は true）。
 */
export function resolveSubmittedPurposes(
  initial: { availableForIngest: boolean; purposes?: readonly SkillPurpose[] } | undefined,
  selected: readonly SkillPurpose[],
): { purposes?: SkillPurpose[] } {
  const normalized = SKILL_PURPOSES.filter((p) => selected.includes(p));
  const original = initialFormPurposes(initial);
  const changed = normalized.length !== original.length || normalized.some((p, i) => p !== original[i]);
  // 新規作成は必ず明示する（選んだ場面のとおりに効かせる。昔の読み方に落とさない）
  if (!initial || changed || initial.purposes) return { purposes: normalized };
  return {};
}
