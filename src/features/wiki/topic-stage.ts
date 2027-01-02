// 話題（topic）の段 — 資料（source）から話題ページを作る/改訂する純粋なステージと、
// 既存話題どうしの統合。
//
// note-app.tsx の複数の取り込み経路（ノート取り込み・チャットのナレッジ化・素材 URL/PDF/Word・
// URL 貼付・設定の「話題を整理」）から同じロジックを呼べるよう、依存を引数で注入する形で
// 切り出している。
//
// 知見（claim）を経由してトピックを組み立てる旧方式（runTopicStage・name-topics による
// 話題名の保険・compose-topic による本文生成）は撤去済み（2026-09）。知見はもうトピックの
// 材料にしない — トピックは資料そのものを直接読む新形式（runSourceTopicStage）だけが作る。
//
// 話題どうしの統合（表記ゆれ・粒度違いの近縁話題を 1 つに寄せる）は ingest の隠れた段には
// しない — 設定の「話題を整理」（consolidateExistingTopics）と点検（wiki-linter）の
// redundant 検出に任せる。

import { isConversationSourceId } from "../../lib/conversation/types";
import type { GraphiumDocument, TopicType } from "../../lib/document-types";
import type { EditActivityType } from "../document-provenance/types";
import {
  consolidateTopics,
  normalizeTopicTitle,
  retargetClaimTopicId,
  buildSourceTopicDocument,
  rebuildSourceTopicDocument,
  rebuildSourceBackedWikiDocument,
  routeTopicsForSource,
  fetchReviseParallel,
  isSelfHostedTopicModel,
  reviseTopicFromSource,
  mergeTopicBodies,
  extractWindowFacts,
  type WindowFacts,
  type ExistingTopicRef,
  type TopicSourceRef,
  type TopicRouteExistingRef,
  type TopicRouteResult,
  type NoteIndex,
} from "./wiki-service";
import { withPassageContexts } from "./passage-context";
import { hasLeadingPartial, splitIntoWindows } from "./source-windows";
import { findSameTitleTopic, sameTopicTitle } from "../../lib/topic-title-key";
import { appendTopicLines, normalizeTopicLabel } from "./topic-organize";
import { formatSourceCitation, parseSourceCitations, passageAppearsIn } from "../../lib/source-citations";
import { mapWithConcurrency } from "../../lib/map-with-concurrency";
import { isAbortError } from "../../lib/abort-error";
import { aiErrorCodeOf } from "../../lib/ai-error-codes";
import type { AppliedSkill } from "../skill/skill-purpose";
import { saveWikiWithRetry } from "./claim-topic-link";
// wiki-topic-writer.ts はプロンプト文字列を組むだけの純関数（サーバー専用の依存を持たない）
// なので client バンドルへそのまま import してよい（wiki-linter からの再 export と同じ扱い）。
import { buildWindowTextWithSurvey } from "../../server/services/wiki-topic-writer";
import { ownGet } from "../../lib/own-table";
import {
  extractProgressFingerprint, isSameExtractSource, topicBodyHash,
  type ExtractProgress, type ExtractProgressPending, type ExtractProgressStore, type ExtractProgressTopic,
} from "./extract-progress";

/**
 * 失敗の理由を結果に残す関数を作る。最初の 1 件を残す（同じ原因 — たとえば設定の
 * モデル名が古い — で続けて断られることが多いので、1 件あれば理由は伝わる）。
 * ただし先に残したのが直し方を案内できない失敗（code の無い一時的な失敗など）で、
 * あとから既知の code 付きの断り（NO_MODEL_REGISTERED など）が来たら、そちらに置き換える
 * — 直せる原因のほうを見せる。ユーザーの停止（AbortError）は失敗ではないので残さない。
 * 呼び出し側は、これを localizeAiError に通してトーストに理由として出す。
 */
/**
 * トピックの種類を書く（topic のみ・既に付いていれば変えない・種類が無ければ何もしない）。
 * ドキュメントをその場で書き換えて返す（保存直前に呼ぶ用）。
 */
export function applyTopicType(doc: GraphiumDocument, type: TopicType | undefined): GraphiumDocument {
  if (!type || !doc.wikiMeta || doc.wikiMeta.kind !== "topic" || doc.wikiMeta.topicType) return doc;
  doc.wikiMeta.topicType = type;
  return doc;
}

function failureRecorder(target: { failureError?: unknown }): (err: unknown) => void {
  return (err) => {
    if (err === undefined || isAbortError(err)) return;
    if (
      target.failureError !== undefined
      && (aiErrorCodeOf(target.failureError) !== undefined || aiErrorCodeOf(err) === undefined)
    ) return;
    target.failureError = err;
  };
}

// ── 既存話題どうしの統合（設定「話題を整理」から呼ばれる）──
// 既にページとして存在する話題タイトル全体を対象に、表記ゆれ・粒度違いで
// 増えてしまった話題を、後からまとめて 1 つに寄せる救済。

/** 既存話題どうしの統合の入力（統合先を決める純粋関数に渡す最小情報） */
export type ExistingTopicForMerge = {
  id: string;
  title: string;
  memberClaimIds: string[];
};

/**
 * consolidate-topics の対応表（提案名 → 正式名）から、既存話題どうしの統合先を決める。
 * 副作用を持たない純粋関数（テストしやすいようここだけ切り出す）。
 *
 * 同じ正式名（正規化タイトル）に複数の既存話題がぶら下がったグループについて、
 * タイトルが正式名そのものと一致する話題を統合先（target）に選ぶ（無ければ先頭を選ぶ —
 * 呼び出し側で existingTopics の並び順を安定させておくこと）。
 * 戻り値は「吸収される側の話題 id → 統合先の話題 id」のマップ（吸収される話題のみ含む）。
 */
export function planExistingTopicMerges(
  existingTopics: ExistingTopicForMerge[],
  mapping: Record<string, string>,
): Map<string, string> {
  const groups = new Map<string, ExistingTopicForMerge[]>();
  for (const topic of existingTopics) {
    const canonical = ownGet(mapping, topic.title) ?? topic.title;
    const key = normalizeTopicTitle(canonical);
    const list = groups.get(key) ?? [];
    list.push(topic);
    groups.set(key, list);
  }

  const targetByTopicId = new Map<string, string>();
  for (const [canonicalKey, group] of groups) {
    if (group.length < 2) continue;
    const target = group.find((t) => normalizeTopicTitle(t.title) === canonicalKey) ?? group[0];
    for (const t of group) {
      if (t.id !== target.id) targetByTopicId.set(t.id, target.id);
    }
  }
  return targetByTopicId;
}

/** 既存話題どうしの統合の実行結果 */
export type ConsolidateExistingTopicsResult = {
  /** 吸収され、ゴミ箱へ送った話題数 */
  merged: number;
  /** 本文を書き直した統合先の話題数 */
  rebuilt: number;
  /** compose 失敗・保存失敗などで処理できなかった件数 */
  failed: number;
  /** 失敗の理由（最初の 1 件。本文の統合・組み直しをサーバーが断ったときは code 付き） */
  failureError?: unknown;
};

export type ConsolidateExistingTopicsDeps = {
  loadDoc: (noteId: string) => Promise<GraphiumDocument | null>;
  getCachedDoc: (noteId: string) => GraphiumDocument | null | undefined;
  handleSaveWikiFile: (
    wikiId: string,
    doc: GraphiumDocument,
    options?: { activityType?: EditActivityType; agentLabel?: string; sources?: string[] },
  ) => Promise<boolean | void>;
  /** 吸収された話題をゴミ箱へ送る（ソフトデリート）。既存の handleDeleteWikiFile をそのまま渡す想定 */
  handleDeleteWikiFile: (wikiId: string) => Promise<unknown>;
  /**
   * 資料 id から「タイトル + 全文」を解決する（新形式どうしの本文統合・旧形式を含む組み直しで
   * 使う。出典照合の resolveSourceText と同じ入口を呼び出し側が注入する想定）。
   * ゴミ箱・未検出などで読めない資料は undefined を返す。
   */
  resolveSource: (sourceId: string) => Promise<{ title: string; text: string } | undefined>;
  /**
   * 資料 id からタイトルだけを解決する軽量経路（runSourceTopicStage の resolveSourceTitle と
   * 同じ役割）。未指定・解決不能なら resolveSource（全文取得を伴う）へフォールバックする。
   */
  resolveSourceTitle?: (sourceId: string) => string | undefined;
  noteIndex?: NoteIndex;
  locale: string;
  model?: string;
  /**
   * 保存済み Knowledge Schema（`fm.getKnowledgeSchemaPrompt()`）。サーバーの
   * consolidate-topics / merge-topics / revise-topic は無いと 400 で断るので必須。
   * 以前は任意で、一覧・バナー・点検からの統合が渡し忘れ、本文の統合が毎回断られていた。
   */
  knowledgeSchema: string;
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。トピックの改訂・統合に足す。未指定なら足さない */
  skills?: AppliedSkill[];
  /** 「参照しない」になった資料か。資料から組み直すときに、送信の直前ごとに聞く（RebuildTopicFromSourcesDeps と同じ） */
  isSourceExcluded?: (sourceId: string) => Promise<boolean>;
  log?: (...args: unknown[]) => void;
  /**
   * 組（残す側 1 件）ごとに呼ばれ、その組で使う保存・ゴミ箱送りの関数を返す（保守の操作の記録用）。
   * 無ければ deps の関数をそのまま使う。end は組の処理のあと必ず 1 回呼ばれる。
   */
  groupScope?: (targetId: string, sourceIds: string[]) => Promise<{
    handleSaveWikiFile: ConsolidateExistingTopicsDeps["handleSaveWikiFile"];
    handleDeleteWikiFile: ConsolidateExistingTopicsDeps["handleDeleteWikiFile"];
    end: () => Promise<void>;
  }>;
  /**
   * 残す側（統合先）の題を付け替える対応表（統合先の話題 id → 新しい題）。「もの単位にまとめる」で、
   * X という題のページが無い組が使う。全員が新形式の経路だけで効く（旧形式を含む経路では付け替えない）。
   * 付け替えたときは topicType を外す（元の種類が新しい題に合うとは限らない。未分類に戻り、種類付けが後で付ける）。
   */
  retitleByTargetId?: Map<string, string>;
  /**
   * 本文の作り方の差し込み（統合先の話題 id → 本文の作り方）。指定がある組は AI の本文統合
   * （mergeTopicBodies）を呼ばず、これで本文を作る（「もの単位にまとめる」の機械的な連結）。
   * 全員が新形式の経路だけで効く。戻りが空文字なら本文が作れなかった扱い。
   */
  composeBodyByTargetId?: Map<string, (bodies: { id: string; body: string }[]) => string>;
  /**
   * そのトピックを topicIds に持つ知見の id を返す。新形式のトピックはメンバー知見を持たないので、
   * 吸収されるトピックに結ばれた知見は、これで見つけて統合先へ付け替える。
   */
  claimIdsLinkedToTopic?: (topicId: string) => string[];
};

/**
 * 明示の対応表（吸収される話題 id → 統合先の話題 id）に従って話題どうしを統合する、
 * 副作用ありの実行部分。consolidateExistingTopics（LLM の consolidate-topics 経由）と、
 * 一覧・バナー・点検からの明示選択マージ（mergeTopics）が共通して使う。
 *
 * 本文の作り方は統合先・吸収元の形式で分かれる（知見を経由する統合は撤去済み）:
 *   - 全員が新形式（topicMarkdown を持つ）: mergeTopicBodies で本文どうしを直接統合し、
 *     資料は全員の derivedFromNotes の和にする。
 *   - 1 つでも旧形式: 全体の資料 id（旧形式側はメンバー知見の derivedFromNotes の和、
 *     新形式側は derivedFromNotes そのもの）を集め、rebuildTopicFromSources で
 *     資料から組み直す（結果として新形式へ移行する）。
 *
 * 知見（claim）側の topicIds 付け替え（retargetClaimTopicId）は旧形式との互換のために残す
 * — 新形式の吸収元はメンバー知見を持たないため、この付け替えは何もしない。
 * 最後に、吸収された話題をゴミ箱へ送る（物理削除しない）。ただし本文の統合・組み直しに
 * 失敗したときは、新形式の吸収元（本文がどちらのページにも入っていない）は送らない —
 * failed に数え、元のまま残す。旧形式の吸収元は知見を付け替え済みで中身は失われないので、
 * 組み直しに失敗しても従来どおりゴミ箱へ送る。全員が新形式の組で成功したときと、旧形式を
 * 含む組で組み直しが成功したときは、どちらも吸収元を全員ゴミ箱へ送る（今のまま）。
 */
