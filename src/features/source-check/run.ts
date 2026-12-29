// 出典照合（Source check, v1.1） — 実行本体。
//
// plan（出典 → 文 ID 一覧のグルーピング + knownMissing）を処理する（並列数の定数は
// 作らない — 不変条件 2）。knownMissing は LLM を呼ばずに source-missing で先に記録する。
// 残りは出典ごとに順番に処理する: 取り出せない出典は LLM を呼ばずに source-missing、
// 取り出せたら API を呼ぶ。**ドキュメントに属する全ての文の処理が終わったドキュメントだけ**
// 集約して呼び出し側に返す（中断時に一部の文しか見ていないドキュメントは書かない —
// トピックで一部の要点だけ処理済みの場合を含む）。signal は出典の境目でだけチェックする。

import { normalizeNfkc } from "../../lib/normalize-text";
import type { SourceCheckEntry, SourceCheckProfile, SourceCheckSourceKind, SourceCheckVerdict } from "../../lib/document-types";
import {
  callCheckSourcesApi,
  type CheckSourcesApiClaim,
  type CheckSourcesApiResult,
  type CheckSourcesApiSource,
} from "./api";
import { aggregateDocumentVerdict, aggregateVerdict } from "./aggregate";
import { computeClaimHash } from "./claim-hash";
import { computeBlobHash } from "../../lib/storage/shared/hash";
import { findBlockIdForQuote, resolveQuoteLocation } from "./quote-match";
import { missingResponseRationale, missingReasonRationale } from "./rationale-text";
import { resolveSourceText, type ResolveSourceTextDeps } from "./resolve-source-text";
import { parseExternalSource } from "../network-graph/external-source";
import type { PlanSourceCheckStatement, SourceCheckPlan } from "./plan";
import { wikiLog } from "../wiki/wiki-log";
import { quoteAppearsInSource } from "../../lib/quote-fold";
import { ownGet } from "../../lib/own-table";

/** wiki-log への記録。テストでモックできるよう注入式（既定は wikiLog.append） */
export type SourceCheckLogger = (
  wikiIds: string[],
  summary: string,
  detail?: Record<string, unknown>,
) => Promise<void>;

const defaultLogger: SourceCheckLogger = (wikiIds, summary, detail) =>
  wikiLog.append("source-check", wikiIds, summary, detail);

/**
 * 同時に照合する出典の数。資料ごとの照合は独立なので少数ずつ並列に呼ぶ。
 * 提供先のレート制限に当たらない範囲（3）にしてある。手動の照合・おまかせの両方で使う
 */
export const SOURCE_CHECK_CONCURRENCY = 3;

export type RunSourceCheckParams = {
  /** plan に登場する全文 ID → 文情報。plan.groups と plan.knownMissing の両方をカバーすること */
  statementsById: Map<string, PlanSourceCheckStatement>;
  deps: ResolveSourceTextDeps;
  language: string;
  signal?: AbortSignal;
  onProgress?: (info: { sourceId: string; index: number; total: number }) => void;
  /** 同時に照合する出典の数。既定は SOURCE_CHECK_CONCURRENCY（端末内 LLM など 1 本しか受けない先は 1 にする） */
  concurrency?: number;
  /** テスト用差し替え。既定は callCheckSourcesApi（実 API 呼び出し） */
  callApi?: (
    source: CheckSourcesApiSource,
    claims: CheckSourcesApiClaim[],
    language: string,
  ) => Promise<CheckSourcesApiResult>;
  /** テスト用差し替え。既定は new Date().toISOString() */
  now?: () => string;
  /** テスト用差し替え。既定は wikiLog.append を呼ぶ */
  logger?: SourceCheckLogger;
};

export type RunSourceCheckResult = {
  /** docId → 書き込むべき SourceCheckProfile（ドキュメント内の全文を処理し終えたものだけ） */
  profiles: Map<string, SourceCheckProfile>;
  /** signal による中断、または API の degrade で run 全体を打ち切ったか */
  interrupted: boolean;
};

/** "claim:" などのプレフィックスから大まかな出典種別を推定する（knownMissing 用、実解決はしない） */
function guessSourceKind(sourceId: string): SourceCheckSourceKind {
  const parsed = parseExternalSource(sourceId);
  if (!parsed) return "note";
  if (parsed.kind === "shared" || parsed.kind === "data" || parsed.kind === "image") return "unknown";
  return parsed.kind;
}

