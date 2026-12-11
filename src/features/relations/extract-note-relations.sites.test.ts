// extractNoteRelations の opts.sites の確かめ。
// 決まり: extractNoteRelations(id, doc, { sites }) は、既定の結果を sites.has(r.site) で絞った配列と完全に同じ
// （順・ordinal・pageIndex・attrs・undefined のキーの有無と並びまで）。既定（sites 無し）は変わらない。
//   1. 見本の束の全文書（app / raw）× 全 site を 1 つずつ・乱数の部分集合・空集合・全集合
//   2. 全 site に関係を持つ合成の乱数文書でも同じ
//   3. 指定していない節の欄を読んでいない（Proxy で読んだ欄を数える・getter が呼ばれない）
//   4. blockContents: false との組み合わせは false が勝つ
// 各 it の中で件数を数えて assert する（-t で一部だけ走らせても落ちない）。

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { RELATION_SITE_VALUES, type Relation, type RelationSite } from "../../lib/prov-types";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { extractNoteRelations } from "./extract-note-relations";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const GENERATED_DOCS = 800;
const TIMEOUT = 300_000;
const ALL: readonly RelationSite[] = RELATION_SITE_VALUES;

// ── 比べ方 ──

const UNDEF = "«undefined»";
/** undefined のキーも落とさず、キーの並びのまま直列化する */
function ser(v: unknown): string {
  if (v === undefined) return UNDEF;
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? String(v);
  if (Array.isArray(v)) return `[${v.map(ser).join(",")}]`;
  return `{${Object.keys(v).map((k) => `${JSON.stringify(k)}:${ser((v as Record<string, unknown>)[k])}`).join(",")}}`;
}
const sameRelations = (a: Relation[], b: Relation[]): boolean => isDeepStrictEqual(a, b) && ser(a) === ser(b);

// ── 乱数 ──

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
const many = <T,>(r: R, max: number, f: () => T): T[] => Array.from({ length: 1 + Math.floor(r() * max) }, f);

/** 乱数の部分集合（空集合・全集合は別に確かめる） */
function subsetOf(r: R): Set<RelationSite> {
  const p = 0.1 + r() * 0.5;
  return new Set(ALL.filter(() => r() < p));
}

// ── 全 site に関係を持つ合成文書 ──

const IDS = ["f-1", "f-2", "n-1", "n-2", "gen", "pdf:f-9", "url:https://a.example/x", "chat:c1", "memo:m1", "shared:s1", "日本語", "😀"];
const OPT = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };
const t = (text: string) => ({ type: "text", text, styles: {} });

function genBlock(r: R, i: number): Record<string, unknown> {
  const id = `b${i}-${Math.floor(r() * 1e6)}`;
  const mk = (type: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, props, content: [], children: [], ...extra });
  switch (Math.floor(r() * 9)) {
    case 0:
      return mk(pick(r, ["image", "video", "pdf", "bookmark"]), { url: "media-server://f-m" });
    case 1:
      return mk("paragraph", {}, { content: [t("a"), { type: "link", href: "https://a.example/", content: [t("x")] }, { type: "inlineImage", props: { fileId: pick(r, IDS) } }] });
    case 2:
      return mk("dataTable", { source: JSON.stringify({ kind: "delimited-file", fileName: "a.csv", fileId: pick(r, IDS), importedAt: "x", options: OPT, derivation: { kind: "filter", fromFileId: pick(r, IDS), fromFileName: "b.csv", columns: [], conditions: [], sourceRows: 1, resultRows: 1, createdAt: "x" } }) });
    case 3:
      return mk("meetingTranscript", { fileId: pick(r, IDS), minutesNoteId: pick(r, IDS), memoNoteIds: JSON.stringify([pick(r, IDS)]) });
    case 4:
      return mk("chart", { config: JSON.stringify({ assetSources: [{ fileId: "f-c", fileName: "c.csv", options: OPT }], series: [{ sourceBlockId: "asset:f-c", yColumn: "y" }] }), sourceBlockId: "" });
    case 5:
      return mk("mcpApp", { snapshotFileId: pick(r, IDS), htmlFileId: pick(r, IDS) });
    case 7:
      return mk("python", { code: "x", output: JSON.stringify({ v: 1, ranAt: "2026-12-11T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8", packages: [], stdout: "", stderr: "", repr: "", error: "", images: [{ fileId: pick(r, ["f-1", "f-2", "gen"]), width: 10, height: 10 }] }) });
    case 6:
      return mk("sharedCitation", { sharedId: pick(r, IDS), citedHash: "h", citedAt: "x", entryType: "note" });
    default:
      return mk("paragraph", {}, { content: [t("p")] });
  }
}

