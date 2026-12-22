// ドキュメント来歴トラッカー
// 保存ごとにリビジョンを記録し、DocumentProvenance を管理する

import type {
  DocumentProvenance,
  RevisionEntity,
  EditActivity,
  EditActivityType,
  EditAgentType,
  AuthorIdentity,
  VoiceInputRecord,
  PaperInputRecord,
} from "./types";
import { computeRevisionSummary, computePageHash, isEmptySummary } from "./diff";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";

// 既知のエージェント ID
const HUMAN_AGENT_ID = "agent_human";

/**
 * activityType が「人間の操作」を表すかどうか。
 * recordRevision のエージェント分類（human/ai）と同じ基準を使う。
 * - human_edit / human_derivation / derive_source: 人が本文を直接編集・派生させた操作
 * - snapshot_restore / proposal_adopt: 内容は版・提案由来でも、実行したのは人間の操作
 * - maintenance_undo: 保守の操作の取り消し。実行したのは人間の操作（ただし hasHumanEditHistory には数えない）
 */
export function isHumanActivityType(activityType: EditActivityType): boolean {
  return (
    activityType === "human_edit" ||
    activityType === "human_derivation" ||
    activityType === "derive_source" ||
    activityType === "knowledge_schema_edit" ||
    activityType === "knowledge_schema_reset" ||
    activityType === "knowledge_schema_language_switch" ||
    activityType === "snapshot_restore" ||
    activityType === "proposal_adopt" ||
    activityType === "maintenance_undo"
  );
}

/**
 * activityType の書き手の種類。人の操作は human、装置の結果の取り込みは instrument、それ以外は ai。
 * recordRevision のエージェント分類に使う。
 */
export function agentTypeForActivity(activityType: EditActivityType): EditAgentType {
  if (isHumanActivityType(activityType)) return "human";
  if (activityType === "instrument_run_adopt") return "instrument";
  return "ai";
}

/**
 * ドキュメントの来歴に「人間による編集」が一度でも記録されているか。
 * AI が本文を書き換える直前にスナップショットを取るかどうかの判定に使う
 * （AI が作ったまま人が触っていないページでは取らない）。
 */
export function hasHumanEditHistory(provenance: DocumentProvenance | undefined): boolean {
  if (!provenance) return false;
  // 取り消しは人の操作だが、人が書いた内容を持たない（取り消しただけのページを「人が編集したページ」にしない）
  // 装置の結果の取り込みも数える（書き手は装置だが、取り込んだのは人。測定値は作り直せないので、
  // AI が書き換える前の版を残して守る。設計: docs/internal/instrument-write-design-2026-12.md）
  return provenance.activities.some(
    (a) => (isHumanActivityType(a.type) && a.type !== "maintenance_undo") || a.type === "instrument_run_adopt",
  );
}

/** 連番 ID 生成 */
function nextId(prefix: string, existing: { id: string }[]): string {
  let max = 0;
  for (const item of existing) {
    // id が文字列でない要素（外で作られた形）は数えない
    if (typeof item?.id !== "string") continue;
    const match = item.id.match(new RegExp(`^${prefix}_(\\d+)$`));
    if (match) {
      max = Math.max(max, parseInt(match[1], 10));
    }
  }
  return `${prefix}_${String(max + 1).padStart(3, "0")}`;
}

/** エージェントが存在しなければ追加（email / author があれば更新） */
function ensureAgent(
  provenance: DocumentProvenance,
  type: EditAgentType,
  label: string,
  email?: string,
  author?: AuthorIdentity,
): string {
  const existing = provenance.agents.find(
    (a) => a?.type === type && a?.label === label,
  );
  if (existing) {
    // email が新たに判明した場合は更新
    if (email && !existing.email) existing.email = email;
    // author は最新値で上書きする（name / email を Settings で更新した場合に反映）
    if (author) existing.author = author;
    return existing.id;
  }

  const baseId =
    type === "human" ? HUMAN_AGENT_ID : `agent_${type}_${label.replace(/[^a-z0-9]/gi, "_")}`;
  // 同じ ID の別の agent（記号・非 ASCII だけ違うモデル名、外で仕込まれた type 違いなど）には結びつけない。
  // その agent に email / author を書き込まないよう、衝突しない ID（末尾に _2, _3…）で新しく作る。既にある agent の ID は変えない
  let id = baseId;
  for (let n = 2; provenance.agents.some((a) => a?.id === id); n++) id = `${baseId}_${n}`;

  provenance.agents.push({ id, type, label, email, author });
  return id;
}

/** 空の DocumentProvenance を作成 */
export function createEmptyProvenance(): DocumentProvenance {
  return {
    revisions: [],
    activities: [],
    agents: [],
  };
}

