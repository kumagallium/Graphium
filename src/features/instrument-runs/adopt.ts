// 受け取り待ちの実行を、シリーズのノートへ取り込む（順番と分岐だけ。書き込みは依存注入）。
//
// 1 回の「取り込む」は 1 つのシリーズ（同じ装置・同じ名前）の中だけ。まとめて取り込むのを
// 装置やシリーズをまたいで広げると、承認が形骸化する（設計メモ §7）。
//
// 来歴: 書き手は装置（instrument_run_adopt）。人が押したことは種類そのものが表す（案 C）。
// どのノートがどのシリーズかは appdata の台帳（instrument-series）に置く。
// 取り込んだ実行の id も台帳に覚え、同じ実行が送り直されても二重に入れない。

import type { GraphiumDocument } from "../../lib/document-types";
import { runRev } from "./types";
import {
  appendRunsToSeriesNote,
  buildSeriesNote,
  resultFileName,
  safeCsv,
  type SeriesLabels,
  type ResultAsset,
  type RunGroup,
} from "./series-note";
import { ownGet, ownSet } from "../../lib/own-table";

export const SERIES_REGISTRY_KEY = "instrument-series";
/** 台帳に覚えておく取り込み済みの実行 id の数（シリーズごと） */
export const ADOPTED_IDS_KEEP = 5000;

export type SeriesEntry = { noteId: string; tableBlockId: string; adoptedRunIds: string[] };
export type SeriesRegistry = { version: 1; series: Record<string, SeriesEntry> };

export function emptyRegistry(): SeriesRegistry {
  return { version: 1, series: {} };
}

/** 読んだ JSON を台帳の形にする（壊れた欄は捨てる） */
export function parseRegistry(raw: unknown): SeriesRegistry {
  const out = emptyRegistry();
  if (!raw || typeof raw !== "object") return out;
  const series = (raw as { series?: unknown }).series;
  if (!series || typeof series !== "object") return out;
  for (const [key, v] of Object.entries(series as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const e = v as Record<string, unknown>;
    if (typeof e.noteId !== "string" || typeof e.tableBlockId !== "string") continue;
    const ids = Array.isArray(e.adoptedRunIds) ? e.adoptedRunIds.filter((x): x is string => typeof x === "string") : [];
    ownSet(out.series, key, { noteId: e.noteId, tableBlockId: e.tableBlockId, adoptedRunIds: ids });
  }
  return out;
}

export type AdoptDeps = {
  readRegistry: () => Promise<SeriesRegistry>;
  writeRegistry: (registry: SeriesRegistry) => Promise<void>;
  /** ノートが今も使えるか（削除・ゴミ箱なら false） */
  noteExists: (noteId: string) => boolean;
  /** そのノートがいまエディタで開かれているか（開いているノートは外から書かない） */
  isNoteOpen: (noteId: string) => boolean;
  /** 結果の表（CSV）を素材として登録する */
  uploadResult: (fileName: string, text: string) => Promise<ResultAsset>;
  /** 新しいノートを作る。来歴は instrument_run_adopt（書き手は装置）で記録する */
  createNote: (doc: GraphiumDocument, provenance: AdoptProvenance) => Promise<string>;
  loadNote: (noteId: string) => Promise<GraphiumDocument>;
  /** 閉じているノートに足して保存する。来歴は instrument_run_adopt */
  saveNote: (noteId: string, doc: GraphiumDocument, prevPage: GraphiumDocument["pages"][number] | null, provenance: AdoptProvenance) => Promise<void>;
  /** 受け取り待ちから消す。rev を渡すと、読んだあとに置き換わっていた実行は消さずに残す */
  removeRun: (runId: string, rev?: string) => Promise<void>;
  labels: SeriesLabels;
};

/** 来歴に渡すもの（書き手の装置名と、取り込んだ実行） */
export type AdoptProvenance = { agentLabel: string; sources: string[] };

export type AdoptResult =
  | { status: "adopted"; noteId: string; createdNote: boolean; count: number }
  /** まとめ先のノートが開いている。閉じてから取り込む */
  | { status: "noteOpen"; noteId: string }
  /** 全部取り込み済みだった（送り直し）。受け取り待ちから消しただけ */
  | { status: "alreadyAdopted"; count: number };

export async function adoptRunGroup(group: RunGroup, deps: AdoptDeps): Promise<AdoptResult> {
  const registry = await deps.readRegistry();
  const entry = ownGet(registry.series, group.key)!;
  const known = entry && deps.noteExists(entry.noteId) ? entry : undefined;
  const adopted = new Set(known?.adoptedRunIds ?? []);
  const runs = group.runs.filter((r) => !adopted.has(r.id));
  if (runs.length === 0) {
    for (const r of group.runs) await deps.removeRun(r.id, runRev(r));
    return { status: "alreadyAdopted", count: group.runs.length };
  }
  if (known && deps.isNoteOpen(known.noteId)) return { status: "noteOpen", noteId: known.noteId };

  // 結果の表は、まず素材として残す（ノートの表にしたものと同じ中身を、あとで読み直せるように）
  const assets: Record<string, ResultAsset> = {};
  for (const run of runs) {
    // 素材の CSV も、表計算ソフトで開いたときに式が動かない形にして残す
    if (run.table) ownSet(assets, run.id, await deps.uploadResult(resultFileName(run), safeCsv(run.table)));
  }
  const provenance: AdoptProvenance = {
    agentLabel: group.deviceName,
    sources: runs.map((r) => `instrument-run:${r.id}`),
  };

  let noteId: string;
  let tableBlockId: string;
  let createdNote: boolean;
  if (known) {
    const doc = await deps.loadNote(known.noteId);
    const next = appendRunsToSeriesNote(doc, known.tableBlockId, { group, runs, labels: deps.labels, assets });
    if (!next) throw new Error(`series note has no page: ${known.noteId}`);
    await deps.saveNote(known.noteId, next.doc, doc.pages[0] ?? null, provenance);
    noteId = known.noteId;
    tableBlockId = next.tableBlockId;
    createdNote = false;
  } else {
    const built = buildSeriesNote({ group, runs, labels: deps.labels, assets });
    noteId = await deps.createNote(built.doc, provenance);
    tableBlockId = built.tableBlockId;
    createdNote = true;
  }

  // 台帳はノートを書けてから更新する。受け取り待ちから消すのは最後（途中で失敗しても落とさない）
  const ids = [...(known?.adoptedRunIds ?? []), ...runs.map((r) => r.id)].slice(-ADOPTED_IDS_KEEP);
  const latest = await deps.readRegistry();
  ownSet(latest.series, group.key, { noteId, tableBlockId, adoptedRunIds: ids });
  await deps.writeRegistry(latest);
  for (const r of group.runs) await deps.removeRun(r.id, runRev(r));
  return { status: "adopted", noteId, createdNote, count: runs.length };
}

/** 見送る（受け取り待ちから消すだけ。ノートには何も入れない） */
export async function dismissRunGroup(
  group: RunGroup,
  removeRun: (id: string, rev?: string) => Promise<void>,
): Promise<void> {
  for (const r of group.runs) await removeRun(r.id, runRev(r));
}
