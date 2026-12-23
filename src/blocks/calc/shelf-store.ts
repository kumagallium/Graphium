// 計算ブロックの定義の棚の保存（appData のキー `calc-definitions`）。
//
// chart-type-store.ts と同じ流儀。設計判断:
// - 中身は `{ version: 1, definitions: [...] }`。読むときも 1 件ずつ parseCalcDefinition を通し、壊れた項目は捨てる。
// - 読み込みは寛容に（無い・壊れている・形が違う → 空）。ただし読み込みが「例外」や「在るのに読めない」で
//   失敗したときは、空として上書き保存しない。書き込みの直前に必ず読み直し、読めたときだけ
//   1 件を反映して書く（他の端末が置いた定義も消さない）。
// - 知らない版のファイルは上書きしない。書き込みは直列化する。
// - 同じ name は置き換える（位置は元のまま・addedAt は今の時刻）。新規は先頭に足す（新しく置いたものが先に見える）。
// - appData が無い保存先では保存できない（calcShelfAvailable() が false。UI は棚の入口を出さない）。
// - 画面へは useSyncExternalStore で配る。

import { useEffect, useSyncExternalStore } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { normalizeDefinition, parseCalcDefinition, type CalcDefinition, type CalcDefinitionDraft } from "./shelf";

export const CALC_DEFINITIONS_APP_DATA_KEY = "calc-definitions";
/** 棚に置ける定義の数の上限（appData を膨らませない） */
export const CALC_DEFINITIONS_LIMIT = 300;
/** 保存ファイルから読む項目数の上限（巨大なファイルを丸ごと parse しない） */
export const CALC_DEFINITIONS_READ_LIMIT = 2000;

export type CalcShelfProvider = Pick<StorageProvider, "readAppData" | "writeAppData" | "listAppDataKeys">;

let providerOverride: CalcShelfProvider | null = null;

/** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
export function __setCalcShelfProviderForTest(provider: CalcShelfProvider | null): void {
  providerOverride = provider;
  resetCalcShelfForTest();
}

type ReadyProvider = Required<Pick<CalcShelfProvider, "readAppData" | "writeAppData">> &
  Pick<CalcShelfProvider, "listAppDataKeys">;

function resolveProvider(): ReadyProvider | null {
  let p: CalcShelfProvider | null = providerOverride;
  if (!p) {
    try {
      p = getActiveProvider();
    } catch {
      return null; // 起動直後・Storybook など保存先が無いとき
    }
  }
  if (typeof p.readAppData !== "function" || typeof p.writeAppData !== "function") return null;
  return p as ReadyProvider;
}

/** 棚に置ける保存先か（棚の UI を出すかの判断に使う） */
export function calcShelfAvailable(): boolean {
  return resolveProvider() !== null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 寛容な読み取り。形の違うものは空、壊れた項目は捨てる。先頭 CALC_DEFINITIONS_READ_LIMIT 件だけ読む。
 * 同じ name は先のものを残して後ろを捨てる
 */
export function parseCalcShelfFile(raw: unknown): CalcDefinition[] {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.definitions)) return [];
  const seen = new Set<string>();
  const out: CalcDefinition[] = [];
  for (const item of raw.definitions.slice(0, CALC_DEFINITIONS_READ_LIMIT)) {
    const parsed = parseCalcDefinition(item);
    if (!parsed || seen.has(parsed.name)) continue;
    seen.add(parsed.name);
    out.push(parsed);
  }
  return out.slice(0, CALC_DEFINITIONS_LIMIT);
}

/** 書き込んでよい形のファイルか（無い、または `{ version: 1, definitions: [...] }`）。それ以外は上書きしない */
function isWritableFile(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  return isRecord(raw) && raw.version === 1 && Array.isArray(raw.definitions);
}

// ── 状態 ──

/** loading: まだ読めていない・ready: 読めた・failed: 在るのに読めない（空と見分けて知らせる） */
export type CalcShelfStatus = "loading" | "ready" | "failed";

let definitions: CalcDefinition[] = [];
let status: CalcShelfStatus = "loading";
let loadedFor: ReadyProvider | null = null;
let loadPromise: Promise<void> | null = null;
let generation = 0;
let writeChain: Promise<void> = Promise.resolve();
/** 書き込みが済むたびに進む番号。読み込みが、あとから済んだ書き込みを古い中身で戻さないために見る */
let writeEpoch = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 読み込み状態をまっさらに戻す（テスト・保存先の切り替え用） */
export function resetCalcShelfForTest(): void {
  generation++;
  definitions = [];
  status = "loading";
  loadedFor = null;
  loadPromise = null;
  writeChain = Promise.resolve();
  emit();
}

/** 今読み込んでいる棚の定義（参照は変更があるまで安定） */
export function getCalcDefinitions(): CalcDefinition[] {
  return definitions;
}

type ReadResult = { state: "ok"; raw: unknown } | { state: "absent" } | { state: "unreadable" };

/**
 * 記録を読む。保存先は読み込みの失敗も null で返すことがあるので、キーの一覧で在るかを確かめ、
 * 在るのに読めないなら unreadable（空として扱って 1 件だけのファイルで既存を消さないため）。
 * 一覧を持たない保存先では、読み込み済みの定義があるのに null なら unreadable
 */
async function readFile(provider: ReadyProvider): Promise<ReadResult> {
  const raw = await provider.readAppData(CALC_DEFINITIONS_APP_DATA_KEY);
  if (raw !== null && raw !== undefined) return { state: "ok", raw };
  if (typeof provider.listAppDataKeys === "function") {
    const keys = await provider.listAppDataKeys(CALC_DEFINITIONS_APP_DATA_KEY);
    return keys.includes(CALC_DEFINITIONS_APP_DATA_KEY) ? { state: "unreadable" } : { state: "absent" };
  }
  return definitions.length > 0 ? { state: "unreadable" } : { state: "absent" };
}