function genDoc(r: R): GraphiumDocument {
  const pages = many(r, 3, () => ({
    id: "p",
    title: "p",
    blocks: many(r, 6, () => genBlock(r, Math.floor(r() * 100))),
    labels: {},
    provLinks: many(r, 3, () => ({ id: "l", sourceBlockId: "sb", targetNoteId: pick(r, IDS), targetBlockId: "tb", createdBy: pick(r, ["human", "ai"]), type: "used" })),
    knowledgeLinks: many(r, 3, () => ({ id: "k", targetNoteId: pick(r, IDS), sourceBlockId: "sb" })),
    links: many(r, 2, () => ({ id: "o", type: "used", layer: "prov", sourceBlockId: "sb", targetNoteId: pick(r, IDS), targetBlockId: "tb" })),
    tableMeta: {
      t0: { noteLinks: { r1: pick(r, IDS), r2: pick(r, IDS) }, source: { fileId: pick(r, IDS), kind: "delimited-file", derivation: { kind: "filter", fromFileId: pick(r, IDS), createdAt: "x" } } },
      t1: { noteLinks: { r1: pick(r, IDS) } },
    },
    indexTables: { it0: { r1: pick(r, IDS) } },
    memoQuotes: { q0: { captureId: pick(r, IDS), quotedAt: "x" } },
  }));
  const doc: Record<string, unknown> = {
    version: 6,
    title: "t",
    createdAt: "x",
    modifiedAt: "x",
    pages,
    derivedFromNoteId: pick(r, IDS),
    derivedFromBlockId: "db",
    templateFrom: { sharedId: "tpl", title: "T", usedAt: "x", hash: "h" },
    forkedFrom: { sharedId: "fk", hash: "h", forkedAt: "x", author: "a" },
    importSource: { contentHash: "ch", path: "p", importedAt: "x" },
    sourceUrl: "https://a.example/",
    sourceTitle: "題",
    sourcePdfFileId: "f-1",
    sourceDocumentFileId: "f-3",
    sourceTextFileId: "f-4",
    citedAssetFileIds: many(r, 3, () => pick(r, IDS)),
    partOfPlanNoteId: pick(r, IDS),
    noteContexts: many(r, 2, () => pick(r, ["A", "B/C"])),
    sharedRef: { id: "sh", hash: "h", sharedAt: "x", type: "note" },
    noteLinks: many(r, 3, () => ({ targetNoteId: pick(r, IDS), sourceBlockId: "sb", type: "derived_from" })),
    wikiMeta: {
      kind: pick(r, ["topic", "atom", "claim"]),
      derivedFromNotes: many(r, 3, () => pick(r, IDS)),
      derivedFromClaims: many(r, 3, () => pick(r, IDS)),
      derivedFromChats: many(r, 2, () => pick(r, IDS)),
      citedKnowledgeIds: many(r, 2, () => pick(r, IDS)),
      topicIds: many(r, 2, () => pick(r, IDS)),
      conflictsWith: many(r, 2, () => (chance(r, 0.5) ? pick(r, IDS) : { atomId: pick(r, IDS), note: "x" })),
      relatedAtoms: many(r, 2, () => (chance(r, 0.5) ? pick(r, IDS) : { atomId: pick(r, IDS), score: 1 })),
      reconciledWith: many(r, 2, () => pick(r, IDS)),
    },
    documentProvenance: {
      activities: many(r, 3, () => ({ id: "a", used: many(r, 2, () => pick(r, IDS)) })),
      revisions: many(r, 3, () => ({ id: "r", summary: { paperInputs: [{ sourceFileId: pick(r, IDS), blockId: "b" }], voiceInputs: [{ sourceFileId: pick(r, IDS) }] } })),
    },
  };
  // 一部の欄を落として、文書ごとに持つ site を変える
  for (const k of Object.keys(doc)) if (!["version", "title", "createdAt", "modifiedAt", "pages"].includes(k) && chance(r, 0.2)) delete doc[k];
  return doc as unknown as GraphiumDocument;
}

