// 出典照合（Source check, v1.1）— 画面から実行・保存するための単一のフック。
//
// WikiBanner（1 ドキュメントだけ実行）と WikiLintView（複数ドキュメントをまとめて計画・実行）の
// 両方がこのフックを使う（仕様 2-d: 「実行と保存を 1 つのフックにまとめる」）。
// ビジネスロジック（resolveSourceText の依存の組み立て・plan/run/save）はここに集約し、
// 各画面コンポーネントは UI 状態だけを持つ。

import { isTrashedSource } from "../asset-browser/media-index";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GraphiumDocument, SourceCheckProfile, WikiMetaSummary } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import type { MediaIndex } from "../asset-browser/media-index";
import type { CaptureIndex } from "../mobile-capture/capture-store";
import {
  attachSourceCheck,
  buildSourceCheckStatements,
  claimHashBody,
  computeClaimHash,
  planSourceCheck,
  runSourceCheck,
  saveSourceCheckChange,
  saveSourceCheckResults,
  type PlanSourceCheckStatement,
  type ResolveSourceTextDeps,
  type SourceCheckLogger,
  type SourceCheckPlan,
  type SourceCheckTarget,
} from ".";
import type { SourceCheckEntry } from "../../lib/document-types";
import { holdBackgroundWork } from "../../lib/background-work";
import { parseClaimSourceId } from "./claim-source-id";
import { mergeRecheck, undecidedSources } from "./recheck";
import { parseExternalSource } from "../network-graph/external-source";
import { loadUrlText } from "../ai-assistant/url-text-loader";
import { getGenerationLanguage } from "../../i18n";
import { getActiveProvider } from "../../lib/storage/registry";
import { sanitizeOcrText } from "../../lib/ocr-text";
import { loadJoinedPageText } from "../booklet/page-text-store";
import { ensureAiGate, isExcludedFromAi } from "../source-trust/ai-gate";
import { ownGet, ownSet } from "../../lib/own-table";

export type SourceCheckTargetKind = "claim" | "topic" | "both";
/** unchecked-or-stale はおまかせで照合する用（画面の選択肢には出さない） */
export type SourceCheckScope = "unchecked" | "stale" | "unchecked-or-stale" | "all";

/** runningRef の値として使う、一括実行中を示す番兵（実 docId とは絶対に衝突しない値）。 */
const BATCH_RUN_MARKER = "__source_check_batch__";

export type BatchRunResult = { profiles: Map<string, SourceCheckProfile>; interrupted: boolean };

export type UseSourceCheckDeps = {
  noteIndex: GraphiumIndex | null;
  /** ゴミ箱を含む全件（deletedAt 判定に使う。noteIndex は除外済みビューのため使えない） */
  rawNoteIndex: GraphiumIndex | null;
  mediaIndex: MediaIndex | null;
  captureIndex: CaptureIndex | null;
  wikiFiles: { id: string }[];
  wikiMetas: Map<string, WikiMetaSummary>;
  getCachedDoc: (id: string) => GraphiumDocument | null | undefined;
  loadDoc: (id: string) => Promise<GraphiumDocument | null>;
  /** ほかの保存の最中は書かずに false を返す（照合の保存は待ってやり直す） */
  saveWikiFile: (wikiId: string, doc: GraphiumDocument) => Promise<boolean | void>;
  activeFileId?: string | null;
  reopenActiveWikiFile?: (wikiId: string) => void;
  /** テスト用差し替え。未指定なら runSourceCheck の既定（wikiLog.append, IndexedDB）を使う */
  logger?: SourceCheckLogger;
};

/** ファイル ID（"wiki:<id>" 形式含む）からキャッシュ優先でドキュメントを読む */
async function loadDocByFullKey(
  fullId: string,
  deps: Pick<UseSourceCheckDeps, "getCachedDoc" | "loadDoc">,
): Promise<GraphiumDocument | null> {
  const cached = deps.getCachedDoc(fullId);
  if (cached) return cached;
  return deps.loadDoc(fullId);
}