/** 初回の読み込み。複数回呼んでも 1 回だけ読む。失敗しても例外にしない（次に呼ばれたときに読み直す） */
export function ensureCalcShelfLoaded(): Promise<void> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve();
  if (loadedFor && loadedFor !== provider) resetCalcShelfForTest();
  if (loadPromise) return loadPromise;
  loadedFor = provider;
  const gen = generation;
  const epoch = writeEpoch;
  loadPromise = (async () => {
    try {
      const res = await readFile(provider);
      if (gen !== generation) return;
      if (res.state === "unreadable") throw new Error("定義の棚の記録を読めませんでした");
      // 読んでいる間に書き込みが済んでいたら、そちらが新しい
      if (epoch !== writeEpoch) return;
      definitions = res.state === "ok" ? parseCalcShelfFile(res.raw) : [];
      // 知らない版・違う形のファイルは、空ではなく「読めない」
      status = res.state === "absent" || isWritableFile(res.raw) ? "ready" : "failed";
      emit();
    } catch (err) {
      console.warn("定義の棚の読み込みに失敗:", err);
      if (gen === generation) {
        loadPromise = null;
        status = "failed";
        emit();
      }
    }
  })();
  return loadPromise;
}

/**
 * 保存先から読み直す（一覧の画面を開いたとき）。別の端末が足した・直したものを、見ないまま消さないため。
 * 読み直しているあいだも、今の一覧は消さない
 */
export function reloadCalcShelf(): Promise<void> {
  loadPromise = null;
  return ensureCalcShelfLoaded();
}

/** 保存してあった 1 件の名前（読めない形なら null） */
function rawNameOf(item: unknown): string | null {
  return isRecord(item) && typeof item.name === "string" ? item.name : null;
}

/**
 * 書く直前に読み直して、変更を反映して書く。保存の成否を返す。
 * 変えるのは、ファイルにあった項目の並びそのもの（読んで整えた一覧ではない）。この版が読めない項目・
 * 知らない欄・上限を超えた分も、触らない項目はそのまま書き戻す（別の端末や新しい版が置いたものを消さない）
 */
function mutate(change: (current: unknown[]) => unknown[] | null): Promise<boolean> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve(false);
  const gen = generation;
  const run = writeChain.then(async (): Promise<boolean> => {
    try {
      const res = await readFile(provider);
      if (res.state === "unreadable") throw new Error("定義の棚の記録を読めなかったため、上書きしません");
      const raw = res.state === "ok" ? res.raw : null;
      if (!isWritableFile(raw)) {
        throw new Error("読めない形・知らない版の定義の棚の記録のため、上書きしません");
      }
      const current = isRecord(raw) && Array.isArray(raw.definitions) ? (raw.definitions as unknown[]) : [];
      const next = change(current);
      if (next === null) return false;
      const file = { ...(isRecord(raw) ? raw : {}), version: 1, definitions: next };
      await provider.writeAppData(CALC_DEFINITIONS_APP_DATA_KEY, file);
      if (gen === generation) {
        writeEpoch++;
        definitions = parseCalcShelfFile(file);
        status = "ready";
        emit();
      }
      return true;
    } catch (err) {
      console.warn("定義の棚の保存に失敗:", err);
      return false;
    }
  });
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * 定義を棚に置く。置けない形・名前が合わないものは false。
 * 同じ name があれば置き換え（位置は元のまま・addedAt は今に更新）。新規は先頭。上限を超える新規は保存しない
 */
export function saveCalcDefinition(def: CalcDefinitionDraft): Promise<boolean> {
  const placed = normalizeDefinition(def);
  if (!placed) return Promise.resolve(false);
  const entry: CalcDefinition = { ...placed, addedAt: new Date().toISOString() };
  return mutate((current) => {
    const at = current.findIndex((d) => rawNameOf(d) === entry.name);
    if (at >= 0) {
      // 同じ名前が後ろにもあれば（手で書いたファイルなど）、それも外す。残すと、次に読むときに古いほうが出る
      return current.flatMap((d, i) => (i === at ? [entry] : rawNameOf(d) === entry.name ? [] : [d]));
    }
    if (current.length >= CALC_DEFINITIONS_LIMIT) return null;
    return [entry, ...current];
  });
}

/** 棚から定義を外す。無ければ何もせず true */
export function deleteCalcDefinition(name: string): Promise<boolean> {
  return mutate((current) => (current.some((d) => rawNameOf(d) === name) ? current.filter((d) => rawNameOf(d) !== name) : current));
}

/** 棚の定義の一覧（保存・削除で更新される） */
export function useCalcDefinitions(): CalcDefinition[] {
  useEffect(() => {
    void ensureCalcShelfLoaded();
  }, []);
  return useSyncExternalStore(subscribe, getCalcDefinitions, getCalcDefinitions);
}

/** 棚の定義の一覧と読み込みの状態。読み込みは始めない（保存先が決まる前から出ている左ナビ・一覧の画面用） */
export function useCalcShelfSnapshot(): { definitions: CalcDefinition[]; status: CalcShelfStatus } {
  return {
    definitions: useSyncExternalStore(subscribe, getCalcDefinitions, getCalcDefinitions),
    status: useSyncExternalStore(subscribe, getStatus, getStatus),
  };
}

function getStatus(): CalcShelfStatus {
  return status;
}
