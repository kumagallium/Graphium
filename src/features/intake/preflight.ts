// 取り込み前の確認（量の集計・絞り込み・残り時間）の純関数
//
// 取り込みはコピーなので、何百 GB も選ぶと保存先の空きが足りなくなり何日もかかる。
// 始める前に量を見せ、種類ごとに外せるようにするための計算をここに集める。
// 種類の判定は classify.ts の intakeKindOf（取り込みの仕分けと同じ規則）を使う。

import { intakeKindOf, type IntakeKind } from "./classify";
import type { IntakeFile } from "./types";

export type { IntakeKind } from "./classify";

/** 確認の画面で並べる種類の順（件数 0 は画面に出さない） */
export const INTAKE_KINDS: readonly IntakeKind[] = ["note", "document", "image", "video", "audio", "data"];

/** この件数以上なら始める前に確認する */
export const PREFLIGHT_MIN_FILES = 500;
/** 分かっている合計がこの大きさ以上なら始める前に確認する（1 GiB） */
export const PREFLIGHT_MIN_BYTES = 1024 ** 3;

export type KindSummary = {
  count: number;
  /** size が分かるファイルの合計。分からないファイルは足さない */
  bytes: number;
  /** 1 件でも size が分からなければ false（bytes は「以上」の値） */
  bytesKnown: boolean;
  /** size が分からないファイルの件数（裏で調べた分を足し込むために持つ） */
  unknown: number;
};

export type IntakeSummary = {
  kinds: Record<IntakeKind, KindSummary>;
  total: KindSummary;
};

function emptyKind(): KindSummary {
  return { count: 0, bytes: 0, bytesKnown: true, unknown: 0 };
}

function addTo(target: KindSummary, size: number | undefined) {
  target.count += 1;
  if (size === undefined) {
    target.bytesKnown = false;
    target.unknown += 1;
  } else target.bytes += size;
}

/** 取り込み対象を種類ごとに数える（対象外は数えない） */
export function summarizeIntake(files: readonly IntakeFile[]): IntakeSummary {
  const kinds = Object.fromEntries(INTAKE_KINDS.map((k) => [k, emptyKind()])) as Record<IntakeKind, KindSummary>;
  const total = emptyKind();
  for (const f of files) {
    const kind = intakeKindOf(f);
    if (kind === null) continue;
    addTo(kinds[kind], f.size);
    addTo(total, f.size);
  }
  return { kinds, total };
}

/**
 * 裏で大きさが分かったファイルを足し込んだ、新しい集計を返す。
 * 渡すのは「これまで size が無かったが、いま分かった」ファイルだけ。全件を数え直さないのは、
 * 数十万件の選択で、かたまりが届くたびに全体を分類し直すと画面が止まるため
 */
export function addKnownSizes(summary: IntakeSummary, sized: readonly IntakeFile[]): IntakeSummary {
  const kinds = Object.fromEntries(INTAKE_KINDS.map((k) => [k, { ...summary.kinds[k] }])) as Record<
    IntakeKind,
    KindSummary
  >;
  const total = { ...summary.total };
  const settle = (target: KindSummary, size: number) => {
    target.bytes += size;
    target.unknown = Math.max(0, target.unknown - 1);
    target.bytesKnown = target.unknown === 0;
  };
  for (const f of sized) {
    const kind = intakeKindOf(f);
    if (kind === null || f.size === undefined) continue;
    settle(kinds[kind], f.size);
    settle(total, f.size);
  }
  return { kinds, total };
}

/** 選んだ種類だけの合計 */
export function sumKinds(summary: IntakeSummary, selected: ReadonlySet<IntakeKind>): KindSummary {
  const sum = emptyKind();
  for (const k of INTAKE_KINDS) {
    if (!selected.has(k)) continue;
    const s = summary.kinds[k];
    sum.count += s.count;
    sum.bytes += s.bytes;
    sum.unknown += s.unknown;
    if (!s.bytesKnown) sum.bytesKnown = false;
  }
  return sum;
}

/** 始める前に確認が要る量か（件数が多い、または分かっている合計が大きい） */
export function needsPreflight(summary: IntakeSummary): boolean {
  return summary.total.count >= PREFLIGHT_MIN_FILES || summary.total.bytes >= PREFLIGHT_MIN_BYTES;
}

/** 選んだ種類だけ残す。対象外のファイルは残す（あとで「対象外 N 件」に数えるため） */
export function filterByKinds(files: readonly IntakeFile[], kinds: ReadonlySet<IntakeKind>): IntakeFile[] {
  return files.filter((f) => {
    const kind = intakeKindOf(f);
    return kind === null || kinds.has(kind);
  });
}

/** 残り時間を出し始める経過時間 */
export const REMAINING_MIN_ELAPSED_MS = 10_000;
/** 残り時間を出し始める進み（全体に対する割合） */
export const REMAINING_MIN_PROGRESS = 0.02;

/**
 * 残り時間（ミリ秒）。バイト数が分かり進んでいればバイトの進みで、そうでなければ件数の進みで出す。
 * 経過が短い・進みが小さいうちは当てにならないので null。
 */
export function estimateRemainingMs(input: {
  elapsedMs: number;
  doneCount: number;
  totalCount: number;
  doneBytes?: number;
  totalBytes?: number;
}): number | null {
  const { elapsedMs, doneCount, totalCount, doneBytes, totalBytes } = input;
  if (elapsedMs < REMAINING_MIN_ELAPSED_MS) return null;
  let ratio: number;
  if (totalBytes !== undefined && totalBytes > 0 && doneBytes !== undefined && doneBytes > 0) {
    ratio = doneBytes / totalBytes;
  } else if (totalCount > 0) {
    ratio = doneCount / totalCount;
  } else {
    return null;
  }
  if (!(ratio >= REMAINING_MIN_PROGRESS)) return null;
  if (ratio >= 1) return 0;
  return (elapsedMs * (1 - ratio)) / ratio;
}

type Translate = (key: string, params?: Record<string, string>) => string;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 残り時間の文言。1 分未満は「1 分未満」、1 時間未満は分、それ以上は時間（10 分刻み）、24 時間以上は日 */
export function formatRemaining(ms: number, t: Translate): string {
  if (ms < MINUTE_MS) return t("intake.remaining.soon");
  if (ms < HOUR_MS) return t("intake.remaining.minutes", { count: String(Math.max(1, Math.round(ms / MINUTE_MS))) });
  if (ms >= DAY_MS) return t("intake.remaining.days", { count: String(Math.round(ms / DAY_MS)) });
  // 10 分刻み（切り上げ）。60 分に繰り上がったら時間を 1 つ進める
  const totalTenMinutes = Math.ceil(ms / (10 * MINUTE_MS));
  const hours = Math.floor(totalTenMinutes / 6);
  const minutes = (totalTenMinutes % 6) * 10;
  if (hours >= 24) return t("intake.remaining.days", { count: "1" });
  return minutes === 0
    ? t("intake.remaining.hours", { hours: String(hours) })
    : t("intake.remaining.hoursMinutes", { hours: String(hours), minutes: String(minutes) });
}
