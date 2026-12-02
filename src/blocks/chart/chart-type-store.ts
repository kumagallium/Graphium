// 自分の図の型の保存（appData のキー `chart-types`）。
//
// 設計判断（reaction-store.ts と同じ流儀）:
// - 中身は `{ version: 1, types: [...] }`。読むときも 1 件ずつ parseChartType を通し、壊れた項目は捨てる。
// - 読み込みは寛容に（無い・壊れている・形が違う → 空）。ただし読み込みが「例外」や「在るのに読めない」で
//   失敗したときは、空として上書き保存しない。書き込みの直前に必ず読み直し、読めたときだけ
//   1 件を反映して書く（他の端末が保存した型も消さない）。
// - 知らない版のファイルは上書きしない。
// - 書き込みは直列化する。同じ id は上書き（確認は呼び出し側 = hasChartType で先に尋ねる）。
// - appData が無い保存先では保存できない（chartTypesAvailable() が false。UI は保存の入口を出さない）。
// - 画面へは useSyncExternalStore で配る。

import { useEffect, useSyncExternalStore } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { parseChartType, uniqueChartTypeId, type ChartFigureType } from "./chart-type";
import { BUILTIN_CHART_TYPES } from "./builtin-chart-types";

export const CHART_TYPES_APP_DATA_KEY = "chart-types";
/** 保存できる型の数の上限（appData を膨らませない） */
export const CHART_TYPES_LIMIT = 100;
/** 保存ファイルから読む項目数の上限（巨大なファイルを丸ごと parse しない） */
export const CHART_TYPES_READ_LIMIT = 1000;

const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_CHART_TYPES.map((t) => t.id));

/** 組み込みの型と同じ id か */
export function isBuiltinChartTypeId(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

export type ChartTypeProvider = Pick<StorageProvider, "readAppData" | "writeAppData" | "listAppDataKeys">;

let providerOverride: ChartTypeProvider | null = null;

/** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
export function __setChartTypeProviderForTest(provider: ChartTypeProvider | null): void {
  providerOverride = provider;
  resetChartTypesForTest();
}

type ReadyProvider = Required<Pick<ChartTypeProvider, "readAppData" | "writeAppData">> &
  Pick<ChartTypeProvider, "listAppDataKeys">;

function resolveProvider(): ReadyProvider | null {
  let p: ChartTypeProvider | null = providerOverride;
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

/** 自分の型を保存できる保存先か（保存の UI を出すかの判断に使う） */
export function chartTypesAvailable(): boolean {
  return resolveProvider() !== null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 寛容な読み取り。形の違うものは空、壊れた項目は捨てる。先頭 CHART_TYPES_READ_LIMIT 件だけ読む。
 * 同じ id は先のものを残して後ろを捨てる。組み込みと同じ id の項目は id に -copy（重なれば -copy-2…）を
 * 付けて読む（一覧で組み込みと同じ id が並ばないように）
 */
export function parseChartTypeFile(raw: unknown): ChartFigureType[] {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.types)) return [];
  const seen = new Set<string>();
  const kept: ChartFigureType[] = [];
  for (const item of raw.types.slice(0, CHART_TYPES_READ_LIMIT)) {
    const parsed = parseChartType(item);
    if (!parsed || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    kept.push(parsed);
  }
  // 付け替えた id が、ほかの項目の id・組み込みの id と重ならないようにする
  const taken = new Set<string>([...BUILTIN_IDS, ...kept.filter((t) => !BUILTIN_IDS.has(t.id)).map((t) => t.id)]);
  const out = kept.map((t) => {
    if (!BUILTIN_IDS.has(t.id)) return t;
    const id = uniqueChartTypeId(t.id, taken, "copy");
    taken.add(id);
    return { ...t, id };
  });
  return out.slice(0, CHART_TYPES_LIMIT);
}

/** 書き込んでよい形のファイルか（無い、または `{ version: 1, types: [...] }`）。それ以外は上書きしない */
function isWritableFile(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  return isRecord(raw) && raw.version === 1 && Array.isArray(raw.types);
}

/** いま使える自分の型の id（組み込みも含む）。別名づくり・重複判定用 */
export function takenChartTypeIds(): Set<string> {
  return new Set<string>([...BUILTIN_IDS, ...types.map((t) => t.id)]);
}

function toFile(types: ChartFigureType[]): { version: 1; types: ChartFigureType[] } {
  return { version: 1, types };
}

// ── 状態 ──

let types: ChartFigureType[] = [];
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
export function resetChartTypesForTest(): void {
  generation++;
  types = [];
  loadedFor = null;
  loadPromise = null;
  writeChain = Promise.resolve();
  emit();
}

/** 今読み込んでいる自分の型（参照は変更があるまで安定） */
export function getCustomChartTypes(): ChartFigureType[] {
  return types;
}

type ReadResult = { state: "ok"; raw: unknown } | { state: "absent" } | { state: "unreadable" };

/**
 * 記録を読む。保存先は読み込みの失敗も null で返すことがあるので、キーの一覧で在るかを確かめ、
 * 在るのに読めないなら unreadable（空として扱って 1 件だけのファイルで既存を消さないため）。
 * 一覧を持たない保存先では、読み込み済みの型があるのに null なら unreadable
 */
async function readFile(provider: ReadyProvider): Promise<ReadResult> {
  const raw = await provider.readAppData(CHART_TYPES_APP_DATA_KEY);
  if (raw !== null && raw !== undefined) return { state: "ok", raw };
  if (typeof provider.listAppDataKeys === "function") {
    const keys = await provider.listAppDataKeys(CHART_TYPES_APP_DATA_KEY);
    return keys.includes(CHART_TYPES_APP_DATA_KEY) ? { state: "unreadable" } : { state: "absent" };
  }
  return types.length > 0 ? { state: "unreadable" } : { state: "absent" };
}

/** 初回の読み込み。複数回呼んでも 1 回だけ読む。失敗しても例外にしない（次に呼ばれたときに読み直す） */
export function ensureChartTypesLoaded(): Promise<void> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve();
  if (loadedFor && loadedFor !== provider) resetChartTypesForTest();
  if (loadPromise) return loadPromise;
  loadedFor = provider;
  const gen = generation;
  const epoch = writeEpoch;
  loadPromise = (async () => {
    try {
      const res = await readFile(provider);
      if (gen !== generation) return;
      if (res.state === "unreadable") throw new Error("図の型の記録を読めませんでした");
      // 読んでいる間に書き込みが済んでいたら、そちらが新しい
      if (epoch !== writeEpoch) return;
      types = res.state === "ok" ? parseChartTypeFile(res.raw) : [];
      emit();
    } catch (err) {
      console.warn("図の型の読み込みに失敗:", err);
      if (gen === generation) loadPromise = null;
    }
  })();
  return loadPromise;
}

