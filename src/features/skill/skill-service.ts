// Skill サービス（プロンプトテンプレートの管理）

import type { GraphiumDocument, SkillMeta } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { inlineContentToText } from "../markdown-export/inline-text";
import type { SystemSkillDefinition } from "./system-skills";
import { getSystemSkillById, KNOWLEDGE_SCHEMA_PROMPTS } from "./system-skills";
import type { GenerationLanguage } from "../../lib/language";
import { legacyAvailableForIngest, readSkillPurposes, skillAppliesTo, type AppliedSkill, type SkillPurpose } from "./skill-purpose";

export const KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID = "knowledge-schema";

export type SystemSkillFileCandidate = {
  id: string;
  modifiedAt: string;
};

export type SystemSkillNormalization = {
  sourceId: string;
  targetId: string;
  deleteIds: string[];
};

/**
 * 固定 ID の Knowledge Schema が一覧にはあるのに、この refresh では読めなかったか。
 * 一時的な読込失敗を未作成と誤認して、既存本文を既定値で上書きしないために使う。
 */
export function isKnowledgeSchemaListedButNotLoaded(
  listedFileIds: readonly string[],
  loadedFileIds: ReadonlySet<string>,
): boolean {
  return listedFileIds.includes(KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID)
    && !loadedFileIds.has(KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID);
}

/**
 * systemSkillId が重複したときの保存元・survivor・削除対象を決める。
 * Knowledge Schema だけは最新内容を固定 storage ID へ集約し、それ以外は
 * 従来どおり最新ファイル自身を survivor にする。
 */
export function decideSystemSkillNormalization(
  systemSkillId: string,
  files: readonly SystemSkillFileCandidate[],
): SystemSkillNormalization | undefined {
  if (files.length === 0) return undefined;
  const newest = [...files].sort(
    (a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime(),
  )[0];
  const targetId = systemSkillId === KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID
    ? KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID
    : newest.id;
  return {
    sourceId: newest.id,
    targetId,
    deleteIds: files.filter((file) => file.id !== targetId).map((file) => file.id),
  };
}

/**
 * skillMetas Map のエントリ型。
 * use-file-manager の state / SkillListView / pickActiveSkills で共用する。
 */
export type SkillMetaSummary = {
  title: string;
  description: string;
  availableForIngest: boolean;
  /** 効かせる処理。無ければ昔の動き（オンならチャットとナレッジ）。skill-purpose.ts */
  purposes?: SkillPurpose[];
  systemSkillId?: string;
  language?: GenerationLanguage;
  /** システムスキルの同梱デフォルトがユーザー側より新しい（編集済みのため自動更新できない） */
  hasNewerDefault?: boolean;
};

export type SkillMetadataUpdate = {
  title: string;
  description: string;
  availableForIngest: boolean;
  /** 効かせる処理。渡したときだけ保存する（undefined なら欄は触らない） */
  purposes?: SkillPurpose[];
  language?: GenerationLanguage;
};

/** メタ情報更新時も Knowledge Schema の初期言語を固定する。 */
export function applySkillMetadataUpdate(
  base: GraphiumDocument,
  values: SkillMetadataUpdate,
): GraphiumDocument {
  const language = base.skillMeta?.systemSkillId === KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID
    ? base.skillMeta.language
    : values.language;
  return {
    ...base,
    title: values.title,
    skillMeta: {
      ...(base.skillMeta ?? { createdAt: new Date().toISOString() }),
      description: values.description,
      // 用途を保存するときは、旧い版が読む availableForIngest も用途から決める
      availableForIngest: values.purposes ? legacyAvailableForIngest(values.purposes) : values.availableForIngest,
      ...(values.purposes ? { purposes: values.purposes } : {}),
      language,
    },
  };
}

/**
 * 新しい Skill ドキュメントを構築する
 */
export function buildSkillDocument(
  title: string,
  description: string,
  promptContent: string,
  availableForIngest: boolean = true,
  options?: {
    systemSkillId?: string;
    language?: GenerationLanguage;
    systemSkillVersion?: number;
    defaultPromptHash?: string;
    /** 効かせる処理。渡すと availableForIngest も用途から決める */
    purposes?: SkillPurpose[];
  },
): GraphiumDocument {
  const now = new Date().toISOString();

  const skillMeta: SkillMeta = {
    description,
    availableForIngest: options?.purposes ? legacyAvailableForIngest(options.purposes) : availableForIngest,
    ...(options?.purposes ? { purposes: options.purposes } : {}),
    createdAt: now,
    ...(options?.systemSkillId ? { systemSkillId: options.systemSkillId } : {}),
    ...(options?.language ? { language: options.language } : {}),
    ...(options?.systemSkillVersion != null ? { systemSkillVersion: options.systemSkillVersion } : {}),
    ...(options?.defaultPromptHash ? { defaultPromptHash: options.defaultPromptHash } : {}),
  };

  // プロンプトテンプレートの内容を BlockNote ブロックに変換
  const blocks: any[] = [];

  // 説明ブロック（H2）
  blocks.push({
    id: crypto.randomUUID(),
    type: "heading",
    props: { textColor: "default", backgroundColor: "default", textAlignment: "left", level: 2 },
    content: [{ type: "text", text: "Prompt Template", styles: {} }],
    children: [],
  });

  // プロンプト本文をマークダウンとしてパースしてブロックへ変換
  for (const block of parseMarkdownToBlocks(promptContent)) {
    blocks.push(block);
  }

  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    pages: [{
      id: "main",
      title,
      blocks,
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
    }],
    source: "skill",
    skillMeta,
    createdAt: now,
    modifiedAt: now,
  });
}

