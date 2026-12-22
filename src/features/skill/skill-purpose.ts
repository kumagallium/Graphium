// スキルの「用途」（どの AI 処理に効かせるか）
//
// 画面（スキルの編集）・サーバー（各処理のシステムプロンプト）・MCP の 3 か所で共用する。
// ここは型と純粋関数だけを置く（React・保存・fetch に依存しない）。
//
// 考え方:
//   - 内部プロンプトは 3 層に分かれる。①出力の契約（JSON の形・ラベルの種類・引用構文・安全）
//     ②既定のルール ③分野の例・用語。スキルで足せるのは ②③ だけで、① はコードが守る。
//   - スキルは内部プロンプトの「後ろに足す」。置き換えない。スキルが 1 件も無いとき、
//     プロンプトは 1 文字も変わらない（buildAppliedSkillSection は空文字を返す）。
//   - 判定系（重複・出典照合・点検・振り分け）には渡さない。測って決めた既定なので。

/** スキルを効かせられる処理 */
export type SkillPurpose =
  /** AI チャット */
  | "chat"
  /** ナレッジ（トピック・問答・知見の生成と改訂） */
  | "knowledge"
  /** 手順の抽出（URL・PDF・Word から手順ノート、回答から実験計画） */
  | "procedure"
  /** 録音の要約 */
  | "summary"
  /** 手書きの読み取り */
  | "handwriting";

/** 画面に並べる順 */
export const SKILL_PURPOSES: readonly SkillPurpose[] = ["chat", "knowledge", "procedure", "summary", "handwriting"];

/**
 * 用途の欄ができる前のスキル（purposes が無い）が効いていた処理。
 * 「自動適用」がオンなら、チャットとナレッジに効いていた。
 */
export const LEGACY_SKILL_PURPOSES: readonly SkillPurpose[] = ["chat", "knowledge"];

export function isSkillPurpose(value: unknown): value is SkillPurpose {
  return typeof value === "string" && (SKILL_PURPOSES as readonly string[]).includes(value);
}

/** 保存値から用途の一覧を読む。知らない値は捨て、重複は除く。欄が無ければ undefined */
export function readSkillPurposes(raw: unknown): SkillPurpose[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<SkillPurpose>();
  for (const value of raw) if (isSkillPurpose(value)) seen.add(value);
  return SKILL_PURPOSES.filter((p) => seen.has(p));
}

type PurposeSource = { availableForIngest: boolean; purposes?: readonly SkillPurpose[] };

/**
 * そのスキルが効く用途の一覧（画面の初期値にも使う）。
 * purposes があればそれが正。無ければ昔の動き（オンならチャットとナレッジ）。
 */
export function effectiveSkillPurposes(meta: PurposeSource): SkillPurpose[] {
  if (meta.purposes) return SKILL_PURPOSES.filter((p) => meta.purposes!.includes(p));
  return meta.availableForIngest ? [...LEGACY_SKILL_PURPOSES] : [];
}

/**
 * そのスキルを purpose の処理に渡すか。
 *
 * explicitOnly: purposes を明示したスキルだけを対象にする。用途の欄ができてから
 * スキルを渡すようになった処理（トピックの生成、資料からの知見など）で使う。
 * 昔のスキル（同梱の文体スキルを含む）が、そこへ黙って効き始めないようにするため。
 */
export function skillAppliesTo(
  meta: PurposeSource,
  purpose: SkillPurpose,
  options?: { explicitOnly?: boolean },
): boolean {
  if (meta.purposes) return meta.purposes.includes(purpose);
  if (options?.explicitOnly) return false;
  return meta.availableForIngest && LEGACY_SKILL_PURPOSES.includes(purpose);
}

/**
 * 旧い版のアプリが読む `availableForIngest` の値を、用途から決める。
 * 旧い版はこの欄だけを見て「チャットとナレッジに効かせる」ので、
 * 手順の抽出だけを選んだスキルが旧い版でチャットに効かないよう、false にする。
 */
export function legacyAvailableForIngest(purposes: readonly SkillPurpose[]): boolean {
  return purposes.some((p) => LEGACY_SKILL_PURPOSES.includes(p));
}

/** 処理に渡すスキル（題と本文） */
export type AppliedSkill = { title: string; prompt: string };

/** 1 回の処理に渡せるスキルの数の上限（受け口の保険。本文の長さは切らない） */
export const MAX_APPLIED_SKILLS = 20;

/**
 * リクエストで受けたスキルを確かめる。形が合わない要素・本文が空の要素は捨てる。
 * 本文は切り詰めない（利用者の指示を黙って削らない）。
 */
export function sanitizeAppliedSkills(raw: unknown): AppliedSkill[] {
  if (!Array.isArray(raw)) return [];
  const result: AppliedSkill[] = [];
  for (const item of raw) {
    if (result.length >= MAX_APPLIED_SKILLS) break;
    if (!item || typeof item !== "object") continue;
    const { title, prompt } = item as { title?: unknown; prompt?: unknown };
    if (typeof prompt !== "string" || !prompt.trim()) continue;
    result.push({ title: typeof title === "string" && title.trim() ? title.trim() : "Skill", prompt: prompt.trim() });
  }
  return result;
}

/** 用途ごとの「スキルで決めてよいこと」。モデルへの指示なので英語 */
const PURPOSE_SCOPE: Record<Exclude<SkillPurpose, "chat">, string> = {
  knowledge:
    "which facts and conditions must be kept, the terminology of the field, how fine-grained a statement should be, and the writing style",
  procedure:
    "how finely to split steps, which conditions and parameters must always be captured, how to name operations / materials / tools / attribute keys in the field, and field-specific examples",
  summary:
    "which points matter in this kind of meeting, the terminology of the field, and how the summary should be organised and worded",
  handwriting:
    "the terminology, symbols, abbreviations and units of the field, so that ambiguous handwriting is read as the term the writer most likely meant",
};

/**
 * 利用者のスキルをシステムプロンプトの末尾に足す節。スキルが無ければ空文字
 * （＝スキルを使わない人のプロンプトは 1 文字も変わらない）。
 *
 * チャットは従来の節（skill-service.ts の buildSkillPromptSection）を使い続けるので、
 * ここでは扱わない。
 */
export function buildAppliedSkillSection(
  skills: readonly AppliedSkill[],
  purpose: Exclude<SkillPurpose, "chat">,
): string {
  if (skills.length === 0) return "";
  const body = skills.map((s) => `### ${s.title}\n\n${s.prompt}`).join("\n\n");
  return `

## User skills (the user's own conventions for this task)

The user wrote the following skills to adapt this task to their field. Follow them for: ${PURPOSE_SCOPE[purpose]}.

Limits — these always win over a skill:

- The output format defined above (the JSON shape, field names, allowed role / label values, citation syntax, required fields) never changes. If a skill asks for a different format, ignore that part of the skill and keep the format above.
- A skill never licenses inventing content that is not in the source.
- A skill written for one field applies only when the source belongs to that field. If the source is clearly outside what a skill describes, ignore that skill for this source.

${body}`;
}
