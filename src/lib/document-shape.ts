// 読み込んだノートの欄を、型どおりに直す。
//
// ノートの JSON は、テンプレートや共有フォルダ経由で他人が書いた値を含むことがある。画面が文字列として
// 描く欄や、配列として回す欄の型が違うと、描画や索引づくりが落ちる。
//
// - その場で直して同じ参照を返す（migrateToLatest と同じ流儀）
// - 直すのは「あるのに型が違う」欄だけ。正しい値・無い欄・知らない欄には触らない
//   （知らない欄を残す理由は lib/document-unknown-fields.ts）
// - 値が決まっている文字列の欄（source・kind・paperSize など）も、見るのは型だけ。今の版が知らない文字列は残す
//   （新しい版が足した値を、古い版が保存で消さないため。読む側は知っている値と比べるだけにする）。
//   例外は会話の role（理由は MESSAGE_FIXES）
// - 欄の一覧は Record<keyof 型, …> で書く（型に欄を足すと型エラーになる）

import type { BlockLink } from "./block-link-types";
import type {
  AgentToolStep,
  AsterismLink,
  ChatEditChange,
  ChatEditProposal,
  ChatImageRef,
  ChatMessage,
  CitedPassage,
  DecisionFrame,
  FrameValue,
  GraphiumDocument,
  GraphiumPage,
  GroundingProfile,
  KeyParameter,
  ObservationFrame,
  ProcedureContext,
  RuleFrame,
  ScopeChat,
  SkillMeta,
  WikiMeta,
} from "./document-types";
import type { RevisionSummary } from "../features/document-provenance/types";
import { bool, isPlainObject, num, str, strArray } from "./shape";
import { repairBlockList } from "./block-shape";

/** 欄の直し方。戻り値が undefined なら欄を消す */
export type Fix = (value: unknown) => unknown;
type Rec = Record<string, unknown>;

const has = (table: object, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);

/** fixes にある欄だけを直す（無い欄・fixes に無い欄はそのまま） */
export function applyFixes(target: Rec, fixes: Record<string, Fix>): Rec {
  for (const key of Object.keys(fixes)) {
    if (!has(target, key)) continue;
    const value = target[key];
    if (value === undefined) continue;
    const next = fixes[key](value);
    if (next === undefined) delete target[key];
    else if (next !== value) target[key] = next;
  }
  return target;
}

export const object =
  (fixes: Record<string, Fix> = {}): Fix =>
  (v) =>
    isPlainObject(v) ? applyFixes(v, fixes) : undefined;

/** オブジェクトの配列。オブジェクトでない要素は落とす */
export const objects =
  (fixes: Record<string, Fix> = {}): Fix =>
  (v) => {
    if (!Array.isArray(v)) return undefined;
    const kept = v.filter(isPlainObject);
    for (const item of kept) applyFixes(item, fixes);
    return kept.length === v.length ? v : kept;
  };

/** 欠けると読み手が落ちる欄は、消さずに空の値にする */
export const orElse =
  (fix: Fix, fallback: () => unknown): Fix =>
  (v) =>
    fix(v) ?? fallback();

/** 直したあと、欠けている必須の欄を既定値で足す（読み手がそのまま辿る欄だけに使う） */
export const requiring =
  (fix: Fix, defaults: Record<string, () => unknown>): Fix =>
  (v) => {
    const next = fix(v);
    if (isPlainObject(next)) {
      for (const key of Object.keys(defaults)) if (next[key] === undefined) next[key] = defaults[key]();
    }
    return next;
  };

/**
 * 名前で引く控え。値の直しに失敗した項目は落とす。
 * dropProtoKeys: ブロック id をキーにする控えでは、Object.prototype の持ち物の名前のキーも落とす
 * （ふつうのオブジェクトを引くと関数などが返る）。行名・列名がキーの表では落とさない
 */