// ── 1 文書について、決まりが成り立つか ──

type Tally = { checks: number; diffs: string[]; nonEmptySites: Set<string> };
const newTally = (): Tally => ({ checks: 0, diffs: [], nonEmptySites: new Set() });

function checkDoc(tally: Tally, label: string, id: string, doc: GraphiumDocument, r: R): void {
  const full = extractNoteRelations(id, doc);
  for (const x of full) tally.nonEmptySites.add(x.site);
  const sets: [string, ReadonlySet<RelationSite>][] = [
    ...ALL.map((s): [string, ReadonlySet<RelationSite>] => [s, new Set([s])]),
    ["空集合", new Set()],
    ["全集合", new Set(ALL)],
  ];
  for (let k = 0; k < 4; k++) sets.push([`部分集合${k}`, subsetOf(r)]);
  for (const [name, sites] of sets) {
    tally.checks++;
    const got = extractNoteRelations(id, doc, { sites });
    if (!sameRelations(got, full.filter((x) => sites.has(x.site)))) tally.diffs.push(`${label} ${name}`);
    // false が勝つ: ブロックの site は出ない
    const lean = extractNoteRelations(id, doc, { sites, blockContents: false });
    if (!sameRelations(lean, full.filter((x) => sites.has(x.site) && !x.site.startsWith("block.")))) tally.diffs.push(`${label} ${name} blockContents:false`);
  }
  // 既定は変わらない（sites 無し・undefined）
  if (!sameRelations(extractNoteRelations(id, doc, { sites: undefined }), full)) tally.diffs.push(`${label} sites:undefined`);
}

describe("sites — 既定の結果を site で絞ったものと完全に同じ", () => {
  for (const route of ROUTES) {
    it(`見本の束の全文書（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const tally = newTally();
      docs.forEach((c, i) => checkDoc(tally, `${route}:${c.id}`, c.id, c.doc, rng(500 + i)));
      expect(tally.diffs).toEqual([]);
      expect(docs.length).toBeGreaterThanOrEqual(47);
      // 空振り防止: 束だけで 15 種類以上の site に関係がある・十分な回数を比べた
      expect(tally.nonEmptySites.size).toBeGreaterThanOrEqual(15);
      expect(tally.checks).toBeGreaterThan(docs.length * (ALL.length + 2));
    });
  }

  it(
    `全 site に関係を持つ合成の乱数 ${GENERATED_DOCS} 文書`,
    () => {
      const tally = newTally();
      for (let i = 0; i < GENERATED_DOCS; i++) {
        const doc = genDoc(rng(77_000 + i));
        const before = structuredClone(doc);
        checkDoc(tally, `gen#${i}`, "gen", doc, rng(i));
        if (!isDeepStrictEqual(doc, before)) tally.diffs.push(`gen#${i} 入力が書き換わった`);
      }
      expect(tally.diffs).toEqual([]);
      // 空振り防止: 全 site に届いている
      expect([...ALL].filter((s) => !tally.nonEmptySites.has(s))).toEqual([]);
      expect(tally.checks).toBeGreaterThan(GENERATED_DOCS * (ALL.length + 2));
    },
    TIMEOUT,
  );

  it("sites 無し・空の opts は既定と同じで、sites の空集合は何も返さない", () => {
    const c = docsOf(corpus, "app")[0];
    const full = extractNoteRelations(c.id, c.doc);
    expect(sameRelations(extractNoteRelations(c.id, c.doc, {}), full)).toBe(true);
    expect(extractNoteRelations(c.id, c.doc, { sites: new Set() })).toEqual([]);
  });
});

// ── 指定していない節の欄を読んでいない ──