export async function applyTopicMerges(
  existingTopics: ExistingTopicForMerge[],
  targetByTopicId: Map<string, string>,
  deps: ConsolidateExistingTopicsDeps,
): Promise<ConsolidateExistingTopicsResult> {
  const result: ConsolidateExistingTopicsResult = { merged: 0, rebuilt: 0, failed: 0 };
  if (targetByTopicId.size === 0) return result;
  const log = deps.log ?? (() => {});
  const noteFailure = failureRecorder(result);

  const sourcesByTarget = new Map<string, string[]>();
  for (const [sourceId, targetId] of targetByTopicId) {
    const list = sourcesByTarget.get(targetId) ?? [];
    list.push(sourceId);
    sourcesByTarget.set(targetId, list);
  }
  const topicById = new Map(existingTopics.map((t) => [t.id, t]));

  for (const [targetId, sourceIds] of sourcesByTarget) {
    // 組ごとの保存・ゴミ箱送り（保守の操作の記録つき）。groupScope が無ければ deps そのまま
    let scope: Awaited<ReturnType<NonNullable<ConsolidateExistingTopicsDeps["groupScope"]>>> | undefined;
    let groupDeps: ConsolidateExistingTopicsDeps = deps;
    try {
      if (deps.groupScope) {
        scope = await deps.groupScope(targetId, sourceIds);
        groupDeps = {
          ...deps,
          handleSaveWikiFile: scope.handleSaveWikiFile,
          handleDeleteWikiFile: scope.handleDeleteWikiFile,
        };
      }
      const targetDoc = deps.getCachedDoc(`wiki:${targetId}`) ?? (await deps.loadDoc(`wiki:${targetId}`));
      if (!targetDoc?.wikiMeta || targetDoc.wikiMeta.kind !== "topic") {
        result.failed++;
        continue;
      }

      // 吸収される話題をゴミ箱へ送る。その話題に結ばれた知見（topicIds）を先に統合先へ付け替え、
      // 付け替えられなかったときは送らずに残す（結びつきが消えた話題を指したままにしない）。
      const trashAbsorbedTopic = async (sourceId: string) => {
        try {
          for (const claimId of deps.claimIdsLinkedToTopic?.(sourceId) ?? []) {
            const outcome = await saveWikiWithRetry(groupDeps.handleSaveWikiFile, claimId, async () => {
              const claimDoc = deps.getCachedDoc(`wiki:${claimId}`) ?? (await deps.loadDoc(`wiki:${claimId}`));
              if (claimDoc?.wikiMeta?.kind !== "claim") return null;
              const nextMeta = retargetClaimTopicId(claimDoc.wikiMeta, sourceId, targetId);
              return nextMeta === claimDoc.wikiMeta ? null : { ...claimDoc, wikiMeta: nextMeta };
            });
            if (outcome === "failed") throw new Error(`failed to retarget claim ${claimId}`);
          }
          await groupDeps.handleDeleteWikiFile(sourceId);
          result.merged++;
        } catch (err) {
          log("統合された話題のゴミ箱送りに失敗:", sourceId, err);
          result.failed++;
          noteFailure(err);
        }
      };

      // 吸収される話題それぞれの実ドキュメントを読む（新形式判定・derivedFromNotes 収集用）。
      const sourceDocs: { id: string; doc: GraphiumDocument }[] = [];
      for (const sourceId of sourceIds) {
        const doc = deps.getCachedDoc(`wiki:${sourceId}`) ?? (await deps.loadDoc(`wiki:${sourceId}`));
        if (doc?.wikiMeta && doc.wikiMeta.kind === "topic") sourceDocs.push({ id: sourceId, doc });
      }
      const sourceDocById = new Map(sourceDocs.map((d) => [d.id, d.doc]));

      // 知見側 topicIds の付け替え（旧形式の互換）。新形式の吸収元は memberClaimIds が
      // 空なので何もしない。
      // 付け替えの保存が例外になった吸収元は、知見が吸収元を指したままなので
      // ゴミ箱へ送らず（failed に数えて）元のまま残す。
      const retargetFailedIds = new Set<string>();
      for (const sourceId of sourceIds) {
        const source = topicById.get(sourceId);
        if (!source) continue;
        for (const claimId of source.memberClaimIds) {
          try {
            const claimDoc = deps.getCachedDoc(`wiki:${claimId}`) ?? (await deps.loadDoc(`wiki:${claimId}`));
            if (claimDoc?.wikiMeta && claimDoc.wikiMeta.kind === "claim") {
              const nextMeta = retargetClaimTopicId(claimDoc.wikiMeta, sourceId, targetId);
              if (nextMeta !== claimDoc.wikiMeta) {
                await groupDeps.handleSaveWikiFile(claimId, { ...claimDoc, wikiMeta: nextMeta });
              }
            }
          } catch (err) {
            log("知見の話題リンク付け替えに失敗:", claimId, err);
            if (!retargetFailedIds.has(sourceId)) {
              retargetFailedIds.add(sourceId);
              result.failed++;
              noteFailure(err);
            }
          }
        }
      }

      const targetIsNew = typeof targetDoc.wikiMeta.topicMarkdown === "string";
      const allNew = targetIsNew
        && retargetFailedIds.size === 0
        && sourceDocs.length === sourceIds.length
        && sourceDocs.every(({ doc }) => typeof doc.wikiMeta!.topicMarkdown === "string");

      if (allNew) {
        // 全員新形式: 本文どうしを直接統合する（資料は全員の derivedFromNotes の和）。
        const seen = new Set<string>();
        const refIds: string[] = [];
        for (const id of targetDoc.wikiMeta.derivedFromNotes ?? []) {
          if (!seen.has(id)) { seen.add(id); refIds.push(id); }
        }
        for (const { doc } of sourceDocs) {
          for (const id of doc.wikiMeta!.derivedFromNotes ?? []) {
            if (!seen.has(id)) { seen.add(id); refIds.push(id); }
          }
        }
        const bodies = [
          targetDoc.wikiMeta.topicMarkdown as string,
          ...sourceDocs.map(({ doc }) => doc.wikiMeta!.topicMarkdown as string),
        ];
        // 題の付け替え（指定があり、いまの題と違うときだけ）
        const newTitle = deps.retitleByTargetId?.get(targetId);
        const title = newTitle && newTitle !== targetDoc.title ? newTitle : targetDoc.title;
        const compose = deps.composeBodyByTargetId?.get(targetId);
        const mergedBody = compose
          ? compose([
              { id: targetId, body: bodies[0] },
              ...sourceDocs.map(({ id, doc }) => ({ id, body: doc.wikiMeta!.topicMarkdown as string })),
            ])
          : await mergeTopicBodies(
              title,
              bodies,
              deps.locale,
              deps.model,
              deps.knowledgeSchema,
              noteFailure,
              deps.skills,
            );
        if (mergedBody) {
          const sourceRefs = await collectSourceRefs(refIds, deps);
          let baseDoc: GraphiumDocument = targetDoc;
          if (title !== targetDoc.title) {
            const { topicType: _dropped, ...metaWithoutType } = targetDoc.wikiMeta;
            baseDoc = {
              ...targetDoc,
              title,
              pages: targetDoc.pages.map((p, i) => (i === 0 ? { ...p, title } : p)),
              wikiMeta: metaWithoutType,
            };
          }
          const rewritten = withPassageContexts(
            rebuildSourceTopicDocument(baseDoc, mergedBody, sourceRefs, deps.model ?? null, deps.noteIndex, deps.locale),
            [],
            [targetDoc, ...sourceDocs.map(({ doc }) => doc)].flatMap((d) => d.wikiMeta?.passageContexts ?? []),
          );
          await groupDeps.handleSaveWikiFile(targetId, rewritten, {
            activityType: "wiki_cross_update",
            sources: sourceRefs.map((r) => r.id),
          });
          result.rebuilt++;
        } else {
          // 本文が作れなかった: 吸収される側はゴミ箱へ送らずに残す（本文が残す側に入って
          // いないまま消えるのを防ぐ）。新形式の吸収元にはメンバー知見が無いので、上の
          // 付け替えで動いたものも無い — どちらのページも元のまま。
          result.failed++;
          continue;
        }
      } else {
        // 1 つでも旧形式: 全体の資料 id の和を集め、資料から組み直す（新形式へ移行する）。
        const collectedSourceIds = new Set<string>();
        const addFromOldFormatMember = async (topicRef: ExistingTopicForMerge | undefined) => {
          if (!topicRef) return;
          // 付け替えに失敗した吸収元は組み直しの入力から外す（元のまま残すため）
          if (retargetFailedIds.has(topicRef.id)) return;
          for (const claimId of topicRef.memberClaimIds) {
            const claimDoc = deps.getCachedDoc(`wiki:${claimId}`) ?? (await deps.loadDoc(`wiki:${claimId}`));
            for (const sid of claimDoc?.wikiMeta?.derivedFromNotes ?? []) collectedSourceIds.add(sid);
          }
        };

        if (targetIsNew) {
          for (const id of targetDoc.wikiMeta.derivedFromNotes ?? []) collectedSourceIds.add(id);
        } else {
          await addFromOldFormatMember(topicById.get(targetId));
        }
        for (const sourceId of sourceIds) {
          const sourceDoc = sourceDocById.get(sourceId);
          // 付け替えに失敗した吸収元は新形式でも入力から外す（元のまま残すため）
          if (retargetFailedIds.has(sourceId)) continue;
          if (sourceDoc && typeof sourceDoc.wikiMeta!.topicMarkdown === "string") {
            for (const id of sourceDoc.wikiMeta!.derivedFromNotes ?? []) collectedSourceIds.add(id);
          } else {
            await addFromOldFormatMember(topicById.get(sourceId));
          }
        }

        let rebuildFailed = false;
        if (collectedSourceIds.size > 0) {
          const rebuildResult = await rebuildTopicFromSources(targetId, [...collectedSourceIds], {
            loadDoc: deps.loadDoc,
            getCachedDoc: deps.getCachedDoc,
            handleSaveWikiFile: groupDeps.handleSaveWikiFile,
            resolveSource: deps.resolveSource,
            resolveSourceTitle: deps.resolveSourceTitle,
            noteIndex: deps.noteIndex,
            locale: deps.locale,
            model: deps.model,
            knowledgeSchema: deps.knowledgeSchema,
            skills: deps.skills,
            isSourceExcluded: deps.isSourceExcluded,
            log: deps.log,
          });
          if (rebuildResult.rebuilt) {
            result.rebuilt++;
          } else {
            // 本文が作れなくても、知見の合流（上で実施済み）は続行する。ゴミ箱送りは
            // 下で吸収元の形式ごとに分ける。
            result.failed++;
            noteFailure(rebuildResult.failureError);
            rebuildFailed = true;
          }
        } else {
          // 付け替え失敗の吸収元ですでに数えている場合は二重に数えない
          if (retargetFailedIds.size === 0) result.failed++;
          rebuildFailed = true;
        }

        if (rebuildFailed) {
          // 組み直しに失敗したとき: 新形式の吸収元は本文がどちらのページにも入っていないので
          // ゴミ箱へ送らず元のまま残す。旧形式の吸収元は知見を付け替え済みで中身は失われない
          // ので、従来どおりゴミ箱へ送る。
          for (const sourceId of sourceIds) {
            const sourceDoc = sourceDocById.get(sourceId);
            const isNewFormat = sourceDoc !== undefined && typeof sourceDoc.wikiMeta!.topicMarkdown === "string";
            if (isNewFormat) continue;
            if (retargetFailedIds.has(sourceId)) continue;
            await trashAbsorbedTopic(sourceId);
          }
          continue;
        }
      }

      for (const sourceId of sourceIds) {
        if (retargetFailedIds.has(sourceId)) continue;
        await trashAbsorbedTopic(sourceId);
      }
    } catch (err) {
      log("既存話題の統合処理に失敗:", targetId, err);
      result.failed++;
      noteFailure(err);
    } finally {
      // 途中の continue・例外でも組の記録を閉じる（1 回だけ）
      if (scope) {
        try {
          await scope.end();
        } catch (err) {
          log("統合の組の記録を閉じるのに失敗:", targetId, err);
        }
      }
    }
  }

  return result;
}

/**
 * 既存話題どうしを consolidate-topics（LLM）で判断して統合する（設定「話題を整理」から呼ばれる）。
 * 1. 全既存話題タイトルを consolidate-topics に渡し対応表を得る（失敗時は何もしない）。
 * 2. planExistingTopicMerges で統合先を決める。
 * 3. applyTopicMerges で実際の付け替え・本文書き直し・ゴミ箱送りを行う。
 */
export async function consolidateExistingTopics(
  existingTopics: ExistingTopicForMerge[],
  deps: ConsolidateExistingTopicsDeps,
): Promise<ConsolidateExistingTopicsResult> {
  const result: ConsolidateExistingTopicsResult = { merged: 0, rebuilt: 0, failed: 0 };
  if (existingTopics.length < 2) return result;
  const log = deps.log ?? (() => {});

  let mapping: Record<string, string> = {};
  try {
    // 統合は最適化であって必須ではないので、断られたら何もせずに返す（件数は 0 のまま）。
    // ただし断られた理由は残す — 呼び出し側が「統合 0 件」を完了として見せないように。
    mapping = await consolidateTopics(
      existingTopics.map((t) => t.title),
      [],
      deps.locale,
      deps.model,
      deps.knowledgeSchema,
      failureRecorder(result),
    );
  } catch (err) {
    log("既存話題の統合(consolidate-topics)に失敗:", err);
    failureRecorder(result)(err);
    return result;
  }
  if (Object.keys(mapping).length === 0) return result;

  const targetByTopicId = planExistingTopicMerges(existingTopics, mapping);
  return applyTopicMerges(existingTopics, targetByTopicId, deps);
}

/**
 * ユーザーが明示的に選んだ「残すテーマ」「まとめるテーマ」を統合する。
 * バナーの類似テーマ候補・一覧の選択統合・点検の redundant 手当てが共通して使う入口。
 * どれを統合するかの判断に LLM は呼ばない（判断済みの組をそのまま applyTopicMerges に
 * 渡すだけ）。本文の統合・組み直しでは呼ぶので、deps に Knowledge Schema が要る。
 */
export async function mergeTopicsExplicit(
  keepId: string,
  mergeIds: string[],
  existingTopics: ExistingTopicForMerge[],
  deps: ConsolidateExistingTopicsDeps,
): Promise<ConsolidateExistingTopicsResult> {
  const targetByTopicId = new Map<string, string>();
  for (const id of mergeIds) {
    if (id === keepId) continue;
    targetByTopicId.set(id, keepId);
  }
  return applyTopicMerges(existingTopics, targetByTopicId, deps);
}

// ── 新形式トピックの段（資料を直接読む。2026-09〜）──
// 知見（claim）はトピックの材料にしない。資料 1 本ごとに Topic Router へ「改訂する既存
// トピック / 新しく作るトピック名」を判断させ、Topic Reviser で「前の本文 + 資料全文」から
// 次の版の本文を作る。埋め込み類似度・正規化タイトル一致による機械的な名寄せは行わない
// （routeTopicsForSource が既存トピック index を渡し、LLM 自身に判断させる）。

/** 話題の段に渡す資料（source）1 件分の入力。知見ではなく資料そのもの */
export type SourceTopicStageInput = {
  id: string;
  title: string;
  /** 資料の全文（取り込みで既に持っている本文をそのまま渡す。再取得しない・上限は置かない） */
  text: string;
  /**
   * できた・改訂したトピックの generatedBy.model に記録するモデル名（取り込みが返したモデル ID）。
   * 記録専用で、振り分け・改訂の body.model には使わない — サーバーは body.model を設定の
   * 表示名として引くので、モデル ID を送ると表示名とモデル ID が違うモデルでは断られる
   * （振り分け・改訂のモデルは SourceTopicStageDeps.model）。
   */
  generatedByModel?: string;
};

/** 新形式トピックの段の実行結果（トースト表示・出典照合の導線に使う） */
export type SourceTopicStageResult = {
  /** 新規作成した話題ページ数 */
  created: number;
  /** 資料を反映して本文を改訂した話題ページ数（新形式の改訂 + 旧形式からの移行を含む） */
  updated: number;
  /** 旧形式（知見由来）から新形式へ移行した話題ページ数（updated の内数） */
  migrated: number;
  /**
   * 移行時に読めなかった資料の延べ件数（ゴミ箱・未検出等。rebuildTopicFromSources の
   * sourcesSkipped の合計）。黙って捨てず、トーストで件数として伝える。
   */
  migratedSourcesSkipped: number;
  /** 振り分け・改訂に失敗した件数 */
  failed: number;
  /**
   * 失敗の理由（最初の 1 件）。振り分け・改訂をサーバーが断ったときは code 付きの Error
   * （設定のモデル名が見つからないときは NO_MODEL_REGISTERED）。トーストに理由として出す
   */
  failureError?: unknown;
  /** 新規作成と振り分けられたが、題が既存と同じなので既存の改訂に回した件数 */
  reroutedToExisting: number;
  /** この実行で新規作成した話題（呼び出し側が並行実行の既存一覧に引き継ぐ） */
  createdTopics: { id: string; title: string }[];
  /** 触れた（作成・改訂・移行の）話題 id（トーストの「出典照合する」導線・未照合件数の対象） */
  touchedTopicIds: string[];
  /**
   * 1 回の振り分けで、モデルの入力に収まらず一覧に載せなかった既存トピックの数の最大値
   * （無い・0 なら全部載せた。完了表示に件数を出す）
   */
  omittedExistingTopics?: number;
  /** 途中で「参照しない」になり、送らずに飛ばした（止めた）資料の数 */
  excluded?: number;
};

