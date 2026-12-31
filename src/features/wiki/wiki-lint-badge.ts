// 点検（Lint）結果の「見てほしいことがある」印
//
// 背景: 点検は取り込み後・起動時（前回から 24h 経過時）に自動実行されるが、
// contradiction / gap を最大 3 件トーストに出すだけで、orphan / stale / redundant は
// 点検画面（WikiLintView）を自分で開かないと分からない。ユーザーは自発的に開かないので
// 手当ての要る項目が黙って溜まる。ここでは「最後の点検が何か見つけていて、まだ
// 点検画面を開いていない」ときだけ立つ印の判定と、リロードをまたぐ永続化を持つ。
//
// 永続化の置き場: settings/store.ts（localStorage）に寄せる。wikiLog は IndexedDB で
// 非同期取得が必須になり、サイドバー描画のたびに待たせるのは重い。この印に必要なのは
// 「件数 / 最重要 severity / 時刻」という薄い要約だけで、レポート本体（issues 全文）は
// 保存しない。settings/store.ts の LLM_MODELS_KEY と同じ「専用キー + get/set 関数」の
// 形を踏襲し、新しい保存の仕組みは作らない。
//
// 数えるのは「まだ見ていない項目」だけ。点検は取り込みのたび・1 日 1 回走り、手当てが任意の
// 項目を毎回同じように見つけるので、件数をそのまま出すと、開いて見たあとも同じ数が戻ってくる。
// 画面を開いて見た項目・おまかせや手動の点検の結果として見せた項目の印（issue key）を覚え、
// 次からは数えない。穴（gap）は直すものではなく「次に調べること」なので、はじめから数えない。

import type { LintIssue, LintReport } from "../../server/services/wiki-linter";

const BADGE_STORAGE_KEY = "graphium-wiki-lint-badge";

/** 覚えておく「見た項目」の上限。超えたら古いものから忘れる（忘れた項目はもう一度だけ数に出る） */
const SEEN_KEYS_LIMIT = 2000;

/** 最後に点検が見つけた「手当ての要る」件数の要約（レポート本体は持たない） */
export type LintBadgeSummary = {
  /** 点検の実行時刻（LintReport.analyzedAt） */
  lastLintAt: string;
  /** まだ見ていない issues の件数（自動アーカイブ済みと穴は含まない） */
  needsAttentionCount: number;
  /** 数えた issues に severity: "error" が 1 件以上含まれるか */
  hasError: boolean;
  /** 数えた issues の印。画面を開いたら「見た項目」へ移す（以前の版の保存データには無い） */
  issueKeys?: string[];
};

/** localStorage に保存する内部形（要約 + 最後に点検画面を開いた時刻） */
type LintBadgeState = {
  summary: LintBadgeSummary | null;
  /** 点検画面（WikiLintView）を最後に開いた時刻（ISO） */
  lastOpenedAt: string | null;
  /** すでに見た項目の印（古い順） */
  seenKeys: string[];
};

const EMPTY_STATE: LintBadgeState = { summary: null, lastOpenedAt: null, seenKeys: [] };

const stringsOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/**
 * 同じ項目かどうかを見分ける印。種類と対象ページの組で決める
 * （題や説明は AI の点検のたびに言い回しが変わるので使わない）
 */
export function lintIssueKey(issue: LintIssue): string {
  const ids = [...new Set(issue.affectedWikiIds)].sort();
  return `${issue.type}:${ids.length > 0 ? ids.join("|") : issue.title}`;
}

/** 点検結果から、まだ見ていない項目だけを数えた要約を作る（純関数） */
export function summarizeUnseenIssues(report: LintReport, seenKeys: readonly string[]): LintBadgeSummary {
  const seen = new Set(seenKeys);
  const unseen = report.issues.filter((i) => i.type !== "gap" && !seen.has(lintIssueKey(i)));
  return {
    lastLintAt: report.analyzedAt,
    needsAttentionCount: unseen.length,
    hasError: unseen.some((i) => i.severity === "error"),
    issueKeys: [...new Set(unseen.map(lintIssueKey))],
  };
}

