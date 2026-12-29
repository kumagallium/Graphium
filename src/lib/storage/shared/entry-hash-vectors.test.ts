// 共有の記録（SharedEntry）の指紋を、固定した見本で守る試験。
// 指紋の計算の決まりが気づかないうちに変わると、今ある記録の確かめが通らなくなるので、値そのものを固定する。
//
// 見本の値を直してよいのは、意図して決まりを変えたときだけ。
// （今ある記録が確かめを通らなくなることを承知のうえで直す。）
//
// 見本の足し方: __fixtures__/entry-hash-vectors.json の cases に入力（id・group・about・entry_json・
// body_base64）を足し、canonical と hash は仮の値にして走らせる。落ちた試験が示す実際の値を
// 確かめてから書き、verify と件数の期待も合わせる。
// n05・n06 は、枠の境目（ちょうど上限・UTF-16 で数えること）を守る見本。

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { __internal, computeSharedEntryHash, withoutBrokenChars } from "./hash";
import { ENVELOPE_LIMITS, normalizeEnvelope } from "./normalize";
import type { SharedEntry } from "./types";

type HashCase = {
  id: string;
  group: string;
  about: string;
  entry_json: string;
  body_base64: string;
  canonical: string;
  hash: string;
  verify: "same" | "differs" | "unreadable";
};

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "__fixtures__/entry-hash-vectors.json"), "utf8")) as {
  cases: HashCase[];
  same_hash: [string, string][];
  different_hash: [string, string][];
};

const entryOf = (c: HashCase) => JSON.parse(c.entry_json) as SharedEntry;
const bodyOf = (c: HashCase) => new Uint8Array(Buffer.from(c.body_base64, "base64"));
const hashOf = (c: HashCase) => computeSharedEntryHash(entryOf(c), bodyOf(c));
const byId = (id: string): HashCase => {
  const found = fixture.cases.find((c) => c.id === id);
  if (!found) throw new Error(`見本がありません: ${id}`);
  return found;
};

describe("共有の記録の指紋の見本", () => {
  it("見本は 39 件で、id に重複が無い", () => {
    expect(fixture.cases).toHaveLength(39);
    expect(new Set(fixture.cases.map((c) => c.id)).size).toBe(fixture.cases.length);
  });

  it.each(fixture.cases)("$id の指紋に入れる 1 行と指紋が変わらない（$about）", async (c) => {
    const canonical = withoutBrokenChars(__internal.canonicalStringify(__internal.metadataForHash(entryOf(c))));
    expect(canonical).toBe(c.canonical);
    expect(await hashOf(c)).toBe(c.hash);
  });

  it.each(fixture.cases)("$id は JSON に書いて読み直しても同じ指紋（$about）", async (c) => {
    const reread = JSON.parse(withoutBrokenChars(JSON.stringify(entryOf(c)))) as SharedEntry;
    expect(await computeSharedEntryHash(reread, bodyOf(c))).toBe(c.hash);
  });

  // 読む側の枠（ENVELOPE_LIMITS と必須の欄）は、事実上、形式の一部。
  // ここが動くと、古い版のアプリで確かめが通らない記録が出る。"differs" は枠からはみ出す見本
  it.each(fixture.cases)("$id はアプリの確かめの道で $verify（$about）", async (c) => {
    // 置き場に書く文字列を作り、読み直して整えてから計算し直す（local-folder.ts の write と verifyHash の順）
    const stored = withoutBrokenChars(
      JSON.stringify({ entry: { ...entryOf(c), hash: c.hash }, body_base64: c.body_base64 }),
    );
    const normalized = normalizeEnvelope((JSON.parse(stored) as { entry: unknown }).entry);
    const verify = !normalized
      ? "unreadable"
      : (await computeSharedEntryHash(normalized, bodyOf(c))) === c.hash
        ? "same"
        : "differs";
    expect(verify).toBe(c.verify);
  });

  it.each(fixture.same_hash)("%s と %s は同じ指紋", async (a, b) => {
    expect(await hashOf(byId(a))).toBe(await hashOf(byId(b)));
  });

  it.each(fixture.different_hash)("%s と %s は違う指紋", async (a, b) => {
    expect(await hashOf(byId(a))).not.toBe(await hashOf(byId(b)));
  });

  // 下げても上げても、版の違うアプリの間で確かめの結果が変わる
  it("読む側の枠の値が変わらない", () => {
    expect(ENVELOPE_LIMITS).toEqual({ name: 200, email: 320, date: 64, token: 200, title: 2000 });
  });
});