export type SourceTopicStageDeps = {
  loadDoc: (noteId: string) => Promise<GraphiumDocument | null>;
  getCachedDoc: (noteId: string) => GraphiumDocument | null | undefined;
  handleSaveWikiFile: (
    wikiId: string,
    doc: GraphiumDocument,
    options?: { activityType?: EditActivityType; agentLabel?: string; sources?: string[] },
  ) => Promise<boolean | void>;
  handleCreateWikiFile: (
    doc: GraphiumDocument,
    options?: { activityType?: EditActivityType; agentLabel?: string; sources?: string[] },
  ) => Promise<string>;
  /** 既存の話題ページ一覧（id・title・oneLiner）。関数内で新規作成分を追記していく */
  existingTopicRefs: ExistingTopicRef[];
  noteIndex?: NoteIndex;
  locale: string;
  /**
   * 振り分け・改訂・見取り図に使うモデルの表示名（body.model に載る）。未指定なら各 API 関数が
   * 設定の既定モデルを送る — 取り込み本体と同じモデルで走る（知見の有無に関係なく）。
   */
  model?: string;
  /** この実行で共通に使う、保存済み Knowledge Schema 本文（route-topics / revise-topic は無いと 400 なので必須） */
  knowledgeSchema: string;
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。トピックの改訂に足す。未指定なら足さない */
  skills?: AppliedSkill[];
  /**
   * 資料 id から「タイトル + 全文」を解決する（出典照合の resolveSourceText と同じ入口を
   * 呼び出し側が注入する想定）。ゴミ箱・未検出などで読めない資料は undefined を返す
   * — 呼び出し側（rebuildTopicFromSources）はそれを件数として数え、黙って握り潰さない。
   */
  resolveSource: (sourceId: string) => Promise<{ title: string; text: string } | undefined>;
  /**
   * 資料 id からタイトルだけを解決する（全文は不要な場面用）。既存の参照先タイトルを
   * 引ける索引（出典照合の resolveSourceCheckTitles 相当）を呼び出し側が注入する想定。
   * 未指定・解決不能なら resolveSource（全文取得を伴う）へフォールバックする —
   * 改訂のたびに過去の資料本文（PDF 抽出等）を読み直すコストを避けるための経路。
   */
  resolveSourceTitle?: (sourceId: string) => string | undefined;
  onTopicSaved?: (
    topicId: string,
    doc: GraphiumDocument,
    triggerSourceId: string,
    mode: "create" | "update" | "migrate",
  ) => void;
  /**
   * 資料の見取り図を 1 回作る（窓が複数のときだけ呼ぶ。先頭の窓だけを渡す）。
   * 失敗・null を返しても処理は止めず、見取り図なしで窓ごとの振り分け・改訂を続ける。
   * 未指定なら見取り図を作らない（テストでの省略を許すため）。
   */
  surveySource?: (
    source: { title: string; text: string },
    language: string,
    model?: string,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  /**
   * その資料が AI に渡せない（「参照しない」）か。順番が来たとき・資料を送る直前ごとに聞く。
   * true になった資料はそこで止め、まだ保存していない改訂も書かない。未指定なら確かめない
   */
  isSourceExcluded?: (sourceId: string) => Promise<boolean>;
  /** 中断シグナル。窓ループの合間（次の窓に入る前）で見る。未指定なら中断しない */
  signal?: AbortSignal;
  /** 窓ごとの進捗通知（資料が複数窓に分かれたときだけ呼ぶ） */
  onWindowProgress?: (p: { sourceId: string; windowIndex: number; windowTotal: number }) => void;
  /**
   * 1 本の資料の中の進み具合（読んでいる・トピックを何枚中何枚書いたか）。
   * 1 本の資料から十数枚のトピックを書くこともあり、資料の境目でしか進まない表示だと止まって見えるため
   */
  onStageProgress?: (p: SourceTopicStageProgress) => void;
  /**
   * 1 つの窓（窓 1 枚の資料なら全文）が触る話題の改訂・新規作成を、同時に何本まで走らせるか。
   * 未指定なら TOPIC_REVISE_CONCURRENCY。1 にすると従来どおり 1 本ずつ。
   */
  reviseConcurrency?: number;
  /**
   * 改訂に使うモデルのサーバーが同時に処理できる数を調べる（テスト用の差し替え口）。
   * 未指定なら fetchReviseParallel(deps.model, deps.signal)。分からなければ undefined
   */
  resolveReviseParallel?: () => Promise<number | undefined>;
  log?: (...args: unknown[]) => void;
  /**
   * トピックの書き方。"revise"（省略時）は窓ごと・トピックごとに本文を書き直す。
   * "extract" は窓ごとに 1 回だけ抜き出し、本文の末尾に行を足す。
   * ただし、その資料を既に引いているトピックがあるとき（読み直し）は "revise" で処理する。
   * "auto" は、自分で動かしているサーバーのモデルで、選んだスキルが無いときだけ "extract"、ほかは "revise"
   */
  writeMode?: "revise" | "extract" | "auto";
  /**
   * この資料を出典にしているトピック・回答ページの id（writeMode "extract" の前に聞く）。
   * existingTopicRefs の sourceIds は読み込み済みのページの分しか無いので、索引から引く
   */
  findTopicsCitingSource?: (sourceId: string) => string[] | Promise<string[]>;
  /**
   * 抜き出しの途中の控え（writeMode "extract" で、区間が 2 つ以上の資料だけ）。
   * 途中で終わった資料を、続きの区間から読む。未指定なら控えない
   */
  extractProgress?: ExtractProgressStore;
  /**
   * 行を足したあと、保存の直前に本文を整理する（writeMode "extract" のときだけ呼ぶ）。
   * 戻りは id → 整理後の本文。返らなかった id は元のまま
   */
  organizeTopics?: (
    /** addedLines はこの実行で足した行。整理が動かせるのはこの行だけ */
    pages: Array<{ id: string; title: string; body: string; isMain: boolean; addedLines: string[] }>,
    ctx: {
      sourceId: string;
      language: string;
      signal?: AbortSignal;
      /** 中断された・資料が「参照しない」になった。AI を呼ぶ前に毎回確かめる */
      shouldStop?: () => Promise<boolean>;
    },
  ) => Promise<Map<string, string>>;
};

/**
 * 1 つの窓が触る話題の改訂・新規作成を同時に走らせる本数の既定値。
 *
 * 同じ窓の中では、改訂は話題ごとに別のページを読んで別の本文を書くので互いに依存しない
 * （振り分けの結果を待ってから始まり、窓どうしは前の窓の本文を受け取るので直列のまま）。
 * 実測では方法の章で 1 窓あたり約 17 回の改訂が直列に走っていたのが、長い資料の時間の正体
 * だった。上限を設けるのは AI の提供元の同時接続数を使い切らないため。ローカルのモデルは
 * 同時に処理できる数が決まっているので、改訂に使うモデルのサーバーがそれを知らせてきたとき
 * （llama.cpp の同時枠数。/model-capacity の parallel）は、その数まで。設定にはしない。
 */
export const TOPIC_REVISE_CONCURRENCY = 4;

/** 1 本の資料の中の進み具合 */
export type SourceTopicStageProgress = {
  sourceId: string;
  /** reading: 見取り図・振り分け（何を書くか決めている）／writing: トピックを書いている */
  phase: "reading" | "writing";
  /** この窓で書き終えたトピックの数（失敗・停止も 1 枚と数える） */
  written: number;
  /** この窓で書くトピックの数（reading の間は 0） */
  planned: number;
  windowIndex: number;
  windowTotal: number;
};

/**
 * 窓ごとの書き進みを数える。書く数を知らせてから、1 枚終わるごとに知らせる。
 * 返す wrap で mapWithConcurrency の 1 件ぶんの処理を包む（成功・失敗・早期 return のどれでも 1 と数える）
 */
function writingProgress(
  deps: Pick<SourceTopicStageDeps, "onStageProgress">,
  base: { sourceId: string; windowIndex: number; windowTotal: number },
  planned: number,
): <T>(fn: (item: T) => Promise<void>) => (item: T) => Promise<void> {
  let written = 0;
  if (planned > 0) deps.onStageProgress?.({ ...base, phase: "writing", written, planned });
  return (fn) => async (item) => {
    try {
      await fn(item);
    } finally {
      written++;
      deps.onStageProgress?.({ ...base, phase: "writing", written, planned });
    }
  };
}

/**
 * 資料 id の列から TopicSourceRef（id + title）を集める。knownSource と一致する id は
 * 全文を再取得せずタイトルだけそのまま使う。それ以外はまず resolveSourceTitle（軽量・
 * 全文を読まない）を試し、無い／解決できないときだけ resolveSource（全文取得を伴う）に
 * フォールバックする。解決できない id は結果から静かに落ちる（本文中の [[source:id]]
 * 引用自体は resolveSourceCitations のフォールバックで文字列として残るため、参照そのものが
 * 消えるわけではない）。
 * ただし AI との会話の id は、読めなくても落とさない。本文には会話から書いた文が残っているので、
 * 出典の id が消えると「会話を出典に持つページは外へ書き出さない」決まりが効かなくなる。
 */
export async function collectSourceRefs(
  ids: string[],
  deps: Pick<SourceTopicStageDeps, "resolveSource" | "resolveSourceTitle">,
  knownSource?: SourceTopicStageInput,
): Promise<TopicSourceRef[]> {
  const refs: TopicSourceRef[] = [];
  for (const id of ids) {
    if (knownSource && id === knownSource.id) {
      refs.push({ id, title: knownSource.title });
      continue;
    }
    const titleOnly = deps.resolveSourceTitle?.(id);
    if (titleOnly) {
      refs.push({ id, title: titleOnly });
      continue;
    }
    const resolved = await deps.resolveSource(id);
    if (resolved) refs.push({ id, title: resolved.title });
    else if (isConversationSourceId(id)) refs.push({ id, title: id });
  }
  return refs;
}

/**
 * 振り分けの結果のうち「新規作成」の名前が、既存の題と機械的に同じと言い切れるもの
 * （空白・大文字小文字・ハイフン・「の」・末尾の括弧書きの違いだけ）を既存の改訂に回す。
 * 振り分け（AI）が 400 件の一覧から見落とした重複を、何も捨てずに拾い直す。
 * - answer ページには寄せない（回答ページは別物）
 * - 括弧書きが別の既存が複数あって曖昧なときは寄せない（findSameTitleTopic が null を返す）
 * - 新規作成どうしでも題が同じなら先頭 1 件だけ残す
 * - createTypes に種類があり、寄せ先に種類が無ければ types（未分類に種類を付ける経路）へ流す
 * 入力の route は書き換えず、新しい route を返す。
 */
export function rerouteSameTitleCreates(
  route: TopicRouteResult,
  existingTopicRefs: ExistingTopicRef[],
  log?: (...args: unknown[]) => void,
): { route: TopicRouteResult; rerouted: number } {
  const candidates = existingTopicRefs.filter((t) => t.kind !== "answer");
  const update = [...route.update];
  const types = { ...route.types };
  const create: string[] = [];
  let rerouted = 0;
  for (const name of new Set(route.create)) {
    const hit = findSameTitleTopic(name, candidates);
    if (hit) {
      if (!update.includes(hit.id)) update.push(hit.id);
      const type = ownGet(route.createTypes, name)!;
      if (type && !hit.topicType && !types[hit.id]) types[hit.id] = type;
      rerouted++;
      log?.("新規の題が既存と同じなので改訂に回した:", name, "→", hit.title);
      continue;
    }
    if (create.some((c) => sameTopicTitle(c, name))) continue;
    create.push(name);
  }
  return { route: { ...route, update, create, types }, rerouted };
}

/**
 * 話題の段（新形式）を実行する。sources は取り込み等で今回処理し終えた資料の一覧
 * （知見の有無に関係なく、資料 1 本につき 1 件渡す）。
 */
export async function runSourceTopicStage(
  sources: SourceTopicStageInput[],
  deps: SourceTopicStageDeps,
): Promise<SourceTopicStageResult> {
  const result: SourceTopicStageResult = {
    created: 0,
    updated: 0,
    migrated: 0,
    migratedSourcesSkipped: 0,
    failed: 0,
    reroutedToExisting: 0,
    createdTopics: [],
    touchedTopicIds: [],
  };
  if (sources.length === 0) return result;

  const log = deps.log ?? (() => {});
  const existingTopicRefs = [...deps.existingTopicRefs];
  const noteFailure = failureRecorder(result);
  let reviseConcurrency = Math.max(1, Math.floor(deps.reviseConcurrency ?? TOPIC_REVISE_CONCURRENCY));
  // 改訂に使うモデルのサーバーが同時に処理できる数を知らせてきたとき（llama.cpp）は、その数まで。
  // 振り分けとは別のモデルになりうるので、改訂のモデルで 1 回だけ聞く。失敗は今までどおりの本数
  try {
    const parallel = await (deps.resolveReviseParallel ?? (() => fetchReviseParallel(deps.model, deps.signal)))();
    if (typeof parallel === "number" && Number.isInteger(parallel) && parallel > 0) {
      reviseConcurrency = Math.min(reviseConcurrency, parallel);
    }
  } catch {
    // 調べられなくても今までどおり
  }
  // 自分で動かすサーバーは書く速さが遅いので、書く量の少ない抜き出しを使う（上の問い合わせで分かる）
  // 利用者が選んだスキルは抜き出しの呼び出しに渡らないので、あるときは自動では選ばない
  const extracts =
    deps.writeMode === "extract"
    || (deps.writeMode === "auto" && !deps.skills?.length && isSelfHostedTopicModel(deps.model));

  for (let source of sources) {
    // 停止は資料の境目でも見る（資料を何本も渡されたとき、残りに入らない）
    if (deps.signal?.aborted) break;
    const failedBefore = result.failed;
    // 順番待ちや処理の途中で「参照しない」が付くことがあるので、送る直前ごとに聞き直す
    let excluded = false;
    const blocked = async () => {
      if (excluded) return true;
      if ((await deps.isSourceExcluded?.(source.id)) && !excluded) {
        excluded = true;
        result.excluded = (result.excluded ?? 0) + 1;
      }
      return excluded;
    };
    const saveProgress = async (progress: ExtractProgress | null) => {
      try {
        await deps.extractProgress?.save(source.id, progress);
      } catch (err) {
        // 控えられなくても読むのは続ける（途中で終わったときに読み直しになるだけ）
        log("抜き出しの途中の控えを保存できなかった:", source.id, err);
      }
    };
    if (await blocked()) {
      await saveProgress(null);
      continue;
    }
    let windows = splitIntoWindows(source.text);
    // 保存するトピックに記録するモデル名。API へのモデル指定（deps.model）とは別に持つ。
    // どちらも無い（一括処理など、設定の既定モデルに任せた呼び出し）ときは、改訂 API が返した
    // モデルを記録する。無いままだと generatedBy.model が "unknown" で保存される。
    let generatedByModel: string | null = source.generatedByModel ?? deps.model ?? null;
    const noteModel = (model: string) => { generatedByModel ??= model; };

    // 抜き出しの書き方。この資料を既に引いているトピックがあるとき（読み直し）は下の経路のまま。
    // id に引用の記法を壊す文字があるときも使わない
    const usable = extracts && !/[\]|\r\n]/.test(source.id);
    // 前に途中で終わっていれば、その続きから読む（引いているページは、その途中の実行が作ったもの）
    let progress: ExtractProgress | null = null;
    if (usable) {
      try {
        progress = (await deps.extractProgress?.load(source.id)) ?? null;
      } catch (err) {
        log("抜き出しの途中の控えを読めなかった:", source.id, err);
      }
      if (progress) {
        const kept = isSameExtractSource(progress, source.id, source.text) ? splitIntoWindows(progress.text) : [];
        if (kept.length > 1 && kept.length === progress.windows) {
          source = { ...source, text: progress.text };
          windows = kept;
        } else {
          progress = null;
        }
      }
    }
    // 控えを使わずに読んだ（本文が変わった・書き直しの方式）ときは、最後まで読めてから消す。
    // 先に消すと、読めずに終わったとき、途中までの資料が読み終えたものとして飛ばされる
    const settleProgress = async () => {
      if (result.failed === failedBefore && !deps.signal?.aborted) await saveProgress(null);
    };
    const citing = extracts ? await deps.findTopicsCitingSource?.(source.id) : undefined;
    if (!progress && citing?.length) {
      // 読み直し: 書き直しの経路で、引いているページを必ず改訂対象にする
      markAsCiting(existingTopicRefs, new Set(citing), source.id);
    }
    if (
      usable
      && (progress
        || (!citing?.length && !existingTopicRefs.some((t) => t.sourceIds?.includes(source.id))))
    ) {
      const outcome = await runExtractForSource({
        source,
        windows,
        deps,
        result,
        existingTopicRefs,
        concurrency: reviseConcurrency,
        blocked,
        noteFailure,
        noteModel,
        generatedByModel: () => generatedByModel,
        log,
        progress,
        citing: citing ?? [],
        saveProgress,
      });
      if (outcome === "done") continue;
    }

    if (windows.length === 1) {
      deps.onStageProgress?.({ sourceId: source.id, phase: "reading", written: 0, planned: 0, windowIndex: 0, windowTotal: 1 });
      // 窓 1 枚（資料が窓 1 枚に収まる）: 従来通り全文で振り分け 1 回・改訂 1 回。
      // 中断シグナルは複数窓と同じく振り分け・改訂の fetch に渡す。以前は窓 1 枚の資料
      // （短い Word・ノートの大半）にだけ渡っておらず、停止を押しても振り分け・改訂が最後まで走った。
      let route: TopicRouteResult;
      try {
        const existingForRouter: TopicRouteExistingRef[] = existingTopicRefs.map((t) => ({
          id: t.id,
          title: t.title,
          oneLiner: t.oneLiner,
          ...(t.kind === "answer" ? { kind: "answer" as const } : {}),
          ...(t.topicType ? { topicType: t.topicType } : {}),
        }));
        route = await routeTopicsForSource(
          { id: source.id, title: source.title, text: source.text },
          existingForRouter,
          deps.locale,
          deps.model,
          deps.signal,
          deps.knowledgeSchema,
        );
      } catch (err) {
        // ユーザーの停止は失敗ではない（複数窓の経路と同じ扱い）
        if (isAbortError(err) || deps.signal?.aborted) break;
        result.failed++;
        noteFailure(err);
        log("資料の振り分け(route-topics)に失敗:", source.id, err);
        continue;
      }
      // 題が既存と同じと言い切れる新規作成は、既存の改訂に回す
      const rr = rerouteSameTitleCreates(route, existingTopicRefs, log);
      route = rr.route;
      result.reroutedToExisting += rr.rerouted;
      if (route.omittedTopics && route.omittedTopics > (result.omittedExistingTopics ?? 0)) result.omittedExistingTopics = route.omittedTopics;

      // ルーターの結果に加え、今回の資料を既に引用済みの新形式トピックは必ず改訂対象に
      // 含める（和集合。ルーターは資料 1 本ずつしか見ないため、既存の引用が古くなっても
      // 拾わないことがある — LLM の判断任せにせず機械的に見つける）。
      const previouslyCitedIds = new Set(
        existingTopicRefs.filter((t) => t.sourceIds?.includes(source.id)).map((t) => t.id),
      );
      const updateIds = [...new Set([...route.update, ...previouslyCitedIds])];
      const counted = writingProgress(
        deps,
        { sourceId: source.id, windowIndex: 0, windowTotal: 1 },
        updateIds.length + new Set(route.create).size,
      );

      // 改訂は話題ごとに別のページを読んで別の本文を書くので、同じ資料の中では互いに
      // 依存しない。reviseConcurrency 本まで同時に走らせる（停止は各話題の入口で見る —
      // 走り出した改訂は fetch に渡した signal で止まる）。
      await mapWithConcurrency(updateIds, reviseConcurrency, counted(async (topicId: string) => {
        if (deps.signal?.aborted) return;
        try {
          const topicDoc = deps.getCachedDoc(`wiki:${topicId}`) ?? (await deps.loadDoc(`wiki:${topicId}`));
          if (!topicDoc?.wikiMeta || (topicDoc.wikiMeta.kind !== "topic" && topicDoc.wikiMeta.kind !== "answer")) {
            log("話題の改訂をスキップ: ドキュメントが見つからない", topicId);
            result.failed++;
            return;
          }

          if (typeof topicDoc.wikiMeta.topicMarkdown === "string") {
            // 新形式: 前の本文 + 今回の資料全文で改訂する。
            const currentBody = topicDoc.wikiMeta.topicMarkdown;
            const isAnswer = topicDoc.wikiMeta.kind === "answer";
            if (await blocked()) return;
            const revisedBody = await reviseTopicFromSource(
              topicDoc.title,
              currentBody,
              { id: source.id, title: source.title, text: source.text },
              deps.locale,
              deps.model,
              previouslyCitedIds.has(topicId),
              isAnswer,
              deps.signal,
              deps.knowledgeSchema,
              noteFailure,
              undefined,
              noteModel,
              deps.skills,
            );
            if (!revisedBody) {
              // 停止で改訂が返らなかった場合は失敗に数えない
              if (deps.signal?.aborted) return;
              result.failed++;
              return;
            }
            if (await blocked()) return;
            const priorIds = (topicDoc.wikiMeta.derivedFromNotes ?? []).filter((id) => id !== source.id);
            const sourceRefs = await collectSourceRefs([...priorIds, source.id], deps, source);
            // kind は既存ドキュメントのものを維持する（answer を改訂しても topic に化けない）。
            const rewritten = withPassageContexts(applyTopicType(rebuildSourceBackedWikiDocument(topicDoc, revisedBody, sourceRefs, generatedByModel, deps.noteIndex, topicDoc.wikiMeta.kind, deps.locale), route.types[topicId]), [source]);
            const ok = await deps.handleSaveWikiFile(topicId, rewritten, {
              activityType: "wiki_cross_update",
              sources: sourceRefs.map((r) => r.id),
            });
            if (ok === false) {
              result.failed++;
              log("話題の改訂を保存できなかった:", topicId);
              return;
            }
            deps.onTopicSaved?.(topicId, rewritten, source.id, "update");
            result.updated++;
            result.touchedTopicIds.push(topicId);
          } else {
            // 旧形式（知見由来。topicMarkdown を持たない）: 触れたら新方式へ移行する。
            // メンバー知見それぞれの derivedFromNotes から資料 id を集め、空の本文から
            // 資料を 1 本ずつ順に改訂して組み直し、最後に今回の資料を足す。
            const memberClaimIds = topicDoc.wikiMeta.derivedFromClaims ?? [];
            const collectedSourceIds = new Set<string>();
            for (const claimId of memberClaimIds) {
              const claimDoc = deps.getCachedDoc(`wiki:${claimId}`) ?? (await deps.loadDoc(`wiki:${claimId}`));
              for (const sid of claimDoc?.wikiMeta?.derivedFromNotes ?? []) collectedSourceIds.add(sid);
            }
            collectedSourceIds.delete(source.id);
            const migrateResult = await rebuildTopicFromSources(
              topicId,
              [...collectedSourceIds, source.id],
              {
                loadDoc: deps.loadDoc,
                getCachedDoc: deps.getCachedDoc,
                handleSaveWikiFile: deps.handleSaveWikiFile,
                resolveSource: async (id) =>
                  id === source.id ? { title: source.title, text: source.text } : deps.resolveSource(id),
                noteIndex: deps.noteIndex,
                locale: deps.locale,
                model: deps.model,
                generatedByModel: source.generatedByModel,
                knowledgeSchema: deps.knowledgeSchema,
                skills: deps.skills,
                isSourceExcluded: deps.isSourceExcluded,
                // 中断シグナルはわざと渡さない。途中で止めると、そこまでに読めた資料だけで
                // 組み直したページを保存してしまい、残りの資料の分が消える（移行は 1 回きり）
                log: deps.log,
              },
            );
            result.migratedSourcesSkipped += migrateResult.sourcesSkipped;
            if (migrateResult.rebuilt && migrateResult.doc) {
              deps.onTopicSaved?.(topicId, migrateResult.doc, source.id, "migrate");
              result.migrated++;
              result.updated++;
              result.touchedTopicIds.push(topicId);
            } else {
              result.failed++;
              noteFailure(migrateResult.failureError);
            }
          }
        } catch (err) {
          if (isAbortError(err) || deps.signal?.aborted) return;
          result.failed++;
          noteFailure(err);
          log("話題の改訂に失敗:", topicId, err);
        }
      }));

      // 新規作成も名前ごとに独立（同じ名前が振り分けに重複して返っても 1 件にする —
      // 同時に走らせると同名のページが 2 枚できるため）。
      await mapWithConcurrency([...new Set(route.create)], reviseConcurrency, counted(async (name: string) => {
        if (deps.signal?.aborted) return;
        try {
          if (await blocked()) return;
          const revisedBody = await reviseTopicFromSource(
            name,
            "",
            { id: source.id, title: source.title, text: source.text },
            deps.locale,
            deps.model,
            undefined,
            undefined,
            deps.signal,
            deps.knowledgeSchema,
            noteFailure,
            undefined,
            noteModel,
            deps.skills,
          );
          if (!revisedBody) {
            if (deps.signal?.aborted) return;
            result.failed++;
            return;
          }
          if (await blocked()) return;
          const newDoc = withPassageContexts(buildSourceTopicDocument(
            name,
            revisedBody,
            [{ id: source.id, title: source.title }],
            generatedByModel,
            deps.noteIndex,
            deps.locale,
          ), [source]);
          applyTopicType(newDoc, ownGet(route.createTypes, name)!);
          const topicId = await deps.handleCreateWikiFile(newDoc, {
            activityType: "wiki_ingest",
            sources: [source.id],
          });
          deps.onTopicSaved?.(topicId, newDoc, source.id, "create");
          existingTopicRefs.push({ id: topicId, title: name, ...(ownGet(route.createTypes, name) ? { topicType: ownGet(route.createTypes, name)! } : {}) });
          result.createdTopics.push({ id: topicId, title: name });
          result.created++;
          result.touchedTopicIds.push(topicId);
        } catch (err) {
          if (isAbortError(err) || deps.signal?.aborted) return;
          result.failed++;
          noteFailure(err);
          log("話題の新規作成に失敗:", name, err);
        }
      }));
      await settleProgress();
      continue;
    }

    // 窓が複数: 見取り図を 1 回作る（先頭の窓だけ）→ 窓ごとに振り分け・改訂（in-memory）
    // → すべての窓が終わったら（中断された場合も含め）触れたトピックごとに 1 回だけ保存する。
    deps.onStageProgress?.({ sourceId: source.id, phase: "reading", written: 0, planned: 0, windowIndex: 0, windowTotal: windows.length });
    let survey: string | null = null;
    if (deps.surveySource) {
      try {
        survey = await deps.surveySource(
          { title: source.title, text: windows[0].text },
          deps.locale,
          deps.model,
          deps.signal,
        );
        if (!survey) log("見取り図が作れなかった（見取り図なしで続行）:", source.id);
      } catch (err) {
        log("見取り図の作成に失敗（見取り図なしで続行）:", source.id, err);
      }
    }

    // ルーターの結果に加え、今回の資料を既に引用済みの新形式トピックは必ず改訂対象に含める
    // （1 枚目の窓に限る。decision 4: 2 枚目以降の窓では previouslyCited を立てないため、
    // ここで足すのも 1 枚目の窓の処理でだけ）。
    const previouslyCitedIds = new Set(
      existingTopicRefs.filter((t) => t.sourceIds?.includes(source.id)).map((t) => t.id),
    );

    // この資料の処理中の in-memory 状態。窓をまたいで本文を積み上げ、最後にまとめて保存する
    // （rebuildTopicFromSources と同じ「途中は in-memory、最後に保存」の型）。
    type WindowTopicState = { body: string; persistedBody: string | null; priorDoc: GraphiumDocument };
    const touched = new Map<string, WindowTopicState>();
    // この資料の処理中に新規作成したトピック名 → topicId（同じ窓ループ内で二重作成しないため）。
    const createdNames = new Map<string, string>();
    // 窓ごとの振り分けが未分類の既存トピックに付けた種類（最後の保存で書く）
    const typeById = new Map<string, TopicType>();
    // 旧形式から移行済みの topicId（rebuildTopicFromSources が資料全文で即保存するため、
    // この資料の残りの窓では触らない）。
    const migratedIds = new Set<string>();

    for (const win of windows) {
      if (deps.signal?.aborted) break;
      if (await blocked()) break;
      deps.onWindowProgress?.({ sourceId: source.id, windowIndex: win.index, windowTotal: windows.length });
      deps.onStageProgress?.({ sourceId: source.id, phase: "reading", written: 0, planned: 0, windowIndex: win.index, windowTotal: windows.length });

      const windowText = survey
        ? buildWindowTextWithSurvey(survey, win.index, windows.length, win.text, deps.locale)
        : win.text;

      let route: TopicRouteResult;
      try {
        const existingForRouter: TopicRouteExistingRef[] = existingTopicRefs.map((t) => ({
          id: t.id,
          title: t.title,
          oneLiner: t.oneLiner,
          ...(t.kind === "answer" ? { kind: "answer" as const } : {}),
          ...(t.topicType ? { topicType: t.topicType } : {}),
        }));
        route = await routeTopicsForSource(
          { id: source.id, title: source.title, text: windowText },
          existingForRouter,
          deps.locale,
          deps.model,
          deps.signal,
          deps.knowledgeSchema,
        );
      } catch (err) {
        // ユーザーの停止は失敗ではない（取り込みキューと同じ扱い）。その窓で打ち切り、
        // ここまでに改訂した本文は下の保存へ進む。
        if (isAbortError(err) || deps.signal?.aborted) break;
        result.failed++;
        noteFailure(err);
        log("資料の振り分け(route-topics)に失敗:", source.id, "窓", win.index, err);
        continue;
      }
      // 題が既存（この資料の前の窓で作ったものを含む）と同じと言い切れる新規作成は、既存の改訂に回す
      const rr = rerouteSameTitleCreates(route, existingTopicRefs, log);
      route = rr.route;
      result.reroutedToExisting += rr.rerouted;
      if (route.omittedTopics && route.omittedTopics > (result.omittedExistingTopics ?? 0)) result.omittedExistingTopics = route.omittedTopics;

      const existingIds = new Set(existingTopicRefs.map((t) => t.id));
      for (const [id, type] of Object.entries(route.types)) if (existingIds.has(id) && !typeById.has(id)) typeById.set(id, type);
      const updateIds = new Set(route.update.filter((id) => existingIds.has(id)));
      if (win.index === 0) {
        for (const id of previouslyCitedIds) updateIds.add(id);
      }
      const counted = writingProgress(
        deps,
        { sourceId: source.id, windowIndex: win.index, windowTotal: windows.length },
        [...updateIds].filter((id) => !migratedIds.has(id)).length + new Set(route.create).size,
      );

      // 同じ窓が触る話題の改訂は互いに依存しない（話題ごとに別の本文を in-memory に持つ）ので
      // reviseConcurrency 本まで同時に走らせる。窓どうしは前の窓の本文を受け取るので直列のまま。
      await mapWithConcurrency([...updateIds], reviseConcurrency, counted(async (topicId: string) => {
        if (migratedIds.has(topicId)) return;
        if (deps.signal?.aborted) return;
        try {
          const state = touched.get(topicId);
          const topicDoc = state?.priorDoc ?? deps.getCachedDoc(`wiki:${topicId}`) ?? (await deps.loadDoc(`wiki:${topicId}`));
          if (!topicDoc?.wikiMeta || (topicDoc.wikiMeta.kind !== "topic" && topicDoc.wikiMeta.kind !== "answer")) {
            log("話題の改訂をスキップ: ドキュメントが見つからない", topicId);
            result.failed++;
            return;
          }

          if (typeof topicDoc.wikiMeta.topicMarkdown !== "string") {
            // 旧形式: 移行は資料全文（窓分割は rebuildTopicFromSources 側が担う）で行う。
            const memberClaimIds = topicDoc.wikiMeta.derivedFromClaims ?? [];
            const collectedSourceIds = new Set<string>();
            for (const claimId of memberClaimIds) {
              const claimDoc = deps.getCachedDoc(`wiki:${claimId}`) ?? (await deps.loadDoc(`wiki:${claimId}`));
              for (const sid of claimDoc?.wikiMeta?.derivedFromNotes ?? []) collectedSourceIds.add(sid);
            }
            collectedSourceIds.delete(source.id);
            const migrateResult = await rebuildTopicFromSources(
              topicId,
              [...collectedSourceIds, source.id],
              {
                loadDoc: deps.loadDoc,
                getCachedDoc: deps.getCachedDoc,
                handleSaveWikiFile: deps.handleSaveWikiFile,
                resolveSource: async (id) =>
                  id === source.id ? { title: source.title, text: source.text } : deps.resolveSource(id),
                surveySource: deps.surveySource,
                noteIndex: deps.noteIndex,
                locale: deps.locale,
                model: deps.model,
                generatedByModel: source.generatedByModel,
                knowledgeSchema: deps.knowledgeSchema,
                skills: deps.skills,
                isSourceExcluded: deps.isSourceExcluded,
                log: deps.log,
                signal: deps.signal,
              },
            );
            result.migratedSourcesSkipped += migrateResult.sourcesSkipped;
            migratedIds.add(topicId);
            if (migrateResult.rebuilt && migrateResult.doc) {
              deps.onTopicSaved?.(topicId, migrateResult.doc, source.id, "migrate");
              result.migrated++;
              result.updated++;
              result.touchedTopicIds.push(topicId);
            } else {
              result.failed++;
              noteFailure(migrateResult.failureError);
            }
            return;
          }

          const isFirstTouch = !state;
          const currentBody = state?.body ?? topicDoc.wikiMeta.topicMarkdown;
          const previouslyCited = win.index === 0 && isFirstTouch && previouslyCitedIds.has(topicId);
          if (await blocked()) return;
          const revisedBody = await reviseTopicFromSource(
            topicDoc.title,
            currentBody,
            { id: source.id, title: source.title, text: windowText, fullText: source.text },
            deps.locale,
            deps.model,
            previouslyCited,
            topicDoc.wikiMeta.kind === "answer",
            deps.signal,
            deps.knowledgeSchema,
            noteFailure,
            undefined,
            noteModel,
            deps.skills,
          );
          if (!revisedBody) {
            // 停止で改訂が返らなかった場合は失敗に数えない。
            if (deps.signal?.aborted) return;
            result.failed++;
            return;
          }
          touched.set(topicId, {
            body: revisedBody,
            persistedBody: state?.persistedBody ?? null,
            priorDoc: topicDoc,
          });
          if (isFirstTouch) result.touchedTopicIds.push(topicId);
        } catch (err) {
          if (isAbortError(err) || deps.signal?.aborted) return;
          result.failed++;
          noteFailure(err);
          log("話題の改訂に失敗:", topicId, err);
        }
      }));

      // 新規作成も名前ごとに独立。同じ名前が振り分けに重複して返っても 1 件にする
      // （同時に走らせると createdNames に載る前に 2 枚目が作られるため）。
      await mapWithConcurrency([...new Set(route.create)], reviseConcurrency, counted(async (name: string) => {
        if (deps.signal?.aborted) return;
        try {
          const existingId = createdNames.get(name);
          if (existingId) {
            // この資料の処理中に既に同名で作成済み: 通常の改訂として扱う（in-memory 更新）。
            const state = touched.get(existingId);
            if (await blocked()) return;
            const revisedBody = await reviseTopicFromSource(
              name,
              state?.body ?? "",
              { id: source.id, title: source.title, text: windowText, fullText: source.text },
              deps.locale,
              deps.model,
              false,
              false,
              deps.signal,
              deps.knowledgeSchema,
              noteFailure,
              undefined,
              noteModel,
              deps.skills,
            );
            if (revisedBody && state) {
              touched.set(existingId, { ...state, body: revisedBody });
            } else if (!revisedBody && !deps.signal?.aborted) {
              result.failed++;
            }
            return;
          }

          // 初めて: 空本文から改訂して新規作成する（既存の作成経路）。
          if (await blocked()) return;
          const revisedBody = await reviseTopicFromSource(
            name,
            "",
            { id: source.id, title: source.title, text: windowText, fullText: source.text },
            deps.locale,
            deps.model,
            undefined,
            undefined,
            deps.signal,
            deps.knowledgeSchema,
            noteFailure,
            undefined,
            noteModel,
            deps.skills,
          );
          if (!revisedBody) {
            // 停止で改訂が返らなかった場合は失敗に数えない。
            if (deps.signal?.aborted) return;
            result.failed++;
            return;
          }
          if (await blocked()) return;
          const newDoc = withPassageContexts(buildSourceTopicDocument(
            name,
            revisedBody,
            [{ id: source.id, title: source.title }],
            generatedByModel,
            deps.noteIndex,
            deps.locale,
          ), [source]);
          applyTopicType(newDoc, ownGet(route.createTypes, name)!);
          const topicId = await deps.handleCreateWikiFile(newDoc, {
            activityType: "wiki_ingest",
            sources: [source.id],
          });
          deps.onTopicSaved?.(topicId, newDoc, source.id, "create");
          existingTopicRefs.push({ id: topicId, title: name, ...(ownGet(route.createTypes, name) ? { topicType: ownGet(route.createTypes, name)! } : {}) });
          createdNames.set(name, topicId);
          touched.set(topicId, { body: revisedBody, persistedBody: revisedBody, priorDoc: newDoc });
          result.createdTopics.push({ id: topicId, title: name });
          result.created++;
          result.touchedTopicIds.push(topicId);
        } catch (err) {
          if (isAbortError(err) || deps.signal?.aborted) return;
          result.failed++;
          noteFailure(err);
          log("話題の新規作成に失敗:", name, err);
        }
      }));
    }

    // すべての窓（または中断まで）が終わったら、本文が変化したトピックだけ 1 回保存する
    // （新規作成のみで以後触れていないトピックは、作成時に既に保存済みなのでここでは保存しない）。
    const createdIds = new Set(createdNames.values());
    // 途中で「参照しない」になった資料の改訂は、まだ書いていない分を捨てる
    const discard = touched.size > 0 && (await blocked());
    for (const [topicId, state] of touched) {
      if (state.body === state.persistedBody) continue;
      if (discard) {
        if (!createdIds.has(topicId)) {
          result.touchedTopicIds = result.touchedTopicIds.filter((id) => id !== topicId);
        }
        continue;
      }
      try {
        const priorIds = (state.priorDoc.wikiMeta?.derivedFromNotes ?? []).filter((id) => id !== source.id);
        const sourceRefs = await collectSourceRefs([...priorIds, source.id], deps, source);
        // kind は既存ドキュメントのものを維持する（answer を改訂しても topic に化けない）。
        const rewritten = withPassageContexts(applyTopicType(rebuildSourceBackedWikiDocument(state.priorDoc, state.body, sourceRefs, generatedByModel, deps.noteIndex, state.priorDoc.wikiMeta?.kind ?? "topic", deps.locale), typeById.get(topicId)), [source]);
        const ok = await deps.handleSaveWikiFile(topicId, rewritten, {
          activityType: "wiki_cross_update",
          sources: sourceRefs.map((r) => r.id),
        });
        if (ok === false) {
          result.failed++;
          log("話題の改訂を保存できなかった:", topicId);
          continue;
        }
        deps.onTopicSaved?.(topicId, rewritten, source.id, "update");
        if (!createdIds.has(topicId)) result.updated++;
      } catch (err) {
        result.failed++;
        noteFailure(err);
        log("話題の改訂保存に失敗:", topicId, err);
      }
    }
    await settleProgress();
  }

  return result;
}