/** 見た項目に足す。もう一度見たものは新しい側へ移し、上限を超えたら古いものから落とす */
function addSeenKeys(prev: readonly string[], added: readonly string[]): string[] {
  const addedSet = new Set(added);
  return [...prev.filter((k) => !addedSet.has(k)), ...addedSet].slice(-SEEN_KEYS_LIMIT);
}

function loadState(): LintBadgeState {
  try {
    const raw = localStorage.getItem(BADGE_STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<LintBadgeState>;
    const summary =
      parsed.summary &&
      typeof parsed.summary.lastLintAt === "string" &&
      typeof parsed.summary.needsAttentionCount === "number"
        ? {
            lastLintAt: parsed.summary.lastLintAt,
            needsAttentionCount: parsed.summary.needsAttentionCount,
            hasError: parsed.summary.hasError === true,
            issueKeys: stringsOf(parsed.summary.issueKeys),
          }
        : null;
    return {
      summary,
      lastOpenedAt: typeof parsed.lastOpenedAt === "string" ? parsed.lastOpenedAt : null,
      seenKeys: stringsOf(parsed.seenKeys),
    };
  } catch {
    return EMPTY_STATE;
  }
}

function saveState(state: LintBadgeState): void {
  localStorage.setItem(BADGE_STORAGE_KEY, JSON.stringify(state));
}

/** 自動の点検のあとに呼ぶ。まだ見ていない項目だけを要約に残す（新しく見つかれば印が立つ） */
export function recordAutoLintReport(report: LintReport): LintBadgeState {
  const prev = loadState();
  const next = { ...prev, summary: summarizeUnseenIssues(report, prev.seenKeys) };
  saveState(next);
  return next;
}

/** 点検画面（WikiLintView）を開いたときに呼ぶ。印を消し、数えていた項目を「見た」に移す */
export function markLintOpened(openedAt: string = new Date().toISOString()): LintBadgeState {
  const prev = loadState();
  const next = {
    ...prev,
    lastOpenedAt: openedAt,
    seenKeys: addSeenKeys(prev.seenKeys, prev.summary?.issueKeys ?? []),
  };
  saveState(next);
  return next;
}

/**
 * 利用者が自分で押した点検・おまかせの結果を見せたときに呼ぶ。
 * 結果は画面に出ているので印は立てず、その項目を「見た」に加える
 */
export function markLintIssuesSeen(issues: readonly LintIssue[], seenAt: string = new Date().toISOString()): LintBadgeState {
  const opened = markLintOpened(seenAt);
  const next = { ...opened, summary: null, seenKeys: addSeenKeys(opened.seenKeys, issues.map(lintIssueKey)) };
  saveState(next);
  return next;
}

/** 現在保存されている状態を取得する（バッジ表示用） */
export function getLintBadgeState(): LintBadgeState {
  return loadState();
}

/**
 * 印を出すべきかどうかを判定する純関数。
 * - summary が無い、または件数が 0 なら出さない（段階的開示）
 * - 点検画面を一度も開いていなければ出す
 * - 最後の点検時刻が最後に開いた時刻より新しければ出す（開いた後に新しく見つかった分だけ）
 */
export function shouldShowLintBadge(
  summary: LintBadgeSummary | null,
  lastOpenedAt: string | null,
): boolean {
  if (!summary) return false;
  if (summary.needsAttentionCount <= 0) return false;
  if (!lastOpenedAt) return true;
  const lintTime = new Date(summary.lastLintAt).getTime();
  const openedTime = new Date(lastOpenedAt).getTime();
  if (Number.isNaN(lintTime) || Number.isNaN(openedTime)) return true;
  return lintTime > openedTime;
}
