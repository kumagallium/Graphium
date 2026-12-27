// 控えのファイル・サーバーの応答など、外から読んだ JSON の並びを型どおりに整える部品。
//
// 同期の競合・書きかけ・版の違うアプリ・置き場に書ける他人によって、形は崩れうる。
// 正しい値は 1 文字も変えず（同じ参照を返す）、知らない欄と知らない列挙の文字列は残す。

import { applyFixes, type Fix } from "./document-shape";
import { isPrototypeKey } from "./own-table";
import { isPlainObject } from "./shape";

export type RecordShape = {
  /** 欄ごとの整え。合わない値の欄は消える */
  fixes?: Record<string, Fix>;
  /** 欠けた・型違いで消えた欄の既定値 */
  defaults?: Record<string, () => unknown>;
  /** 空でない文字列が必須の欄。直せないので、要素ごと落とす（原型の名前も落とす） */
  required?: string[];
};

/** 文字列か null を通す */
export const nullableStr: Fix = (v) => (v === null || typeof v === "string" ? v : undefined);

/** オブジェクト 1 つをその場で整える。オブジェクトでない・必須の欄が無いものは undefined */
export function storedRecord<T>(value: unknown, shape: RecordShape = {}): T | undefined {
  if (!isPlainObject(value)) return undefined;
  for (const key of shape.required ?? []) {
    const id = value[key];
    if (typeof id !== "string" || id === "" || isPrototypeKey(id)) return undefined;
  }
  applyFixes(value, shape.fixes ?? {});
  for (const [key, fallback] of Object.entries(shape.defaults ?? {})) {
    if (value[key] === undefined) value[key] = fallback();
  }
  return value as T;
}

/** 並びを整える。配列でなければ []。落とす要素が無ければ同じ配列を返す */
export function storedRecords<T>(value: unknown, shape: RecordShape = {}): T[] {
  if (!Array.isArray(value)) return [];
  const kept = value.filter((item) => storedRecord(item, shape) !== undefined);
  return (kept.length === value.length ? value : kept) as T[];
}
