// 控え（checkpoint）をいつ取り、どれを残すかの判断。保存先に触れない純粋関数だけを置く。

import type { GraphiumDocument } from "../../lib/document-types";
import { blockToPlainText } from "../prov-generator/plain-text";

/** 閾値はここだけに置く */
export const CHECKPOINT_RULES = {
  /** 前に書いてからこれだけ空いたら取る */
  idleMs: 10 * 60 * 1000,
  /** 書き続けているとき、最後の控えからこれだけ経ったら取る */
  continuousMs: 30 * 60 * 1000,
  /** 大きく消えた: ブロックか文字がこの割合以上減り、かつ下の数以上 */
  removalRatio: 0.3,
  removalMinBlocks: 3,
  removalMinChars: 200,
  /** 割合によらず、これだけ減れば大きく消えたと見る */
  removalBlocks: 20,
  removalChars: 1000,
  /** takenAt からこの日数を過ぎたら消す */
  retentionDays: 30,
  /** 全部残す日（今日と昨日）の、1 日ごとの上限（ノートごと） */
  maxPerDay: 50,
} as const;

export type CheckpointReason = "before_removal";

export type CheckpointMeta = {
  id: string;
  noteId: string;
  /** その内容が最後に保存された時刻 */
  contentAt: string;
  takenAt: string;
  contentHash: string;
  reason?: CheckpointReason;
};

/** このアプリを起動してからの、ノートごとの時刻 */
export type CheckpointClock = { lastWriteAt: number; lastTakenAt: number };

type AnyRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is AnyRecord => !!v && typeof v === "object" && !Array.isArray(v);

/** インライン内容の文字数（リンクの中・表のセルも数える） */
function inlineLength(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (Array.isArray(content)) return content.reduce<number>((n, item) => n + inlineLength(item), 0);
  if (!isRecord(content)) return 0;
  if (typeof content.text === "string") return content.text.length;
  if (Array.isArray(content.rows)) {
    return content.rows.reduce<number>(
      (n, row) => n + (isRecord(row) && Array.isArray(row.cells) ? inlineLength(row.cells) : 0),
      0,
    );
  }
  return inlineLength(content.content);
}

/** 本文を props に持つブロック（content が無い） */
const PROP_BODY_TYPES = new Set(["math", "htmlPreview", "python", "diagram", "calc"]);

function bodyStats(doc: GraphiumDocument) {
  const ids = new Set<string>();
  let chars = 0;
  let empty = true;
  const walk = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const block of blocks) {
      if (!isRecord(block)) continue;
      if (typeof block.id === "string") ids.add(block.id);
      const length = PROP_BODY_TYPES.has(String(block.type)) ? blockToPlainText(block).length : inlineLength(block.content);
      chars += length;
      // 空の段落 1 つだけ、は「何も無い」。画像などは文字が無くても中身がある
      if (length > 0 || (block.type !== undefined && block.type !== "paragraph")) empty = false;
      walk(block.children);
    }
  };
  for (const page of doc.pages ?? []) walk(page?.blocks);
  return { ids, chars, empty };
}

export function hasEmptyBody(doc: GraphiumDocument): boolean {
  return bodyStats(doc).empty;
}

/** prev から next で本文が大きく消えるか */
export function isLargeRemoval(prev: GraphiumDocument, next: GraphiumDocument): boolean {
  const before = bodyStats(prev);
  const after = bodyStats(next);
  // 中身があったのに空になるのは、長さによらず大きい
  if (after.empty && !before.empty) return true;
  let removed = 0;
  for (const id of before.ids) if (!after.ids.has(id)) removed++;
  const { removalRatio, removalMinBlocks, removalMinChars, removalBlocks, removalChars } = CHECKPOINT_RULES;
  const lost = before.chars - after.chars;
  if (removed >= removalBlocks || lost >= removalChars) return true;
  if (removed >= removalMinBlocks && removed >= before.ids.size * removalRatio) return true;
  return lost >= removalMinChars && lost >= before.chars * removalRatio;
}

