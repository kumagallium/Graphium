// 名前つきの「保存したもの」を appData の 1 つのファイルに置く土台。
// 計算の式（blocks/calc/shelf-store.ts）と Python コード（blocks/python/saved-code-store.ts）が使う。設計判断:
// - 中身は `{ version: 1, definitions: [...] }`。1 件は `name` を持ち、読むときも 1 件ずつ parse を通して壊れた項目は捨てる。
// - 読み込みは寛容に（無い・壊れている・形が違う → 空）。ただし読み込みが「例外」や「在るのに読めない」で
//   失敗したときは、空として上書き保存しない。書き込みの直前に必ず読み直し、読めたときだけ
//   1 件を反映して書く（他の端末が置いたものも消さない）。
// - 知らない版のファイルは上書きしない。書き込みは直列化する。
// - 同じ name は置き換える（位置は元のまま）。新規は先頭に足す（新しく置いたものが先に見える）。
// - appData が無い保存先では保存できない（available() が false。UI は入口を出さない）。
// - 画面へは useSyncExternalStore で配る。

import { useEffect, useSyncExternalStore } from "react";
import { getActiveProvider } from "./storage/registry";
import type { StorageProvider } from "./storage/types";

export type AppDataShelfProvider = Pick<StorageProvider, "readAppData" | "writeAppData" | "listAppDataKeys">;

/** loading: まだ読めていない・ready: 読めた・failed: 在るのに読めない（空と見分けて知らせる） */
export type AppDataShelfStatus = "loading" | "ready" | "failed";

type ReadyProvider = Required<Pick<AppDataShelfProvider, "readAppData" | "writeAppData">> &
  Pick<AppDataShelfProvider, "listAppDataKeys">;

type ReadResult = { state: "ok"; raw: unknown } | { state: "absent" } | { state: "unreadable" };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export type AppDataShelfOptions<T> = {
  /** appData のキー */
  key: string;
  /** 警告に出す呼び名 */
  label: string;
  /** 置ける数の上限（appData を膨らませない） */
  limit: number;
  /** 保存ファイルから読む項目数の上限（巨大なファイルを丸ごと parse しない） */
  readLimit: number;
  /** 保存してあった 1 件を読む。形が違うものは null */
  parse: (raw: unknown) => T | null;
};