/**
 * Skill ドキュメントからプレーンテキストのプロンプトを抽出する
 *
 * BlockNote のブロック構造をマークダウンとして再シリアライズする。
 * "Prompt Template" 見出しブロック（buildSkillDocument が冒頭に挿入する区切り）は
 * 含めず、それ以降の本文ブロックだけを返す。区切りが消されていれば全文を返す。
 * 子ブロックは字下げして出す。
 */
export function extractSkillPrompt(doc: GraphiumDocument): string {
  const page = doc.pages[0];
  if (!page) return "";

  // マルチカラム（columnList / column）はレイアウト用ラッパーなので透過して
  // 文書順の flat 列として走査する（カラム化した Skill 文書の本文が
  // プロンプトから落ちないように）
  const flattenColumns = (blocks: any[]): any[] =>
    (blocks ?? []).flatMap((block: any) =>
      block?.type === "columnList" || block?.type === "column"
        ? flattenColumns(block.children)
        : [block],
    );

  const lines: string[] = [];
  const emit = (block: any, depth: number) => {
    const md = block?.type === "table" ? tableToMarkdown(block) : blockToMarkdown(block);
    if (md !== null) {
      // 字下げは子だけ。平らな本文の出力は変えない（inlineContentToMarkdown の注を参照）
      const indent = "  ".repeat(depth);
      lines.push(depth === 0 ? md : md.split("\n").map((l) => (l ? indent + l : l)).join("\n"));
    }
    for (const child of flattenColumns(block?.children)) emit(child, depth + 1);
  };

  const blocks = flattenColumns(page.blocks);
  // 区切りは最初の見出し。ただし "Prompt Template" の見出しが無く、本文の先頭も見出しでなければ
  // 区切りは消されているとみなす（読み飛ばすと、指示の前半や全部が黙って AI に渡らない）
  const first = blocks.find((b: any) => b?.type !== "paragraph" || blockToMarkdown(b)?.trim());
  const hasDivider =
    first?.type === "heading" ||
    blocks.some(
      (b: any) => b?.type === "heading" && inlineContentToMarkdown(b.content).trim() === "Prompt Template",
    );
  let afterDivider = !hasDivider;

  for (const block of blocks) {
    // 区切りの見出しは読み飛ばす（子は本文）
    if (!afterDivider && block.type === "heading") {
      afterDivider = true;
      for (const child of flattenColumns(block.children)) emit(child, 0);
      continue;
    }
    if (afterDivider) emit(block, 0);
  }

  return lines.join("\n");
}

/** 本文の表を Markdown の表にする（1 行目が見出し）。中身の無い表は null */
function tableToMarkdown(block: any): string | null {
  const rows: string[][] = (block.content?.rows ?? []).map((row: any) =>
    (row?.cells ?? []).map((cell: any) =>
      inlineContentToMarkdown(Array.isArray(cell) ? cell : cell?.content)
        // 区切りの | だけを逃がす。直前の \ も重ねないと、\| が列の区切りに戻る（ほかの \ は数式などなので触らない）
        .replace(/(\\*)(\|?)/g, (_all: string, back: string, bar: string) => (bar ? `${back}${back}\\|` : back))
        .replace(/\r?\n/g, "<br>"),
    ),
  );
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width === 0) return null;
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  return [line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
}