/** 中身（題と pages）。更新日時・来歴・会話は比べない。欄の並びの違いは無視する */
export function checkpointContentKey(doc: GraphiumDocument): string {
  return JSON.stringify([doc.title ?? "", doc.pages], (_key, value) =>
    isRecord(value)
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]))
      : value,
  );
}

export type CheckpointDecision = {
  take: boolean;
  reason?: CheckpointReason;
  clock: CheckpointClock;
};

/**
 * prev（いま保存先にある内容）を next で書く前に、控えを取るか決める。
 * null は「本文も題も変わらない書き込み」（フォルダだけの変更など）で、時刻も進めない
 */
export function decideCheckpoint(
  prev: GraphiumDocument,
  next: GraphiumDocument,
  now: number,
  clock: CheckpointClock | undefined,
): CheckpointDecision | null {
  // フォルダだけの保存は更新日時を進めない（keepModifiedAtForFolderChange）。
  // 日時を進めずに本文を書く経路があっても落とさないよう、中身も比べる
  if (prev.modifiedAt && prev.modifiedAt === next.modifiedAt && checkpointContentKey(prev) === checkpointContentKey(next)) {
    return null;
  }
  const removal = isLargeRemoval(prev, next);
  const due =
    removal ||
    !clock ||
    now < clock.lastWriteAt || // 端末の時計が戻ったら区切りと見る
    now - clock.lastWriteAt >= CHECKPOINT_RULES.idleMs ||
    now - clock.lastTakenAt >= CHECKPOINT_RULES.continuousMs;
  if (!due) return { take: false, clock: { lastWriteAt: now, lastTakenAt: clock.lastTakenAt } };
  if (checkpointContentKey(prev) === checkpointContentKey(next)) return null;
  return {
    take: !hasEmptyBody(prev),
    ...(removal ? { reason: "before_removal" as const } : {}),
    clock: { lastWriteAt: now, lastTakenAt: now },
  };
}

/** 端末の時刻での日付 */
function localDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

const time = (iso: string) => new Date(iso).getTime() || 0;

/**
 * 消してよい控えの id。
 * 今日と昨日に取った分は全部（日ごとに上限あり。翌日に気づいても戻せるように）、
 * それより前は内容の日ごとに最新の 1 件と「消す前」を残す。
 * 期限は取った時刻で数える（古いノートを今日消した控えが、すぐ消えないように）
 */
export function checkpointsToDrop(metas: CheckpointMeta[], now: number): Set<string> {
  const drop = new Set<string>();
  const dayBefore = new Date(now);
  dayBefore.setDate(dayBefore.getDate() - 1);
  const recent = new Map<string, CheckpointMeta[]>(
    [new Date(now), dayBefore].map((d) => [localDay(d.toISOString()), []]),
  );
  const limit = CHECKPOINT_RULES.retentionDays * 24 * 60 * 60 * 1000;
  const latestOfDay = new Map<string, CheckpointMeta>();
  const older: CheckpointMeta[] = [];
  for (const meta of metas) {
    const sameDay = recent.get(localDay(meta.takenAt));
    if (now - time(meta.takenAt) > limit && time(meta.takenAt) > 0) {
      drop.add(meta.id);
    } else if (sameDay) {
      sameDay.push(meta);
    } else {
      older.push(meta);
      const day = localDay(meta.contentAt);
      const best = latestOfDay.get(day);
      if (!best || time(meta.contentAt) >= time(best.contentAt)) latestOfDay.set(day, meta);
    }
  }
  for (const meta of older) {
    if (meta.reason !== "before_removal" && latestOfDay.get(localDay(meta.contentAt)) !== meta) drop.add(meta.id);
  }
  // 上限を超えた分は、「消す前」でない古いものから外す
  for (const list of recent.values()) {
    const overflow = list.length - CHECKPOINT_RULES.maxPerDay;
    if (overflow <= 0) continue;
    const order = [...list].sort(
      (a, b) =>
        Number(a.reason === "before_removal") - Number(b.reason === "before_removal") ||
        time(a.takenAt) - time(b.takenAt),
    );
    for (const meta of order.slice(0, overflow)) drop.add(meta.id);
  }
  return drop;
}
