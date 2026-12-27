// set_source_date の書き換えの記録と取り消し。
//
// 人のノートを直接書き換えるので、変更前の値を appdata/source-date-run-*.json に残し、
// list_operations に並べて undo_operation で戻せるようにする。ナレッジの手入れの記録（maint-run-*）は
// wiki のページの写しを戻す仕組みで、アプリも知らない種類の操作は捨てるため、キーを分けている。
// tools.ts と source-date.ts の両方から使うので、どちらも import しない（循環させない）。

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { recordRevision } from "../../features/document-provenance/tracker";
import type { MaintenanceActor } from "../../features/knowledge-maintenance/types";
import { stampDocumentVersion } from "../../lib/document-version";
import { isNewerDocumentVersion } from "../../lib/document-version-gate";
import type { GraphiumDocument } from "../../lib/document-types";
import { normalizeSourceDateKind, normalizeStoredSourceDate } from "../../lib/source-date";
import { resetSearchIndex } from "../search";
import { isDocExcluded, isNoteExcluded } from "../trust";
import { isNoteTrashed, notesDir } from "../vault";
import { agentLabelFor, buildActor } from "./actor";
import { writeFileAtomic } from "./atomic-write";
import { createFsMaintenanceStorage } from "./fs-storage";
import { detectRunningApp, type WriteLock } from "./guard";
import { upsertEntry } from "./index-store";
import { describeActorJa } from "./messages";

export const SOURCE_DATE_RUN_PREFIX = "source-date-run-";
export const SOURCE_DATE_OPERATION_ID = "source_date";

/** ノートに書いてある値そのもの（無いものは持たない） */
export type RawSourceDate = { date?: string; kind?: string };

export type SourceDateRecordItem = { noteId: string; before: RawSourceDate; after: RawSourceDate };

export type SourceDateRecord = {
  formatVersion: 1;
  /** キーそのもの */
  id: string;
  startedAt: string;
  actor: MaintenanceActor;
  /** 取り消しの記録なら、取り消した記録の id */
  undoOf?: string;
  items: SourceDateRecordItem[];
};

/** notes/<id>.json だけを読む（wiki/ は見ない）。「参照しない」は存在しないものとして返す */
export function readHumanNote(root: string, id: string): GraphiumDocument | null {
  if (!id || /[\\/]/.test(id) || id.includes("..")) return null;
  const path = join(notesDir(root), `${id}.json`);
  if (!existsSync(path)) return null;
  let doc: GraphiumDocument;
  try {
    // 保存された形のまま読む（このあと日付だけを直して書き戻すので、ほかの欄には触らない）
    doc = JSON.parse(readFileSync(path, "utf8")) as GraphiumDocument;
  } catch {
    return null;
  }
  return isDocExcluded(id, doc, root) ? null : doc;
}

export function rawSourceDate(doc: GraphiumDocument): RawSourceDate {
  return {
    ...(doc.sourceDate !== undefined ? { date: doc.sourceDate } : {}),
    ...(doc.sourceDateKind !== undefined ? { kind: doc.sourceDateKind } : {}),
  };
}

const normalized = (s: RawSourceDate) => {
  const date = normalizeStoredSourceDate(s.date);
  return `${date ?? ""}|${date ? (normalizeSourceDateKind(s.kind) ?? "") : ""}`;
};

export const describeSourceDate = (s: RawSourceDate) =>
  s.date ? `${s.date}${s.kind ? `（${s.kind}）` : ""}` : "なし";

/** 資料の日付と種類だけを書く。更新日時は変えず、編集の記録と索引に残す */
export async function writeSourceDate(
  root: string,
  id: string,
  doc: GraphiumDocument,
  to: RawSourceDate,
  agentLabel: string,
): Promise<void> {
  const next: GraphiumDocument = { ...doc };
  if (to.date !== undefined) next.sourceDate = to.date;
  else delete next.sourceDate;
  if (to.kind !== undefined) next.sourceDateKind = to.kind as GraphiumDocument["sourceDateKind"];
  else delete next.sourceDateKind;
  const acts = doc.documentProvenance?.activities ?? [];
  const last = acts[acts.length - 1];
  const recorded =
    last?.type === "source_date_set"
      ? next
      : await recordRevision(next, doc.pages[0] ?? null, "source_date_set", { agentLabel, force: true });
  // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7）
  await writeFileAtomic(join(notesDir(root), `${id}.json`), JSON.stringify(stampDocumentVersion(recorded), null, 2));
  await upsertEntry(root, id, recorded);
}

/** 書き換える前に呼ぶ。書けなければ例外（呼び出し側は何も書き換えない） */
export async function createSourceDateRecord(
  root: string,
  input: { client?: string; model?: string; items: SourceDateRecordItem[]; undoOf?: string },
): Promise<SourceDateRecord> {
  const startedAt = new Date().toISOString();
  const record: SourceDateRecord = {
    formatVersion: 1,
    id: `${SOURCE_DATE_RUN_PREFIX}${startedAt.replace(/[^0-9]/g, "")}-${randomUUID()}`,
    startedAt,
    actor: buildActor(input.client, input.model),
    ...(input.undoOf ? { undoOf: input.undoOf } : {}),
    items: input.items,
  };
  await createFsMaintenanceStorage(root).writeAppData(record.id, record);
  return record;
}

async function readRecord(root: string, key: string): Promise<SourceDateRecord | null> {
  const r = (await createFsMaintenanceStorage(root).readAppData(key)) as SourceDateRecord | null;
  return r && r.formatVersion === 1 && r.id === key && Array.isArray(r.items) ? r : null;
}

/**
 * 記録を新しい順にすべて読む（形の違うものは飛ばす）。
 * 件数で打ち切らない。書き換えを重ねるだけで、古い変更前の値に届かなくなるのを防ぐ。
 */