const keyed =
  (value: Fix, dropProtoKeys = false): Fix =>
  (v) => {
    if (!isPlainObject(v)) return undefined;
    for (const key of Object.keys(v)) {
      const next = dropProtoKeys && key in Object.prototype ? undefined : value(v[key]);
      if (next === undefined) delete v[key];
      else if (next !== v[key]) v[key] = next;
    }
    return v;
  };

const blockKeyed = (value: Fix): Fix => keyed(value, true);

/** すべての欄が文字列（またはこの欄が無い）なら残し、1 つでも違えば項目ごと落とす */
const allStrings =
  (...fields: string[]): Fix =>
  (v) =>
    isPlainObject(v) && fields.every((f) => v[f] === undefined || typeof v[f] === "string") ? v : undefined;

// ── ページ ──

const LINK_FIXES: Record<keyof BlockLink, Fix> = {
  id: str,
  sourceBlockId: str,
  targetBlockId: str,
  type: str,
  layer: str,
  createdBy: str,
  fromAnswer: str,
  targetPageId: str,
  targetNoteId: str,
  targetEntityId: str,
  targetEntityIndex: num,
  targetEntityCount: num,
  targetEntityStable: bool,
  via: str,
  targetSourceModifiedAt: str,
  sourceEntityId: str,
  sourceRowIdentity: str,
  targetEntityLabel: str,
  targetNoteTitle: str,
  targetStepTitle: str,
  targetQuote: str,
  repaired: object({ before: str, after: str }),
};

const tableMeta = object({
  caption: str,
  columns: keyed(strArray),
  noteLinks: keyed(str),
  source: object(),
  edgeLabels: keyed(keyed(str)),
});

// label は文字列であることだけを見る（知らない種類も残す。来歴の生成は、知らない種類を種別なしの Entity として扱う）
const mediaInlineLabel: Fix = (v) =>
  isPlainObject(v) && typeof v.label === "string" && (v.entityId === undefined || typeof v.entityId === "string")
    ? v
    : undefined;

const PAGE_FIXES: Record<Exclude<keyof GraphiumPage, "blocks">, Fix> = {
  id: orElse(str, () => "main"),
  title: orElse(str, () => ""),
  labels: orElse(blockKeyed(str), () => ({})),
  provLinks: orElse(objects(LINK_FIXES), () => []),
  knowledgeLinks: orElse(objects(LINK_FIXES), () => []),
  links: objects(LINK_FIXES),
  tableMeta: blockKeyed(tableMeta),
  indexTables: blockKeyed(keyed(str)),
  logTables: blockKeyed(object()),
  highlights: objects({ id: str, blockId: str, label: str, entityId: str, text: str }),
  mediaInlineLabels: blockKeyed(mediaInlineLabel),
  blockAlignments: blockKeyed(str),
  mediaOcr: blockKeyed(object({ text: str, lang: str, extractedAt: str, engine: str, altText: str, altEngine: str })),
  memoQuotes: blockKeyed(allStrings("captureId", "quotedAt", "quotedText")),
  imageAnnotations: blockKeyed((v) => (Array.isArray(v) ? v : undefined)),
  derivedFromPageId: str,
  derivedFromBlockId: str,
};

// ── 文書 ──

// ── チャット ──

/** 型が null を許す欄は、null を残す */
const orNull =
  (fix: Fix): Fix =>
  (v) =>
    v === null ? null : fix(v);

/** 文字列か数の欄（数のまま描いても落ちないので、数は残す） */
const strOrNum: Fix = (v) => (typeof v === "string" || typeof v === "number" ? v : undefined);

/** 直したあとも条件を満たさない要素は落とす（それが無いと指せない・描けない要素） */
const objectsWhere =
  (fix: Fix, keep: (item: Rec) => boolean): Fix =>
  (v) => {
    const fixed = fix(v) as Rec[] | undefined;
    if (!fixed) return undefined;
    const kept = fixed.filter(keep);
    return kept.length === (v as unknown[]).length ? v : kept;
  };