/**
 * Ingest 用のスキルプロンプトセクションを構築する
 * 選択された Skill のプロンプ���テンプレートを結合して system prompt に注入するテキストを返す
 */
export function buildSkillPromptSection(
  skills: { title: string; prompt: string }[],
): string {
  if (skills.length === 0) return "";

  let section = "\n\n## Applied Skills\n\n";
  section += "The following skills should guide your analysis and output:\n\n";

  for (const skill of skills) {
    section += `### ${skill.title}\n\n${skill.prompt}\n\n`;
  }

  return section;
}

/**
 * Skill 一覧から、現在の生成言語に適用すべき Skill だけ抜き出して
 * `{ title, prompt }` 形式に変換する。`language` 未指定の Skill は全言語に適用する。
 *
 * docCacheRef を読み出すための関数を渡す形にすることで、UI 層と疎結合にする。
 */
export function pickActiveSkills(
  skillMetas: Map<string, SkillMetaSummary>,
  getDoc: (skillId: string) => GraphiumDocument | undefined,
  generationLanguage: GenerationLanguage,
): { title: string; prompt: string }[] {
  const result: { title: string; prompt: string }[] = [];
  for (const [skillId, meta] of skillMetas.entries()) {
    if (!meta.availableForIngest) continue;
    if (meta.language && meta.language !== generationLanguage) continue;
    const doc = getDoc(skillId);
    if (!doc) continue;
    result.push({ title: meta.title, prompt: extractSkillPrompt(doc) });
  }
  return result;
}

/**
 * 用途（purpose）に効かせるスキルを、題と本文の形で取り出す。
 * 言語の絞り方は pickActiveSkills と同じ（language 未指定のスキルは全言語）。
 * Knowledge Schema は別の経路で渡すので、ここでは選ばない。
 *
 * explicitOnly: 用途を明示したスキルだけにする（skill-purpose.ts の skillAppliesTo を参照）。
 */
export function pickSkillsFor(
  skillMetas: Map<string, SkillMetaSummary>,
  getDoc: (skillId: string) => GraphiumDocument | undefined,
  generationLanguage: GenerationLanguage,
  purpose: SkillPurpose,
  options?: { explicitOnly?: boolean },
): AppliedSkill[] {
  const result: AppliedSkill[] = [];
  for (const [skillId, meta] of skillMetas.entries()) {
    if (meta.systemSkillId === KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID) continue;
    if (!skillAppliesTo(meta, purpose, options)) continue;
    if (meta.language && meta.language !== generationLanguage) continue;
    const doc = getDoc(skillId);
    if (!doc) continue;
    const prompt = extractSkillPrompt(doc);
    if (!prompt.trim()) continue;
    result.push({ title: meta.title, prompt });
  }
  return result;
}

/** 保存された skillMeta から、一覧用の用途を読む（欄が無ければ undefined のまま） */
export function summarizeSkillPurposes(meta: { purposes?: unknown } | undefined): SkillPurpose[] | undefined {
  return readSkillPurposes(meta?.purposes);
}

/** 保存済みの Knowledge Schema だけを抽出し、通常 Skill / Voice と混在させない。 */
export function extractKnowledgeSchemaPrompt(doc: GraphiumDocument): string {
  if (doc.source !== "skill" || doc.skillMeta?.systemSkillId !== KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID) {
    throw new Error("Knowledge Schema ではないスキル文書です");
  }
  const prompt = extractSkillPrompt(doc).trim();
  if (!prompt) throw new Error("Knowledge Schema の本文が空です");
  return prompt;
}

/**
 * Knowledge Schema を固定 ID から読む共通 loader。
 * 取得失敗や不正な文書を既定本文へ黙って差し替えない。呼び出し元は AI 実行を中止して
 * 既存のエラー表示経路へ渡す。
 */
