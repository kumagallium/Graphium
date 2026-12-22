// 利用者のスキルを、システムプロンプトの末尾に足す（サーバーの各ルート共通）。
// スキルが無い（欠けている・形が合わない）ときは、プロンプトを 1 文字も変えない。
import {
  buildAppliedSkillSection,
  sanitizeAppliedSkills,
  type AppliedSkill,
  type SkillPurpose,
} from "../../features/skill/skill-purpose.js";

type NonChatPurpose = Exclude<SkillPurpose, "chat">;

/** リクエスト body の skills を確かめて、purpose 用の節をシステムプロンプトの末尾に足す */
export function appendSkillSection(systemPrompt: string, rawSkills: unknown, purpose: NonChatPurpose): string {
  return systemPrompt + buildAppliedSkillSection(sanitizeAppliedSkills(rawSkills), purpose);
}

/** 確かめ済みのスキルを足す版（MCP など、body を経由しない呼び出し用） */
export function appendAppliedSkills(systemPrompt: string, skills: readonly AppliedSkill[], purpose: NonChatPurpose): string {
  return systemPrompt + buildAppliedSkillSection(skills, purpose);
}