/** Wiki（knowledge）ドキュメントを wikiId から読む */
function loadWikiDoc(
  docId: string,
  deps: Pick<UseSourceCheckDeps, "getCachedDoc" | "loadDoc">,
): Promise<GraphiumDocument | null> {
  return loadDocByFullKey(`wiki:${docId}`, deps);
}

/**
 * resolveSourceText の依存を、note-app 側が持つ index / provider から組み立てる。
 * export しているのは、話題の段（新形式トピックの移行）が同じ「資料 id → 本文」解決を
 * 必要とするため（runSourceTopicStage の resolveSource に渡す）。
 */
export function buildResolveDeps(deps: UseSourceCheckDeps): ResolveSourceTextDeps {
  return {
    // 「参照しない」の資料は、原文を AI に送る処理（照合・トピックの書き直し）に渡さない
    isExcluded: isExcludedFromAi,
    findNote: (noteId) => {
      const entry = deps.rawNoteIndex?.notes.find((n) => n.noteId === noteId);
      return entry ? { deletedAt: entry.deletedAt } : undefined;
    },
    isWikiId: (id) => deps.wikiMetas.has(id),
    // 通常ノートは "wiki:" プレフィックス無しの ID で読む
    loadNoteDoc: (noteId) => loadDocByFullKey(noteId, deps),
    loadMediaBytes: async (fileId) => {
      // getActiveProvider は遅延評価する（pdf:/document: 出典があるときだけ呼ぶ）。
      // テスト環境や provider 未登録のまま note-app がマウントされた直後でも、
      // 出典が通常ノートだけの照合はこの関数を通らないため落ちない。
      try {
        const provider = getActiveProvider();
        const blobUrl = await provider.getMediaBlobUrl(fileId);
        const blob = await (await fetch(blobUrl)).blob();
        return new Uint8Array(await blob.arrayBuffer());
      } catch {
        return undefined;
      }
    },
    isTrashedSource: (sourceId) => isTrashedSource(deps.mediaIndex?.media, sourceId),
    findMediaName: (fileId) => deps.mediaIndex?.media.find((m) => m.fileId === fileId)?.name,
    findMediaOcrText: async (fileId) => {
      const entry = deps.mediaIndex?.media.find((m) => m.fileId === fileId);
      return (await loadJoinedPageText(entry)) ?? sanitizeOcrText(entry?.ocrText);
    },
    // loadStoredUrlText: URL から「その URL を原文として保存しているノート」を引く既存の
    // 索引が無い（sourceTextFileId はノート個別のフィールドで、mediaIndex には mirror されて
    // いない）。実装せず undefined のままにして再取得（fetchUrlText）にフォールバックする
    // （仕様 2-d の明示的な許可: 「見つけ方が既存に無ければ実装せず undefined のまま」）。
    fetchUrlText: async (url) => {
      const text = await loadUrlText(url);
      if (!text) return null;
      return { text };
    },
    // ゴミ箱のメモは本文を返さない（消したものを AI に送らない）
    findCaptureText: (captureId) => deps.captureIndex?.captures.find((c) => c.id === captureId && !c.deletedAt)?.text,
    loadConversationText: async (fileId) => {
      // 素材の一覧に「AI との会話」として載っているものだけを読む
      const known = deps.mediaIndex?.media.some((m) => m.fileId === fileId && m.type === "conversation");
      if (!known) return undefined;
      try {
        return await getActiveProvider().loadMediaText?.(fileId);
      } catch {
        return undefined;
      }
    },
    findClaim: (claimId) => {
      if (!deps.wikiMetas.has(claimId)) return undefined;
      const entry = deps.rawNoteIndex?.notes.find((n) => n.noteId === claimId);
      return { deletedAt: entry?.deletedAt, archivedAt: entry?.archivedAt };
    },
    loadClaimDoc: (claimId) => loadWikiDoc(claimId, deps),
  };
}

export type LintPlanResult = {
  plan: SourceCheckPlan;
  statementsById: Map<string, PlanSourceCheckStatement>;
  /** 対象ドキュメントの数（plan.docCount と同じだが、対象が 0 件のときの分岐に使う） */
  targetCount: number;
};