export async function loadKnowledgeSchemaPrompt(
  load: (skillId: string) => Promise<GraphiumDocument>,
): Promise<string> {
  const definition = getSystemSkillById(KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID);
  if (!definition) throw new Error("Knowledge Schema の組み込み定義がありません");
  return extractKnowledgeSchemaPrompt(await load(definition.id));
}

/** Knowledge Schema を Voice / Skill とは別の system prompt section にする。 */
export function buildKnowledgeSchemaPromptSection(prompt: string): string {
  return `\n\n## Knowledge Schema\n\n${prompt}`;
}

/** Knowledge Schema の保存言語に対応する同梱デフォルト定義を返す。 */
export function resolveSystemSkillDefinition(
  def: SystemSkillDefinition,
  language?: GenerationLanguage,
): SystemSkillDefinition {
  if (def.id !== KNOWLEDGE_SCHEMA_SYSTEM_SKILL_ID) return def;
  // 同梱本文は ja / en のみ。それ以外の生成言語（ko）は英語版を使う（プロンプト本文が英語のため）
  const resolvedLanguage = (language ?? def.language) === "ja" ? "ja" : "en";
  return {
    ...def,
    language: resolvedLanguage,
    prompt: KNOWLEDGE_SCHEMA_PROMPTS[resolvedLanguage],
  };
}

export function resolveSystemSkillDefinitionForDocument(
  def: SystemSkillDefinition,
  doc: Pick<GraphiumDocument, "skillMeta"> | undefined,
): SystemSkillDefinition {
  return resolveSystemSkillDefinition(def, doc?.skillMeta?.language);
}

/** migrate_meta / auto_update 共通で、解決済み定義の版・hash・言語を固定する。 */
export function buildSyncedSystemSkillMeta(
  meta: SkillMeta,
  def: SystemSkillDefinition,
  defaultPromptHash: string,
): SkillMeta {
  return {
    ...meta,
    language: def.language,
    systemSkillVersion: def.version,
    defaultPromptHash,
  };
}

/**
 * システム同梱スキルから Skill ドキュメントを生成する。
 * 初回ブートストラップ時・リセット時・自動更新時に使用する。
 * skillMeta に版（systemSkillVersion）とデフォルトハッシュを埋め込む。
 */
export async function buildSystemSkillDocument(def: SystemSkillDefinition): Promise<GraphiumDocument> {
  return buildSkillDocument(
    def.title,
    def.description,
    def.prompt,
    def.availableForIngest,
    {
      systemSkillId: def.id,
      language: def.language,
      systemSkillVersion: def.version,
      defaultPromptHash: await computeSystemSkillDefaultHash(def),
    },
  );
}

// ----------------------------------------------------------------
// システムスキルのデフォルト版同期
// ----------------------------------------------------------------

/**
 * プロンプト文字列を比較用に正規化する。
 * 行頭行末の空白と空行を無視することで、markdown ↔ BlockNote の往復や
 * エディタで開いて無変更保存したときの構造ゆらぎ（末尾空 paragraph 等）を吸収する。
 */
