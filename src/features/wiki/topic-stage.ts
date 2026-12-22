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
  fetchModelCapacity,
  reviseTopicFromSource,
  mergeTopicBodies,
  type ExistingTopicRef,
  type TopicSourceRef,
  type TopicRouteExistingRef,
  type TopicRouteResult,
  type ModelCapacity,
  type NoteIndex,
} from "./wiki-service";
import { withPassageContexts } from "./passage-context";
import { splitIntoWindows, windowsPerWrite, bundleWindowParts, type SourceWindow, type WindowPart } from "./source-windows";
import { findSameTitleTopic, sameTopicTitle } from "../../lib/topic-title-key";
import { mapWithConcurrency } from "../../lib/map-with-concurrency";
import { isAbortError } from "../../lib/abort-error";
import { aiErrorCodeOf } from "../../lib/ai-error-codes";
import type { AppliedSkill } from "../skill/skill-purpose";
import { saveWikiWithRetry } from "./claim-topic-link";
// wiki-topic-writer.ts はプロンプト文字列を組むだけの純関数（サーバー専用の依存を持たない）
// なので client バンドルへそのまま import してよい（wiki-linter からの再 export と同じ扱い）。
import { buildWindowTextWithSurvey, buildWindowsTextWithSurvey } from "../../server/services/wiki-topic-writer";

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
    const canonical = mapping[topic.title] ?? topic.title;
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
  handleDeleteWikiFile: (wikiId: string) => Promise<void>;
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
   * 話題の改訂・新規作成を、同時に何本まで走らせるか（窓 1 枚の資料は 1 つの窓が触る話題、
   * 長い資料は資料全体のトピックどうし。同じトピックの束は直列）。
   * 未指定なら TOPIC_REVISE_CONCURRENCY。1 にすると従来どおり 1 本ずつ。
   */
  reviseConcurrency?: number;
  /**
   * 改訂に使うモデルの容量（同時に処理できる数・1 回の入力の枠）を調べる（テスト用の差し替え口）。
   * 未指定なら fetchModelCapacity(deps.model, deps.signal)。分からない項目は入れない
   */
  resolveModelCapacity?: () => Promise<ModelCapacity>;
  log?: (...args: unknown[]) => void;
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
  /**
   * 書き終えた書き込み（トピックごとの束）の数。失敗・停止も 1 と数える。
   * 長い資料は、全部の窓を振り分けたあとにトピックごとに束で書くので、窓ではなく書き込みの単位
   */
  written: number;
  /** 書く書き込みの数（全トピックの束の総数。旧形式の移行は 1。reading の間は 0） */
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
 * 1 回の書き込みに入れる窓の数の、いまの上限。束の改訂が失敗して割ったとき小さくなる。
 * 1 回の実行の中で共有し、ほかのトピック・次の資料の束にも使う（最初の失敗で学ぶ）。
 */
export type WriteLimit = { limit: number };

/**
 * 1 つのトピックに触れる窓を、上限 N 枚ずつの束にして順に改訂し、本文を積み上げる。
 * 束の改訂が失敗（中断ではない）したら、2 窓以上なら半分に割ってそれぞれやり直す（1 窓まで再帰）。
 * 割ったら上限を割った大きさ以下に下げる（残りの束も、ほかのトピックも、毎回大きい束で失敗し直さない）。
 * 1 窓でも失敗したらその窓だけ飛ばし（onWindowFailed）、次の束へ進む。
 * 中断されたら止める（aborted）。onAttempt は改訂を 1 回試すごと、onPlanAdd は割って増えた書き込みの数。
 */