export function useSourceCheck(deps: UseSourceCheckDeps) {
  // WikiBanner の単発実行（docId ごとに loading フラグ）
  const [runningDocId, setRunningDocId] = useState<string | null>(null);
  // WikiLintView のバッチ実行
  const [batchRunning, setBatchRunning] = useState(false);
  // startedAt: 残り時間の目安（eta.ts）を出すための開始時刻（ms）
  const [batchProgress, setBatchProgress] = useState<{ index: number; total: number; startedAt: number } | null>(null);
  // 直近の一括実行の結果。点検欄（SourceCheckLintSection）はこの state を props 経由で
  // 受け取って表示する（ローカル state に置くと画面を離れて戻ったときに消える）。
  const [batchResult, setBatchResult] = useState<BatchRunResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // 二重実行防止は state ではなく ref で同期的に判定する。同じレンダーサイクル内で
  // runOne が連続で呼ばれても（state 更新は非同期にしか反映されない）、ref なら
  // 呼び出しの都度すぐ読み書きできるので取りこぼさない。
  // runOne（1 件）と runLintPlan（一括）は同じ ref を共有する — 一括実行中に
  // 個別の「もう一度照合」を押しても、逆に個別実行中に一括を確認・実行しても、
  // 同じ出典照合の対象ドキュメントを取り合って壊すことがないようにする（仕様: 相互排他）。
  const runningRef = useRef<string | null>(null);

  const resolveDeps = useMemo(() => buildResolveDeps(deps), [deps]);

  const saveDeps = useMemo(
    () => ({
      getCachedDoc: (id: string) => deps.getCachedDoc(id) ?? undefined,
      loadDoc: deps.loadDoc,
      saveWikiFile: deps.saveWikiFile,
      activeFileId: deps.activeFileId,
      reopenActiveWikiFile: deps.reopenActiveWikiFile,
    }),
    [deps],
  );

  /** 1 ドキュメントだけ実行する（WikiBanner の実行 / 再照合ボタン）。保存した判定を返す（照合しなかったときは undefined） */
  const runOne = useCallback(
    async (docId: string, signal?: AbortSignal): Promise<SourceCheckProfile | undefined> => {
      if (runningRef.current) return undefined;
      runningRef.current = docId;
      setRunningDocId(docId);
      try {
        // 印を読み終えてから（読めなければ例外で止まる）。「参照しない」のページは照合に送らない
        await ensureAiGate();
        if (isExcludedFromAi(docId)) return undefined;
        const doc = await loadWikiDoc(docId, deps);
        if (!doc?.wikiMeta) return undefined;
        const statements = buildSourceCheckStatements([{ docId, doc }]);
        if (statements.length === 0) return undefined;
        const plan = planSourceCheck(statements);
        const statementsById = new Map(statements.map((s) => [s.id, s]));
        const result = await runSourceCheck(plan, {
          statementsById,
          deps: resolveDeps,
          language: getGenerationLanguage(),
          signal,
          logger: deps.logger,
        });
        await saveSourceCheckResults(result.profiles, saveDeps);
        return result.profiles.get(docId);
      } finally {
        runningRef.current = null;
        setRunningDocId((cur) => (cur === docId ? null : cur));
      }
    },
    [deps, resolveDeps, saveDeps],
  );

  /**
   * 「見当たらない」と「判定できなかった」が混ざる文について、判定できなかった出典だけを照合し直し、
   * 保存した判定に差し替えて返す（recheck.ts。おまかせで整える用）。照合し直す組が無ければ今の判定を
   * そのまま返す。照合のあとで本文が変わっていれば、組が合わないのでページ全体を照合し直す。
   * 途中で止まった・AI に届かなかった・待つあいだに判定が消えたときは undefined（何も書かない）。
   */
  const recheckUndecided = useCallback(
    async (docId: string, signal?: AbortSignal): Promise<SourceCheckProfile | undefined> => {
      if (runningRef.current) return undefined;
      await ensureAiGate();
      if (isExcludedFromAi(docId)) return undefined;
      const doc = await loadWikiDoc(docId, deps);
      const saved = doc?.wikiMeta?.sourceCheck;
      if (!doc || !saved) return undefined;
      if ((await computeClaimHash(doc.title ?? "", claimHashBody(doc))) !== saved.claimHash) return runOne(docId, signal);
      const pairs = undecidedSources(saved);
      const statements = buildSourceCheckStatements([{ docId, doc }]).flatMap((s) => {
        const sources = pairs.get(s.statementBlockId ?? s.statement ?? "");
        const sourceIds = sources ? s.sourceIds.filter((id) => sources.has(id)) : [];
        return sourceIds.length > 0 && !s.knownMissingReason ? [{ ...s, sourceIds }] : [];
      });
      if (statements.length === 0) return saved;
      // 上の読み込みを待つあいだに別の照合が始まっていたら、取り合わない
      if (runningRef.current) return undefined;
      runningRef.current = docId;
      setRunningDocId(docId);
      try {
        const result = await runSourceCheck(planSourceCheck(statements), {
          statementsById: new Map(statements.map((s) => [s.id, s])),
          deps: resolveDeps,
          language: getGenerationLanguage(),
          signal,
          logger: deps.logger,
        });
        const partial = result.profiles.get(docId);
        if (!partial) return undefined;
        // 待つあいだに人が「確認した」にした・結果を消した・照合し直したものを巻き戻さないよう、
        // 保存する時点の判定に重ねる（消えた・別の照合に替わったなら書かない）
        let merged: SourceCheckProfile | undefined;
        await saveSourceCheckChange(
          docId,
          (current) => {
            const latest = current.wikiMeta?.sourceCheck;
            merged = latest && latest.checkedAt === saved.checkedAt && latest.claimHash === saved.claimHash
              ? mergeRecheck(latest, partial)
              : undefined;
            return merged ? attachSourceCheck(current, merged) : null;
          },
          saveDeps,
        );
        return merged;
      } finally {
        runningRef.current = null;
        setRunningDocId((cur) => (cur === docId ? null : cur));
      }
    },
    [deps, resolveDeps, saveDeps, runOne],
  );

  /** 確認済み（dismissed）を反転する。onDismiss と同じ保存経路（activityType 無し） */
  const dismiss = useCallback(
    async (docId: string): Promise<void> => {
      await saveSourceCheckChange(
        docId,
        (doc) => {
          const profile = doc.wikiMeta?.sourceCheck;
          return profile ? attachSourceCheck(doc, { ...profile, dismissed: !profile.dismissed }) : null;
        },
        saveDeps,
      );
    },
    [saveDeps],
  );

  /** 判定結果を消す（attachSourceCheck(doc, undefined)） */
  const clear = useCallback(
    async (docId: string): Promise<void> => {
      await saveSourceCheckChange(
        docId,
        (doc) => (doc.wikiMeta?.sourceCheck ? attachSourceCheck(doc, undefined) : null),
        saveDeps,
      );
    },
    [saveDeps],
  );

  /**
   * 対象（claim/topic/both）と範囲（unchecked/stale/all）から、実行前の確認ダイアログ用の
   * 計画を組み立てる（WikiLintView 用）。対象ドキュメントを実際に読み込む（推定係数を
   * 使わない実測値にするため）。
   * excludeIds: 対象から外すページ。おまかせで整える が、同じ回の手当てで手放したページ
   * （統合で吸収・アーカイブ。この hook が持つ一覧の写しにはまだ残っている）を渡す。
   */
  const planForLint = useCallback(
    async (target: SourceCheckTargetKind, scope: SourceCheckScope, excludeIds?: ReadonlySet<string>): Promise<LintPlanResult> => {
      // answer（回答ページ）は topic と同じ枠で数える（UI に専用の選択肢は増やさない）。
      const wantedKinds =
        target === "both" ? ["claim", "topic", "answer"]
        : target === "topic" ? ["topic", "answer"]
        : [target];
      // 「参照しない」のページは送らないので、印を読み終えてから対象を選ぶ
      await ensureAiGate();
      const candidates = lintCandidates(deps.wikiFiles, deps.wikiMetas, wantedKinds, excludeIds, isExcludedFromAi);

      const targets: SourceCheckTarget[] = [];
      for (const f of candidates) {
        const doc = await loadWikiDoc(f.id, deps);
        if (!doc?.wikiMeta) continue;
        if (scope === "unchecked" && doc.wikiMeta.sourceCheck) continue;
        if (scope === "unchecked-or-stale" && doc.wikiMeta.sourceCheck) {
          const hash = await computeClaimHash(doc.title ?? "", claimHashBody(doc));
          if (hash === doc.wikiMeta.sourceCheck.claimHash) continue;
        }
        if (scope === "stale") {
          const existing = doc.wikiMeta.sourceCheck;
          if (!existing) continue;
          const hash = await computeClaimHash(doc.title ?? "", claimHashBody(doc));
          if (hash === existing.claimHash) continue;
        }
        targets.push({ docId: f.id, doc });
      }

      const statements = buildSourceCheckStatements(targets);
      const plan = planSourceCheck(statements);
      const statementsById = new Map(statements.map((s) => [s.id, s]));
      return { plan, statementsById, targetCount: targets.length };
    },
    [deps],
  );

  /**
   * planForLint の結果を実行し、保存する。進捗・中断（cancel）に対応する。
   * runOne と同じ runningRef を共有する（仕様: 相互排他）。既に何か（1 件 or 一括）が
   * 実行中なら何もせず、空の結果を返す（呼び出し側は batchResult / batchRunning を
   * props 経由で見るため、この戻り値自体を UI に使う必要はない）。
   */
  const runLintPlan = useCallback(
    async (
      planResult: LintPlanResult,
      onProgress?: (info: { index: number; total: number; startedAt: number }) => void,
    ): Promise<BatchRunResult> => {
      if (runningRef.current) return { profiles: new Map(), interrupted: false };
      runningRef.current = BATCH_RUN_MARKER;
      // 一括の照合は長くかかり、トーストに走っている行が無いので、ここで裏作業を保持する
      const releaseBackgroundWork = holdBackgroundWork();
      const controller = new AbortController();
      abortRef.current = controller;
      setBatchRunning(true);
      const startedAt = Date.now();
      setBatchProgress({ index: 0, total: planResult.plan.groups.length, startedAt });
      setBatchResult(null);
      try {
        // 印を読み終えてから（読めなければ例外で止まる。外れた資料は resolveSourceText が渡さない）
        await ensureAiGate();
        // 確認ダイアログを開いている間に印が付いたページは、ここで落とす
        const statements = [...planResult.statementsById.values()];
        const sendable = statements.filter((s) => !isExcludedFromAi(s.docId));
        const plan = sendable.length === statements.length ? planResult.plan : planSourceCheck(sendable);
        const result = await runSourceCheck(plan, {
          statementsById: planResult.statementsById,
          deps: resolveDeps,
          language: getGenerationLanguage(),
          signal: controller.signal,
          logger: deps.logger,
          onProgress: (info) => {
            setBatchProgress({ index: info.index, total: info.total, startedAt });
            onProgress?.({ index: info.index, total: info.total, startedAt });
          },
        });
        await saveSourceCheckResults(result.profiles, saveDeps);
        setBatchResult(result);
        return result;
      } finally {
        runningRef.current = null;
        setBatchRunning(false);
        setBatchProgress(null);
        abortRef.current = null;
        releaseBackgroundWork();
      }
    },
    [resolveDeps, saveDeps],
  );

  /** 点検欄の完了表示を閉じる（次の計画へ戻る）。 */
  const resetBatchResult = useCallback(() => setBatchResult(null), []);

  const cancelLintRun = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return {
    runningDocId,
    batchRunning,
    batchProgress,
    batchResult,
    resetBatchResult,
    runOne,
    recheckUndecided,
    dismiss,
    clear,
    planForLint,
    runLintPlan,
    cancelLintRun,
  };
}

