// ノートの見本 — 見本集の束（public/demo/examples-<言語>.json）を、本人のデータに混ぜずに 1 本ずつ読む。
//
// - 保存先（StorageProvider）には書かない。索引・検索・AI の対象にもならない
// - ピークでは `example-peek:<key>` の id で、読むだけで開く（lib/peek-ids.ts）

import type { Locale } from "@/i18n";
import type { GraphiumDocument } from "@/lib/document-types";
import { demoBundleUrl, type DemoId } from "@/lib/demo/demo-mode";
import { fetchDemoBundle } from "@/lib/demo/load";
import { EXAMPLE_PEEK_PREFIX } from "@/lib/peek-ids";

/** 並び順は出す順。先頭の 3 つを、ホームと空のノートに最初から出す */
export const EXAMPLES = [
  { key: "sem-eds", id: "776fb5ce-a415-45c0-adf5-470adf652280" },
  { key: "xrd-scan", id: "16c6d62f-8ccf-415a-ace1-b66e0093eada" },
  { key: "procedure", id: "472087fa-46bc-4231-8826-c2c70c6a9fb2" },
  { key: "calc", id: "6d12d5fd-14aa-44b0-9e52-1493afa88b3d" },
  { key: "python", id: "3de56495-837e-43c0-b29d-6da350d04fe6" },
  { key: "math-diagram", id: "4bfd65b5-6093-40a1-8f1e-4bff0b65d438" },
  { key: "reading", id: "a1d9f0b0-2926-4e70-926a-d71da917d21a" },
] as const;

export type ExampleKey = (typeof EXAMPLES)[number]["key"];

export const FEATURED_EXAMPLE_COUNT = 3;

/** 見本の束は日本語と英語だけ。ほかの言語には英語を出す */
const bundleLang = (locale: Locale) => (locale === "ja" ? "ja" : "en");
const bundleId = (locale: Locale): DemoId => `examples-${bundleLang(locale)}`;
const baseUrl = () => import.meta.env.BASE_URL ?? "/";

export function examplePeekId(key: ExampleKey): string {
  return `${EXAMPLE_PEEK_PREFIX}${key}`;
}

/** ピークの id が指す見本。見本でない・知らない名前なら null */
export function exampleOfPeekId(peekId: string | null | undefined): (typeof EXAMPLES)[number] | null {
  if (!peekId?.startsWith(EXAMPLE_PEEK_PREFIX)) return null;
  const key = peekId.slice(EXAMPLE_PEEK_PREFIX.length);
  return EXAMPLES.find((e) => e.key === key) ?? null;
}

export function exampleThumbnailUrl(key: ExampleKey, locale: Locale): string {
  return `${baseUrl()}demo/thumbs/${key}-${bundleLang(locale)}.jpg`;
}

/** 書き換えて試せる見本の画面（Web 版の見本モード）。自分のノートを閉じないよう、別に開く */
export function exampleTryUrl(id: string, locale: Locale): string {
  return `https://kumagallium.github.io/Graphium/app/?demo=${bundleId(locale)}#note/${id}`;
}

const bundles = new Map<DemoId, ReturnType<typeof fetchDemoBundle>>();

/** 見本の本文を読む。束は 1 度だけ取りに行き、失敗したら次に開いたときに取り直す */
export async function loadExampleDoc(peekId: string, locale: Locale, fetchFn?: typeof fetch): Promise<GraphiumDocument> {
  const example = exampleOfPeekId(peekId);
  if (!example) throw new Error(`unknown example: ${peekId}`);
  const id = bundleId(locale);
  let pending = bundles.get(id);
  if (!pending) {
    pending = fetchDemoBundle(demoBundleUrl(baseUrl(), id), fetchFn);
    bundles.set(id, pending);
    pending.catch(() => bundles.delete(id));
  }
  const entry = (await pending).notes.find((n) => n.id === example.id);
  if (!entry) throw new Error(`example is not in the bundle: ${example.key}`);
  // ピークの中で書き換わっても、次に開いたときに元の姿で出す
  return structuredClone(entry.doc);
}