/** 同じ id の型が保存済みか（上書きの確認を出すかの判断に使う） */
export function hasChartType(id: string): boolean {
  return types.some((t) => t.id === id);
}

/** 書く直前に読み直して、変更を反映して書く。保存の成否を返す */
function mutate(change: (current: ChartFigureType[]) => ChartFigureType[] | null): Promise<boolean> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve(false);
  const gen = generation;
  const run = writeChain.then(async (): Promise<boolean> => {
    try {
      const res = await readFile(provider);
      if (res.state === "unreadable") throw new Error("図の型の記録を読めなかったため、上書きしません");
      const raw = res.state === "ok" ? res.raw : null;
      if (!isWritableFile(raw)) {
        throw new Error("読めない形・知らない版の図の型の記録のため、上書きしません");
      }
      const next = change(parseChartTypeFile(raw));
      if (next === null) return false;
      await provider.writeAppData(CHART_TYPES_APP_DATA_KEY, toFile(next));
      if (gen === generation) {
        writeEpoch++;
        types = next;
        emit();
      }
      return true;
    } catch (err) {
      console.warn("図の型の保存に失敗:", err);
      return false;
    }
  });
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** 型を保存する。同じ id があれば上書き（位置は元のまま）。上限を超える新規は保存しない */
export function saveChartType(type: ChartFigureType): Promise<boolean> {
  // 組み込みと同じ id では保存しない（呼び出し側で別の id にしてから渡す）
  if (isBuiltinChartTypeId(type.id)) return Promise.resolve(false);
  return mutate((current) => {
    const at = current.findIndex((t) => t.id === type.id);
    if (at >= 0) return current.map((t, i) => (i === at ? type : t));
    if (current.length >= CHART_TYPES_LIMIT) return null;
    return [...current, type];
  });
}

/** 自分の型を削除する。無ければ何もせず true */
export function deleteChartType(id: string): Promise<boolean> {
  return mutate((current) => (current.some((t) => t.id === id) ? current.filter((t) => t.id !== id) : current));
}

/** 自分の型の一覧（保存・削除で更新される） */
export function useCustomChartTypes(): ChartFigureType[] {
  useEffect(() => {
    void ensureChartTypesLoaded();
  }, []);
  return useSyncExternalStore(subscribe, getCustomChartTypes, getCustomChartTypes);
}