const chatAttachment: Record<keyof NonNullable<ChatMessage["attachments"]>[number], Fix> = {
  id: str,
  title: str,
  isWiki: bool,
  kind: str,
  assetType: str,
  htmlSource: bool,
};
const chatImage: Record<keyof ChatImageRef, Fix> = { ref: str, mimeType: str, name: str };
const toolStep: Record<keyof AgentToolStep, Fix> = { tool: str, input: str, hits: num, empty: bool };
const editChange: Record<keyof ChatEditChange, Fix> = {
  id: str,
  op: str,
  blockId: str,
  before: orElse(str, () => ""),
  after: str,
};
const editProposal: Record<keyof ChatEditProposal, Fix> = {
  id: str,
  target: object({ kind: str, id: str, title: str }),
  reason: str,
  changes: objects(editChange),
};
const walkedEdge: Record<keyof NonNullable<ChatMessage["walkedEdges"]>[number], Fix> = { from: str, to: str };

const citedPassage: Record<keyof CitedPassage, Fix> = { title: str, ref: str, blockId: str, text: str };

const MESSAGE_FIXES: Record<keyof ChatMessage, Fix> = {
  // 保存された会話の role は、続きを聞くときに AI へそのまま渡る。他人のノートや共有フォルダの会話が
  // "system" などを名乗れないよう、user 以外はすべて assistant にする（画面も user 以外を AI の発言として描く）。
  // ここだけは、知らない文字列を残さない
  role: (v) => (v === "user" ? "user" : "assistant"),
  content: orElse(str, () => ""),
  timestamp: orElse(str, () => ""),
  attachments: objects(chatAttachment),
  images: objectsWhere(objects(chatImage), (i) => typeof i.ref === "string"),
  pythonAsk: object({ blockId: str, context: str }),
  citations: requiring(
    object({
      passages: objectsWhere(objects(citedPassage), (p) => typeof p.title === "string" && typeof p.text === "string"),
      marks: (v) => (Array.isArray(v) ? v.map((n) => (Number.isInteger(n) ? n : -1)) : undefined),
    }),
    { passages: () => [], marks: () => [] },
  ),
  toolSteps: objects(toolStep),
  searchFolder: orNull(str),
  readRefs: strArray,
  walkedEdges: objects(walkedEdge),
  editProposals: objectsWhere(objects(editProposal), (p) => p.target !== undefined && p.changes !== undefined),
  // 中身は描く側の validChatAppPanels（mcp-apps/valid-panel.ts）が 1 件ずつ確かめる
  appPanels: objects(),
};

/** 会話のメッセージを型どおりに直す。欠けると吹き出しが落ちる欄は空の値で補う */
export const chatMessages: Fix = (v) => {
  const fixed = objects(MESSAGE_FIXES)(v) as Rec[] | undefined;
  for (const message of fixed ?? []) {
    message.role ??= "assistant";
    message.content ??= "";
    message.timestamp ??= "";
  }
  return fixed;
};

const CHAT_FIXES: Record<keyof ScopeChat, Fix> = {
  id: str,
  scopeBlockId: str,
  scopeType: str,
  messages: orElse(chatMessages, () => []),
  generatedBy: object({ agent: str, sessionId: str, model: str, tokenUsage: object() }),
  forkedFrom: object({ chatId: str, messageIndex: num }),
  createdAt: str,
  modifiedAt: str,
};

/** 会話の並びを型どおりに直す。messages の無い会話は空の会話にする（読み手がそのまま回す） */
export const scopeChats: Fix = (v) => {
  const fixed = objects(CHAT_FIXES)(v) as Rec[] | undefined;
  for (const chat of fixed ?? []) chat.messages ??= [];
  return fixed;
};

// ── ナレッジの入れ子の欄 ──

const frameValue: Record<keyof FrameValue, Fix> = {
  item: str,
  itemIri: str,
  comparator: str,
  value: strOrNum,
  unit: str,
  span: str,
};
const frameValues: Fix = (v) => {
  const fixed = objects(frameValue)(v) as Rec[] | undefined;
  for (const value of fixed ?? []) {
    value.item ??= "";
    value.span ??= "";
  }
  return fixed;
};