export function normalizeSkillPrompt(prompt: string): string {
  return prompt
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/** 正規化したプロンプトの SHA-256 ハッシュ（hex） */
export async function hashSkillPrompt(prompt: string): Promise<string> {
  const data = new TextEncoder().encode(normalizeSkillPrompt(prompt));
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 同梱デフォルト prompt のハッシュを計算する。
 * ユーザー文書側は blocks → markdown（extractSkillPrompt）経由でしか prompt を
 * 取り出せないため、デフォルト側も同じ変換（blocks 化 → 抽出）を一往復させた
 * 正規形でハッシュする。これで両辺が常に同じパイプラインを通る。
 */
export async function computeSystemSkillDefaultHash(def: SystemSkillDefinition): Promise<string> {
  const roundtripped = buildSkillDocument(def.title, def.description, def.prompt, def.availableForIngest);
  return hashSkillPrompt(extractSkillPrompt(roundtripped));
}

/** 起動時の版同期でシステムスキルごとに下す判定 */
export type SkillSyncDecision =
  /** 版が最新。何もしない */
  | "up_to_date"
  /** 旧文書（版情報なし）。現行版の version / hash を skillMeta に書き込むだけ（内容は触らない） */
  | "migrate_meta"
  /** デフォルトが新しく、ユーザー未編集。プロンプトを新デフォルトへ自動更新する */
  | "auto_update"
  /** デフォルトが新しいが、ユーザー編集済み。上書きせずバッジで知らせる */
  | "notify_newer";

/**
 * システムスキルの版同期判定（純関数）。
 * @param currentPromptHash ユーザー文書の現在の prompt のハッシュ（hashSkillPrompt で計算）
 */
export function decideSkillSync(
  def: SystemSkillDefinition,
  meta: Pick<SkillMeta, "systemSkillVersion" | "defaultPromptHash"> | undefined,
  currentPromptHash: string,
): SkillSyncDecision {
  // 版管理導入前の文書: どのデフォルト版から派生したか不明なので、
  // 内容には触らず「現行版は提示済み」として版情報だけ記録する。
  // （編集済みでも初回リリースでバッジが出ない = サイレント移行）
  if (meta?.systemSkillVersion == null) return "migrate_meta";

  if (meta.systemSkillVersion >= def.version) return "up_to_date";

  // デフォルトが新しい。記録済みのデフォルトハッシュと現在の prompt が一致すれば
  // ユーザーは一度も編集していないので、安全に自動更新できる。
  if (meta.defaultPromptHash && meta.defaultPromptHash === currentPromptHash) {
    return "auto_update";
  }
  return "notify_newer";
}

// ----------------------------------------------------------------
// Markdown <-> BlockNote ブロックの相互変換
// ----------------------------------------------------------------

/**
 * インラインの太字 (`**text**`) とコード (`` `text` ``) をパースして
 * BlockNote の inline content 配列に変換する。
 */
function parseInlineMarkdown(line: string): { type: "text"; text: string; styles: Record<string, boolean> }[] {
  const out: { type: "text"; text: string; styles: Record<string, boolean> }[] = [];
  let i = 0;
  while (i < line.length) {
    // **bold**
    if (line[i] === "*" && line[i + 1] === "*") {
      const end = line.indexOf("**", i + 2);
      if (end > i + 2) {
        out.push({ type: "text", text: line.slice(i + 2, end), styles: { bold: true } });
        i = end + 2;
        continue;
      }
    }
    // `code`
    if (line[i] === "`") {
      const end = line.indexOf("`", i + 1);
      if (end > i + 1) {
        out.push({ type: "text", text: line.slice(i + 1, end), styles: { code: true } });
        i = end + 1;
        continue;
      }
    }
    // 通常テキスト（次のマークアップまで）
    let j = i;
    while (j < line.length) {
      if (line[j] === "*" && line[j + 1] === "*") break;
      if (line[j] === "`") break;
      j++;
    }
    if (j > i) {
      out.push({ type: "text", text: line.slice(i, j), styles: {} });
      i = j;
    } else {
      out.push({ type: "text", text: line[i] ?? "", styles: {} });
      i++;
    }
  }
  return out.length > 0 ? out : [{ type: "text", text: "", styles: {} }];
}

/**
 * マークダウン文字列を BlockNote ブロックの配列に変換する。
 * 対応: `## ` h2 / `### ` h3 / `- ` 箇条書き / `1. ` 番号付き箇条書き / `> ` 引用 / 空行 / 通常段落 / `**bold**` / `` `code` ``
 *
 * リンク（`[文字](URL)`）・数式（`$…$`）・`<sup>` / `<sub>` は読まず、文字のまま残す。
 * この変換を通るのは同梱の既定プロンプトだけで（ユーザーのスキルはエディタで直接ブロックになる）、
 * 抽出側（inlineContentToMarkdown）は平文を書き換えずに通すので、既定にこれらを書いても
 * 書いたとおりの文字列が AI に渡り、未編集判定の往復（computeSystemSkillDefaultHash）も崩れない。
 */
export function parseMarkdownToBlocks(text: string): any[] {
  const blocks: any[] = [];
  const baseProps = { textColor: "default", backgroundColor: "default", textAlignment: "left" };

  const lines = text.split("\n");
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");

    // 空行は段落区切りとして空 paragraph を入れる（BlockNote 上で改行に見える）
    if (line.trim() === "") {
      blocks.push({
        id: crypto.randomUUID(),
        type: "paragraph",
        props: baseProps,
        content: [],
        children: [],
      });
      continue;
    }

    // 見出し ## / ###
    const headingMatch = /^(#{2,3})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push({
        id: crypto.randomUUID(),
        type: "heading",
        props: { ...baseProps, level },
        content: parseInlineMarkdown(headingMatch[2]),
        children: [],
      });
      continue;
    }

    // 箇条書き
    const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      blocks.push({
        id: crypto.randomUUID(),
        type: "bulletListItem",
        props: baseProps,
        content: parseInlineMarkdown(bulletMatch[1]),
        children: [],
      });
      continue;
    }

    // 番号付き箇条書き
    const numberedMatch = /^\d+\.\s+(.*)$/.exec(line);
    if (numberedMatch) {
      blocks.push({
        id: crypto.randomUUID(),
        type: "numberedListItem",
        props: baseProps,
        content: parseInlineMarkdown(numberedMatch[1]),
        children: [],
      });
      continue;
    }

    // 引用
    const quoteMatch = /^>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      blocks.push({
        id: crypto.randomUUID(),
        type: "quote",
        props: baseProps,
        content: parseInlineMarkdown(quoteMatch[1]),
        children: [],
      });
      continue;
    }

    // 通常段落
    blocks.push({
      id: crypto.randomUUID(),
      type: "paragraph",
      props: baseProps,
      content: parseInlineMarkdown(line),
      children: [],
    });
  }

  return blocks;
}

