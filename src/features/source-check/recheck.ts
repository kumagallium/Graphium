// おまかせで整える（出典照合の側）— 判定できなかった出典だけを照合し直して、手当てを決める（純関数）。
//
// 「見当たらない」と「判定できなかった」（unclear / source-missing）が同じ文に混ざっていると、
// その文は消せない（判定できなかった出典に書いてあるかもしれない）。以前はここで資料からの
// 丸ごとの作り直しに落ちていた。2026-12-29 の実測では、怪しい文が 1〜4 個のトピック 10 件に
// 約 112 分かかり、8 件は作り直しても要確認のままで、本文が大きく縮んだページもあった。
// いまは、混ざっている文 × 判定できなかった出典だけをもう一度照合し、それでも決まらなければ
// 本文に触らず要確認に残す。

import type { SourceCheckEntry, SourceCheckProfile } from "../../lib/document-types";
import type { ReconcileDisagreement, ReconcileUnbacked } from "../wiki/reconcile-types";
import { aggregateDocumentVerdict, aggregateVerdict } from "./aggregate";
import { buildDisagreements, buildUnbacked, groupByStatement, statementKeyOf } from "./disagreements";

const isUndecided = (e: SourceCheckEntry) => e.verdict === "unclear" || e.verdict === "source-missing";

/** どの出典も裏づけず、「見当たらない」と「判定できなかった」だけが混ざっている文か */
function isMixed(entries: SourceCheckEntry[]): boolean {
  return entries.some((e) => e.verdict === "not-in-source")
    && entries.some(isUndecided)
    && !entries.some((e) => e.verdict === "supported" || e.verdict === "contradicted");
}

/** 照合し直す組: 文（statementBlockId ?? statement）→ 判定できなかった出典 id */
export function undecidedSources(profile: SourceCheckProfile): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [key, entries] of groupByStatement(profile)) {
    if (!isMixed(entries)) continue;
    result.set(key, new Set(entries.filter(isUndecided).map((e) => e.sourceId)));
  }
  return result;
}

/** 照合し直した組だけを前の判定に差し替え、ページの判定をまとめ直す。ほかの組は変えない */
export function mergeRecheck(saved: SourceCheckProfile, rechecked: SourceCheckProfile): SourceCheckProfile {
  const pairOf = (e: SourceCheckEntry) => JSON.stringify([statementKeyOf(e), e.sourceId]);
  const fresh = new Map(rechecked.entries.map((e) => [pairOf(e), e]));
  const entries = saved.entries.map((e) => fresh.get(pairOf(e)) ?? e);
  const verdict = aggregateDocumentVerdict([...groupByStatement({ ...saved, entries }).values()].map(aggregateVerdict));
  // 出典がどれも読めず AI を呼ばなかったとき（"local"）は、残した判定のモデル名を消さない
  const checkedBy = rechecked.checkedBy === "local" ? saved.checkedBy : rechecked.checkedBy;
  return { ...saved, entries, verdict, checkedAt: rechecked.checkedAt, checkedBy };
}

export type RevisionDecision =
  /** 1 回の呼び出しで、裏づけの無い文を直す・食い違いを併記する */
  | { kind: "revise" | "reconcile"; unbacked: ReconcileUnbacked[]; disagreements: ReconcileDisagreement[] }
  /** 資料から作り直す。どの文かの記録が無い旧形式の判定だけ */
  | { kind: "rewrite" }
  /** 手当ての要る文がもう無い */
  | { kind: "settled" }
  /** 決められないので、本文に触らず要確認に残す */
  | { kind: "leave" };

/** トピック・問答の手当てを、判定の中身から決める */
export function decideRevision(
  profile: SourceCheckProfile,
  titleOf: (sourceId: string) => string | undefined,
  isExcluded: (sourceId: string) => boolean,
): RevisionDecision {
  const unbacked = buildUnbacked(profile, titleOf, isExcluded);
  const disagreements = buildDisagreements(profile, titleOf, isExcluded);
  if (unbacked.length > 0) {
    return unbacked.every((u) => u.statement) ? { kind: "revise", unbacked, disagreements } : { kind: "rewrite" };
  }
  const groups = [...groupByStatement(profile).values()];
  if (groups.some((entries) => isMixed(entries) && !entries.some((e) => e.statement))) return { kind: "rewrite" };
  if (disagreements.length > 0) return { kind: "reconcile", unbacked, disagreements };
  // 手当ての要る文が残っているのに材料が無い（混ざったまま・「参照しない」の出典だけ）なら残す
  const needsFix = groups.some((entries) => {
    const supported = entries.some((e) => e.verdict === "supported");
    return entries.some((e) => e.verdict === "contradicted" || (!supported && e.verdict === "not-in-source"));
  });
  return { kind: needsFix ? "leave" : "settled" };
}