const decisionFrame: Record<keyof DecisionFrame, Fix> = {
  triggerClaimIds: strArray,
  action: str,
  rationale: orNull(str),
  rationaleBy: str,
  rationaleRuleIds: strArray,
  outcomeClaimIds: strArray,
  outcomeAssessment: orNull(str),
  reviewState: str,
  inferredFields: strArray,
};
const ruleFrame: Record<keyof RuleFrame, Fix> = {
  conditions: frameValues,
  consequences: frameValues,
  mechanism: str,
  reviewState: str,
};
const observationFrame: Record<keyof ObservationFrame, Fix> = {
  featureOfInterest: str,
  conditions: frameValues,
  results: frameValues,
  reviewState: str,
};
const keyParameter: Record<keyof KeyParameter, Fix> = { name: str, value: strOrNum, necessity: str };
const procedureContext: Record<keyof ProcedureContext, Fix> = {
  derivedFromNotes: strArray,
  protocolFingerprint: str,
  keyParameters: objects(keyParameter),
  keyTools: strArray,
  validityRange: str,
};
const asterism: Record<keyof AsterismLink, Fix> = { typeSlug: str, typeSlugBy: str, evidenceIris: strArray };
const validity: Record<keyof NonNullable<GroundingProfile["validity"]>, Fix> = {
  score: num,
  verdict: str,
  rationale: str,
  sources: objects({ kind: str, ref: str, note: str, url: str }),
  matchedKeywords: strArray,
  checkedBy: str,
  checkedAt: str,
  fromModelKnowledge: bool,
  entryId: str,
  dismissed: bool,
};
const grounding: Record<keyof GroundingProfile, Fix> = {
  validity: object(validity),
  suggests: object({ field: str, to: str, reason: str }),
};

const WIKI_FIXES: Record<keyof WikiMeta, Fix> = {
  // 知らない種類の文字列は残す（新しい版が足した種類を、保存で消さないため）
  kind: str,
  derivedFromNotes: orElse(strArray, () => []),
  derivedFromChats: orElse(strArray, () => []),
  generatedAt: str,
  generatedBy: object({ model: str, version: str }),
  lastIngestedAt: str,
  skillsUsed: strArray,
  editedSections: strArray,
  sectionEmbeddings: objects({ sectionId: str, modelVersion: str }),
  language: str,
  level: str,
  status: str,
  evidenceSpan: str,
  derivedFromClaims: strArray,
  topicIds: strArray,
  topicMarkdown: str,
  passageContexts: objects({ sourceId: str, passage: str, before: str, after: str }),
  topicType: str,
  citedKnowledgeIds: strArray,
  confidence: num,
  claimRole: strArray,
  atomType: str,
  shape: str,
  shapeFamily: str,
  transfer: object({ field: str, example: str }),
  synthesisMode: str,
  hypothesisStatus: str,
  theme: str,
  epistemicStatus: str,
  procedureContext: object(procedureContext),
  rebuttalConditions: strArray,
  backing: objects({ source: str, citation: str, url: str, internalClaimId: str }),
  modalQualifier: str,
  relatedAtoms: objects({ atomId: str, relationType: str, citation: str }),
  conflictsWith: strArray,
  reconciledWith: strArray,
  grounding: object(grounding),
  // verdict は知らない値も残す（描く側が、表に無い値を出さない）。entries は読み手がそのまま回すので必ず配列にする。
  // どの資料との照合かを指せない要素（sourceId が文字列でない）は落とす — 読み手は sourceId を文字列として読む
  sourceCheck: requiring(
    object({
      verdict: str,
      entries: objectsWhere(
        objects({
          sourceId: str,
          sourceKind: str,
          verdict: str,
          rationale: str,
          quote: str,
          blockId: str,
          quoteLocation: object({ page: num, pageEnd: num, paragraph: num }),
          passageNotFound: str,
          downgraded: object({ from: str, reason: str }),
          missingReason: str,
          statement: str,
          statementBlockId: str,
        }),
        (e) => typeof e.sourceId === "string",
      ),
      checkedAt: str,
      checkedBy: str,
      claimHash: str,
    }),
    { entries: () => [] },
  ),
  statementForm: str,
  decisionFrame: requiring(object(decisionFrame), {
    triggerClaimIds: () => [],
    action: () => "",
    rationale: () => null,
  }),
  ruleFrame: requiring(object(ruleFrame), { conditions: () => [], consequences: () => [] }),
  observationFrame: requiring(object(observationFrame), { results: () => [] }),
  asterism: object(asterism),
};