/** 一括の出典照合の対象にするページ（種類が合い、手放しておらず、「参照しない」でないもの） */
export function lintCandidates<F extends { id: string }>(
  files: readonly F[],
  metas: ReadonlyMap<string, { kind: string }>,
  wantedKinds: readonly string[],
  excludeIds: ReadonlySet<string> | undefined,
  isExcluded: (id: string) => boolean,
): F[] {
  return files.filter((f) => {
    if (excludeIds?.has(f.id) || isExcluded(f.id)) return false;
    const meta = metas.get(f.id);
    return !!meta && wantedKinds.includes(meta.kind);
  });
}

/**
 * WikiBanner の実行ボタンの title に出す「判定 N 回」。
 * 出典照合の対象（claim/topic/answer）以外は undefined。純関数で同期的に計算する
 * （既に読み込み済みの doc から作るだけなので非同期の解決は不要）。
 */
export function sourceCheckLlmCallsFor(docId: string, doc: GraphiumDocument | null | undefined): number | undefined {
  if (!doc?.wikiMeta) return undefined;
  // 資料の要約ページ（summary・topicMarkdown あり）もトピックと同じ照合の対象。旧形式の要約は対象外
  const kind = doc.wikiMeta.kind;
  const isSourceSummary = kind === "summary" && typeof doc.wikiMeta.topicMarkdown === "string";
  if (kind !== "claim" && kind !== "topic" && kind !== "answer" && !isSourceSummary) return undefined;
  const statements = buildSourceCheckStatements([{ docId, doc }]);
  if (statements.length === 0) return undefined;
  return planSourceCheck(statements).llmCalls;
}