async function reviseWindowsInBundles(o: {
  windows: SourceWindow[];
  sourceText: string;
  limit: WriteLimit;
  body: string;
  signal?: AbortSignal;
  call: (body: string, parts: WindowPart[]) => Promise<string | null>;
  onAttempt?: () => void;
  onPlanAdd?: (n: number) => void;
  onWindowFailed?: (win: SourceWindow) => void;
}): Promise<{ body: string; succeeded: number; aborted: boolean }> {
  const queue = [...o.windows].sort((a, b) => a.index - b.index);
  let body = o.body;
  let succeeded = 0;
  let aborted = false;
  let pos = 0;
  const attempt = async (chunk: SourceWindow[]): Promise<boolean> => {
    if (o.signal?.aborted) { aborted = true; return false; }
    const parts = bundleWindowParts(chunk, o.sourceText, chunk.length)[0];
    const revised = await o.call(body, parts);
    o.onAttempt?.();
    if (revised) { body = revised; succeeded++; return true; }
    if (o.signal?.aborted) { aborted = true; return false; }
    if (chunk.length >= 2) {
      const half = Math.ceil(chunk.length / 2);
      const old = o.limit.limit;
      let add = 1; // 1 つの書き込みが 2 つになる
      if (half < old) {
        o.limit.limit = half;
        const rest = queue.length - pos;
        add += Math.ceil(rest / half) - Math.ceil(rest / old);
      }
      o.onPlanAdd?.(add);
      if (!(await attempt(chunk.slice(0, half)))) return false;
      return attempt(chunk.slice(half));
    }
    o.onWindowFailed?.(chunk[0]);
    return true;
  };
  while (pos < queue.length) {
    const chunk = queue.slice(pos, pos + Math.max(1, o.limit.limit));
    pos += chunk.length;
    if (!(await attempt(chunk))) break;
  }
  return { body, succeeded, aborted };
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
      const type = route.createTypes[name];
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
  // 1 回の書き込みに入れる窓の数（perWrite）も、同じ問い合わせの 1 回で決める（枠が分からなければ上限の MAX_WINDOWS_PER_WRITE = 2）
  let capacity: ModelCapacity = {};
  try {
    capacity = (await (deps.resolveModelCapacity ?? (() => fetchModelCapacity(deps.model, deps.signal)))()) ?? {};
    const parallel = capacity.parallel;
    if (typeof parallel === "number" && Number.isInteger(parallel) && parallel > 0) {
      reviseConcurrency = Math.min(reviseConcurrency, parallel);
    }
  } catch {
    // 調べられなくても今までどおり
  }
  const perWrite = windowsPerWrite(capacity.contextTokens);
  // 束の改訂が失敗して割ったとき小さくなる上限。実行全体（ほかのトピック・次の資料）で共有する
  const writeLimit: WriteLimit = { limit: perWrite };

  for (const source of sources) {
    // 停止は資料の境目でも見る（資料を何本も渡されたとき、残りに入らない）
    if (deps.signal?.aborted) break;
    const windows = splitIntoWindows(source.text);
    // 保存するトピックに記録するモデル名。API へのモデル指定（deps.model）とは別に持つ。
    // どちらも無い（一括処理など、設定の既定モデルに任せた呼び出し）ときは、改訂 API が返した
    // モデルを記録する。無いままだと generatedBy.model が "unknown" で保存される。
    let generatedByModel: string | null = source.generatedByModel ?? deps.model ?? null;
    const noteModel = (model: string) => { generatedByModel ??= model; };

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
            const priorIds = (topicDoc.wikiMeta.derivedFromNotes ?? []).filter((id) => id !== source.id);
            const sourceRefs = await collectSourceRefs([...priorIds, source.id], deps, source);
            // kind は既存ドキュメントのものを維持する（answer を改訂しても topic に化けない）。
            const rewritten = withPassageContexts(applyTopicType(rebuildSourceBackedWikiDocument(topicDoc, revisedBody, sourceRefs, generatedByModel, deps.noteIndex, topicDoc.wikiMeta.kind, deps.locale), route.types[topicId]), [source]);
            await deps.handleSaveWikiFile(topicId, rewritten, {
              activityType: "wiki_cross_update",
              sources: sourceRefs.map((r) => r.id),
            });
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
          const newDoc = withPassageContexts(buildSourceTopicDocument(
            name,
            revisedBody,
            [{ id: source.id, title: source.title }],
            generatedByModel,
            deps.noteIndex,
            deps.locale,
          ), [source]);
          applyTopicType(newDoc, route.createTypes[name]);
          const topicId = await deps.handleCreateWikiFile(newDoc, {
            activityType: "wiki_ingest",
            sources: [source.id],
          });
          deps.onTopicSaved?.(topicId, newDoc, source.id, "create");
          existingTopicRefs.push({ id: topicId, title: name, ...(route.createTypes[name] ? { topicType: route.createTypes[name] } : {}) });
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
      continue;
    }

    // 窓が複数: 見取り図を 1 回作る（先頭の窓だけ）→ 段 1: 全部の窓を振り分けるだけ（書かない）
    // → 段 2: トピックごとに、触れた窓を N 枚ずつの束にして 1 束 1 回で書く。
    // 同じトピックに窓が 10 枚触れても、本文を 10 回書き直さず束の数だけで済む。
    // 保存はトピックごとに、そのトピックの最後の束が終わった直後（落ちても終わったトピックは残る）。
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
    // （窓 0 に足す。2 枚目以降の窓では previouslyCited を立てない）。
    const previouslyCitedIds = new Set(
      existingTopicRefs.filter((t) => t.sourceIds?.includes(source.id)).map((t) => t.id),
    );

    // 計画表: トピック（既存 id または仮 id）→ 触れる窓の index の集合
    const plan = new Map<string, Set<number>>();
    const addToPlan = (id: string, windowIndex: number) => {
      const set = plan.get(id) ?? new Set<number>();
      set.add(windowIndex);
      plan.set(id, set);
    };
    // 振り分けが未分類の既存トピックに付けた種類（保存時に書く）
    const typeById = new Map<string, TopicType>();
    // 振り分けが「新規作成」と言った名前の仮の項目。後の窓の振り分けが update に返せるよう
    // existingTopicRefs に足しておく（段 2 で実体に差し替えるか、この資料の処理を抜けるときに取り除く）。
    const pendingByName = new Map<string, string>();
    const pendingInfo = new Map<string, { title: string; topicType?: TopicType }>();
    let pendingSeq = 0;
    const removePendingRef = (pendingId: string) => {
      const i = existingTopicRefs.findIndex((t) => t.id === pendingId);
      if (i >= 0) existingTopicRefs.splice(i, 1);
    };

    try {
      // ── 段 1: 振り分けだけを全窓ぶん（直列）──
      let stoppedInStage1 = false;
      for (const win of windows) {
        if (deps.signal?.aborted) { stoppedInStage1 = true; break; }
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
          // ユーザーの停止は失敗ではない。段 1 を打ち切る（何も書いていないので段 2 には進まない）
          if (isAbortError(err) || deps.signal?.aborted) { stoppedInStage1 = true; break; }
          result.failed++;
          noteFailure(err);
          log("資料の振り分け(route-topics)に失敗:", source.id, "窓", win.index, err);
          continue;
        }
        // 題が既存（前の窓が「新規」と言った仮の項目を含む）と同じと言い切れる新規作成は、既存の改訂に回す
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
        for (const id of updateIds) addToPlan(id, win.index);

        // 新規作成は、まだ作らずに仮の項目として足す（同じ名前が重複して返っても 1 件）
        for (const name of new Set(route.create)) {
          let pendingId = pendingByName.get(name);
          if (!pendingId) {
            pendingId = `pending:${pendingSeq++}`;
            pendingByName.set(name, pendingId);
            const topicType = route.createTypes[name];
            pendingInfo.set(pendingId, { title: name, ...(topicType ? { topicType } : {}) });
            existingTopicRefs.push({ id: pendingId, title: name, ...(topicType ? { topicType } : {}) });
          }
          addToPlan(pendingId, win.index);
        }
      }
      if (stoppedInStage1 || deps.signal?.aborted) continue;
      if (plan.size === 0) continue;

      // ── 段 2: トピックごとに書く（トピックどうしは並列、同じトピックの中は直列）──
      const lastWindowIndex = windows.length - 1;
      const writeBase = { sourceId: source.id, windowIndex: lastWindowIndex, windowTotal: windows.length };
      const winByIndex = new Map(windows.map((w) => [w.index, w]));

      // 既存トピックのドキュメントを先に読む（旧形式かどうかで束の数が変わるため）。
      // 読めないものは失敗に数えて計画から外す。
      const docById = new Map<string, GraphiumDocument>();
      await mapWithConcurrency([...plan.keys()].filter((id) => !pendingInfo.has(id)), reviseConcurrency, async (topicId: string) => {
        try {
          const topicDoc = deps.getCachedDoc(`wiki:${topicId}`) ?? (await deps.loadDoc(`wiki:${topicId}`));
          if (!topicDoc?.wikiMeta || (topicDoc.wikiMeta.kind !== "topic" && topicDoc.wikiMeta.kind !== "answer")) {
            log("話題の改訂をスキップ: ドキュメントが見つからない", topicId);
            result.failed++;
            plan.delete(topicId);
            return;
          }
          docById.set(topicId, topicDoc);
        } catch (err) {
          if (isAbortError(err) || deps.signal?.aborted) return;
          result.failed++;
          noteFailure(err);
          log("話題の読み込みに失敗:", topicId, err);
          plan.delete(topicId);
        }
      });
      if (deps.signal?.aborted) continue;

      const bundlesOf = (id: string) => {
        const wins = [...(plan.get(id) ?? [])].map((i) => winByIndex.get(i)).filter((w): w is NonNullable<typeof w> => !!w);
        return bundleWindowParts(wins, source.text, writeLimit.limit);
      };
      const isLegacy = (id: string) => {
        const doc = docById.get(id);
        return !!doc?.wikiMeta && typeof doc.wikiMeta.topicMarkdown !== "string";
      };
      let plannedWrites = 0;
      for (const id of plan.keys()) plannedWrites += isLegacy(id) ? 1 : bundlesOf(id).length;
      if (plannedWrites === 0) continue;

      // 書き込み（束）が 1 つ終わるごとに進める（失敗・停止も 1 と数える）
      let writtenCount = 0;
      deps.onStageProgress?.({ ...writeBase, phase: "writing", written: 0, planned: plannedWrites });
      const planAdd = (n: number) => { plannedWrites += n; };
      const tick = (n = 1) => {
        writtenCount += n;
        if (writtenCount > plannedWrites) plannedWrites = writtenCount; // 割って増えたぶんが読めないときも written が planned を超えない
        deps.onStageProgress?.({ ...writeBase, phase: "writing", written: writtenCount, planned: plannedWrites });
      };

      await mapWithConcurrency([...plan.keys()], reviseConcurrency, async (topicId: string) => {
        const isPending = pendingInfo.has(topicId);
        const topicDoc = docById.get(topicId);
        const topicWins = [...(plan.get(topicId) ?? [])].map((i) => winByIndex.get(i)).filter((w): w is NonNullable<typeof w> => !!w);
        // このトピックの書き込みの数（割って増えたぶんを足す）と、そのうち数え終えた数
        let topicPlanned = isLegacy(topicId) ? 1 : bundlesOf(topicId).length;
        let topicTicks = 0;
        const tickTopic = () => { topicTicks++; tick(); };
        const finishTopicTicks = () => { if (topicTicks < topicPlanned) { tick(topicPlanned - topicTicks); topicTicks = topicPlanned; } };
        try {
          if (deps.signal?.aborted) return;

          // 旧形式: 移行は資料全文（窓分割は rebuildTopicFromSources 側が担う）で 1 回だけ行う。
          if (topicDoc?.wikiMeta && typeof topicDoc.wikiMeta.topicMarkdown !== "string") {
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
                log: deps.log,
                signal: deps.signal,
                resolveModelCapacity: async () => capacity,
                sharedWriteLimit: writeLimit,
              },
            );
            topicTicks = topicPlanned;
            tick();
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
            return;
          }

          const title = isPending ? pendingInfo.get(topicId)!.title : topicDoc!.title;
          const isAnswer = !isPending && topicDoc!.wikiMeta?.kind === "answer";
          const startBody = isPending ? "" : (topicDoc!.wikiMeta!.topicMarkdown as string);
          let body = startBody;
          const written = await reviseWindowsInBundles({
            windows: topicWins,
            sourceText: source.text,
            limit: writeLimit,
            body: startBody,
            signal: deps.signal,
            call: (currentBody, parts) => reviseTopicFromSource(
              title,
              currentBody,
              { id: source.id, title: source.title, text: buildWindowsTextWithSurvey(survey, parts, windows.length, deps.locale), fullText: source.text },
              deps.locale,
              deps.model,
              // 窓 0 を含む束だけ（2 枚目以降の窓では立てない）
              isPending ? undefined : parts[0].fromIndex === 0 && previouslyCitedIds.has(topicId),
              isPending ? undefined : isAnswer,
              deps.signal,
              deps.knowledgeSchema,
              noteFailure,
              undefined,
              noteModel,
              deps.skills,
            ),
            onAttempt: tickTopic,
            onPlanAdd: (n) => { topicPlanned += n; planAdd(n); },
            // 1 窓でも失敗したらその窓だけ飛ばす（1 窓につき 1 回数える）
            onWindowFailed: (win) => {
              result.failed++;
              log("話題の書き込みに失敗（その窓を飛ばした）:", topicId, "窓", win.index);
            },
          });
          body = written.body;
          // 割る前の書き込みの分も含め、進捗は最後まで進める
          finishTopicTicks();
          // 1 束も書けていなければ何も残さない（新規は作らない）。
          // 途中で失敗・停止したときも、それまでに書けた分は保存する。
          if (written.succeeded === 0) return;
          // 本文が変わらなかった既存トピックは、保存もしないので触れた数に入れない
          if (!isPending && body !== startBody) result.touchedTopicIds.push(topicId);

          if (isPending) {
            const info = pendingInfo.get(topicId)!;
            try {
              const newDoc = withPassageContexts(buildSourceTopicDocument(
                info.title,
                body,
                [{ id: source.id, title: source.title }],
                generatedByModel,
                deps.noteIndex,
                deps.locale,
              ), [source]);
              applyTopicType(newDoc, info.topicType ?? typeById.get(topicId));
              const newId = await deps.handleCreateWikiFile(newDoc, {
                activityType: "wiki_ingest",
                sources: [source.id],
              });
              deps.onTopicSaved?.(newId, newDoc, source.id, "create");
              // 仮の項目を実体に差し替える
              const i = existingTopicRefs.findIndex((t) => t.id === topicId);
              const real = { id: newId, title: info.title, ...(info.topicType ? { topicType: info.topicType } : {}) };
              if (i >= 0) existingTopicRefs.splice(i, 1, real);
              else existingTopicRefs.push(real);
              result.createdTopics.push({ id: newId, title: info.title });
              result.created++;
              result.touchedTopicIds.push(newId);
            } catch (err) {
              if (isAbortError(err) || deps.signal?.aborted) return;
              result.failed++;
              noteFailure(err);
              log("話題の新規作成に失敗:", info.title, err);
            }
            return;
          }

          if (body === startBody) return;
          try {
            const priorIds = (topicDoc!.wikiMeta?.derivedFromNotes ?? []).filter((id) => id !== source.id);
            const sourceRefs = await collectSourceRefs([...priorIds, source.id], deps, source);
            // kind は既存ドキュメントのものを維持する（answer を改訂しても topic に化けない）。
            const rewritten = withPassageContexts(applyTopicType(rebuildSourceBackedWikiDocument(topicDoc!, body, sourceRefs, generatedByModel, deps.noteIndex, topicDoc!.wikiMeta?.kind ?? "topic", deps.locale), typeById.get(topicId)), [source]);
            await deps.handleSaveWikiFile(topicId, rewritten, {
              activityType: "wiki_cross_update",
              sources: sourceRefs.map((r) => r.id),
            });
            deps.onTopicSaved?.(topicId, rewritten, source.id, "update");
            result.updated++;
          } catch (err) {
            result.failed++;
            noteFailure(err);
            log("話題の改訂保存に失敗:", topicId, err);
          }
        } catch (err) {
          finishTopicTicks();
          if (isAbortError(err) || deps.signal?.aborted) return;
          result.failed++;
          noteFailure(err);
          log("話題の書き込みに失敗:", topicId, err);
        }
      });
    } finally {
      // 仮の項目は次の資料に持ち越さない（実体に差し替わらなかったもの = 失敗・中断・計画外）
      for (const pendingId of pendingInfo.keys()) removePendingRef(pendingId);
    }
  }

  return result;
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
  /** 中断シグナル。資料ごと・窓ごとのループの合間で見る */
  signal?: AbortSignal;
  /**
   * 改訂に使うモデルの容量を調べる（テスト用の差し替え口）。窓が複数の資料が出たときに 1 回だけ呼び、
   * 1 回の書き込みに入れる窓の数を決める。未指定なら fetchModelCapacity(deps.model, deps.signal)
   */
  resolveModelCapacity?: () => Promise<ModelCapacity>;
  /** 1 回の書き込みに入れる窓の数の上限を、呼び出し側と共有する（束の失敗で割ったことを引き継ぐ）。未指定ならこの関数の中で持つ */
  sharedWriteLimit?: WriteLimit;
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
  // 1 回の書き込みに入れる窓の数。窓が複数の資料が出たときに 1 回だけ決める
  let ownLimit: WriteLimit | undefined;

  for (const sourceId of uniqueIds) {
    if (stoppedByAbort || deps.signal?.aborted) break;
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

    if (windows.length > 1 && !deps.sharedWriteLimit && ownLimit === undefined) {
      let capacity: ModelCapacity = {};
      try {
        capacity = (await (deps.resolveModelCapacity ?? (() => fetchModelCapacity(deps.model, deps.signal)))()) ?? {};
      } catch {
        // 調べられなくても上限の窓数で続ける
      }
      ownLimit = { limit: windowsPerWrite(capacity.contextTokens) };
    }

    // 窓を N 枚ずつの束にして 1 束 1 回で改訂する。失敗したら割ってやり直し、1 窓でも失敗したらその窓だけ飛ばす
    // （窓 1 枚の資料は全文 1 回）
    const written = await reviseWindowsInBundles({
      windows,
      sourceText: resolved.text,
      limit: deps.sharedWriteLimit ?? ownLimit ?? { limit: windowsPerWrite(undefined) },
      body,
      signal: deps.signal,
      call: (currentBody, parts) => reviseTopicFromSource(
        topicDoc.title,
        currentBody,
        { id: sourceId, title: resolved.title, text: buildWindowsTextWithSurvey(survey, parts, windows.length, deps.locale), fullText: resolved.text },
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
      ),
      onWindowFailed: (win) => log("トピック改訂に失敗し飛ばした:", sourceId, "窓", win.index),
    });
    body = written.body;
    if (written.aborted) stoppedByAbort = true;
    const usedThisSource = written.succeeded > 0;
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
