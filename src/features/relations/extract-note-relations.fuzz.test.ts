// ブロックの中身の抽出が、壊した形の入力でも例外を投げず、入力を書き換えないことの確かめ。
// 束の全文書のブロックの木を、乱数の種を固定して壊した変種で試す（壊し方は
// prov-export/relation-lines.differential.test.ts を手本にしている）。
// ここでは「投げない・書き換えない・同じ入力に同じ出力」だけを見る（読み手との一致は別のテスト）。

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { extractNoteRelations } from "./extract-note-relations";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const VARIANTS_PER_DOC = 300;
const TIMEOUT = 60_000;
/** 実測 3258 の 7 割ほど */
const MIN_CHANGED = 2300;

/** 乱数（mulberry32）。種を固定して同じ変種を毎回作る */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Slot = { parent: Record<string | number, unknown>; key: string | number; path: string };

/** ページのブロックの木（props・content・children・rows・cells の中）を歩いて、壊す場所を集める */
function slotsIn(doc: GraphiumDocument): Slot[] {
  const out: Slot[] = [];
  const walk = (parent: Record<string | number, unknown>, key: string | number, path: string, depth: number) => {
    out.push({ parent, key, path });
    const v = parent[key];
    if (depth <= 0 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) v.forEach((_, i) => walk(v as unknown as Record<number, unknown>, i, `${path}[]`, depth - 1));
    else for (const k of Object.keys(v)) walk(v as Record<string, unknown>, k, `${path}.${k}`, depth - 1);
  };
  const pages = Array.isArray(doc.pages) ? doc.pages : [];
  pages.forEach((p, i) => {
    if (p && typeof p === "object") walk(p as unknown as Record<string, unknown>, "blocks", `pages[${i}].blocks`, 7);
  });
  if (Array.isArray(doc.pages)) walk(doc as unknown as Record<string, unknown>, "pages", "pages", 1);
  return out;
}

/** テストの中で合成した文書（各ブロック種・表のセル・入れ子・2 ページ目）。束のファイルは変えない */
function syntheticDocs(): { id: string; doc: GraphiumDocument }[] {
  const opt = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };
  const t = (text: string) => ({ type: "text", text, styles: {} });
  const lk = (href: string, ...c: unknown[]) => ({ type: "link", href, content: c });
  const img = (fileId: string) => ({ type: "inlineImage", props: { fileId } });
  const b = (id: string, type: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, props, content: [], children: [], ...extra });
  const source = JSON.stringify({ kind: "delimited-file", fileName: "a.csv", fileId: "f-d", importedAt: "x", options: opt, derivation: { kind: "filter", fromFileId: "f-from", fromFileName: "b.csv", columns: [], conditions: [], sourceRows: 1, resultRows: 1, createdAt: "x" } });
  const config = JSON.stringify({ assetSources: [{ fileId: "f-c", fileName: "c.csv", options: opt }], series: [{ sourceBlockId: "asset:f-c", yColumn: "y" }] });
  const page1 = [
    b("p", "paragraph", {}, { content: [t("a"), lk("https://a.example/", t("x"), lk("https://n.example/")), img("f-i1")] }),
    b("im", "image", { url: "media-server://f-m" }, { children: [b("im2", "video", { url: "https://v.example/" })] }),
    b("tb", "table", {}, { content: { type: "tableContent", rows: [{ cells: [[lk("https://cell.example/")], { type: "tableCell", content: [img("f-i2")] }] }] } }),
    b("dt", "dataTable", { source }),
    b("mt", "meetingTranscript", { fileId: "f-a", minutesNoteId: "n-1", memoNoteIds: JSON.stringify(["n-2"]) }),
    b("ch", "chart", { config, sourceBlockId: "" }),
    b("mc", "mcpApp", { snapshotFileId: "f-s", htmlFileId: "f-h" }),
    b("sc", "sharedCitation", { sharedId: "sh", citedHash: "h", citedAt: "x", entryType: "note" }),
    b("cl", "columnList", {}, { children: [b("c0", "column", {}, { children: [b("deep", "pdf", { url: "media-server://f-p" })] })] }),
  ];
  const mk = (pages: unknown[][]) =>
    ({ version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages: pages.map((blocks, i) => ({ id: `p${i}`, title: "p", blocks, labels: {}, provLinks: [], knowledgeLinks: [] })) }) as unknown as GraphiumDocument;
  return [
    { id: "syn-1", doc: mk([page1]) },
    { id: "syn-2", doc: mk([page1.slice(0, 4), page1.slice(4)]) },
    { id: "syn-3", doc: mk([[page1[2], page1[8]], page1]) },
  ];
}