/**
 * 照合後に本文が変わったか（stale 判定）。claimHash 計算に使う本文テキストは、
 * 実行時に claimHash を計算したのと同じ関数（claim-hash.ts の claimHashBody）を使う
 * （別の抽出関数を使うと常に stale になる、という既知の罠を踏まないため）。
 */
export function useSourceCheckStale(doc: GraphiumDocument | null | undefined): boolean {
  const [stale, setStale] = useState(false);
  const profile = doc?.wikiMeta?.sourceCheck;
  const title = doc?.title ?? "";
  const body = doc ? claimHashBody(doc) : "";

  useEffect(() => {
    let cancelled = false;
    if (!profile) {
      setStale(false);
      return;
    }
    computeClaimHash(title, body).then((hash) => {
      if (!cancelled) setStale(hash !== profile.claimHash);
    });
    return () => {
      cancelled = true;
    };
  }, [profile, title, body]);

  return stale;
}

/**
 * SourceCheckEntry[] の sourceId → 表示名を noteIndex / mediaIndex / wikiMetas から解決する
 * （仕様 2-a: 「sourceTitles: noteIndex / mediaIndex / wikiMetas から現在のタイトルを引く」）。
 * WikiBanner.tsx の resolveExternalLabel と同じ区別（claim: / pdf: / document: / url: /
 * memo: / chat: / 通常ノート）を踏襲する。解決できなければキー自体を省略し、
 * SourceCheckDetailSection 側で sourceId をそのまま表示させる。
 */