export async function loadSourceDateRecords(root: string): Promise<SourceDateRecord[]> {
  const keys = (await createFsMaintenanceStorage(root).listAppDataKeys(SOURCE_DATE_RUN_PREFIX)).sort().reverse();
  const out: SourceDateRecord[] = [];
  for (const key of keys) {
    const r = await readRecord(root, key);
    if (r) out.push(r);
  }
  return out;
}

/** その記録が取り消されているか（取り消しの取り消しは数えない） */
function isUndone(records: SourceDateRecord[], id: string, seen = new Set<string>()): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  return records.some((r) => r.undoOf === id && !isUndone(records, r.id, seen));
}

/** list_operations に並べる行。「参照しない」のノートは数えず、すべてそうなら行ごと出さない */
export async function sourceDateOperationRows(
  root: string,
  pageId: string | undefined,
): Promise<{ at: number; line: (formatTime: (iso: string) => string) => string }[]> {
  const records = await loadSourceDateRecords(root);
  const rows: { at: number; line: (formatTime: (iso: string) => string) => string }[] = [];
  for (const r of records) {
    const items = r.items.filter((i) => !isNoteExcluded(i.noteId, root));
    if (items.length === 0 || (pageId && !items.some((i) => i.noteId === pageId))) continue;
    const state = isUndone(records, r.id) ? "取り消し済み" : "適用中";
    const what = r.undoOf ? "資料の日付の変更の取り消し" : "資料の日付の変更";
    rows.push({
      at: Date.parse(r.startedAt) || 0,
      line: (formatTime) =>
        `[${r.id} / ${SOURCE_DATE_OPERATION_ID}] ${formatTime(r.startedAt)} ${describeActorJa(r.actor)} ` +
        `${what} ${items.length} 件 — ${state}`,
    });
  }
  return rows;
}

const NOT_FOUND = "NOT_FOUND: 操作が見つかりません。list_operations の [runId / operationId] を渡してください。";

/** undo_operation の資料の日付の分。書き込みの前置き（withWriteGuard）の中で呼ぶ */
export async function undoSourceDate(
  root: string,
  lock: WriteLock,
  input: { runId: string; operationId: string; confirm?: boolean; model?: string },
  client: string | undefined,
): Promise<string> {
  if (input.operationId !== SOURCE_DATE_OPERATION_ID) return NOT_FOUND;
  // runId の記録を直接読む（キーの形はストレージ側が検証し、外れれば例外）
  const record = await readRecord(root, input.runId);
  if (!record) return NOT_FOUND;

  const plans: { id: string; doc: GraphiumDocument; before: RawSourceDate; after: RawSourceDate; label: string }[] = [];
  const skipped: string[] = [];
  const changedSince: string[] = [];
  let visible = 0;
  let unchanged = 0;
  for (const item of record.items) {
    if (isNoteExcluded(item.noteId, root)) continue;
    const doc = readHumanNote(root, item.noteId);
    // ゴミ箱のノートは日付は戻すが、題は出さない
    const label = doc && !isNoteTrashed(item.noteId, root) ? `「${doc.title}」(${item.noteId})` : item.noteId;
    visible++;
    if (!doc) {
      skipped.push(`${label}: ノートが見つからないため戻せません`);
      continue;
    }
    if (isNewerDocumentVersion(doc) || !Array.isArray(doc.pages) || !doc.pages[0]) {
      skipped.push(`${label}: 新しい版で保存されたか形が読めないため戻せません`);
      continue;
    }
    const current = rawSourceDate(doc);
    if (normalized(current) === normalized(item.before)) {
      unchanged++;
      continue;
    }
    if (normalized(current) !== normalized(item.after)) {
      changedSince.push(`${label}: 今は ${describeSourceDate(current)}（戻す先: ${describeSourceDate(item.before)}）`);
    }
    plans.push({ id: item.noteId, doc, before: current, after: item.before, label });
  }
  if (visible === 0) return NOT_FOUND;
  if (changedSince.length > 0 && input.confirm !== true) {
    return [
      "次のノートは、この操作のあとに資料の日付が変わっています。取り消すとその変更も戻ります。",
      ...changedSince.map((s) => `  - ${s}`),
      "",
      "取り消すには confirm: true で呼び直してください。",
    ].join("\n");
  }
  if (plans.length === 0) {
    return ["戻すノートはありませんでした。", ...skipped.map((s) => `  - ${s}`)].join("\n");
  }

  const undo = await createSourceDateRecord(root, {
    client,
    model: input.model,
    undoOf: record.id,
    items: plans.map((p) => ({ noteId: p.id, before: p.before, after: p.after })),
  });
  const done: typeof plans = [];
  let stopped: string | undefined;
  for (const p of plans) {
    if ((await detectRunningApp(root)).running) {
      stopped = "Graphium が起動したため途中で止めました。Graphium を終了して、同じ操作をもう一度取り消してください。";
      break;
    }
    await writeSourceDate(root, p.id, p.doc, p.after, agentLabelFor(client));
    await lock.refresh();
    done.push(p);
  }
  resetSearchIndex();
  return [
    stopped ?? "操作を取り消しました。",
    `  資料の日付を戻したノート: ${done.length} 件`,
    ...done.map((p) => `  - ${p.label}: ${describeSourceDate(p.before)} → ${describeSourceDate(p.after)}`),
    ...(unchanged > 0 ? [`  すでに元の値だった: ${unchanged} 件`] : []),
    ...skipped.map((s) => `  - ${s}`),
    `  取り消しの runId: ${undo.id}`,
    `  取り消しの operationId: ${SOURCE_DATE_OPERATION_ID}`,
  ].join("\n");
}
