// 一覧の「例から作る」で、作成ダイアログに入れる初期値
//
// 保存は利用者がダイアログで決める（ここではノートを作らない）。本文は利用者が自分の分野に
// 合わせて書き換える目安。文言は表示中の言語のものを使う。適用言語は指定しない（全言語）。

import type { SkillFormValues } from "./SkillDialog";
import { legacyAvailableForIngest, type SkillPurpose } from "./skill-purpose";

export const SKILL_EXAMPLE_IDS = ["units", "terms", "concise"] as const;
export type SkillExampleId = (typeof SKILL_EXAMPLE_IDS)[number];

const EXAMPLE_PURPOSES: Record<SkillExampleId, SkillPurpose[]> = {
  units: ["chat", "knowledge", "procedure"],
  terms: ["chat", "knowledge", "summary"],
  concise: ["chat"],
};

export function skillExampleValues(id: SkillExampleId, t: (key: string) => string): SkillFormValues {
  const purposes = EXAMPLE_PURPOSES[id];
  return {
    title: t(`skill.example.${id}.title`),
    description: t(`skill.example.${id}.description`),
    availableForIngest: legacyAvailableForIngest(purposes),
    purposes: [...purposes],
    prompt: t(`skill.example.${id}.prompt`),
  };
}