/**
 * BlockNote のインラインコンテンツをマークダウン文字列に直す。
 * `bold` と `code` のスタイルを `**...**` / `` `...` `` に戻し、リンクは `[文字](URL)` にする。
 * インライン数式（`$…$`）と上付き・下付き（`<sup>` / `<sub>`）は AI に渡す本文の共通処理
 * （markdown-export/inline-text.ts）と同じ表記にする。
 *
 * 平文・太字・コードだけの本文の出力は変えないこと。システムスキルの未編集判定は、
 * 作成時にこの出力から計算して保存したハッシュ（skillMeta.defaultPromptHash）との比較なので、
 * 出力が 1 文字でも変わると、手を入れていない既存のスキルまで「編集済み」になり自動更新が止まる。
 */
function inlineContentToMarkdown(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c: any) => {
      if (c?.type === "link") return linkToMarkdown(c);
      const text = inlineContentToText([c], { scripts: true });
      if (!text) return "";
      const styles = c.styles ?? {};
      let result = text;
      if (styles.code) result = `\`${result}\``;
      if (styles.bold) result = `**${result}**`;
      return result;
    })
    .join("");
}

/**
 * リンクを `[文字](URL)` にする。スキルは書き手が AI に渡す指示そのもので、書き手が入れた
 * URL（参照先・引用の形式など）も指示の一部なので残す（ノート本文を素材として渡すときは
 * 文字だけにしている — inline-text.ts）。
 * 文字が URL そのもの（貼り付けた URL の自動リンク。href 側は %エンコード済みのこともある）なら、
 * 同じ URL を二度渡さないよう文字だけにする。href の無いリンクも文字だけ。
 * URL の丸括弧や空白はエスケープしない。読むのは AI だけで、Markdown として読み戻す処理は無い。
 */
function linkToMarkdown(link: any): string {
  const text = inlineContentToMarkdown(link.content);
  const href = typeof link.href === "string" ? link.href.trim() : "";
  if (!text || !href || text === href || text === decodeUriSafely(href)) return text;
  return `[${text}](${href})`;
}

function decodeUriSafely(uri: string): string {
  try {
    return decodeURI(uri);
  } catch {
    return uri;
  }
}

/**
 * BlockNote のブロックをマークダウン 1 行に直す。
 * 空 paragraph は空行として扱う（`""` を返す）。
 * 未対応のブロック種別は null を返してスキップする。
 */
export function blockToMarkdown(block: any): string | null {
  if (!block) return null;
  const text = inlineContentToMarkdown(block.content);

  switch (block.type) {
    case "heading": {
      const level = Number(block.props?.level ?? 2);
      const hashes = "#".repeat(Math.max(2, Math.min(3, level)));
      return `${hashes} ${text}`;
    }
    case "bulletListItem":
      return `- ${text}`;
    case "numberedListItem":
      return `1. ${text}`;
    case "quote":
      return `> ${text}`;
    case "paragraph":
      return text; // 空文字も空行として保存
    default:
      // 未知のブロックはテキストだけ拾う
      return text || null;
  }
}
