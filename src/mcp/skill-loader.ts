// vault の skills/ からスキルを読み、用途（SkillPurpose）ごとに選ぶ共通の読み出し。
// claim-tools（知見の抽出）・procedure-tools（手順の抽出）・topic-tools（トピックの執筆）で共用する。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { GraphiumDocument } from "../lib/document-types";
import type { GenerationLanguage } from "../lib/language";
import type { AppliedSkill, SkillPurpose } from "../features/skill/skill-purpose";
import { buildAppliedSkillSection } from "../features/skill/skill-purpose";
import { pickSkillsFor, summarizeSkillPurposes, type SkillMetaSummary } from "../features/skill/skill-service";
import { isNoteTrashed, parseNoteJson } from "./vault";

/** skills/ のスキル（メタと本体）を読む。ファイル名の順に並べて、スキルの並びを実行ごとに揃える */
export function readSkillsFromVault(root: string): { metas: Map<string, SkillMetaSummary>; docs: Map<string, GraphiumDocument> } {
  const metas = new Map<string, SkillMetaSummary>();
  const docs = new Map<string, GraphiumDocument>();
  const dir = join(root, "skills");
  if (!existsSync(dir)) return { metas, docs };
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const id = file.slice(0, -".json".length);
    // ゴミ箱に入れたスキルは、課題の指示に混ぜない
    if (isNoteTrashed(id, root)) continue;
    try {
      const doc = parseNoteJson(readFileSync(join(dir, file), "utf8"));
      if (doc.source !== "skill") continue;
      // 形の壊れたスキル（pages が無い）は飛ばす。本文を取り出す所で例外になり、道具ごと落ちるため
      if (!Array.isArray(doc.pages)) continue;
      metas.set(id, {
        title: doc.title,
        description: doc.skillMeta?.description ?? "",
        availableForIngest: doc.skillMeta?.availableForIngest ?? true,
        purposes: summarizeSkillPurposes(doc.skillMeta),
        systemSkillId: doc.skillMeta?.systemSkillId,
        language: doc.skillMeta?.language,
      });
      docs.set(id, doc);
    } catch {
      // 読めない Skill は飛ばす（アプリも読めないものは一覧に載せない）
    }
  }
  return { metas, docs };
}

/** 用途に効かせるスキルを vault から選ぶ（アプリと同じ pickSkillsFor） */
export function loadSkillsFor(
  root: string,
  language: GenerationLanguage,
  purpose: SkillPurpose,
  options?: { explicitOnly?: boolean },
): AppliedSkill[] {
  const { metas, docs } = readSkillsFromVault(root);
  return pickSkillsFor(metas, (id) => docs.get(id), language, purpose, options);
}

/** システムプロンプトの末尾に足す、用途ごとのスキルの節（スキルが無ければ空文字） */
export function loadSkillSectionFor(
  root: string,
  language: GenerationLanguage,
  purpose: Exclude<SkillPurpose, "chat">,
  options?: { explicitOnly?: boolean },
): string {
  return buildAppliedSkillSection(loadSkillsFor(root, language, purpose, options), purpose);
}