const SKILL_FIXES: Record<keyof SkillMeta, Fix> = {
  description: str,
  availableForIngest: bool,
  createdAt: str,
  systemSkillId: str,
  language: str,
  systemSkillVersion: num,
  defaultPromptHash: str,
  purposes: strArray,
};

/** 版の履歴の欄が、そのまま辿る値。欠けていると落ちる欄は空の値にする */
const emptySummary = () => ({
  blocksAdded: 0,
  blocksRemoved: 0,
  blocksModified: 0,
  labelsChanged: [],
  provLinksAdded: 0,
  provLinksRemoved: 0,
  knowledgeLinksAdded: 0,
  knowledgeLinksRemoved: 0,
});

const contentDiffs: Fix = (v) => {
  if (!Array.isArray(v)) return undefined;
  const fixed = objects({ before: str, after: str })(v) as Rec[];
  const kept = fixed.filter((d) => typeof d.blockId === "string" && typeof d.type === "string");
  return kept.length === v.length ? v : kept;
};

const SUMMARY_FIXES: Record<keyof RevisionSummary, Fix> = {
  blocksAdded: num,
  blocksRemoved: num,
  blocksModified: num,
  addedBlockIds: strArray,
  removedBlockIds: strArray,
  modifiedBlockIds: strArray,
  contentDiff: contentDiffs,
  labelsChanged: strArray,
  provLinksAdded: num,
  provLinksRemoved: num,
  knowledgeLinksAdded: num,
  knowledgeLinksRemoved: num,
  mediaLabelsChanged: strArray,
  tableMetaChanged: objects({ blockId: str, fields: strArray }),
  voiceInputs: objects(),
  paperInputs: objects(),
};

const documentProvenance = object({
  revisions: orElse(
    (v) => {
      const revisions = objects({
        id: str,
        savedAt: str,
        driveRevisionId: str,
        summary: requiring(object(SUMMARY_FIXES), { labelsChanged: () => [] }),
        contentHash: str,
        prevContentHash: str,
        wasDerivedFrom: str,
        wasGeneratedBy: str,
      })(v) as Rec[] | undefined;
      for (const revision of revisions ?? []) revision.summary ??= emptySummary();
      return revisions;
    },
    () => [],
  ),
  activities: orElse(
    objects({ id: str, type: str, startedAt: str, endedAt: str, wasAssociatedWith: str, used: strArray }),
    () => [],
  ),
  agents: orElse(
    objects({ id: str, type: str, label: str, email: str, author: object({ name: str, email: str }) }),
    () => [],
  ),
});

/** 指し先の id が文字列でない参照は、まとまりごと消す */
const reference =
  (idKey: string, fixes: Record<string, Fix>): Fix =>
  (v) => {
    if (!isPlainObject(v)) return undefined;
    if (v[idKey] !== undefined && typeof v[idKey] !== "string") return undefined;
    return applyFixes(v, fixes);
  };