/** recordRevision のオプション */
export type RecordRevisionOptions = {
  agentLabel?: string;
  /** Google アカウントのメールアドレス */
  email?: string;
  /**
   * 自己申告 author identity（Phase 0, team-shared-storage）。
   * 人間エージェント（human_edit / human_derivation / derive_source）に対して
   * のみ EditAgent.author に書き込まれる。AI エージェントには付与しない。
   */
  author?: AuthorIdentity;
  /** true にすると diff が空でもリビジョンを記録する（アクティビティログ用） */
  force?: boolean;
  /**
   * この操作が取り込んだソースの ID（→ EditActivity.used / prov:used）。
   * Wiki の成長操作（merge / cross-update / regenerate / atomize / ingest）で、
   * 「このリビジョンはどのノート・Wiki・外部ソースを取り込んで生まれたか」を
   * 操作単位で残すために渡す。
   */
  sources?: string[];
  /**
   * このリビジョンで声から入った段落（→ summary.voiceInputs）。
   * 空でなければ、差分が空でもリビジョンを記録する。
   */
  voiceInputs?: VoiceInputRecord[];
  /**
   * このリビジョンで紙の写真から入った段落（→ summary.paperInputs）。
   * 空でなければ、差分が空でもリビジョンを記録する。
   */
  paperInputs?: PaperInputRecord[];
};

/** 保存時にリビジョンを追記する */
export async function recordRevision(
  doc: GraphiumDocument,
  prevPage: GraphiumPage | null,
  activityType: EditActivityType,
  options?: RecordRevisionOptions,
): Promise<GraphiumDocument> {
  const { agentLabel, email, author, force, sources, voiceInputs, paperInputs } = options ?? {};
  const provenance = doc.documentProvenance
    ? structuredClone(doc.documentProvenance)
    : createEmptyProvenance();
  // 欄が欠けた来歴（外で作られた形）でも保存を止めない。配列でない欄は、空として続きを足す。
  // ここは写し（structuredClone）なので、版を記録しないとき（下の早い return）は元のまま書かれる
  if (!Array.isArray(provenance.revisions)) provenance.revisions = [];
  if (!Array.isArray(provenance.activities)) provenance.activities = [];
  if (!Array.isArray(provenance.agents)) provenance.agents = [];

  const currentPage = doc.pages[0];
  if (!currentPage) return doc;

  // 差分計算
  const summary = computeRevisionSummary(prevPage, currentPage);
  const hasVoice = !!voiceInputs && voiceInputs.length > 0;
  if (hasVoice) summary.voiceInputs = voiceInputs;
  const hasPaper = !!paperInputs && paperInputs.length > 0;
  if (hasPaper) summary.paperInputs = paperInputs;

  // 変更なしならスキップ（force 指定時・声の入力があるときは記録する）
  if (!force && !hasVoice && !hasPaper && prevPage && isEmptySummary(summary)) return doc;

  const now = new Date().toISOString();

  // ページハッシュ計算（改ざん検知用）
  const contentHash = await computePageHash(currentPage);

  // エージェント登録
  const agentType = agentTypeForActivity(activityType);
  const label = agentLabel ?? (agentType === "human" ? "user" : agentType);
  // author は人間エージェントにのみ付与（AI には self-asserted identity を持たせない）
  const effectiveAuthor = agentType === "human" ? author : undefined;
  const agentId = ensureAgent(provenance, agentType, label, email, effectiveAuthor);

  // Activity 作成
  const activityId = nextId("edit", provenance.activities);
  const activity: EditActivity = {
    id: activityId,
    type: activityType,
    startedAt: now,
    endedAt: now,
    wasAssociatedWith: agentId,
  };
  // 取り込みソース → prov:used（重複と空文字は落とす）
  const usedSources = [...new Set((sources ?? []).filter(Boolean))];
  if (usedSources.length > 0) activity.used = usedSources;
  provenance.activities.push(activity);

  // Revision 作成
  const prevRevision = provenance.revisions[provenance.revisions.length - 1];
  const revisionId = nextId("rev", provenance.revisions);
  const revision: RevisionEntity = {
    id: revisionId,
    savedAt: now,
    summary,
    contentHash,
    prevContentHash: prevRevision?.contentHash,
    wasDerivedFrom: prevRevision?.id,
    wasGeneratedBy: activityId,
  };
  provenance.revisions.push(revision);

  return {
    ...doc,
    documentProvenance: provenance,
  };
}

/**
 * 保存時のアクティビティ種別を推定する。
 *
 * 設計方針:
 * - `doc.generatedBy` は **ノート origin**（誰が生み出したか）の不変メタ。
 * - 各リビジョンの attribution は **保存毎に決まる**（人間 or AI）。
 *   AI 操作は明示的に recordRevision を呼んで AI を記録する設計に揃える。
 * - したがってデフォルトは `human_edit`。例外は「origin が AI なのに
 *   documentProvenance がまだ空」のレガシーデータのみで、初回保存時に
 *   AI の origin リビジョンを 1 件補完する目的でのみ ai_generation/derivation を返す。
 */
export function detectActivityType(
  doc: GraphiumDocument,
): { type: EditActivityType; agentLabel?: string } {
  const hasRevisions = (doc.documentProvenance?.revisions?.length ?? 0) > 0;
  if (!hasRevisions && doc.generatedBy) {
    // 旧 crucible-agent 連携は廃止されたので、その文字列が表示されないようマスクする。
    const rawAgent = doc.generatedBy.agent === "crucible-agent" ? "ai" : doc.generatedBy.agent;
    const model = doc.generatedBy.model ?? rawAgent;
    if (doc.derivedFromNoteId) {
      return { type: "ai_derivation", agentLabel: model };
    }
    return { type: "ai_generation", agentLabel: model };
  }
  return { type: "human_edit" };
}