/** 文に出てくる数値が、すべて一節にもあるか（別の値の一節で裏づけたことにしないため） */
function numbersCovered(statement: string, passage: string): boolean {
  const numbers = (s: string) => normalizeNfkc(s).match(/\d+(?:[.,]\d+)*/g) ?? [];
  const inPassage = new Set(numbers(passage));
  return numbers(statement).every((n) => inPassage.has(n));
}

/**
 * 出典照合を実行する。
 *
 * - knownMissing の文は resolveSourceText / API を呼ばずに、先に source-missing で記録する。
 * - それ以外は出典ごとに resolveSourceText → （取れたら）callApi の順で処理する（出典どうしは
 *   SOURCE_CHECK_CONCURRENCY 件ずつ並列。entries の並びは plan.groups の順に揃える）。
 * - API が degrade（SourceCheckDegradedError）したら、誤った verdict を書き込まないよう
 *   まだ始めていない出典を打ち切って run を中断する（world-grounding が checkedAt のみで degrade するのと違い、
 *   SourceCheckVerdict の語彙に「判定できなかった」を表す値が無いため、部分結果を書かず
 *   run 自体を止める設計にした）。
 * - 中断時、まだドキュメント内の全文を処理し終えていないドキュメントは profiles に含めない。
 */
export async function runSourceCheck(
  plan: SourceCheckPlan,
  params: RunSourceCheckParams,
): Promise<RunSourceCheckResult> {
  const { statementsById, deps, language, signal, onProgress } = params;
  const callApi = params.callApi ?? callCheckSourcesApi;
  const now = params.now ?? (() => new Date().toISOString());
  const logger = params.logger ?? defaultLogger;

  const entriesByStatement = new Map<string, SourceCheckEntry[]>();
  const doneStatements = new Set<string>();

  // knownMissing（1-c）: LLM を呼ばずに先に記録する。
  for (const km of plan.knownMissing) {
    const rationale = missingReasonRationale(km.reason, language);
    if (km.sourceIds.length === 0) {
      // 出典の記録自体が無い（"not-recorded"）→ 対象ドキュメントを指す 1 エントリのみ
      pushEntry(entriesByStatement, km.statementId, {
        sourceId: km.docId,
        sourceKind: "unknown",
        verdict: "source-missing",
        rationale,
        missingReason: km.reason,
      });
    } else {
      // 出典自体は記録されているが解決を試みない（"ai-answer" 等）→ 出典ごとに記録
      for (const sourceId of km.sourceIds) {
        pushEntry(entriesByStatement, km.statementId, {
          sourceId,
          sourceKind: guessSourceKind(sourceId),
          verdict: "source-missing",
          rationale,
          missingReason: km.reason,
        });
      }
    }
    doneStatements.add(km.statementId);
  }

  // statementId → その文が依拠する全出典 ID（「全出典処理済み」判定用）
  const expectedSourcesByStatement = new Map<string, Set<string>>();
  for (const group of plan.groups) {
    for (const statementId of group.statementIds) {
      const set = expectedSourcesByStatement.get(statementId);
      if (set) set.add(group.sourceId);
      else expectedSourcesByStatement.set(statementId, new Set([group.sourceId]));
    }
  }

  const processedSourceIds = new Set<string>();
  const modelBySource = new Map<string, string>();
  let interrupted = false;

  // 出典ごとの照合は互いに独立なので、少数ずつ並列に呼ぶ（2026-11-05。1 件ずつ直列だと
  // 初回の積み残し数百件で数十分かかった）。結果は出典ごとに控え、全部終わってから
  // plan.groups の順に entries へ積む（並列でも entries の並びを決定的に保つ）。
  // 中断（signal）と degrade は「まだ始めていない出典」に効く。進行中の出典は最後まで処理する
  const concurrency = Math.max(1, Math.floor(params.concurrency ?? SOURCE_CHECK_CONCURRENCY));
  const groupEntries = new Map<number, [string, SourceCheckEntry][]>();
  let completed = 0;
  let nextIndex = 0;
  const total = plan.groups.length;
  const report = (sourceId: string) => onProgress?.({ sourceId, index: completed, total });

  const processGroup = async (i: number): Promise<void> => {
    const group = plan.groups[i];
    const entries: [string, SourceCheckEntry][] = [];
    const resolved = await resolveSourceText(group.sourceId, deps);

    if (!resolved.ok) {
      const rationale = missingReasonRationale(resolved.reason, language);
      for (const statementId of group.statementIds) {
        entries.push([statementId, {
          sourceId: group.sourceId,
          sourceKind: resolved.kind,
          verdict: "source-missing",
          rationale,
          missingReason: resolved.reason,
        }]);
      }
      groupEntries.set(i, entries);
      processedSourceIds.add(group.sourceId);
      return;
    }

    const statementsForApi = group.statementIds
      .map((id) => statementsById.get(id))
      .filter((s): s is PlanSourceCheckStatement => !!s)
      .map((s) => ({ id: s.id, title: s.title, body: s.body }));

    if (statementsForApi.length === 0) {
      // このグループの文はどれも statementsById に無い（呼び出し側の対象外）。
      // 出典としては処理済み扱いにする（対象が無いので LLM を呼ぶ意味が無い）。
      processedSourceIds.add(group.sourceId);
      return;
    }

    let apiResult: CheckSourcesApiResult;
    try {
      apiResult = await callApi(
        { id: group.sourceId, kind: resolved.kind, title: resolved.title, text: resolved.text },
        statementsForApi,
        language,
      );
    } catch {
      // API の degrade（SourceCheckDegradedError）もネットワークエラー等も、誤った verdict を
      // 書き込まないよう run を中断する（この出典は未処理のまま。他の進行中の出典は最後まで処理する）
      interrupted = true;
      return;
    }
    modelBySource.set(group.sourceId, apiResult.model);
    // 読んだ原文そのまま（正規化しない）の指紋。出典ごとに 1 回。判定には使わない
    const sourceTextHash = await computeBlobHash(new TextEncoder().encode(resolved.text));

    for (const statementId of group.statementIds) {
      const statement = statementsById.get(statementId);
      if (!statement) continue;
      const modelItem = apiResult.results.find((r) => r.claimId === statementId);
      if (!modelItem) {
        entries.push([statementId, {
          sourceId: group.sourceId,
          sourceKind: resolved.kind,
          verdict: "unclear",
          rationale: missingResponseRationale(language),
          sourceTextHash,
        }]);
        continue;
      }
      // AI が抜粋を返さなかったとき、その文を書いたときに控えた一節が原文にあれば、それを抜粋にする
      // （「出典に書かれていない」には一節を付けない — 根拠に見えるため）
      const passage = ownGet(statement.passages, group.sourceId);
      const quote = modelItem.quote
        ?? (passage && modelItem.verdict !== "not-in-source" && quoteAppearsInSource(passage, resolved.text) ? passage : undefined);
      // AI が「書いてある」と答えて抜粋を省いたため降格していたとき、控えた一節が原文にあり、
      // 文の数値がすべてその一節にあれば、一節が抜粋の代わりになるので AI の答えに戻す
      // （downgraded は残すので、一節で戻した判定だと分かる）。原文に無い抜粋を返したとき
      // （quote-not-found）は、読み違えかもしれないので戻さない。「食い違う」も、一節が
      // 食い違いの根拠にならないので戻さない
      const downgraded = modelItem.downgraded;
      const restored = downgraded?.from === "supported" && downgraded.reason === "no-quote" && quote !== undefined
        && numbersCovered(statement.statement ?? `${statement.title}\n${statement.body}`, quote);
      const blockId = findBlockIdForQuote(resolved.blocks, quote);
      // quote の位置（PDF のページ・Word の段落）を、判定に使ったのと同じ原文から機械的に解く。
      // verdict には一切影響しない（位置が解けなくても quoteLocation を付けないだけ）。
      const quoteLocation = resolveQuoteLocation(
        { kind: resolved.kind, text: resolved.text, pageStarts: resolved.pageStarts },
        quote,
      );
      entries.push([statementId, {
        sourceId: group.sourceId,
        sourceKind: resolved.kind,
        verdict: restored ? "supported" : modelItem.verdict,
        rationale: restored ? downgraded.rationale : modelItem.rationale,
        ...(downgraded ? { downgraded: { from: downgraded.from, reason: downgraded.reason } } : {}),
        quote,
        blockId,
        ...(ownGet(statement.unverifiedPassages, group.sourceId)
          ? { passageNotFound: ownGet(statement.unverifiedPassages, group.sourceId)! }
          : {}),
        sourceTextOrigin: resolved.origin,
        sourceTextHash,
        ...(quoteLocation ? { quoteLocation } : {}),
      }]);
    }
    groupEntries.set(i, entries);
    processedSourceIds.add(group.sourceId);
  };

  // 並列の走者。次の出典を取る前に中断・degrade を見る（取ったあとは最後まで処理する）。
  // 進捗は「取ったとき」と「終えたとき」に出す（index は終えた数）
  const worker = async (): Promise<void> => {
    while (nextIndex < total) {
      if (signal?.aborted || interrupted) {
        interrupted = true;
        return;
      }
      const i = nextIndex++;
      report(plan.groups[i].sourceId);
      await processGroup(i);
      completed++;
      report(plan.groups[i].sourceId);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  if (signal?.aborted && nextIndex < total) interrupted = true;

  for (let i = 0; i < total; i++) {
    for (const [statementId, entry] of groupEntries.get(i) ?? []) pushEntry(entriesByStatement, statementId, entry);
  }

  for (const [statementId, expected] of expectedSourcesByStatement) {
    if ([...expected].every((sid) => processedSourceIds.has(sid))) {
      doneStatements.add(statementId);
    }
  }

  // ドキュメント単位に文をまとめ、ドキュメント内の全文が完了したものだけ集約する。
  // plan（groups または knownMissing）に実際に登場した文だけを対象にする
  // （statementsById に無関係な文が混入していても無視する）。
  const relevantStatementIds = new Set<string>([
    ...expectedSourcesByStatement.keys(),
    ...plan.knownMissing.map((km) => km.statementId),
  ]);
  const statementIdsByDoc = new Map<string, string[]>();
  for (const id of relevantStatementIds) {
    const statement = statementsById.get(id);
    if (!statement) continue; // ghost（statementsById に無い）は対象外
    const list = statementIdsByDoc.get(statement.docId);
    if (list) list.push(id);
    else statementIdsByDoc.set(statement.docId, [id]);
  }

  const profiles = new Map<string, SourceCheckProfile>();
  const verdictCounts: Partial<Record<string, number>> = {};
  for (const [docId, statementIds] of statementIdsByDoc) {
    const allDone = statementIds.every((id) => doneStatements.has(id));
    if (!allDone) continue;

    const entries: SourceCheckEntry[] = [];
    const statementVerdicts: SourceCheckVerdict[] = [];
    const usedSourceIds = new Set<string>();
    for (const id of statementIds) {
      const statement = statementsById.get(id);
      const stEntries = entriesByStatement.get(id) ?? [];
      const stamped = statement?.statement
        ? stEntries.map((e) => ({ ...e, statement: statement.statement, statementBlockId: statement.statementBlockId }))
        : stEntries;
      entries.push(...stamped);
      statementVerdicts.push(aggregateVerdict(stEntries));
      const expected = expectedSourcesByStatement.get(id);
      if (expected) for (const sid of expected) usedSourceIds.add(sid);
    }

    const verdict = aggregateDocumentVerdict(statementVerdicts);
    const usedModels = [...usedSourceIds].map((sid) => modelBySource.get(sid)).filter((m): m is string => !!m);
    const checkedBy = usedModels.length > 0 ? usedModels[usedModels.length - 1] : "local";
    // ドキュメント全体のタイトル/本文はどの文でも同じ値を持つ（build-statements.ts が揃える）
    const rep = statementsById.get(statementIds[0])!;
    const claimHash = await computeClaimHash(rep.title, rep.hashBody);
    profiles.set(docId, {
      verdict,
      entries,
      checkedAt: now(),
      checkedBy,
      claimHash,
    });
    verdictCounts[verdict] = (verdictCounts[verdict] ?? 0) + 1;
  }

  if (profiles.size > 0 || interrupted) {
    const summaryParts = Object.entries(verdictCounts).map(([v, n]) => `${v}:${n}`);
    const summary =
      summaryParts.length > 0
        ? `${profiles.size} document(s) checked (${summaryParts.join(", ")})${interrupted ? " [interrupted]" : ""}`
        : `source check interrupted before any document completed`;
    await logger([...profiles.keys()], summary, { verdictCounts, interrupted });
  }

  return { profiles, interrupted };
}

function pushEntry(map: Map<string, SourceCheckEntry[]>, statementId: string, entry: SourceCheckEntry): void {
  const list = map.get(statementId);
  if (list) list.push(entry);
  else map.set(statementId, [entry]);
}