/** site が読んでよい欄（doc の直下 / page の直下）。ここに無い欄を読んだら、指定していない節を読んだことになる */
function allowedReads(site: RelationSite): { top: string[]; page: string[] } {
  if (site.startsWith("doc.")) {
    const key = site.slice(4);
    // 同じ site の attrs になる欄（derivedFromBlockId・題・取得日時・ファイル名）は読んでよい
    const attrs: Record<string, string[]> = {
      "doc.derivedFromNoteId": ["derivedFromBlockId"],
      "doc.sourceUrl": ["sourceTitle", "sourceFetchedAt"],
      "doc.sourcePdfFileId": ["sourcePdfName"],
      "doc.sourceDocumentFileId": ["sourceDocumentName"],
    };
    return { top: [key, ...(attrs[site] ?? [])], page: [] };
  }
  if (site.startsWith("wikiMeta.")) return { top: ["wikiMeta"], page: [] };
  if (site.startsWith("documentProvenance.")) return { top: ["documentProvenance"], page: [] };
  if (site.startsWith("block.")) return { top: ["pages"], page: ["blocks"] };
  if (site === "page.tableMeta.noteLinks" || site === "page.tableMeta.source" || site === "page.tableMeta.source.derivation") return { top: ["pages"], page: ["tableMeta"] };
  const pageKey = site.slice(5); // page.provLinks など
  return { top: ["pages"], page: [pageKey] };
}

/** doc と各 page を Proxy で包み、読んだ欄の名前を集める */
function spied(doc: GraphiumDocument): { doc: GraphiumDocument; top: Set<string>; page: Set<string> } {
  const top = new Set<string>();
  const page = new Set<string>();
  const wrapPage = (p: unknown) =>
    typeof p === "object" && p !== null
      ? new Proxy(p as object, {
          get(target, key, recv) {
            if (typeof key === "string") page.add(key);
            return Reflect.get(target, key, recv);
          },
        })
      : p;
  const d = doc as unknown as Record<string, unknown>;
  const proxy = new Proxy(d, {
    get(target, key, recv) {
      if (typeof key === "string") top.add(key);
      const v = Reflect.get(target, key, recv);
      return key === "pages" && Array.isArray(v) ? v.map(wrapPage) : v;
    },
  });
  return { doc: proxy as unknown as GraphiumDocument, top, page };
}