// ── 抜き出しの書き方（writeMode "extract"）──
// 窓ごとに 1 回だけ LLM を呼び、返った行を各トピックの本文の末尾に足す。出典の一節は
// サーバーが文の番号から組み立てたもので、保存前に資料の全文と照らす。

/** extract-window に見せるトピックの上限（サーバーの上限と同じ） */
const EXTRACT_TOPIC_LIMIT = 200;

/** この資料の処理中に触るトピック 1 件。key は既存なら id、未作成なら名前 */
type ExtractEntry = { key: string; title: string; id?: string; createName?: string };

/** 一覧の控えに「この資料を引いている」を足す（呼び出し側の控えは書き換えず、差し替える） */
function markAsCiting(refs: ExistingTopicRef[], ids: Set<string>, sourceId: string): void {
  for (const [i, ref] of refs.entries()) {
    if (ids.has(ref.id) && !ref.sourceIds?.includes(sourceId)) {
      refs[i] = { ...ref, sourceIds: [...(ref.sourceIds ?? []), sourceId] };
    }
  }
}

/** 新規に作る名前を 1 行にそろえ、使えない名前を外す */
function normalizeCreates(route: TopicRouteResult, log: (...args: unknown[]) => void): TopicRouteResult {
  const create: string[] = [];
  const createTypes: TopicRouteResult["createTypes"] = {};
  for (const raw of route.create) {
    const name = normalizeTopicLabel(raw);
    if (name === null) {
      log("使えない題なのでトピックを作らない:", raw);
      continue;
    }
    create.push(name);
    if (route.createTypes[raw]) createTypes[name] = route.createTypes[raw];
  }
  return { ...route, create, createTypes };
}