const DOCUMENT_FIXES: Record<Exclude<keyof GraphiumDocument, "version" | "pages">, Fix> = {
  title: orElse(str, () => ""),
  noteLinks: objects({ targetNoteId: str, sourceBlockId: str, type: str }),
  derivedFromNoteId: str,
  derivedFromBlockId: str,
  generatedBy: object({
    agent: str,
    sessionId: str,
    model: str,
    tokenUsage: object(),
    skills: strArray,
    user: object({ username: str, email: str }),
  }),
  chats: scopeChats,
  documentProvenance,
  source: str,
  wikiMeta: object(WIKI_FIXES),
  sharedRef: reference("id", { type: str, sharedAt: str, hash: str, bodyHash: str, contentHash: str }),
  forkedFrom: reference("sharedId", { hash: str, authorName: str, authorEmail: str, forkedAt: str }),
  templateFrom: object({
    sharedId: str,
    hash: str,
    userTemplateId: str,
    officialTemplateId: str,
    title: str,
    usedAt: str,
  }),
  skillMeta: object(SKILL_FIXES),
  fullWidth: bool,
  paperSize: str,
  sourceUrl: str,
  sourceFetchedAt: str,
  sourceTitle: str,
  sourceTextFileId: str,
  sourcePdfFileId: str,
  sourcePdfName: str,
  sourceDocumentFileId: str,
  sourceDocumentName: str,
  citedAssetFileIds: strArray,
  noteContexts: strArray,
  kind: str,
  partOfPlanNoteId: str,
  importSource: object({ path: str, contentHash: str, importedAt: str }),
  sourceDate: str,
  sourceDateKind: str,
  createdAt: str,
  modifiedAt: str,
};

/**
 * どの版にも共通の骨組み（題・pages・blocks と、ブロックの基本の形）だけを直す。
 * 移行の前にかける — 古い版の欄は移行が読むので、ここで落とすとデータを失う。
 * ブロックは、オブジェクトでない要素を落とし、どの版でも同じ欄（id・type・props・content・children）の
 * 型だけを直す（lib/block-shape.ts。null の要素や、文字列のはずの欄のオブジェクト 1 つで索引づくりが落ちる）
 */
export function repairDocumentSkeleton<T>(doc: T): T {
  if (!isPlainObject(doc)) return doc;
  const d = doc as Rec;
  // 題はどの版でも文字列。型の違う題は空にする（題を文字列として切る読み手が落ちる）
  if (d.title !== undefined && typeof d.title !== "string") d.title = "";
  if (!Array.isArray(d.pages)) d.pages = [];
  const pages = d.pages as unknown[];
  if (!pages.every(isPlainObject)) d.pages = pages.filter(isPlainObject);
  for (const page of d.pages as Rec[]) {
    if (!Array.isArray(page.blocks)) page.blocks = [];
    else {
      const blocks = repairBlockList(page.blocks);
      if (blocks !== page.blocks) page.blocks = blocks;
    }
  }
  return doc;
}

/**
 * リンクの両端のブロック id は、画面がそのまま文字列として切り出す。欠けた・型の違う端は空文字にする
 * （ノート間の参照は元から空文字の端を持つ。リンク自体は残す）
 */
function fillLinkEnds(page: Rec): void {
  for (const key of ["provLinks", "knowledgeLinks", "links"]) {
    for (const link of (page[key] as Rec[] | undefined) ?? []) {
      link.sourceBlockId ??= "";
      link.targetBlockId ??= "";
    }
  }
}

/**
 * ページの並びが配列でないファイルは「読めない」として断る。
 * 空のページに置き換えると、開いて保存したときに元の中身を上書きするので、直さない
 */
export function assertNotePages<T>(doc: T): T {
  if (isPlainObject(doc) && !Array.isArray((doc as Rec).pages)) {
    throw new Error("ノートを読めません（ページの並びがありません）");
  }
  return doc;
}

/** ノートの欄を今の型どおりに直す。ノートでないもの（オブジェクトでない）はそのまま返す */
export function repairDocumentShape<T>(doc: T): T {
  if (!isPlainObject(doc)) return doc;
  repairDocumentSkeleton(doc);
  applyFixes(doc as Rec, DOCUMENT_FIXES);
  for (const page of (doc as Rec).pages as Rec[]) {
    applyFixes(page, PAGE_FIXES);
    fillLinkEnds(page);
  }
  return doc;
}
