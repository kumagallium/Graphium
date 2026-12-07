// extractNoteRelations の opts.blockContents: false の確かめ。
// 返るのは「既定の出力から、site が `block.` で始まるものを除いたもの」と完全に同じ
// （順・ordinal・pageIndex・attrs・from・to まで）であること。
//   1. 見本の束の全文書（app / raw）
//   2. ブロックに関係（リンク・画像・チャート・表の元・録音）を持つ、合成の乱数文書
// 各 describe の中で件数を数えて assert する（-t で一部だけ走らせても落ちない）。

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { Relation } from "../../lib/prov-types";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { extractNoteRelations } from "./extract-note-relations";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const GENERATED_DOCS = 3_000;
const TIMEOUT = 120_000;

const withoutBlocks = (rels: Relation[]) => rels.filter((r) => !r.site.startsWith("block."));

/** 完全一致（キーの順まで JSON で、undefined の欄の有無まで isDeepStrictEqual で見る） */
function sameRelations(a: Relation[], b: Relation[]): boolean {
  return isDeepStrictEqual(a, b) && JSON.stringify(a) === JSON.stringify(b);
}

describe("blockContents: false — 見本の束", () => {
  for (const route of ROUTES) {
    it(`全文書で「既定からブロックの分を除いたもの」と完全に同じ（${route}）`, () => {
      const docs = docsOf(corpus, route);
      let withBlockRels = 0;
      let withOtherRels = 0;
      const diffs: string[] = [];
      for (const c of docs) {
        const full = extractNoteRelations(c.id, c.doc);
        const lean = extractNoteRelations(c.id, c.doc, { blockContents: false });
        if (full.some((r) => r.site.startsWith("block."))) withBlockRels++;
        if (lean.length > 0) withOtherRels++;
        if (lean.some((r) => r.site.startsWith("block."))) diffs.push(`${c.id}: block が残っている`);
        if (!sameRelations(lean, withoutBlocks(full))) diffs.push(c.id);
      }
      expect(diffs).toEqual([]);
      expect(docs.length).toBeGreaterThanOrEqual(47);
      // 空振り防止
      expect(withBlockRels).toBeGreaterThanOrEqual(5);
      expect(withOtherRels).toBeGreaterThanOrEqual(15);
    });
  }

  it("blockContents: true・未指定は既定と同じ", () => {
    const c = docsOf(corpus, "app")[0];
    const full = extractNoteRelations(c.id, c.doc);
    expect(sameRelations(extractNoteRelations(c.id, c.doc, {}), full)).toBe(true);
    expect(sameRelations(extractNoteRelations(c.id, c.doc, { blockContents: true }), full)).toBe(true);
  });
});

// ── 合成の乱数 ──

type R = () => number;
function rng(seed: number): R {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: R, p: number) => r() < p;
const many = <T,>(r: R, max: number, f: () => T): T[] => Array.from({ length: Math.floor(r() * (max + 1)) }, f);

const t = (text: string) => ({ type: "text", text, styles: {} });
const IDS = ["f-1", "f-2", "n-1", "n-2", "gen", "pdf:f-9", "url:https://a.example/x", "", "日本語", "😀"];
const URLS = ["media-server://f-m", "https://v.example/", "mailto:a@example.test", "#anchor", "", "pdf:x"];
const OPT = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };

function genBlock(r: R, depth: number, idx: number): Record<string, unknown> {
  const id = chance(r, 0.9) ? `b${depth}-${idx}-${Math.floor(r() * 1e6)}` : "";
  const mk = (type: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, props, content: [], children: [], ...extra });
  let b: Record<string, unknown>;
  switch (Math.floor(r() * 10)) {
    case 0:
      b = mk(pick(r, ["image", "video", "audio", "file", "pdf", "bookmark"]), { url: pick(r, URLS) });
      break;
    case 1:
      b = mk("paragraph", {}, { content: [t("a"), { type: "link", href: pick(r, URLS), content: [t("x"), { type: "link", href: pick(r, URLS), content: [t("y")] }] }, { type: "inlineImage", props: { fileId: pick(r, IDS) } }] });
      break;
    case 2:
      b = mk("table", {}, { content: { type: "tableContent", rows: many(r, 3, () => ({ cells: many(r, 3, () => (chance(r, 0.5) ? [{ type: "link", href: pick(r, URLS), content: [t("c")] }] : { type: "tableCell", content: [{ type: "inlineImage", props: { fileId: pick(r, IDS) } }] })) })) } });
      break;
    case 3:
      b = mk("dataTable", { source: JSON.stringify({ kind: "delimited-file", fileName: "a.csv", fileId: pick(r, IDS), importedAt: "x", options: OPT, ...(chance(r, 0.5) ? { derivation: { kind: "filter", fromFileId: pick(r, IDS), fromFileName: "b.csv", columns: [], conditions: [], sourceRows: 1, resultRows: 1, createdAt: "x" } } : {}) }) });
      break;
    case 4:
      b = mk("meetingTranscript", { fileId: pick(r, IDS), minutesNoteId: pick(r, IDS), memoNoteIds: JSON.stringify(many(r, 3, () => pick(r, IDS))) });
      break;
    case 5: {
      const fid = pick(r, ["f-c", "f-d", "f-e"]);
      b = mk("chart", { config: JSON.stringify({ assetSources: [{ fileId: fid, fileName: "c.csv", options: OPT }], series: many(r, 3, () => ({ sourceBlockId: `asset:${fid}`, yColumn: "y" })) }), sourceBlockId: chance(r, 0.5) ? "" : "tb-1" });
      break;
    }
    case 6:
      b = mk("mcpApp", { snapshotFileId: pick(r, IDS) });
      break;
    case 7:
      b = mk("sharedCitation", { sharedId: pick(r, IDS), citedHash: "h", citedAt: "x", entryType: "note" });
      break;
    default:
      b = mk("paragraph", {}, { content: [t("p")] });
  }
  if (depth < 3 && chance(r, 0.3)) b.children = many(r, 3, (() => { let i = 0; return () => genBlock(r, depth + 1, i++); })());
  return b;
}

function genDoc(r: R): GraphiumDocument {
  const pages = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, pi) => ({
    id: `p${pi}`,
    title: "p",
    blocks: many(r, 6, (() => { let i = 0; return () => genBlock(r, 0, i++); })()),
    labels: {},
    provLinks: many(r, 3, () => ({ id: "l", targetNoteId: pick(r, IDS), ...(chance(r, 0.5) ? { targetBlockId: "tb" } : {}) })),
    knowledgeLinks: many(r, 3, () => ({ id: "k", targetNoteId: pick(r, IDS) })),
    ...(chance(r, 0.5) ? { tableMeta: { t0: { noteLinks: { r1: pick(r, IDS) }, ...(chance(r, 0.5) ? { source: { fileId: "f-ts", kind: "delimited-file" } } : {}) } } } : {}),
  }));
  const doc: Record<string, unknown> = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages };
  if (chance(r, 0.5)) doc.derivedFromNoteId = pick(r, IDS);
  if (chance(r, 0.5)) doc.noteLinks = many(r, 3, () => ({ targetNoteId: pick(r, IDS), sourceBlockId: "sb" }));
  if (chance(r, 0.3)) doc.citedAssetFileIds = many(r, 3, () => pick(r, IDS));
  return doc as unknown as GraphiumDocument;
}

describe("blockContents: false — 合成の乱数文書", () => {
  it(
    `${GENERATED_DOCS} 文書で「既定からブロックの分を除いたもの」と完全に同じ`,
    () => {
      let withBlockRels = 0;
      let withOtherRels = 0;
      const siteKinds = new Set<string>();
      const diffs: number[] = [];
      for (let i = 0; i < GENERATED_DOCS; i++) {
        const doc = genDoc(rng(31_000 + i));
        const before = structuredClone(doc);
        const full = extractNoteRelations("gen", doc);
        const lean = extractNoteRelations("gen", doc, { blockContents: false });
        for (const x of full) if (x.site.startsWith("block.")) siteKinds.add(x.site);
        if (full.some((x) => x.site.startsWith("block."))) withBlockRels++;
        if (lean.length > 0) withOtherRels++;
        if (!sameRelations(lean, withoutBlocks(full)) || !isDeepStrictEqual(doc, before)) diffs.push(i);
      }
      expect(diffs).toEqual([]);
      // 空振り防止: ブロックの関係が実際に生まれていること・5 種類以上の site に届いていること
      expect(withBlockRels).toBeGreaterThan(GENERATED_DOCS * 0.8);
      expect(withOtherRels).toBeGreaterThan(GENERATED_DOCS * 0.8);
      expect(siteKinds.size).toBeGreaterThanOrEqual(6);
    },
    TIMEOUT,
  );
});