/** 抜き出しの返答が続けてこの数だけ読めなかったら、その資料の残りは初めからトピックごとに書かせる */
const EXTRACT_UNREADABLE_LIMIT = 2;

/** 返答は届いたが、決めた形になっていなくて読めなかった失敗か（通信・時間切れは含めない） */
function isUnreadableOutput(err: unknown): boolean {
  return (err as { code?: unknown } | null | undefined)?.code === "TOPIC_OUTPUT_UNPARSEABLE";
}

/** 書かれた本文から、この資料の出典が付いた行だけを、見出しや箇条書きの印を外して取り出す */
function citedLines(markdown: string, sourceId: string): string[] {
  return markdown
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => !/^#{1,6}\s/.test(l) && parseSourceCitations(l).some((c) => c.sourceId === sourceId))
    .map((l) => l.replace(/^(?:[-*+]|\d+[.)])\s+/, "").replace(/^\|\s*|\s*\|$/g, ""));
}

/** 主題のページを題で見つけるための正規化 */
const mainTitleKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

async function runExtractForSource(ctx: {
  source: SourceTopicStageInput;
  windows: ReturnType<typeof splitIntoWindows>;
  deps: SourceTopicStageDeps;
  result: SourceTopicStageResult;
  existingTopicRefs: ExistingTopicRef[];
  concurrency: number;
  blocked: () => Promise<boolean>;
  noteFailure: (err: unknown) => void;
  noteModel: (model: string) => void;
  generatedByModel: () => string | null;
  log: (...args: unknown[]) => void;
  /** 前に途中で終わったときの控え。無ければ初めから読む */
  progress: ExtractProgress | null;
  /** この資料を出典にしているページの id（控えがあるときに、控えの後に作られたページを拾う） */
  citing: string[];
  saveProgress: (progress: ExtractProgress | null) => Promise<void>;
}): Promise<"done" | "reread"> {
  const { source, windows, deps, result, existingTopicRefs, blocked, noteFailure, log } = ctx;
  const total = windows.length;

  type State = { title: string; body: string; persistedBody: string | null; priorDoc: GraphiumDocument; addedLines: string[]; savedLines: number };
  // この資料を既に引いていて、行を足さないトピック
  const alreadyCited = new Set<string>();
  // 行が入ったトピック（topicId → 状態）。全窓のあとにまとめて保存する
  const touched = new Map<string, State>();
  // この資料で行が入った順のトピック（key → entry）
  const lined = new Map<string, ExtractEntry>();
  // トピックごとの、本文に既にある行（同じ行は 1 回だけ足す）
  const seenLines = new Map<string, Set<string>>();
  const createdIds = new Set<string>();
  const createdNames = new Map<string, string>();
  const typeByName = new Map<string, TopicType>();
  const typeById = new Map<string, TopicType>();
  const migratedIds = new Set<string>();
  let main: ExtractEntry | undefined;
  // 返答の形が崩れて読めなかった区間の続いた数。続くモデルには抜き出しを頼み直さない
  let unreadableRun = 0;
  // 読み終えた区間（失敗した区間は入れない。次に読むときに、その区間だけやり直す）
  const doneWindows = new Set<number>(ctx.progress?.done ?? []);
  const resumedAll = !!ctx.progress && windows.every((w) => doneWindows.has(w.index));
  // 行は決まったが、まだ作れていないページ（題 → 行）。作る前に控え、作れたら外す
  const pending = new Map<string, ExtractProgressPending>();
  // 前の実行で行を足したが、いま読めないページ（id → 控え）。読めるようになるまで控えに残す
  const unreadablePages = new Map<string, ExtractProgressTopic>();
  // URL は、取り込みのときと読み直す経路とで本文の取り出し方が違う。その経路の指紋も控えておくと、
  // どちらから再開しても同じ資料と分かる
  let altFingerprint = ctx.progress?.altFingerprint;
  if (total > 1 && deps.extractProgress && !ctx.progress && source.id.startsWith("url:")) {
    const again = await deps.resolveSource(source.id).catch(() => undefined);
    if (again) altFingerprint = extractProgressFingerprint(again.text);
  }

  const loadTopic = async (topicId: string) =>
    touched.get(topicId)?.priorDoc ?? deps.getCachedDoc(`wiki:${topicId}`) ?? (await deps.loadDoc(`wiki:${topicId}`));

  // 旧形式（topicMarkdown を持たない）は資料から組み直して移行し、この資料の残りでは触らない
  const migrate = async (topicId: string, topicDoc: GraphiumDocument) => {
    migratedIds.add(topicId);
    const collectedSourceIds = new Set<string>();
    for (const claimId of topicDoc.wikiMeta?.derivedFromClaims ?? []) {
      const claimDoc = deps.getCachedDoc(`wiki:${claimId}`) ?? (await deps.loadDoc(`wiki:${claimId}`));
      for (const sid of claimDoc?.wikiMeta?.derivedFromNotes ?? []) collectedSourceIds.add(sid);
    }
    collectedSourceIds.delete(source.id);
    const migrateResult = await rebuildTopicFromSources(topicId, [...collectedSourceIds, source.id], {
      loadDoc: deps.loadDoc,
      getCachedDoc: deps.getCachedDoc,
      handleSaveWikiFile: deps.handleSaveWikiFile,
      resolveSource: async (id) =>
        id === source.id ? { title: source.title, text: source.text } : deps.resolveSource(id),
      surveySource: deps.surveySource,
      noteIndex: deps.noteIndex,
      locale: deps.locale,
      model: deps.model,
      generatedByModel: source.generatedByModel,
      knowledgeSchema: deps.knowledgeSchema,
      skills: deps.skills,
      isSourceExcluded: deps.isSourceExcluded,
      log: deps.log,
      signal: deps.signal,
    });
    result.migratedSourcesSkipped += migrateResult.sourcesSkipped;
    if (migrateResult.rebuilt && migrateResult.doc) {
      deps.onTopicSaved?.(topicId, migrateResult.doc, source.id, "migrate");
      result.migrated++;
      result.updated++;
      result.touchedTopicIds.push(topicId);
    } else {
      result.failed++;
      noteFailure(migrateResult.failureError);
    }
  };

  let survey: string | null = ctx.progress?.survey ?? null;

  /** いまの状態を控える。keepBody は、整理まで済んで本文が決まったとき */
  const checkpoint = async (keepBody = false) => {
    if (total <= 1) return;
    const mainId = main?.id ?? (main?.createName ? createdNames.get(main.createName) : undefined);
    await ctx.saveProgress({
      fingerprint: ctx.progress?.fingerprint ?? extractProgressFingerprint(source.text),
      ...(altFingerprint ? { altFingerprint } : {}),
      text: source.text,
      windows: total,
      done: [...doneWindows].sort((a, b) => a - b),
      ...(survey ? { survey } : {}),
      ...(mainId ? { main: mainId } : {}),
      ...(keepBody ? { organized: true } : {}),
      migrated: [...migratedIds],
      topics: [...unreadablePages.values(), ...[...touched].map(([id, s]) => {
        const stored = s.persistedBody ?? s.priorDoc.wikiMeta?.topicMarkdown ?? "";
        const rewritten = keepBody || s.priorDoc.wikiMeta?.kind === "answer";
        return {
          id,
          lines: s.addedLines,
          saved: s.savedLines,
          base: topicBodyHash(stored),
          ...(rewritten && s.body !== stored ? { body: s.body } : {}),
        };
      })],
      pending: [...pending.values()],
    });
  };

  /** 控えてある行で新しいページを作る。作れなければ控えに残る */
  const createPage = async (entry: ExtractEntry): Promise<ExtractEntry | null> => {
    const name = entry.createName!;
    const lines = pending.get(name)?.lines ?? [];
    const text = lines.join("\n");
    try {
      const newDoc = withPassageContexts(buildSourceTopicDocument(
        name,
        text,
        [{ id: source.id, title: source.title }],
        ctx.generatedByModel(),
        deps.noteIndex,
        deps.locale,
      ), [source]);
      const type = typeByName.get(name);
      applyTopicType(newDoc, type);
      const topicId = await deps.handleCreateWikiFile(newDoc, {
        activityType: "wiki_ingest",
        sources: [source.id],
      });
      pending.delete(name);
      deps.onTopicSaved?.(topicId, newDoc, source.id, "create");
      existingTopicRefs.push({ id: topicId, title: name, ...(type ? { topicType: type } : {}) });
      createdNames.set(name, topicId);
      createdIds.add(topicId);
      touched.set(topicId, { title: name, body: text, persistedBody: text, priorDoc: newDoc, addedLines: lines, savedLines: lines.length });
      seenLines.set(topicId, new Set(lines));
      const createdEntry = { ...entry, key: topicId, id: topicId };
      if (main?.key === entry.key) main = createdEntry;
      result.createdTopics.push({ id: topicId, title: name });
      result.created++;
      result.touchedTopicIds.push(topicId);
      return createdEntry;
    } catch (err) {
      if (isAbortError(err) || deps.signal?.aborted) return null;
      noteFailure(err);
      log("話題の新規作成に失敗:", name, err);
      return null;
    }
  };

  // 前の実行の状態を戻す。ページは利用者が間に直しているかもしれないので、保存済みの本文を正とし、
  // まだ保存していない行だけを足す。一覧に無いページ（捨てた・統合した）は戻さない
  if (ctx.progress) {
    const refs = new Map(existingTopicRefs.map((t) => [t.id, t]));
    for (const id of ctx.progress.migrated) migratedIds.add(id);
    const adopt = (id: string, state: State, answer: boolean) => {
      touched.set(id, state);
      seenLines.set(id, new Set(state.body.split("\n")));
      result.touchedTopicIds.push(id);
      if (answer) return;
      const entry: ExtractEntry = { key: id, id, title: state.title };
      lined.set(id, entry);
      if (id === ctx.progress?.main) main = entry;
    };
    const restore = (rec: ExtractProgressTopic, doc: GraphiumDocument, current: string) => {
      const untouched = topicBodyHash(current) === rec.base;
      if (doc.wikiMeta?.kind === "answer") {
        // 書き直した回答は、間に直されていなければ続きから。直されていれば利用者の本文から
        const body = untouched ? rec.body ?? current : current;
        if (rec.body !== undefined && !untouched && current !== rec.body) {
          log("回答ページが間に直されていたので、書き直しかけの本文は使わない:", rec.id);
        }
        adopt(rec.id, { title: doc.title, body, persistedBody: current, priorDoc: doc, addedLines: [], savedLines: 0 }, true);
        return;
      }
      const unsaved = rec.lines.slice(rec.saved);
      const base = { title: doc.title, persistedBody: current, priorDoc: doc };
      if (untouched) {
        const body = rec.body ?? (unsaved.length ? appendTopicLines(current, unsaved.join("\n")) : current);
        adopt(rec.id, { ...base, body, addedLines: rec.lines, savedLines: rec.saved }, false);
      } else if (current === rec.body) {
        // 保存した直後、控えを書く前に落ちた
        adopt(rec.id, { ...base, body: current, addedLines: rec.lines, savedLines: rec.lines.length }, false);
      } else {
        // 間に直されたページには、まだ保存していない行だけを足す（整理で外した行は足さない）。
        // もうある行は利用者が置いた場所のままにし、整理でも動かさない
        const stored = new Set(current.split("\n"));
        const wanted = rec.body === undefined ? null : new Set(rec.body.split("\n"));
        const missing = unsaved.filter((l) => !stored.has(l) && (!wanted || wanted.has(l)));
        adopt(rec.id, {
          ...base,
          body: missing.length ? appendTopicLines(current, missing.join("\n")) : current,
          addedLines: missing,
          savedLines: 0,
        }, false);
      }
    };
    for (const rec of ctx.progress.topics) {
      if (!refs.has(rec.id)) continue;
      const doc = await loadTopic(rec.id).catch(() => null);
      if (!doc) {
        // 行を失わないよう控えに残し、ほかのページは進める
        result.failed++;
        log("途中までのページを読めないので、その行は控えに残す:", source.id, rec.id);
        unreadablePages.set(rec.id, { ...rec });
        const entry: ExtractEntry = { key: rec.id, id: rec.id, title: refs.get(rec.id)!.title };
        if (rec.id === ctx.progress.main) main = entry;
        continue;
      }
      if (typeof doc.wikiMeta?.topicMarkdown === "string" && !touched.has(rec.id)) restore(rec, doc, doc.wikiMeta.topicMarkdown);
    }
    // 作る前に落ちたページ。同じ題のページがもうあれば（作った直後に落ちた・ほかの資料が作った）、そこに寄せる
    for (const p of ctx.progress.pending) {
      const same = findSameTitleTopic(p.title, existingTopicRefs.filter((t) => t.kind !== "answer"));
      const state = same && touched.get(same.id);
      const doc = same && !state ? await loadTopic(same.id).catch(() => null) : null;
      const current = doc?.wikiMeta?.topicMarkdown;
      if (same && !state && !doc) {
        // 同じ題のページが読めない。もう 1 枚作らず、行を控えに残す
        result.failed++;
        const held = unreadablePages.get(same.id);
        unreadablePages.set(same.id, held
          ? { ...held, lines: [...held.lines, ...p.lines] }
          : { id: same.id, lines: p.lines, saved: 0, base: "" });
        if (p.main) main = { key: same.id, id: same.id, title: same.title };
        continue;
      }
      if (same && (state || (doc?.wikiMeta?.kind === "topic" && typeof current === "string"))) {
        if (state) {
          const present = new Set(state.body.split("\n"));
          const missing = p.lines.filter((l) => !present.has(l));
          if (missing.length) touched.set(same.id, { ...state, body: appendTopicLines(state.body, missing.join("\n")), addedLines: [...state.addedLines, ...missing] });
        } else {
          // この資料を引いていれば、この行で作ったページ（保存済み）。引いていなければ、まだ足していない
          const ours = parseSourceCitations(current!).some((c) => c.sourceId === source.id) || !!doc!.wikiMeta!.derivedFromNotes?.includes(source.id);
          restore(ours
            ? { id: same.id, lines: p.lines, saved: p.lines.length, base: topicBodyHash(p.lines.join("\n")) }
            : { id: same.id, lines: p.lines, saved: 0, base: topicBodyHash(current!) }, doc!, current!);
        }
        createdNames.set(p.title, same.id);
        if (p.main) main = lined.get(same.id);
        continue;
      }
      pending.set(p.title, p);
      if (p.type) typeByName.set(p.title, p.type as TopicType);
      if (p.main) main = { key: `new:${p.title}`, title: p.title, createName: p.title };
    }
    log("途中で終わった資料を続きから読む:", source.id, { done: doneWindows.size, total, topics: touched.size });
  }

  deps.onStageProgress?.({ sourceId: source.id, phase: "reading", written: 0, planned: 0, windowIndex: 0, windowTotal: total });
  if (total > 1 && !survey && !resumedAll && deps.surveySource) {
    try {
      survey = await deps.surveySource({ title: source.title, text: windows[0].text }, deps.locale, deps.model, deps.signal);
      if (!survey) log("見取り図が作れなかった（見取り図なしで続行）:", source.id);
    } catch (err) {
      log("見取り図の作成に失敗（見取り図なしで続行）:", source.id, err);
    }
  }

  let readAny = false;
  for (const win of windows) {
    if (doneWindows.has(win.index)) continue;
    if (deps.signal?.aborted) break;
    if (await blocked()) break;
    if (total > 1) deps.onWindowProgress?.({ sourceId: source.id, windowIndex: win.index, windowTotal: total });
    deps.onStageProgress?.({ sourceId: source.id, phase: "reading", written: 0, planned: 0, windowIndex: win.index, windowTotal: total });
    const failedBefore = result.failed;
    const progress = (written: number) =>
      deps.onStageProgress?.({ sourceId: source.id, phase: "writing", written, planned: total, windowIndex: win.index, windowTotal: total });

    let route: TopicRouteResult;
    try {
      route = await routeTopicsForSource(
        {
          id: source.id,
          title: source.title,
          text: survey ? buildWindowTextWithSurvey(survey, win.index, total, win.text, deps.locale) : win.text,
        },
        existingTopicRefs.map((t) => ({
          id: t.id,
          title: t.title,
          oneLiner: t.oneLiner,
          ...(t.kind === "answer" ? { kind: "answer" as const } : {}),
          ...(t.topicType ? { topicType: t.topicType } : {}),
        })),
        deps.locale,
        deps.model,
        deps.signal,
        deps.knowledgeSchema,
      );
    } catch (err) {
      if (isAbortError(err) || deps.signal?.aborted) break;
      result.failed++;
      noteFailure(err);
      log("資料の振り分け(route-topics)に失敗:", source.id, "窓", win.index, err);
      continue;
    }
    const rr = rerouteSameTitleCreates(normalizeCreates(route, log), existingTopicRefs, log);
    route = rr.route;

    const existingIds = new Set(existingTopicRefs.map((t) => t.id));
    // 振り分けられた既存トピックの本文が、この資料を引いているかを先に確かめる
    // （索引の控えに出典が無いことがあり、そのまま足すと二重になる）
    for (const topicId of new Set(route.update)) {
      if (!existingIds.has(topicId) || touched.has(topicId) || alreadyCited.has(topicId)) continue;
      const doc = await loadTopic(topicId).catch(() => null);
      const body = doc?.wikiMeta?.topicMarkdown;
      if (typeof body === "string" && parseSourceCitations(body).some((c) => c.sourceId === source.id)) {
        alreadyCited.add(topicId);
      }
    }
    if (win.index === 0 && !ctx.progress && alreadyCited.size > 0) {
      // 読み直し: 書き直しの経路で、引いているページを必ず改訂対象にする
      markAsCiting(existingTopicRefs, alreadyCited, source.id);
      return "reread";
    }
    // 最初の区間がページを作る前に控えておく（作った直後に落ちても、続きと分かるように）
    if (!readAny && !ctx.progress) await checkpoint();

    result.reroutedToExisting += rr.rerouted;
    for (const [id, type] of Object.entries(route.types)) if (!typeById.has(id)) typeById.set(id, type);
    for (const [name, type] of Object.entries(route.createTypes)) if (!typeByName.has(name)) typeByName.set(name, type);

    // この窓の update（旧形式はここで移行して一覧から外す）
    const updates: ExtractEntry[] = [];
    const answers: Array<{ id: string; doc: GraphiumDocument }> = [];
    for (const topicId of new Set(route.update)) {
      if (!existingIds.has(topicId) || migratedIds.has(topicId)) continue;
      if (alreadyCited.has(topicId)) {
        log("この資料を既に引いているトピックには行を足さない:", topicId);
        continue;
      }
      if (deps.signal?.aborted) break;
      if (unreadablePages.has(topicId)) {
        // 行は控えに足しておき、読めるようになったときに入れる
        const ref = existingTopicRefs.find((t) => t.id === topicId);
        if (ref && ref.kind !== "answer") updates.push({ key: topicId, id: topicId, title: ref.title });
        continue;
      }
      try {
        const topicDoc = await loadTopic(topicId);
        if (!topicDoc?.wikiMeta || (topicDoc.wikiMeta.kind !== "topic" && topicDoc.wikiMeta.kind !== "answer")) {
          log("話題の改訂をスキップ: ドキュメントが見つからない", topicId);
          result.failed++;
          continue;
        }
        if (typeof topicDoc.wikiMeta.topicMarkdown !== "string") {
          if (await blocked()) break;
          await migrate(topicId, topicDoc);
          await checkpoint();
          continue;
        }
        // 回答ページには行を足さず、今までどおり書き直す（問いに答える本文なので）
        if (topicDoc.wikiMeta.kind === "answer") answers.push({ id: topicId, doc: topicDoc });
        else updates.push({ key: topicId, id: topicId, title: topicDoc.title });
      } catch (err) {
        if (isAbortError(err) || deps.signal?.aborted) break;
        result.failed++;
        noteFailure(err);
        log("話題の改訂に失敗:", topicId, err);
      }
    }
    const windowText = survey ? buildWindowTextWithSurvey(survey, win.index, total, win.text, deps.locale) : win.text;
    /** この窓の内容で本文を 1 回書かせる。失敗は数えて null */
    const write = async (title: string, currentBody: string, isAnswer: boolean): Promise<string | null> => {
      if (deps.signal?.aborted || (await blocked())) return null;
      const written = await reviseTopicFromSource(
        title,
        currentBody,
        { id: source.id, title: source.title, text: windowText, fullText: source.text },
        deps.locale,
        deps.model,
        false,
        isAnswer,
        deps.signal,
        deps.knowledgeSchema,
        noteFailure,
        undefined,
        ctx.noteModel,
        deps.skills,
      );
      if (!written && !deps.signal?.aborted) result.failed++;
      return written;
    };
    await mapWithConcurrency(answers, ctx.concurrency, async ({ id, doc }: { id: string; doc: GraphiumDocument }) => {
      const state = touched.get(id);
      const body = await write(doc.title, state?.body ?? doc.wikiMeta?.topicMarkdown ?? "", true);
      if (!body) return;
      if (!state) result.touchedTopicIds.push(id);
      touched.set(id, { title: doc.title, body, persistedBody: state?.persistedBody ?? null, priorDoc: state?.priorDoc ?? doc, addedLines: [], savedLines: 0 });
    });
    if (deps.signal?.aborted || (await blocked())) break;

    const creates: ExtractEntry[] = [...new Set(route.create)].map((name) => {
      const id = createdNames.get(name);
      return { key: id ?? `new:${name}`, title: name, createName: name, ...(id ? { id } : {}) };
    });

    // 主題のページは資料ごとに 1 つ決めて、以後の窓で変えない
    if (!main) {
      const sourceKey = mainTitleKey(source.title);
      const byTitle = [...updates, ...creates].find((e) => {
        const k = mainTitleKey(e.title);
        return k !== "" && sourceKey !== "" && (k.includes(sourceKey) || sourceKey.includes(k));
      });
      main = byTitle ?? creates[0] ?? updates[0];
    }

    // LLM に見せる一覧: 主題のページ → 行が入ったトピック → この窓の update・create
    const list: ExtractEntry[] = [];
    const inList = new Set<string>();
    for (const e of [...(main ? [main] : []), ...lined.values(), ...updates, ...creates]) {
      const id = e.id ?? (e.createName ? createdNames.get(e.createName) : undefined);
      const key = id ?? e.key;
      if (inList.has(key)) continue;
      inList.add(key);
      list.push({ ...e, key, ...(id ? { id } : {}) });
    }
    list.length = Math.min(list.length, EXTRACT_TOPIC_LIMIT);
    if (list.length === 0) {
      readAny = true;
      doneWindows.add(win.index);
      await checkpoint();
      progress(win.index + 1);
      continue;
    }

    progress(win.index);
    let extracted: WindowFacts | null = null;
    let extractError: unknown;
    let unreadable = unreadableRun >= EXTRACT_UNREADABLE_LIMIT;
    for (let attempt = 0; attempt < 2 && !extracted && !unreadable; attempt++) {
      if (deps.signal?.aborted || (await blocked())) break;
      extracted = await extractWindowFacts(
        {
          id: source.id,
          title: source.title,
          text: win.text,
          ...(hasLeadingPartial(source.text, win, windows[win.index - 1]) ? { leadingPartial: true } : {}),
        },
        list.map((e, i) => ({ title: e.title.slice(0, 200), ...(i === 0 ? { main: true } : {}) })),
        deps.locale,
        deps.knowledgeSchema,
        deps.model,
        deps.signal,
        (err) => { extractError = err; },
        ctx.noteModel,
        undefined,
        { index: win.index + 1, total },
      );
      // 形の崩れはサーバーが 1 回やり直した後なので、ここでは繰り返さない
      if (!extracted) unreadable = isUnreadableOutput(extractError);
    }
    if (deps.signal?.aborted || (await blocked())) break;
    if (extracted) unreadableRun = 0;
    else if (unreadable) unreadableRun++;

    // 行にする。資料の文字に無い一節の行は捨てる
    const added = new Map<string, string[]>();
    const addLine = async (entry: ExtractEntry, line: string) => {
      let seen = seenLines.get(entry.key);
      if (!seen) {
        const doc = entry.id && !unreadablePages.has(entry.id) ? await loadTopic(entry.id) : null;
        const body = touched.get(entry.key)?.body ?? doc?.wikiMeta?.topicMarkdown ?? "";
        seen = seenLines.get(entry.key) ?? new Set(body.split("\n"));
        seenLines.set(entry.key, seen);
      }
      if (seen.has(line)) return;
      seen.add(line);
      added.set(entry.key, [...(added.get(entry.key) ?? []), line]);
    };

    if (!extracted && unreadable) {
      // 読めなかった区間は、トピックごとに本文を書く今までの頼み方に戻し、出典のある行だけを足す
      log("抜き出しの返答が読めないので、トピックごとに書かせる:", source.id, "窓", win.index);
      const routed = list.filter((e) => updates.some((u) => u.key === e.key) || creates.some((n) => n.createName === e.createName && !!e.createName));
      // 振り分け先が無い区間は、抜き出しと同じく主題のページに書く
      await mapWithConcurrency(routed.length ? routed : [list[0]], ctx.concurrency, async (entry: ExtractEntry) => {
        const written = await write(entry.title, "", false);
        if (!written) return;
        const lines = citedLines(written, source.id);
        if (lines.length === 0) {
          result.failed++;
          log("書かせた本文に、この資料の出典が付いた行が無い:", source.id, "窓", win.index, entry.title);
        }
        for (const line of lines) await addLine(entry, line);
      });
      if (await blocked()) break;
      // 停止されたとき、控えがあるなら次にこの区間を読み直すので、書きかけの行は足さない（二重になる）。
      // 控えないときは、書き終えた行を下で積んで保存する
      if (deps.signal?.aborted && deps.extractProgress && total > 1) break;
    } else if (!extracted) {
      result.failed++;
      noteFailure(extractError);
      log("資料の抜き出し(extract-window)に失敗:", source.id, "窓", win.index);
      progress(win.index + 1);
      continue;
    }

    if (extracted?.followUp) log("読み飛ばした文の読ませ直し:", source.id, "窓", win.index, extracted.followUp);

    let dropped = 0;
    let droppedQuotes = 0;
    for (const fact of extracted?.facts ?? []) {
      // 出典は文ごとに並べる。照合は一節ごとに行い、通らないものだけ落とす
      const citations = fact.quotes.flatMap((quote) => {
        const formatted = formatSourceCitation(source.id, quote);
        const citation = parseSourceCitations(formatted)[0];
        if (!citation?.passage || citation.unverified || !passageAppearsIn(citation.passage, win.text)) {
          droppedQuotes++;
          return [];
        }
        return [formatted];
      });
      if (citations.length === 0) {
        dropped++;
        continue;
      }
      const line = `${fact.text}${citations.join("")}`;
      const targets = fact.topics.map((n) => list[n - 1]).filter((e): e is ExtractEntry => !!e);
      for (const entry of targets.length ? targets : [list[0]]) await addLine(entry, line);
    }
    if (extracted && (droppedQuotes > 0 || extracted.badLines > 0)) {
      log("抜き出しで捨てた行:", source.id, "窓", win.index, { quoteNotFound: droppedQuotes, lines: dropped, badLines: extracted.badLines });
    }

    // 行が入ったトピックに積む。新規はこの窓の終わりに作る（行が無ければ作らない）
    const filled = new Map<string, ExtractEntry>();
    for (const entry of list) {
      const lines = added.get(entry.key);
      if (!lines) continue;
      if (!entry.id) {
        const name = entry.createName!;
        const type = typeByName.get(name);
        pending.set(name, {
          title: name,
          lines: [...(pending.get(name)?.lines ?? []), ...lines],
          ...(type ? { type } : {}),
          ...(main?.key === entry.key ? { main: true } : {}),
        });
        continue;
      }
      const kept = unreadablePages.get(entry.id);
      if (kept) {
        // 本文の控え（整理の結果）は、足した行を含まなくなるので捨てる
        unreadablePages.set(entry.id, { id: kept.id, lines: [...kept.lines, ...lines], saved: kept.saved, base: kept.base });
        filled.set(entry.key, entry);
        continue;
      }
      const text = lines.join("\n");
      try {
        const state = touched.get(entry.id);
        if (state) {
          touched.set(entry.id, { ...state, body: appendTopicLines(state.body, text), addedLines: [...state.addedLines, ...lines] });
        } else {
          const doc = await loadTopic(entry.id);
          if (!doc?.wikiMeta) continue;
          const current = doc.wikiMeta.topicMarkdown ?? "";
          touched.set(entry.id, {
            title: entry.title,
            body: appendTopicLines(current, text),
            persistedBody: null,
            priorDoc: doc,
            addedLines: lines,
            savedLines: 0,
          });
          result.touchedTopicIds.push(entry.id);
        }
        filled.set(entry.key, entry);
      } catch (err) {
        if (isAbortError(err) || deps.signal?.aborted) break;
        result.failed++;
        noteFailure(err);
        log("話題の改訂に失敗:", entry.title, err);
      }
    }
    // 止めた区間と、失敗して 1 行も足せなかった区間は、読み終えたことにしない。
    // 一部だけ足せた区間を読み直すと、言い回しの違う同じ内容が重なるので、読み終えたとみなす
    if (!deps.signal?.aborted && (added.size > 0 || result.failed === failedBefore)) doneWindows.add(win.index);
    readAny = true;
    // ページを作る前に控える。作っている間に落ちても、行が消えず、同じ区間を読み直さない
    await checkpoint();
    let made = false;
    for (const entry of list) {
      if (entry.id || !entry.createName || !pending.has(entry.createName)) continue;
      if (deps.signal?.aborted || (await blocked())) break;
      const createdEntry = await createPage(entry);
      if (!createdEntry) continue;
      made = true;
      filled.set(entry.key, createdEntry);
    }
    // 次の区間で見せる順は、一覧に出した順のまま
    for (const entry of list) {
      const e = filled.get(entry.key);
      if (e) lined.set(e.key, e);
    }
    if (made) await checkpoint();
    progress(win.index + 1);
  }

  // 作れなかったページを、もう 1 回だけ試す
  for (const name of [...pending.keys()]) {
    if (deps.signal?.aborted || (await blocked())) break;
    const entry = await createPage({ key: `new:${name}`, title: name, createName: name });
    if (entry) lined.set(entry.key, entry);
    else if (!deps.signal?.aborted) result.failed++;
  }

  // 途中で「参照しない」になった資料の改訂は、まだ書いていない分を捨てる
  let discard = touched.size > 0 && (await blocked());
  const mainId = main?.id ?? (main?.createName ? createdNames.get(main.createName) : undefined);
  // 前の実行が整理まで済ませ、今回新しく読んだ区間が無ければ、控えた本文をそのまま保存する
  const alreadyOrganized = !!ctx.progress?.organized && !readAny;
  if (deps.organizeTopics && !alreadyOrganized && touched.size > 0 && !discard && !deps.signal?.aborted) {
    try {
      const organized = await deps.organizeTopics(
        // 書き直した回答ページは整理しない（足した行が無い）
        [...touched].filter(([, s]) => s.addedLines.length > 0).map(([id, s]) => ({ id, title: s.title, body: s.body, isMain: id === mainId, addedLines: s.addedLines })),
        {
          sourceId: source.id,
          language: deps.locale,
          signal: deps.signal,
          shouldStop: async () => !!deps.signal?.aborted || (await blocked()),
        },
      );
      for (const [id, body] of organized) {
        const state = touched.get(id);
        if (state && body.trim()) touched.set(id, { ...state, body });
      }
    } catch (err) {
      log("トピックの整理に失敗（整理なしで保存）:", source.id, err);
    }
    // 整理の間に「参照しない」が付いたら、保存せずに捨てる
    discard = await blocked();
    if (!discard && !deps.signal?.aborted) await checkpoint(true);
  }

  // 主題のページは最後に保存する（外した行の移り先が保存できたかを確かめてから）
  const saveOrder = [...touched].sort(([a], [b]) => Number(a === mainId) - Number(b === mainId));
  const saved = new Set<string>();
  for (let [topicId, state] of saveOrder) {
    if (topicId === mainId && !discard) {
      // 整理で主題のページから外れた行のうち、移り先に保存できていないものは戻す
      const others = [...touched].filter(([id]) => id !== mainId);
      const moved = new Set(others.flatMap(([, s]) => s.body.split("\n")));
      const persisted = new Set(others.flatMap(([id, s]) => (saved.has(id) ? s.body : s.persistedBody ?? "").split("\n")));
      const present = new Set(state.body.split("\n"));
      const lost = state.addedLines.filter((l) => !present.has(l) && moved.has(l) && !persisted.has(l));
      if (lost.length) state = { ...state, body: appendTopicLines(state.body, lost.join("\n")) };
    }
    if (state.body === state.persistedBody) {
      saved.add(topicId);
      continue;
    }
    if (discard) {
      if (!createdIds.has(topicId)) {
        result.touchedTopicIds = result.touchedTopicIds.filter((id) => id !== topicId);
      }
      continue;
    }
    try {
      const priorIds = (state.priorDoc.wikiMeta?.derivedFromNotes ?? []).filter((id) => id !== source.id);
      const sourceRefs = await collectSourceRefs([...priorIds, source.id], deps, source);
      // この実行で作ったページは索引にまだ無いので、関連ページの [[題]] が結べるよう後ろに足す。
      // 資料と同じ題は足さない（出典の表示がトピックへのリンクに化けるため）
      const sourceTitles = new Set(sourceRefs.map((r) => r.title));
      const noteIndex = [
        ...(deps.noteIndex ?? []),
        ...[...touched]
          .filter(([, s]) => !sourceTitles.has(s.title))
          .map(([id, s]) => ({ id, title: s.title, isWiki: true, kind: "topic" as const })),
      ];
      const rewritten = withPassageContexts(applyTopicType(rebuildSourceBackedWikiDocument(state.priorDoc, state.body, sourceRefs, ctx.generatedByModel(), noteIndex, state.priorDoc.wikiMeta?.kind ?? "topic", deps.locale), typeById.get(topicId)), [source]);
      const ok = await deps.handleSaveWikiFile(topicId, rewritten, {
        activityType: "wiki_cross_update",
        sources: sourceRefs.map((r) => r.id),
      });
      if (ok === false) {
        result.failed++;
        log("話題の改訂を保存できなかった:", topicId);
        continue;
      }
      saved.add(topicId);
      // 1 枚ごとに控えを進める。あとで落ちても、保存した行を「まだ保存していない」と数えない
      touched.set(topicId, { ...state, persistedBody: state.body, savedLines: state.addedLines.length });
      await checkpoint(!deps.signal?.aborted);
      deps.onTopicSaved?.(topicId, rewritten, source.id, "update");
      if (!createdIds.has(topicId)) result.updated++;
    } catch (err) {
      result.failed++;
      noteFailure(err);
      log("話題の改訂保存に失敗:", topicId, err);
    }
  }

  // 控えの後始末。最後まで読んで全部保存できたら消す。止めた・失敗した区間があるときは、
  // 次にその資料を読むときのために残す
  const allRead = windows.every((w) => doneWindows.has(w.index));
  const allSaved = [...touched.keys()].every((id) => saved.has(id));
  if (discard || (await blocked()) || (allRead && allSaved && pending.size === 0 && unreadablePages.size === 0 && !deps.signal?.aborted)) {
    await ctx.saveProgress(null);
    return "done";
  }
  for (const [id, state] of touched) {
    if (!saved.has(id)) continue;
    const present = new Set(state.body.split("\n"));
    // 整理まで済んだページの行は、次の整理で動かさない。止めたときは整理がまだなので渡し直す
    const lines = deps.signal?.aborted ? state.addedLines.filter((l) => present.has(l)) : [];
    touched.set(id, { ...state, persistedBody: state.body, addedLines: lines, savedLines: lines.length });
  }
  // 何も読めていなければ控えは要らない（前の控えがあったなら、それは残す）
  if (doneWindows.size === 0 && touched.size === 0 && unreadablePages.size === 0 && pending.size === 0) {
    if (readAny || !ctx.progress) await ctx.saveProgress(null);
    return "done";
  }
  await checkpoint(!deps.signal?.aborted);
  return "done";
}