const BLOCK_TYPES = ["image", "video", "audio", "file", "pdf", "bookmark", "dataTable", "meetingTranscript", "chart", "mcpApp", "sharedCitation", "paragraph", "table", "columnList"];
const WEIRD: unknown[] = [null, 5, "文字列", [], ["a"], [[null]], {}, { x: 1 }, true, "", "{壊れた", '{"series":5,"assetSources":"x"}', '{"series":[null,5,{"sourceBlockId":5},{"sourceBlockId":"asset:z","yColumn":"y"}],"assetSources":[null,{"fileId":"q"}]}', "[1,2", "bad\ud800id", { rows: "x" }, { rows: [null, { cells: "x" }, { cells: [null, [null], { content: 5 }] }] }, { type: "link", href: 5 }];

/** 1 つの壊し方を、場所に当てる */
function mutate(r: () => number, slots: Slot[]): void {
  if (slots.length === 0) return;
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const s = pick(slots);
  const roll = r();
  if (roll < 0.55) {
    s.parent[s.key] = pick(WEIRD);
  } else if (roll < 0.7) {
    // ブロックの種類を、別の種類にする（props を別の読み方で読ませる）
    const v = s.parent[s.key];
    if (v && typeof v === "object" && !Array.isArray(v)) (v as Record<string, unknown>).type = pick(BLOCK_TYPES);
    else s.parent[s.key] = pick(BLOCK_TYPES);
  } else if (roll < 0.8) {
    // 同じ種類の別の値と入れ替える（形は整ったまま、中身だけ違う）
    const other = pick(slots);
    const t = s.parent[s.key];
    s.parent[s.key] = other.parent[other.key];
    other.parent[other.key] = t;
  } else if (roll < 0.9) {
    // 入れ子にする（children の中に自分を入れる）
    const v = s.parent[s.key];
    if (v && typeof v === "object" && !Array.isArray(v)) s.parent[s.key] = { id: "wrap", type: "column", children: [v, null, v] };
    else s.parent[s.key] = [s.parent[s.key]];
  } else {
    // 欄を消す
    if (Array.isArray(s.parent)) s.parent.splice(Number(s.key), 1);
    else delete s.parent[s.key];
  }
}

describe("ブロックの中身の抽出: 壊した変種でも投げず、入力を書き換えない", () => {
  const seen = { variants: 0, withBlockRels: 0, relations: 0, blockRelsChanged: 0 };
  const blockPart = (rels: ReturnType<typeof extractNoteRelations>) => JSON.stringify(rels.filter((x) => x.site.startsWith("block.")));
  for (const route of ROUTES) {
    it(
      `束の全文書 × ${VARIANTS_PER_DOC} 変種（${route}）`,
      () => {
        const docs = [...docsOf(corpus, route), ...syntheticDocs()];
        let seed = route === "app" ? 1000 : 5000;
        for (const c of docs) {
          for (let v = 0; v < VARIANTS_PER_DOC; v++) {
            const r = rng(seed++);
            const doc = structuredClone(c.doc);
            const n = 1 + Math.floor(r() * 3);
            for (let k = 0; k < n; k++) mutate(r, slotsIn(doc));
            const before = structuredClone(doc);
            let first: ReturnType<typeof extractNoteRelations> = [];
            try {
              first = extractNoteRelations(c.id, doc);
            } catch (e) {
              throw new Error(`投げた: ${c.id} seed=${seed - 1}: ${String((e as Error)?.message ?? e)}`);
            }
            if (!isDeepStrictEqual(doc, before)) throw new Error(`入力を書き換えた: ${c.id} seed=${seed - 1}`);
            if (!isDeepStrictEqual(extractNoteRelations(c.id, doc), first)) throw new Error(`同じ入力で出力が違う: ${c.id} seed=${seed - 1}`);
            seen.variants++;
            if (blockPart(first) !== blockPart(extractNoteRelations(c.id, c.doc))) seen.blockRelsChanged++;
            seen.relations += first.length;
            if (first.some((x) => x.site.startsWith("block."))) seen.withBlockRels++;
          }
        }
      },
      TIMEOUT,
    );
  }

  it("変種が十分あり、ブロックの関係が出る変種も十分ある（空振り防止）", () => {
    expect(seen.variants).toBe(VARIANTS_PER_DOC * 2 * (docsOf(corpus, "app").length + syntheticDocs().length));
    expect(seen.variants).toBeGreaterThanOrEqual(28_000);
    // 壊した結果、ブロックの関係の出力が元の文書と変わった変種（壊し方が効いている証拠）
    expect(seen.blockRelsChanged).toBeGreaterThan(MIN_CHANGED);
    expect(seen.withBlockRels).toBeGreaterThan(1000);
  });
});