describe("sites — 指定していない節の欄は読まない", () => {
  it(
    "全 site を 1 つずつ: 読んだ欄が、その site の欄だけに収まる",
    () => {
      const docs = [...Array.from({ length: 40 }, (_, i) => genDoc(rng(91_000 + i))), ...docsOf(corpus, "app").map((c) => c.doc), ...docsOf(corpus, "raw").map((c) => c.doc)];
      const violations: string[] = [];
      let reads = 0;
      for (const site of ALL) {
        const ok = allowedReads(site);
        for (const doc of docs) {
          const s = spied(doc);
          extractNoteRelations("gen", s.doc, { sites: new Set([site]) });
          reads += s.top.size + s.page.size;
          for (const k of s.top) if (!ok.top.includes(k)) violations.push(`${site}: 文書の ${k} を読んだ`);
          for (const k of s.page) if (!ok.page.includes(k)) violations.push(`${site}: ページの ${k} を読んだ`);
        }
      }
      expect([...new Set(violations)]).toEqual([]);
      expect(reads).toBeGreaterThan(1_000);
    },
    TIMEOUT,
  );

  it("空集合: 何の欄も読まない", () => {
    const s = spied(genDoc(rng(1)));
    expect(extractNoteRelations("gen", s.doc, { sites: new Set() })).toEqual([]);
    expect([...s.top, ...s.page]).toEqual([]);
  });

  it("sites が doc.sourcePdfFileId だけなら、documentProvenance・tableMeta・wikiMeta の getter は 1 回も呼ばれない", () => {
    const counts = { documentProvenance: 0, wikiMeta: 0, tableMeta: 0, links: 0, pages: 0 };
    const page: Record<string, unknown> = { id: "p", title: "p", blocks: [], labels: {} };
    for (const k of ["tableMeta", "links"] as const) {
      Object.defineProperty(page, k, {
        enumerable: true,
        get() {
          counts[k]++;
          throw new Error(`読んではいけない: page.${k}`);
        },
      });
    }
    const doc: Record<string, unknown> = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", sourcePdfFileId: "f-1" };
    Object.defineProperty(doc, "pages", { enumerable: true, get: () => (counts.pages++, [page]) });
    for (const k of ["documentProvenance", "wikiMeta"] as const) {
      Object.defineProperty(doc, k, {
        enumerable: true,
        get() {
          counts[k]++;
          throw new Error(`読んではいけない: ${k}`);
        },
      });
    }
    const got = extractNoteRelations("gen", doc as unknown as GraphiumDocument, { sites: new Set<RelationSite>(["doc.sourcePdfFileId"]) });
    expect(got).toHaveLength(1);
    expect(counts).toEqual({ documentProvenance: 0, wikiMeta: 0, tableMeta: 0, links: 0, pages: 0 });
    // 対照: 既定で呼ぶと、読んでしまう（getter が実際に効いている）
    expect(() => extractNoteRelations("gen", doc as unknown as GraphiumDocument)).toThrow();
    expect(counts.pages + counts.tableMeta + counts.links + counts.wikiMeta + counts.documentProvenance).toBeGreaterThan(0);
  });

  it("読む site の節の getter だけが呼ばれる（tableMeta の noteLinks を指定 → wikiMeta・documentProvenance は 0 回）", () => {
    const counts = { documentProvenance: 0, wikiMeta: 0, tableMeta: 0 };
    const page: Record<string, unknown> = { id: "p", title: "p", blocks: [] };
    Object.defineProperty(page, "tableMeta", { enumerable: true, get: () => (counts.tableMeta++, { t0: { noteLinks: { r1: "n-1" } } }) });
    const doc: Record<string, unknown> = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages: [page] };
    for (const k of ["documentProvenance", "wikiMeta"] as const) {
      Object.defineProperty(doc, k, { enumerable: true, get: () => (counts[k]++, {}) });
    }
    const got = extractNoteRelations("gen", doc as unknown as GraphiumDocument, { sites: new Set<RelationSite>(["page.tableMeta.noteLinks"]) });
    expect(got).toHaveLength(1);
    expect(counts.tableMeta).toBe(1);
    expect(counts.wikiMeta).toBe(0);
    expect(counts.documentProvenance).toBe(0);
  });

  it("wikiMeta の 2 欄だけを指定すると、ほかの wikiMeta の欄の getter は呼ばれない", () => {
    let other = 0;
    const meta: Record<string, unknown> = { kind: "topic", derivedFromClaims: ["c-1"], derivedFromNotes: ["pdf:f-1"] };
    for (const k of ["derivedFromChats", "citedKnowledgeIds", "topicIds", "conflictsWith", "relatedAtoms", "reconciledWith"]) {
      Object.defineProperty(meta, k, { enumerable: true, get: () => (other++, ["x"]) });
    }
    const doc = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages: [], wikiMeta: meta } as unknown as GraphiumDocument;
    const got = extractNoteRelations("gen", doc, { sites: new Set<RelationSite>(["wikiMeta.derivedFromClaims", "wikiMeta.derivedFromNotes"]) });
    expect(got.map((x) => x.site)).toEqual(["wikiMeta.derivedFromNotes", "wikiMeta.derivedFromClaims"]);
    expect(other).toBe(0);
  });

  it("ブロックの site が無ければ、page.blocks を読まない。blockContents: false なら sites にあっても読まない", () => {
    const counts = { blocks: 0 };
    const page: Record<string, unknown> = { id: "p", title: "p", provLinks: [{ id: "l", targetNoteId: "n-1", sourceBlockId: "sb" }] };
    Object.defineProperty(page, "blocks", { enumerable: true, get: () => (counts.blocks++, [{ id: "b", type: "image", props: { url: "u" }, content: [], children: [] }]) });
    const doc = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages: [page] } as unknown as GraphiumDocument;
    expect(extractNoteRelations("gen", doc, { sites: new Set<RelationSite>(["page.provLinks"]) })).toHaveLength(1);
    expect(counts.blocks).toBe(0);
    expect(extractNoteRelations("gen", doc, { sites: new Set<RelationSite>(["block.props.url"]), blockContents: false })).toEqual([]);
    expect(counts.blocks).toBe(0);
    expect(extractNoteRelations("gen", doc, { sites: new Set<RelationSite>(["block.props.url"]) })).toHaveLength(1);
    expect(counts.blocks).toBeGreaterThan(0);
  });
});