// ── 旧形式トピックの新形式への組み直し（移行・手入れ画面の「資料から作り直す」共通）──

/** rebuildTopicFromSources の実行結果 */
export type RebuildTopicFromSourcesResult = {
  /** 1 件以上の資料が反映され、保存できたか */
  rebuilt: boolean;
  /** 保存後のドキュメント（rebuilt が true のときだけ入る。呼び出し側の embed 等の副作用用） */
  doc?: GraphiumDocument;
  /** 実際に反映できた資料件数 */
  sourcesUsed: number;
  /** 本文が取得できない・改訂に失敗して飛ばした資料件数（黙って捨てず件数で返す） */
  sourcesSkipped: number;
  /** 改訂に失敗した理由（最初の 1 件。サーバーが断ったときは code 付き） */
  failureError?: unknown;
  /** discardOnAbort 指定で中断され、保存せずに捨てたとき true */
  aborted?: boolean;
};

export type RebuildTopicFromSourcesDeps = {
  loadDoc: (noteId: string) => Promise<GraphiumDocument | null>;
  getCachedDoc: (noteId: string) => GraphiumDocument | null | undefined;
  handleSaveWikiFile: (
    wikiId: string,
    doc: GraphiumDocument,
    options?: { activityType?: EditActivityType; agentLabel?: string; sources?: string[] },
  ) => Promise<boolean | void>;
  /** 資料 id から「タイトル + 全文」を解決する。読めない資料は undefined（ゴミ箱・未検出等） */
  resolveSource: (sourceId: string) => Promise<{ title: string; text: string } | undefined>;
  /**
   * 資料 id からタイトルだけを解決する（collectSourceRefs / SourceTopicStageDeps と同じ形。
   * このロジック自体は毎回 resolveSource で全文を読む必要があるため直接は使わないが、
   * 呼び出し側の deps を SourceTopicStageDeps と揃えられるよう受け口だけ用意しておく）。
   */
  resolveSourceTitle?: (sourceId: string) => string | undefined;
  noteIndex?: NoteIndex;
  locale: string;
  /** 見取り図・改訂に使うモデルの表示名（body.model に載る）。未指定なら設定の既定モデル */
  model?: string;
  /**
   * 組み直したページの generatedBy.model に記録するモデル名。未指定なら model を記録する。
   * 取り込み中の移行（runSourceTopicStage）が、取り込みの返したモデル ID を記録用にだけ渡す。
   */
  generatedByModel?: string;
  /** 保存済み Knowledge Schema（revise-topic は無いと 400 なので必須） */
  knowledgeSchema: string;
  /** 利用者のスキル（用途 knowledge、明示したものだけ）。トピックの改訂に足す。未指定なら足さない */
  skills?: AppliedSkill[];
  /** 資料の見取り図を作る（資料が複数窓に分かれたときだけ呼ぶ）。未指定なら見取り図なしで続行する */
  surveySource?: (
    source: { title: string; text: string },
    language: string,
    model?: string,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  /** 「参照しない」になった資料か。資料ごと・窓ごとの送信の直前に聞く（SourceTopicStageDeps と同じ） */
  isSourceExcluded?: (sourceId: string) => Promise<boolean>;
  /** 中断シグナル。資料ごと・窓ごとのループの合間で見る */
  signal?: AbortSignal;
  /**
   * true のとき、中断で止まったら途中までの本文を保存せず aborted: true で返す
   * （手動の再生成・おまかせで整えるの中断用）。未指定は従来どおり途中までを保存する。
   */
  discardOnAbort?: boolean;
  log?: (...args: unknown[]) => void;
};

/**
 * 既存の話題ページを、渡された資料 id の列から新形式で作り直す。空の本文から資料を
 * 1 本ずつ順に改訂して組み直す（Karpathy の incremental revision と同じ手順）。
 * 資料 1 本が窓 4,000 字を超える場合は splitIntoWindows で窓に分け、窓ごとに改訂を重ねる
 * （見取り図は資料ごとに 1 回。窓 1 枚に収まる資料は従来通り全文で改訂 1 回）。
 * 旧形式トピックの「触れたら移行」（runSourceTopicStage）・手動再生成・手入れ画面の
 * 「資料から作り直す」（作業 C）が共通してこの関数を使う。
 */
export async function rebuildTopicFromSources(
  topicId: string,
  sourceIds: string[],
  deps: RebuildTopicFromSourcesDeps,
): Promise<RebuildTopicFromSourcesResult> {
  const log = deps.log ?? (() => {});
  const topicDoc = deps.getCachedDoc(`wiki:${topicId}`) ?? (await deps.loadDoc(`wiki:${topicId}`));
  if (!topicDoc?.wikiMeta || (topicDoc.wikiMeta.kind !== "topic" && topicDoc.wikiMeta.kind !== "answer")) {
    return { rebuilt: false, sourcesUsed: 0, sourcesSkipped: sourceIds.length };
  }
  // answer は問いに答えるページであることをプロンプトに伝える（reviser の追加規則）。
  const isAnswer = topicDoc.wikiMeta.kind === "answer";
  // 自分で動かしているサーバーなら改訂の待ち時間の上限を延ばす（問い合わせた結果は wiki-service が覚える）
  await fetchReviseParallel(deps.model, deps.signal);

  // 重複 id を除きつつ、渡された順序は保つ（先に出てきたものを優先）。
  const uniqueIds = [...new Set(sourceIds)];
  let body = "";
  const usedRefs: TopicSourceRef[] = [];
  let skipped = 0;
  let stoppedByAbort = false;
  // 記録用のモデル名が渡されないときに、改訂 API が返したモデルを記録する
  let reportedModel: string | null = null;
  // 中断されずに最後まで処理し終えた資料の件数（取り消した分の数え方に使う）
  let finishedSources = 0;
  // 読んだ資料の文字（前後の文の控えを取り直す）
  const readTexts: Array<{ id: string; text: string }> = [];
  const failure: { failureError?: unknown } = {};
  const noteFailure = failureRecorder(failure);

  for (const sourceId of uniqueIds) {
    if (stoppedByAbort || deps.signal?.aborted) break;
    if (await deps.isSourceExcluded?.(sourceId)) {
      skipped++;
      continue;
    }
    const resolved = await deps.resolveSource(sourceId);
    if (!resolved) {
      skipped++;
      log("資料本文が取得できず飛ばした:", sourceId);
      continue;
    }

    const windows = splitIntoWindows(resolved.text);
    let survey: string | null = null;
    if (windows.length > 1 && deps.surveySource) {
      try {
        survey = await deps.surveySource({ title: resolved.title, text: windows[0].text }, deps.locale, deps.model, deps.signal);
        if (!survey) log("見取り図が作れなかった（見取り図なしで続行）:", sourceId);
      } catch (err) {
        log("見取り図の作成に失敗（見取り図なしで続行）:", sourceId, err);
      }
    }

    let usedThisSource = false;
    const bodyBeforeSource = body;
    for (const win of windows) {
      if (deps.signal?.aborted) { stoppedByAbort = true; break; }
      if (await deps.isSourceExcluded?.(sourceId)) {
        // この資料を読んで書いた分は取り下げる
        body = bodyBeforeSource;
        usedThisSource = false;
        break;
      }
      const windowText = windows.length > 1 && survey
        ? buildWindowTextWithSurvey(survey, win.index, windows.length, win.text, deps.locale)
        : win.text;
      const revised = await reviseTopicFromSource(
        topicDoc.title,
        body,
        { id: sourceId, title: resolved.title, text: windowText, fullText: resolved.text },
        deps.locale,
        deps.model,
        undefined,
        isAnswer,
        deps.signal,
        deps.knowledgeSchema,
        noteFailure,
        undefined,
        (model) => { reportedModel ??= model; },
        deps.skills,
      );
      if (!revised) {
        log("トピック改訂に失敗し飛ばした:", sourceId, "窓", win.index);
        continue;
      }
      body = revised;
      usedThisSource = true;
    }
    if (usedThisSource) {
      usedRefs.push({ id: sourceId, title: resolved.title });
      readTexts.push({ id: sourceId, text: resolved.text });
    } else {
      skipped++;
    }
    if (!stoppedByAbort && !deps.signal?.aborted) finishedSources++;
  }

  // 中断で止まったら（最後の窓の改訂中の中断も含む）、指定があれば保存せずに捨てる。
  if (deps.discardOnAbort && (stoppedByAbort || deps.signal?.aborted)) {
    // 破棄した分: 最後まで処理し終えた資料より後ろ（中断で途中だった資料を含む）
    return { rebuilt: false, sourcesUsed: 0, sourcesSkipped: uniqueIds.length - finishedSources, aborted: true };
  }

  if (usedRefs.length === 0) {
    return { rebuilt: false, sourcesUsed: 0, sourcesSkipped: skipped, ...failure };
  }

  // kind は既存ドキュメントのものを維持する（answer を組み直しても topic に化けない）。
  const rewritten = withPassageContexts(rebuildSourceBackedWikiDocument(topicDoc, body, usedRefs, deps.generatedByModel ?? deps.model ?? reportedModel, deps.noteIndex, topicDoc.wikiMeta.kind, deps.locale), readTexts);
  await deps.handleSaveWikiFile(topicId, rewritten, {
    activityType: "wiki_cross_update",
    sources: usedRefs.map((r) => r.id),
  });
  return { rebuilt: true, doc: rewritten, sourcesUsed: usedRefs.length, sourcesSkipped: skipped, ...failure };
}

// ── 「資料から作り直す」の実行前計画（人が起動し、実行前に AI 呼び出し回数を見せる）──
// トピックページの再生成・手入れ画面の旧形式一括作り直し・missing-source の手当てが
// 共通して使う。自動一括はしない方針のため、実行前に必ずこの計画を通して確認する。

/** planTopicRebuild に渡す 1 トピック分の入力（id と、実ドキュメント） */
export type TopicRebuildTarget = {
  id: string;
  doc: GraphiumDocument;
};

/** 1 トピック分の実行計画（重複除去済みの資料 id 列） */
export type TopicRebuildPlanItem = {
  topicId: string;
  sourceIds: string[];
};

/** 「資料から作り直す」の実行前計画 */
export type TopicRebuildPlan = {
  items: TopicRebuildPlanItem[];
  /** 資料が 1 件以上見つかり、実際に作り直せるトピック数 */
  topicCount: number;
  /**
   * 合計 AI 呼び出し回数の下限見積り（資料 1 本につき改訂 1 回として計算）。
   * 実際の rebuildTopicFromSources は資料が窓分割対象（4,000 字超）なら
   * 見取り図 1 回＋窓ごとの改訂を行うため、資料の実文字数はここでは分からず
   * 実際の呼び出し回数はこれより多くなりうる。呼び出し側（確認ダイアログ）は
   * この数を「少なくとも N 回」として提示すること。
   */
  totalCalls: number;
};

/**
 * 「資料から作り直す」の実行前に、対象トピックそれぞれの資料 id 列と、
 * 合計 AI 呼び出し回数の下限見積りを計算する副作用なしの純粋関数。
 * 資料の実文字数を読まずに数えるため、窓分割対象の資料（4,000 字超）が
 * 混ざっていても呼び出し回数を実測せず、常に資料 1 本＝1 回として数える
 * （実測するには resolveSource で全文を読む必要があり、確認ダイアログを
 * 出す前に PDF 抽出・URL 再取得まで走らせることになるため見送っている）。
 * 新形式（topicMarkdown を持つ）は derivedFromNotes をそのまま資料とみなし、
 * 旧形式はメンバー知見（derivedFromClaims）の derivedFromNotes の和を資料とみなす
 * （重複除去）。getDoc はメンバー知見のドキュメント解決だけに使う（呼び出し側が
 * キャッシュ／ロードのどちらでも注入できるよう同期・非同期どちらの戻りも許す）。
 */
export async function planTopicRebuild(
  topics: TopicRebuildTarget[],
  getDoc: (noteId: string) => Promise<GraphiumDocument | null | undefined> | GraphiumDocument | null | undefined,
): Promise<TopicRebuildPlan> {
  const items: TopicRebuildPlanItem[] = [];
  for (const { id, doc } of topics) {
    if (!doc.wikiMeta || (doc.wikiMeta.kind !== "topic" && doc.wikiMeta.kind !== "answer")) continue;
    const sourceIds = new Set<string>();
    if (typeof doc.wikiMeta.topicMarkdown === "string") {
      for (const sourceId of doc.wikiMeta.derivedFromNotes ?? []) sourceIds.add(sourceId);
    } else {
      for (const claimId of doc.wikiMeta.derivedFromClaims ?? []) {
        const claimDoc = await getDoc(`wiki:${claimId}`);
        for (const sourceId of claimDoc?.wikiMeta?.derivedFromNotes ?? []) sourceIds.add(sourceId);
      }
    }
    if (sourceIds.size > 0) items.push({ topicId: id, sourceIds: [...sourceIds] });
  }
  return {
    items,
    topicCount: items.length,
    totalCalls: items.reduce((sum, item) => sum + item.sourceIds.length, 0),
  };
}

// ── 取り込み結果の判定（純関数）──
// note-app.tsx の各取り込み経路が「知見 0 件 = insufficientContent」を判定するのに使う。
// トピックは知見の有無に関係なく資料から作られるため、知見が 0 件でもトピックの
// 作成・改訂・移行のいずれかが 1 件でもあれば「反映された」とみなし、失敗にしない。

/**
 * 知見（wiki）件数とトピック段で反映できた件数から、取り込み全体を「反映なし」
 * （insufficientContent）とみなすべきかを判定する。
 */
export function isIngestInsufficient(wikisCount: number, topicsTouchedCount: number): boolean {
  return wikisCount <= 0 && topicsTouchedCount <= 0;
}

/**
 * 資料ごとに別々に走らせた話題の段の結果を 1 つに足し合わせる（取り込みキューが
 * 知見の抽出と話題の段を 2 レーンで重ねるとき、トーストの締めに使う）。
 * 件数は合計、createdTopics / touchedTopicIds は順に連結、failureError は最初に残っていたもの
 * （failureRecorder と同じく「直し方を案内できる code 付き」を優先する）。
 */
export function mergeSourceTopicStageResults(results: SourceTopicStageResult[]): SourceTopicStageResult {
  const merged: SourceTopicStageResult = {
    created: 0,
    updated: 0,
    migrated: 0,
    migratedSourcesSkipped: 0,
    failed: 0,
    reroutedToExisting: 0,
    createdTopics: [],
    touchedTopicIds: [],
  };
  const noteFailure = failureRecorder(merged);
  for (const r of results) {
    merged.created += r.created;
    merged.updated += r.updated;
    merged.migrated += r.migrated;
    merged.migratedSourcesSkipped += r.migratedSourcesSkipped;
    merged.failed += r.failed;
    if (r.excluded) merged.excluded = (merged.excluded ?? 0) + r.excluded;
    merged.reroutedToExisting += r.reroutedToExisting;
    merged.createdTopics.push(...r.createdTopics);
    merged.touchedTopicIds.push(...r.touchedTopicIds);
    if (r.failureError !== undefined) noteFailure(r.failureError);
    if (r.omittedExistingTopics && r.omittedExistingTopics > (merged.omittedExistingTopics ?? 0)) {
      merged.omittedExistingTopics = r.omittedExistingTopics;
    }
  }
  return merged;
}