export function resolveSourceCheckTitles(
  entries: SourceCheckEntry[],
  deps: {
    noteIndex: GraphiumIndex | null;
    mediaIndex: MediaIndex | null;
    wikiMetas: Map<string, WikiMetaSummary>;
  },
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of entries) {
    const id = entry.sourceId;
    if (ownGet(out, id)) continue;

    const claimId = parseClaimSourceId(id);
    if (claimId !== null) {
      const title = deps.wikiMetas.get(claimId)?.title;
      if (title) ownSet(out, id, title);
      continue;
    }

    const ext = parseExternalSource(id);
    if (ext) {
      if (ext.kind === "chat") {
        ownSet(out, id, "AI Chat");
      } else if (ext.kind === "memo") {
        ownSet(out, id, "Memo");
      } else if (ext.kind === "url") {
        const media = deps.mediaIndex?.media.find((m) => m.type === "url" && m.url === ext.key);
        if (media?.name) ownSet(out, id, media.name);
      } else {
        const media = deps.mediaIndex?.media.find((m) => m.fileId === ext.key);
        if (media?.name) ownSet(out, id, media.name);
      }
      continue;
    }

    const noteEntry = deps.noteIndex?.notes.find((n) => n.noteId === id);
    if (noteEntry?.title) ownSet(out, id, noteEntry.title);
  }
  return out;
}
