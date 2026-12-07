// 固定値（ゴールデン）テストの共通の道具
//
// 読み手の出力を、読める JSON のファイルとして `__golden__/<読み手>/<名前>.json` に残す。
// 出力が 1 つでも変わるとテストが落ちる。意図して変えたときだけ `vitest -u` で書き直し、
// 差分を読んで確かめる。
//
// 固定値が環境・日付・リリースで動かないように、次を置き換える:
//   - 今の時刻: テストの間だけ固定する（useFixedClock）
//   - アプリの版（package.json の version。書き出しの生成元ノードに入る）: "<appVersion>"
//   - 一時フォルダの絶対パス: "<root>"
// 並びは本番の出力のまま固定する（並べ替えない）。

import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import { version as appVersion } from "../../../../package.json";
import { syncLocale } from "../../../i18n";

/** テストの間だけ固定する「今」 */
export const FIXED_NOW = "2026-04-01T00:00:00.000Z";

/**
 * 時計と文言を固定する。呼んだ時点で固定する（モジュール直下の buildCorpus() など、
 * テストの前に走る組み立ても固定の時計で動くように。beforeAll では遅い）。
 * テストファイルの先頭（buildCorpus() より前）で呼ぶ
 */
export function useFixedClock(): void {
  // 文言を日本語にそろえる（来歴の組み立てが t() で文言を引くため）
  syncLocale("ja");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(FIXED_NOW));
  afterAll(() => {
    vi.useRealTimers();
  });
}

/** 例外も固定する（古い形の文書が読み手を落とす、といったことを残す） */
export function capture<T>(fn: () => T): T | { threw: string } {
  try {
    return fn();
  } catch (e) {
    const err = e as Error;
    return { threw: `${err?.name ?? "Error"}: ${err?.message ?? String(e)}` };
  }
}

export async function captureAsync<T>(fn: () => Promise<T>): Promise<T | { threw: string }> {
  try {
    return await fn();
  } catch (e) {
    const err = e as Error;
    return { threw: `${err?.name ?? "Error"}: ${err?.message ?? String(e)}` };
  }
}

/** Map・Set・undefined を読める形にして、キーの順は本番のまま JSON にする */
function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Map) return { "<Map>": [...value.entries()] };
  if (value instanceof Set) return { "<Set>": [...value.values()] };
  if (typeof value === "function") return "<function>";
  if (typeof value === "number" && !Number.isFinite(value)) return `<${String(value)}>`;
  return value;
}

export type Replacements = Record<string, string>;

export function toGoldenText(value: unknown, replacements: Replacements = {}): string {
  let text = JSON.stringify(value, replacer, 2) ?? "null";
  // アプリの版（書き出しの生成元ノード）
  text = text.split(JSON.stringify(appVersion)).join('"<appVersion>"');
  // 文字列の中に JSON が入っているとき（\" で囲まれた形）
  text = text.split(`\\"${appVersion}\\"`).join('\\"<appVersion>\\"');
  for (const [from, to] of Object.entries(replacements)) text = text.split(from).join(to);
  return `${text}\n`;
}

/** 読み手ごと・名前ごとに 1 ファイル。`golden/__golden__/<reader>/<name>.json` */
export async function expectGolden(reader: string, name: string, value: unknown, replacements?: Replacements): Promise<void> {
  const safe = name.replace(/[^\p{L}\p{N}._-]/gu, "_");
  written.add(`${reader}/${safe}.json`);
  await expect(toGoldenText(value, replacements)).toMatchFileSnapshot(`./__golden__/${reader}/${safe}.json`);
}

// ── 固定値のファイルの過不足の確認 ──
// vitest は、固定値のファイルが無いと（CI 以外では）黙って書き直して通す。余ったファイル（テストが
// もう書かないもの）にも気づかない。各テストファイルの最後で registerGoldenFileCheck を呼び、
// 「テストを走らせる前にあったファイル」「走らせたあとにあるファイル」「テストが書いたファイル」の
// 3 つが一致することを確かめる（不足・余りのどちらでも落ちる）。

const written = new Set<string>();
const GOLDEN_DIR = fileURLToPath(new URL("./__golden__/", import.meta.url));

function listReader(reader: string): string[] {
  try {
    return readdirSync(`${GOLDEN_DIR}${reader}`).map((f) => `${reader}/${f}`).sort();
  } catch {
    return [];
  }
}

/** このテストファイルが書く固定値の置き場（読み手の名前）を渡す。ファイルの最後で呼ぶ */
export function registerGoldenFileCheck(readers: string[]): void {
  const before = readers.flatMap(listReader);
  it("固定値のファイルが、テストの書くものと過不足なく一致する", () => {
    const expected = [...written].filter((w) => readers.some((r) => w.startsWith(`${r}/`))).sort();
    const after = readers.flatMap(listReader);
    const diff = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
    const problems = {
      "テストを走らせる前に無かった（消えていた）": diff(expected, before),
      "テストが書かない（余り）": diff(after, expected),
    };
    expect(problems).toEqual({ "テストを走らせる前に無かった（消えていた）": [], "テストが書かない（余り）": [] });
  });
}

/**
 * 読み込み経路ごとの出力をまとめる。
 * app = アプリのストレージが移行（migrateToLatest）を通した文書 / raw = 保存されたままの文書（MCP など）。
 * 2 つが同じなら raw は印だけにして、差が読みやすいようにする。
 */
export function byRoute(app: unknown, raw: unknown): { app: unknown; raw: unknown } {
  const same = JSON.stringify(app, replacer) === JSON.stringify(raw, replacer);
  return { app, raw: same ? "<app と同じ>" : raw };
}