export function createAppDataShelf<T extends { name: string }>({ key, label, limit, readLimit, parse }: AppDataShelfOptions<T>) {
  let providerOverride: AppDataShelfProvider | null = null;

  /** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
  function setProviderForTest(provider: AppDataShelfProvider | null): void {
    providerOverride = provider;
    reset();
  }

  function resolveProvider(): ReadyProvider | null {
    let p: AppDataShelfProvider | null = providerOverride;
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

  /** 保存できる保存先か（UI を出すかの判断に使う） */
  function available(): boolean {
    return resolveProvider() !== null;
  }

  /**
   * 寛容な読み取り。形の違うものは空、壊れた項目は捨てる。先頭 readLimit 件だけ読む。
   * 同じ name は先のものを残して後ろを捨てる
   */
  function parseFile(raw: unknown): T[] {
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.definitions)) return [];
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of raw.definitions.slice(0, readLimit)) {
      const parsed = parse(item);
      if (!parsed || seen.has(parsed.name)) continue;
      seen.add(parsed.name);
      out.push(parsed);
    }
    return out.slice(0, limit);
  }

  /** 書き込んでよい形のファイルか（無い、または `{ version: 1, definitions: [...] }`）。それ以外は上書きしない */
  function isWritableFile(raw: unknown): boolean {
    if (raw === null || raw === undefined) return true;
    return isRecord(raw) && raw.version === 1 && Array.isArray(raw.definitions);
  }

  // ── 状態 ──

  let definitions: T[] = [];
  let status: AppDataShelfStatus = "loading";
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
  function reset(): void {
    generation++;
    definitions = [];
    status = "loading";
    loadedFor = null;
    loadPromise = null;
    writeChain = Promise.resolve();
    emit();
  }

  /** 今読み込んでいる一覧（参照は変更があるまで安定） */
  function getEntries(): T[] {
    return definitions;
  }

  /**
   * 記録を読む。保存先は読み込みの失敗も null で返すことがあるので、キーの一覧で在るかを確かめ、
   * 在るのに読めないなら unreadable（空として扱って 1 件だけのファイルで既存を消さないため）。
   * 一覧を持たない保存先では、読み込み済みの定義があるのに null なら unreadable
   */
  async function readFile(provider: ReadyProvider): Promise<ReadResult> {
    const raw = await provider.readAppData(key);
    if (raw !== null && raw !== undefined) return { state: "ok", raw };
    if (typeof provider.listAppDataKeys === "function") {
      const keys = await provider.listAppDataKeys(key);
      return keys.includes(key) ? { state: "unreadable" } : { state: "absent" };
    }
    return definitions.length > 0 ? { state: "unreadable" } : { state: "absent" };
  }

  /** 初回の読み込み。複数回呼んでも 1 回だけ読む。失敗しても例外にしない（次に呼ばれたときに読み直す） */
  function ensureLoaded(): Promise<void> {
    const provider = resolveProvider();
    if (!provider) return Promise.resolve();
    if (loadedFor && loadedFor !== provider) reset();
    if (loadPromise) return loadPromise;
    loadedFor = provider;
    const gen = generation;
    const epoch = writeEpoch;
    loadPromise = (async () => {
      try {
        const res = await readFile(provider);
        if (gen !== generation) return;
        if (res.state === "unreadable") throw new Error(`${label}の記録を読めませんでした`);
        // 読んでいる間に書き込みが済んでいたら、そちらが新しい
        if (epoch !== writeEpoch) return;
        definitions = res.state === "ok" ? parseFile(res.raw) : [];
        // 知らない版・違う形のファイルは、空ではなく「読めない」
        status = res.state === "absent" || isWritableFile(res.raw) ? "ready" : "failed";
        emit();
      } catch (err) {
        console.warn(`${label}の読み込みに失敗:`, err);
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
  function reload(): Promise<void> {
    loadPromise = null;
    return ensureLoaded();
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
        if (res.state === "unreadable") throw new Error(`${label}の記録を読めなかったため、上書きしません`);
        const raw = res.state === "ok" ? res.raw : null;
        if (!isWritableFile(raw)) {
          throw new Error(`読めない形・知らない版の${label}の記録のため、上書きしません`);
        }
        const current = isRecord(raw) && Array.isArray(raw.definitions) ? (raw.definitions as unknown[]) : [];
        const next = change(current);
        if (next === null) return false;
        const file = { ...(isRecord(raw) ? raw : {}), version: 1, definitions: next };
        await provider.writeAppData(key, file);
        if (gen === generation) {
          writeEpoch++;
          definitions = parseFile(file);
          status = "ready";
          emit();
        }
        return true;
      } catch (err) {
        console.warn(`${label}の保存に失敗:`, err);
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
   * 1 件を保存する。同じ name があれば置き換え（位置は元のまま）。新規は先頭。上限を超える新規は保存しない
   */
  function save(entry: T): Promise<boolean> {
    return mutate((current) => {
      const at = current.findIndex((d) => rawNameOf(d) === entry.name);
      if (at >= 0) {
        // 同じ名前が後ろにもあれば（手で書いたファイルなど）、それも外す。残すと、次に読むときに古いほうが出る
        return current.flatMap((d, i) => (i === at ? [entry] : rawNameOf(d) === entry.name ? [] : [d]));
      }
      if (current.length >= limit) return null;
      return [entry, ...current];
    });
  }

  /** 1 件を消す。無ければ何もせず true */
  function remove(name: string): Promise<boolean> {
    return mutate((current) => (current.some((d) => rawNameOf(d) === name) ? current.filter((d) => rawNameOf(d) !== name) : current));
  }

  /** 一覧（保存・削除で更新される） */
  function useEntries(): T[] {
    useEffect(() => {
      void ensureLoaded();
    }, []);
    return useSyncExternalStore(subscribe, getEntries, getEntries);
  }

  /** 一覧と読み込みの状態。読み込みは始めない（保存先が決まる前から出ている左ナビ・一覧の画面用） */
  function useSnapshot(): { definitions: T[]; status: AppDataShelfStatus } {
    return {
      definitions: useSyncExternalStore(subscribe, getEntries, getEntries),
      status: useSyncExternalStore(subscribe, getStatus, getStatus),
    };
  }

  function getStatus(): AppDataShelfStatus {
    return status;
  }

  return { setProviderForTest, available, parseFile, reset, getEntries, ensureLoaded, reload, save, remove, useEntries, useSnapshot };
}
