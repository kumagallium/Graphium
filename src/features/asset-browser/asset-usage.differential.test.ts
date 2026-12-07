// 素材の使用先の読み手の突き合わせ（新旧）。
//
// collectAssetUsage は、形が整っている文書（hasWellFormedAssetUsageFields が true）だけ関係の抽出から
// mediaMap・docRefIds を組み、そうでなければ前の読み方（extractMediaFromBlocks・
// collectSourceAssetFileIdsFromDoc）のまま読む。どんな入力でも、出力（Map・Set の挿入順まで、
// 例外のメッセージを含む）が前の読み方と同じであることを、次で確かめる:
//   (a) 見本の束の全文書 × app / raw の両経路（壊していない文書は全部「形が整っている」）
//   (b) テストの中で合成した文書（各ブロック種・表のセル 2 形・入れ子・同じ URL の重なり・2 ページ目・
//       tableMeta だけ fileId／だけ derivation・版ごとの paper/voice・derivedFromNotes の各接頭辞）
//   (c) 束の各文書を、乱数の種を固定して壊した変種（文書の欄とブロックの木の両方。4 万個以上）
//   (d) 判定を常に true にした対照（判定が実際に効いていること）
//   (e) 整った形を乱数で大量に作った文書（2 万以上。前の読み方へ落ちず、新しい経路で一致すること）
//   (f) syncUsedIn に両方を渡した結果（usedIn の blockId まで）

import { isDeepStrictEqual } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { baseMediaIndex } from "../../test-support/relation-corpus/media-captures";
import { extractNoteRelations } from "../relations/extract-note-relations";
import {
  docRefIdsFromRelations,
  hasWellFormedAssetUsageFields,
  mediaMapFromRelations,
} from "./asset-usage-from-relations";
import {
  collectAssetUsage,
  collectDocAssetRefs,
  collectSourceAssetFileIdsFromDoc,
  extractMediaFromBlocks,
  syncUsedIn,
} from "./media-index";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const VARIANTS_PER_DOC = 450;
const GENERATED_DOCS = 24_000;
const TIMEOUT = 180_000;

// ── 比べる対象 ──

type Usage = { mediaMap: Map<string, string>; docRefIds: Set<string> };
type Outcome = { value: { media: [string, string][]; refs: string[] } } | { threw: string };

/** 前の読み方（呼び出し元が書いていた 2 行と同じ） */
function legacyUsage(doc: GraphiumDocument): Usage {
  const d = doc as never as { pages: { blocks?: unknown[] }[] };
  const mediaMap = d.pages[0] ? extractMediaFromBlocks((d.pages[0].blocks as never) || []) : new Map<string, string>();
  const docRefIds = collectSourceAssetFileIdsFromDoc(doc as never);
  return { mediaMap, docRefIds };
}

/** 判定を無視して、新しい経路を直接呼ぶ */
function directUsage(noteId: string, doc: GraphiumDocument): Usage {
  const rels = extractNoteRelations(noteId, doc);
  return { mediaMap: mediaMapFromRelations(rels), docRefIds: docRefIdsFromRelations(rels) };
}

const run = (fn: () => Usage): Outcome => {
  try {
    const u = fn();
    return { value: { media: [...u.mediaMap.entries()], refs: [...u.docRefIds] } };
  } catch (e) {
    return { threw: String((e as Error)?.message ?? e) };
  }
};

const same = (a: Outcome, b: Outcome): boolean => {
  if ("threw" in a || "threw" in b) return "threw" in a && "threw" in b && a.threw === b.threw;
  return isDeepStrictEqual(a.value, b.value);
};

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 集計（全部のテストの合計。最後のテストで確かめる） */
const totals = {
  variants: 0,
  /** 壊した変種（(c)）の数 */
  broken: 0,
  brokenNewPath: 0,
  brokenFallback: 0,
  newPath: 0,
  fallback: 0,
  legacyThrew: 0,
  /** 壊した結果、元の文書と出力が変わった変種 */
  outputChanged: 0,
  /** 判定を無視すると前の読み方と違う出力になった変種（判定が防いだ差） */
  guardedDiffs: 0,
  /** 判定が true なのに違った（0 のはず） */
  diffsWhileWellFormed: 0,
  /** 入口が前の読み方と違った（0 のはず） */
  entryDiffs: 0,
};

type Diff = { label: string; legacy: Outcome; entry: Outcome };

function checkDoc(noteId: string, doc: GraphiumDocument, label: string, base?: Outcome): { diff: Diff | null; wellFormed: boolean } {
  const wellFormed = hasWellFormedAssetUsageFields(doc);
  const legacy = run(() => legacyUsage(doc));
  const entry = run(() => collectAssetUsage(noteId, doc as never));
  const direct = run(() => directUsage(noteId, doc));
  totals.variants++;
  if (wellFormed) totals.newPath++;
  else totals.fallback++;
  if ("threw" in legacy) totals.legacyThrew++;
  if (!same(legacy, direct)) {
    totals.guardedDiffs++;
    if (wellFormed) totals.diffsWhileWellFormed++;
  }
  if (base && !same(base, legacy)) totals.outputChanged++;
  const ok = same(legacy, entry);
  if (!ok) totals.entryDiffs++;
  return { diff: ok ? null : { label, legacy, entry }, wellFormed };
}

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

// ── (a) 見本の束の全文書 ──

describe("突き合わせ (a): 見本の束の全文書", () => {
  for (const route of ROUTES) {
    it(`前の読み方と同じ出力で、全部「形が整っている」（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const diffs: Diff[] = [];
      const notWellFormed: string[] = [];
      let withMedia = 0;
      let withRefs = 0;
      for (const c of docs) {
        const r = checkDoc(c.id, c.doc, `${route}:${c.id}`);
        if (r.diff) diffs.push(r.diff);
        if (!r.wellFormed) notWellFormed.push(c.id);
        const u = legacyUsage(c.doc);
        if (u.mediaMap.size > 0) withMedia++;
        if (u.docRefIds.size > 0) withRefs++;
      }
      expect(diffs).toEqual([]);
      expect(notWellFormed).toEqual([]);
      expect(docs.length).toBeGreaterThanOrEqual(47);
      // 空振りでないこと（出力が空の文書ばかりを比べていない）
      expect(withMedia).toBeGreaterThanOrEqual(3);
      expect(withRefs).toBeGreaterThanOrEqual(10);
    });
  }

  it("collectDocAssetRefs は collectAssetUsage の docRefIds と同じ（順まで）", () => {
    for (const c of docsOf(corpus, "app")) {
      expect([...collectDocAssetRefs(c.id, c.doc as never)]).toEqual([...collectSourceAssetFileIdsFromDoc(c.doc as never)]);
    }
  });
});

// ── (b) 合成した文書 ──

const OPT = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };
const t = (text: string) => ({ type: "text", text, styles: {} });
const lk = (href: string, ...c: unknown[]) => ({ type: "link", href, content: c });
const img = (fileId: string) => ({ type: "inlineImage", props: { fileId } });
const blk = (id: string, type: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  props,
  content: [],
  children: [],
  ...extra,
});
const tableSource = (fileId?: string, from?: string) =>
  JSON.stringify({
    kind: "delimited-file",
    fileName: "a.csv",
    ...(fileId ? { fileId } : {}),
    importedAt: "x",
    options: OPT,
    ...(from ? { derivation: { kind: "filter", fromFileId: from, fromFileName: "b.csv", columns: [], conditions: [], sourceRows: 1, resultRows: 1, createdAt: "x" } } : {}),
  });
const chartConfig = (...fileIds: string[]) =>
  JSON.stringify({
    assetSources: fileIds.map((f) => ({ fileId: f, fileName: `${f}.csv`, options: OPT })),
    series: fileIds.map((f) => ({ sourceBlockId: `asset:${f}`, yColumn: "y" })),
  });
const mkDoc = (pages: unknown[][], extra: Record<string, unknown> = {}) =>
  ({
    version: 6,
    title: "t",
    createdAt: "x",
    modifiedAt: "x",
    pages: pages.map((blocks, i) => ({ id: `p${i}`, title: "p", blocks, labels: {}, provLinks: [], knowledgeLinks: [] })),
    ...extra,
  }) as unknown as GraphiumDocument;

/** 各ブロック種・表のセル 2 形・入れ子・同じ URL の重なりを 1 ページに */
function fullPage(prefix: string): unknown[] {
  return [
    blk(`${prefix}p`, "paragraph", {}, { content: [t("a"), lk("https://a.example/", t("x"), lk("https://n.example/")), img("f-i1")] }),
    blk(`${prefix}im`, "image", { url: "media-server://f-m" }, { children: [blk(`${prefix}im2`, "video", { url: "https://v.example/" }), blk(`${prefix}dup`, "image", { url: "media-server://f-m" })] }),
    blk(`${prefix}tb`, "table", {}, {
      content: {
        type: "tableContent",
        rows: [{ cells: [[lk("https://cell.example/"), img("f-i2")], { type: "tableCell", content: [img("f-i3"), lk("https://cell2.example/")] }, [lk("https://a.example/")]] }, { cells: [] }],
      },
    }),
    blk(`${prefix}dt`, "dataTable", { source: tableSource("f-d1", "f-from1") }),
    blk(`${prefix}dt2`, "dataTable", { source: tableSource(undefined, "f-from2") }),
    blk(`${prefix}dt3`, "dataTable", { source: tableSource("f-d3") }),
    blk(`${prefix}mt`, "meetingTranscript", { fileId: "f-a", minutesNoteId: "n-1", memoNoteIds: JSON.stringify(["n-2"]) }),
    blk(`${prefix}ch`, "chart", { config: chartConfig("f-c1", "f-c2"), sourceBlockId: "" }),
    blk(`${prefix}mc`, "mcpApp", { snapshotFileId: "f-s", htmlFileId: "f-h" }),
    blk(`${prefix}sc`, "sharedCitation", { sharedId: "sh", citedHash: "h", citedAt: "x", entryType: "note" }),
    blk(`${prefix}bk`, "bookmark", { url: "https://bm.example/", title: "b" }, { content: [lk("https://bm.example/"), lk("https://a.example/")] }),
    blk(`${prefix}cl`, "columnList", {}, {
      children: [
        blk(`${prefix}c0`, "column", {}, { children: [blk(`${prefix}deep`, "pdf", { url: "media-server://f-p" }, { content: [lk("https://deep.example/", img("f-i4"))], children: [blk(`${prefix}deeper`, "paragraph", {}, { content: [lk("https://deeper.example/")] })] })] }),
        blk(`${prefix}c1`, "column", {}, { children: [blk(`${prefix}f`, "file", { url: "media-server://f-file" })] }),
      ],
    }),
  ];
}

function syntheticDocs(): { id: string; doc: GraphiumDocument }[] {
  const page = fullPage("a-");
  const rev = (id: string, paper: string[], voice: string[]) => ({
    id,
    summary: { paperInputs: paper.map((f) => ({ blockId: "b", sourceFileId: f })), voiceInputs: voice.map((f) => ({ blockId: "b", sourceFileId: f })) },
  });
  const docExtra = {
    sourcePdfFileId: "f-src-pdf",
    sourceDocumentFileId: "f-src-doc",
    sourceTextFileId: "f-src-txt",
    sourceUrl: "https://src.example/",
    citedAssetFileIds: ["f-cited-1", "url:https://cited.example/", "f-cited-1", "pdf:f-x"],
    wikiMeta: {
      derivedFromNotes: [
        "url:https://k1.example/",
        "document:f-doc-1",
        "pdf:f-pdf-1",
        "conversation:conv-claude-code-abc123",
        "conversation:conv-claude-code-",
        "conversation:other",
        "pdf:f-pdf-2",
        "document:",
        "pdf:",
        "url:",
        "chat:12345",
        "memo:m1",
        "shared:s1",
        "data:d1",
        "image:i1",
        "note-plain",
        "url:https://k2.example/",
      ],
    },
    documentProvenance: {
      activities: [],
      agents: [],
      revisions: [rev("r0", ["f-p0a"], ["f-v0"]), rev("r1", [], ["f-v1"]), rev("r2", ["f-p2"], []), rev("r3", ["f-p3a", "f-p3b"], ["f-v3a", "f-v3b"])],
    },
  };
  const tm = (entries: [string, unknown][]) => Object.fromEntries(entries);
  const src = (fileId?: string, from?: string) => ({ kind: "delimited-file", fileName: "x.csv", ...(fileId ? { fileId } : {}), importedAt: "x", options: OPT, ...(from ? { derivation: { kind: "filter", fromFileId: from } } : {}) });
  const full = mkDoc([page, fullPage("b-")], docExtra);
  // ページごと・表ごと・版ごとの順が効くように、tableMeta を 2 ページに置く
  (full.pages[0] as never as { tableMeta: unknown }).tableMeta = tm([
    ["t0", { source: src(undefined, "f-t0-from") }],
    ["t1", { source: src("f-t1") }],
    ["t2", { source: src("f-t2", "f-t2-from") }],
    ["t3", { noteLinks: {} }],
    ["t4", { source: src("f-t4") }],
  ]);
  (full.pages[1] as never as { tableMeta: unknown }).tableMeta = tm([["u0", { source: src("f-u0", "f-u0-from") }]]);
  return [
    { id: "syn-full", doc: full },
    { id: "syn-one-page", doc: mkDoc([page]) },
    { id: "syn-second-page-only", doc: mkDoc([[blk("only", "paragraph")], page]) },
    { id: "syn-empty-pages", doc: mkDoc([]) },
    { id: "syn-empty-page", doc: mkDoc([[]]) },
    { id: "syn-tablemeta-only", doc: (() => { const d = mkDoc([[blk("x", "paragraph")]]); (d.pages[0] as never as { tableMeta: unknown }).tableMeta = tm([["a", { source: src("f-only") }], ["b", { source: src(undefined, "f-only-from") }]]); return d; })() },
    { id: "syn-prefixes", doc: mkDoc([[blk("x", "paragraph")]], { wikiMeta: docExtra.wikiMeta }) },
    { id: "syn-revisions", doc: mkDoc([[blk("x", "paragraph")]], { documentProvenance: docExtra.documentProvenance }) },
    { id: "syn-same-url-overlap", doc: mkDoc([[
      blk("o1", "paragraph", {}, { content: [lk("https://same.example/")], children: [blk("o2", "image", { url: "https://same.example/" }), blk("o3", "paragraph", {}, { content: [lk("https://same.example/"), lk("https://other.example/")] })] }),
      blk("o4", "bookmark", { url: "https://same.example/" }, { content: [lk("https://other.example/")] }),
    ]]) },
  ];
}

describe("突き合わせ (b): 合成した文書", () => {
  const docs = syntheticDocs();
  for (const { id, doc } of docs) {
    it(`${id}: 前の読み方と同じ出力で、形が整っている`, () => {
      const r = checkDoc(id, clone(doc), id);
      expect(r.diff).toBeNull();
      expect(r.wellFormed).toBe(true);
    });
  }

  it("順が効く文書で、参照の数が十分ある（空振り防止）", () => {
    const u = legacyUsage(docs[0].doc);
    expect(u.docRefIds.size).toBeGreaterThanOrEqual(38);
    expect(u.mediaMap.size).toBeGreaterThan(8);
    // 挿入順が、前の読み方の決まり順になっている（版ごと・表ごと・データ表のブロックごと）
    const refs = [...u.docRefIds];
    expect(refs.indexOf("f-p0a")).toBeLessThan(refs.indexOf("f-v0"));
    expect(refs.indexOf("f-v0")).toBeLessThan(refs.indexOf("f-v1"));
    expect(refs.indexOf("f-t0-from")).toBeLessThan(refs.indexOf("f-t1"));
    expect(refs.indexOf("f-d1")).toBeLessThan(refs.indexOf("f-from1"));
    expect(refs.indexOf("f-from1")).toBeLessThan(refs.indexOf("f-from2"));
    expect(refs.indexOf("f-from2")).toBeLessThan(refs.indexOf("f-d3"));
  });

  it("行内要素の入れ子の深さ: 前の読み方と同じ出力。深すぎる文書は前の読み方へ回る", () => {
    const nest = (depth: number) => {
      let inner: unknown = img("f-deep");
      for (let i = 0; i < depth; i++) inner = lk(`https://l${i % 3}.example/`, inner);
      return mkDoc([[blk("d", "paragraph", {}, { content: [inner] })]]);
    };
    for (const depth of [1, 50, 300, 390]) {
      const doc = nest(depth);
      expect(hasWellFormedAssetUsageFields(doc)).toBe(true);
      expect(checkDoc("deep", doc, `depth-${depth}`).diff).toBeNull();
    }
    for (const depth of [401, 480, 499, 500, 501, 520, 800]) {
      const doc = nest(depth);
      expect(hasWellFormedAssetUsageFields(doc)).toBe(false);
      expect(checkDoc("deep", doc, `depth-${depth}`).diff).toBeNull();
    }
    // 抽出が 500 段で打ち切る（前の読み方は届く）ので、判定を無視すると差が出る
    expect(same(run(() => legacyUsage(nest(520))), run(() => directUsage("deep", nest(520))))).toBe(false);
  });

  it("読む値が文字列でない形・巨大な配列は前の読み方へ回る（出力は同じ）", () => {
    const numericSource = JSON.stringify({ kind: "delimited-file", fileName: "a.csv", fileId: 5, importedAt: "x", options: OPT, derivation: { kind: "filter", fromFileId: 7 } });
    const docs: GraphiumDocument[] = [
      mkDoc([[blk("d", "dataTable", { source: numericSource })]]),
      mkDoc([[blk("d", "dataTable", { source: JSON.stringify({ kind: "delimited-file", fileName: "a.csv", importedAt: "x", options: OPT, derivation: "x" }) })]]),
      mkDoc([[blk("m", "meetingTranscript", { fileId: 5 })]]),
      mkDoc([[blk("m", "mcpApp", { snapshotFileId: 5 })]]),
      mkDoc([[blk("m", "mcpApp", { htmlFileId: 5 })]]),
      mkDoc([[blk("c", "chart", { config: 5 })]]),
      mkDoc([[blk("p", "paragraph", {}, { content: [img(5 as never)] })]]),
      // 前の読み方は配列を push(...) で広げるので、巨大な本文では RangeError になりうる
      mkDoc([[blk("big", "paragraph", {}, { content: Array.from({ length: 300_000 }, () => t("x")) })]]),
    ];
    for (const d of docs) {
      expect(hasWellFormedAssetUsageFields(d)).toBe(false);
      expect(checkDoc("x", d, "nonstring").diff).toBeNull();
    }
    // 数値の fileId は、前の読み方が Set に入れる（抽出は文字列だけを読む）ので、判定を無視すると差が出る
    expect(same(run(() => legacyUsage(docs[0])), run(() => directUsage("x", docs[0])))).toBe(false);
  });

  it("children の入れ子の深さ: 200 段までは新しい経路。超えたら前の読み方（同じ結果か同じ例外）", () => {
    const chain = (depth: number) => {
      let inner: unknown = blk("leaf", "image", { url: "https://leaf.example/" }, { content: [lk("https://leaf-link.example/", img("f-leaf"))] });
      for (let i = 0; i < depth; i++) inner = blk(`n${i}`, "paragraph", i % 7 === 0 ? { } : {}, { content: [lk(`https://l${i % 5}.example/`)], children: [inner] });
      return mkDoc([[inner]]);
    };
    for (const depth of [150]) {
      const doc = chain(depth);
      expect(hasWellFormedAssetUsageFields(doc)).toBe(true);
      expect(checkDoc("chain", doc, `chain-${depth}`).diff).toBeNull();
    }
    {
      const doc = chain(250);
      expect(hasWellFormedAssetUsageFields(doc)).toBe(false);
      expect(checkDoc("chain", doc, "chain-250").diff).toBeNull();
    }
    // もっと深い鎖は、前の読み方そのものの再帰の限界が実行のたびに揺れる（同じ入力で通ったり RangeError に
    // なったりする）。ここでは「前の読み方へ回る」ことだけを見る（回れば、動くのは前の読み方そのもの）
    for (const depth of [2_000, 6_000]) {
      expect(hasWellFormedAssetUsageFields(chain(depth))).toBe(false);
    }
  });

  it("3 件: dataTable の fileId が数値・表のセルの配列と tableCell の content が 2 万 1 個以上 → 前の読み方（同じ結果か同じ例外）", () => {
    const big = () => Array.from({ length: 20_001 }, () => t("x"));
    const docs: GraphiumDocument[] = [
      mkDoc([[blk("d", "dataTable", { source: JSON.stringify({ fileName: "a.csv", options: { headerRow: 1, endRow: 3 }, fileId: 5 }) })]]),
      mkDoc([[blk("t", "table", {}, { content: { type: "tableContent", rows: [{ cells: [big()] }] } })]]),
      mkDoc([[blk("t", "table", {}, { content: { type: "tableContent", rows: [{ cells: [{ type: "tableCell", content: big() }] }] } })]]),
    ];
    for (const d of docs) {
      expect(hasWellFormedAssetUsageFields(d)).toBe(false);
      expect(checkDoc("x", d, "three").diff).toBeNull();
    }
  });

  it("例外: 前の読み方が投げる形では、同じ例外が出る", () => {
    const docs: GraphiumDocument[] = [
      mkDoc([[null as never]]),
      mkDoc([[blk("a", "paragraph", {}, { children: [null as never] })]]),
      mkDoc([[blk("a", "paragraph", {}, { content: { type: "tableContent", rows: [{ cells: 5 }] } })]]),
      { title: "t", pages: [null] } as never,
      { title: "t" } as never,
      { title: "t", pages: [{ blocks: 5 }] } as never,
    ];
    for (const d of docs) {
      const legacy = run(() => legacyUsage(d));
      const entry = run(() => collectAssetUsage("x", d as never));
      expect(same(legacy, entry)).toBe(true);
    }
    expect(docs.filter((d) => "threw" in run(() => legacyUsage(d))).length).toBeGreaterThanOrEqual(4);
  });
});

// ── (c) 壊した変種 ──

type Slot = { parent: Record<string | number, unknown>; key: string | number; path: string };

/** 読み手が読む欄（文書の直下） */
const DOC_FIELDS = ["sourcePdfFileId", "sourceDocumentFileId", "sourceTextFileId", "sourceUrl", "citedAssetFileIds", "wikiMeta", "documentProvenance", "pages"];

/** 文書の欄とブロックの木・tableMeta の中を歩いて、壊す場所を集める */
function slotsIn(doc: GraphiumDocument): Slot[] {
  const out: Slot[] = [];
  const walk = (parent: Record<string | number, unknown>, key: string | number, path: string, depth: number) => {
    out.push({ parent, key, path });
    const v = parent[key];
    if (depth <= 0 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) v.forEach((_, i) => walk(v as unknown as Record<number, unknown>, i, `${path}[]`, depth - 1));
    else for (const k of Object.keys(v)) walk(v as Record<string, unknown>, k, `${path}.${k}`, depth - 1);
  };
  const d = doc as unknown as Record<string, unknown>;
  for (const k of DOC_FIELDS) if (k in d) walk(d, k, k, k === "pages" ? 9 : 5);
  return out;
}

const BLOCK_TYPES = ["image", "video", "audio", "file", "pdf", "bookmark", "dataTable", "meetingTranscript", "chart", "mcpApp", "sharedCitation", "paragraph", "table", "columnList", "inlineImage", "link", "tableCell"];
const ID_POOL = ["f-1", "f-2", "pdf:f-1", "document:f-3", "url:https://a.example/", "url:", "pdf:", "conversation:conv-claude-code-abc123", "conversation:conv-claude-code-", "chat:1", "memo:m", "", "  x  ", "bad\ud800id", "https://a.example/", "media-server://f-1", "asset:f-1", "f-from", "f-d"];
const WEIRD: unknown[] = [null, 5, "文字列", [], ["a"], [[null]], {}, { x: 1 }, true, false, 0, "", "{壊れた", '{"series":5,"assetSources":"x"}', '{"series":[null,5,{"sourceBlockId":5},{"sourceBlockId":"asset:z","yColumn":"y"}],"assetSources":[null,{"fileId":"q"}]}', "[1,2", { rows: "x" }, { rows: [null, { cells: "x" }, { cells: [null, [null], { content: 5 }] }] }, { type: "link", href: 5 }, { type: "link", href: "https://w.example/", content: [{ type: "inlineImage", props: { fileId: "f-w" } }] }, { type: "inlineImage", props: { fileId: 5 } }, ...ID_POOL];

/** 1 つの壊し方を、場所に当てる */
function mutate(r: () => number, doc: GraphiumDocument): void {
  const slots = slotsIn(doc);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const roll = r();
  if (roll < 0.1) {
    // 文書の欄そのものを、読み手が読む形で足す・差し替える
    const d = doc as unknown as Record<string, unknown>;
    const k = pick(["sourcePdfFileId", "sourceDocumentFileId", "sourceTextFileId", "sourceUrl"]);
    d[k] = pick(ID_POOL);
    if (r() < 0.5) d.citedAssetFileIds = [pick(ID_POOL), pick(ID_POOL)];
    if (r() < 0.5) d.wikiMeta = { derivedFromNotes: [pick(ID_POOL), pick(ID_POOL), pick(ID_POOL)] };
    return;
  }
  if (slots.length === 0) return;
  const s = pick(slots);
  const cur = s.parent[s.key];
  if (roll < 0.4) {
    s.parent[s.key] = pick(WEIRD);
  } else if (roll < 0.55 && typeof cur === "string") {
    // 文字列を、衝突を起こしやすい候補へ（形は整ったまま、中身だけ違う）
    s.parent[s.key] = pick(ID_POOL);
  } else if (roll < 0.65) {
    // ブロックの種類・行内要素の種類を、別の種類にする（props を別の読み方で読ませる）
    if (cur && typeof cur === "object" && !Array.isArray(cur)) (cur as Record<string, unknown>).type = pick(BLOCK_TYPES);
    else s.parent[s.key] = pick(BLOCK_TYPES);
  } else if (roll < 0.75) {
    // 同じ文書の別の場所の値と入れ替える（巡回を作らないよう、複製を差し込む）
    const other = pick(slots);
    const a = cur === undefined ? cur : structuredClone(cur);
    const ov = other.parent[other.key];
    const b = ov === undefined ? ov : structuredClone(ov);
    s.parent[s.key] = b;
    other.parent[other.key] = a;
  } else if (roll < 0.83) {
    // 入れ子にする
    if (cur && typeof cur === "object" && !Array.isArray(cur)) s.parent[s.key] = { id: "wrap", type: "column", props: {}, children: [cur, null, cur] };
    else s.parent[s.key] = [cur];
  } else if (roll < 0.9) {
    // 値を複製して並べる（同じ URL・fileId の重なり）
    if (Array.isArray(s.parent) && cur !== undefined) (s.parent as unknown as unknown[]).splice(Number(s.key), 0, structuredClone(cur));
    else if (Array.isArray(cur) && cur.length > 0) cur.push(structuredClone(cur[0]));
  } else if (Array.isArray(s.parent)) {
    (s.parent as unknown as unknown[]).splice(Number(s.key), 1);
  } else {
    delete s.parent[s.key as string];
  }
}

describe("突き合わせ (c): 壊した変種", () => {
  for (const route of ROUTES) {
    it(
      `束の全文書 × ${VARIANTS_PER_DOC} 変種（${route}）`,
      () => {
        const docs = [...docsOf(corpus, route), ...syntheticDocs()];
        let seed = route === "app" ? 11_000 : 55_000;
        const diffs: Diff[] = [];
        for (const c of docs) {
          const base = run(() => legacyUsage(c.doc));
          for (let v = 0; v < VARIANTS_PER_DOC; v++) {
            const r = rng(seed++);
            const doc = structuredClone(c.doc);
            const n = 1 + Math.floor(r() * 3);
            for (let k = 0; k < n; k++) mutate(r, doc);
            const r2 = checkDoc(c.id, doc, `${route}:${c.id} seed=${seed - 1}`, base);
            totals.broken++;
            if (r2.wellFormed) totals.brokenNewPath++;
            else totals.brokenFallback++;
            if (r2.diff && diffs.length < 5) diffs.push(r2.diff);
          }
        }
        expect(diffs).toEqual([]);
      },
      TIMEOUT,
    );
  }
});

// ── (d) 判定を常に true にした対照 ──

describe("突き合わせ (d): 判定が実際に効いている", () => {
  it("判定を無視して新しい経路を直接呼ぶと、前の読み方と違う出力になる変種がある（判定が true の変種では 0）", () => {
    // 変種の集計は (c) で取っている。ここでは具体の形でも確かめる
    const bad: GraphiumDocument[] = [
      // props.url が数値（前は truthy で set、抽出は文字列だけ）
      mkDoc([[blk("a", "image", { url: 5 })]]),
      // 配列の content の中の link の href が数値
      mkDoc([[blk("a", "paragraph", {}, { content: [{ type: "link", href: 5 }] })]]),
      // citedAssetFileIds に文字列でない要素
      mkDoc([[blk("a", "paragraph")]], { citedAssetFileIds: ["f-1", 5] }),
      // id が無いブロックの URL（前は undefined を値に持つ）
      mkDoc([[{ type: "image", props: { url: "https://x.example/" }, children: [] }]]),
      // sourcePdfFileId が数値
      mkDoc([[blk("a", "paragraph")]], { sourcePdfFileId: 5 }),
    ];
    let differed = 0;
    for (const d of bad) {
      expect(hasWellFormedAssetUsageFields(d)).toBe(false);
      if (!same(run(() => legacyUsage(d)), run(() => directUsage("x", d)))) differed++;
      expect(checkDoc("x", d, "bad").diff).toBeNull();
    }
    expect(differed).toBeGreaterThanOrEqual(3);
  });
});

// ── (e) 整った形の乱数 ──

type R = () => number;
const G_URLS = ["https://a.example/", "https://b.example/", "media-server://f-1", "media-server://f-2", "https://c.example/x", "#anchor", "mailto:x@y.example"];
const G_FILES = ["f-1", "f-2", "f-3", "f-4", "f-5", "url_1_a"];
const G_REFS = ["pdf:f-1", "pdf:f-2", "document:f-3", "document:f-5", "url:https://a.example/", "url:https://z.example/", "conversation:conv-claude-code-abc123", "conversation:conv-claude-code-", "conversation:other", "chat:123", "memo:m1", "shared:s1", "data:f-1", "image:f-2", "note-1", "pdf:", "url:", "document:"];
const gpick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: R, p: number) => r() < p;

function genInline(r: R, depth: number): unknown {
  const roll = r();
  if (roll < 0.35 || depth > 3) return t(`t${Math.floor(r() * 5)}`);
  if (roll < 0.65) return lk(gpick(r, G_URLS), ...Array.from({ length: Math.floor(r() * 3) }, () => genInline(r, depth + 1)));
  if (roll < 0.85) return img(gpick(r, G_FILES));
  return { type: "mention", props: { x: 1 } };
}

function genContent(r: R): unknown {
  const roll = r();
  if (roll < 0.15) return undefined;
  if (roll < 0.2) return "text";
  if (roll < 0.65) return Array.from({ length: Math.floor(r() * 4) }, () => genInline(r, 0));
  // 表の中身（セルは行内要素の配列か tableCell）
  const rows = Array.from({ length: 1 + Math.floor(r() * 3) }, () => ({
    cells: Array.from({ length: Math.floor(r() * 4) }, () =>
      chance(r, 0.5)
        ? Array.from({ length: Math.floor(r() * 3) }, () => genInline(r, 1))
        : { type: "tableCell", content: Array.from({ length: Math.floor(r() * 3) }, () => genInline(r, 1)) },
    ),
  }));
  return { type: "tableContent", rows };
}

let blockSeq = 0;
function genBlock(r: R, depth: number): unknown {
  const type = gpick(r, ["paragraph", "paragraph", "image", "video", "audio", "file", "pdf", "bookmark", "table", "dataTable", "meetingTranscript", "chart", "mcpApp", "sharedCitation", "columnList", "column", "heading"]);
  const props: Record<string, unknown> = {};
  if (chance(r, 0.8)) props.url = gpick(r, G_URLS);
  if (type === "dataTable") props.source = tableSource(chance(r, 0.7) ? gpick(r, G_FILES) : undefined, chance(r, 0.5) ? gpick(r, G_FILES) : undefined);
  if (type === "meetingTranscript") props.fileId = chance(r, 0.8) ? gpick(r, G_FILES) : undefined;
  if (type === "mcpApp") {
    props.snapshotFileId = chance(r, 0.8) ? gpick(r, G_FILES) : undefined;
    props.htmlFileId = chance(r, 0.5) ? gpick(r, G_FILES) : undefined;
  }
  if (type === "chart") props.config = chartConfig(...Array.from({ length: Math.floor(r() * 3) }, () => gpick(r, G_FILES)));
  const b: Record<string, unknown> = { id: `g${blockSeq++}`, type, props, children: [] };
  const content = genContent(r);
  if (content !== undefined) b.content = content;
  else if (chance(r, 0.5)) b.content = [];
  if (depth < 3 && chance(r, 0.3)) b.children = Array.from({ length: 1 + Math.floor(r() * 3) }, () => genBlock(r, depth + 1));
  if (chance(r, 0.1)) delete b.children;
  if (chance(r, 0.05)) delete b.props;
  return b;
}

function genDoc(r: R): GraphiumDocument {
  const pageCount = chance(r, 0.1) ? 0 : 1 + Math.floor(r() * 3);
  const pages = Array.from({ length: pageCount }, () => {
    const page: Record<string, unknown> = { id: "p", title: "p", blocks: Array.from({ length: Math.floor(r() * 6) }, () => genBlock(r, 0)), labels: {}, provLinks: [], knowledgeLinks: [] };
    if (chance(r, 0.05)) delete page.blocks;
    if (chance(r, 0.4)) {
      const tm: Record<string, unknown> = {};
      for (let i = 0; i < Math.floor(r() * 4); i++) {
        const source: Record<string, unknown> = { kind: "delimited-file", fileName: "x.csv", importedAt: "x", options: OPT };
        if (chance(r, 0.6)) source.fileId = gpick(r, G_FILES);
        if (chance(r, 0.5)) source.derivation = { kind: "filter", ...(chance(r, 0.8) ? { fromFileId: gpick(r, G_FILES) } : {}) };
        tm[`t${i}${chance(r, 0.2) ? "" : ""}`] = chance(r, 0.15) ? { noteLinks: {} } : { source };
      }
      page.tableMeta = tm;
    }
    return page;
  });
  const doc: Record<string, unknown> = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages };
  if (chance(r, 0.3)) doc.sourcePdfFileId = gpick(r, G_FILES);
  if (chance(r, 0.2)) doc.sourceDocumentFileId = gpick(r, G_FILES);
  if (chance(r, 0.2)) doc.sourceTextFileId = gpick(r, G_FILES);
  if (chance(r, 0.2)) doc.sourceUrl = gpick(r, G_URLS);
  if (chance(r, 0.3)) doc.citedAssetFileIds = Array.from({ length: Math.floor(r() * 4) }, () => (chance(r, 0.5) ? gpick(r, G_FILES) : gpick(r, G_REFS)));
  if (chance(r, 0.5)) doc.wikiMeta = { derivedFromNotes: Array.from({ length: Math.floor(r() * 7) }, () => (chance(r, 0.2) ? gpick(r, G_FILES) : gpick(r, G_REFS))) };
  if (chance(r, 0.4)) {
    const input = () => ({ blockId: "b", ...(chance(r, 0.85) ? { sourceFileId: gpick(r, G_FILES) } : {}) });
    const revisions = Array.from({ length: Math.floor(r() * 5) }, () => ({
      id: "r",
      ...(chance(r, 0.9) ? { summary: { ...(chance(r, 0.7) ? { paperInputs: Array.from({ length: Math.floor(r() * 3) }, input) } : {}), ...(chance(r, 0.7) ? { voiceInputs: Array.from({ length: Math.floor(r() * 3) }, input) } : {}) } } : {}),
    }));
    doc.documentProvenance = { activities: [], agents: [], revisions };
  }
  return doc as unknown as GraphiumDocument;
}

describe("突き合わせ (e): 整った形の乱数", () => {
  it(
    `${GENERATED_DOCS} 文書: 全部、前の読み方へ落ちずに新しい経路を通り、一致する`,
    () => {
      let notWellFormed = 0;
      let nonEmpty = 0;
      let sawOrderMix = 0;
      const diffs: Diff[] = [];
      for (let i = 0; i < GENERATED_DOCS; i++) {
        const doc = genDoc(rng(900_000 + i));
        const r = checkDoc("gen", doc, `gen seed=${900_000 + i}`);
        if (!r.wellFormed) notWellFormed++;
        if (r.diff && diffs.length < 5) diffs.push(r.diff);
        const u = legacyUsage(doc);
        if (u.mediaMap.size + u.docRefIds.size > 0) nonEmpty++;
        if (u.docRefIds.size >= 8 && u.mediaMap.size >= 3) sawOrderMix++;
      }
      expect(diffs).toEqual([]);
      // 新しい経路を通った割合が 100%
      expect(notWellFormed).toBe(0);
      expect(nonEmpty).toBeGreaterThan(GENERATED_DOCS * 0.9);
      expect(sawOrderMix).toBeGreaterThan(GENERATED_DOCS * 0.01);
    },
    TIMEOUT,
  );
});

// ── (f) usedIn まで ──

describe("突き合わせ (f): syncUsedIn に渡した結果", () => {
  for (const route of ROUTES) {
    it(`束の全文書を順に同期した素材の索引が、前の読み方と同じ（usedIn の blockId まで）（${route}）`, () => {
      let legacyIndex = baseMediaIndex();
      let newIndex = baseMediaIndex();
      let usedInTotal = 0;
      for (const c of docsOf(corpus, route)) {
        const noteId = c.dir === "wiki" ? `wiki:${c.id}` : c.id;
        const l = legacyUsage(c.doc);
        const n = collectAssetUsage(noteId, c.doc as never);
        legacyIndex = syncUsedIn(legacyIndex, noteId, c.doc.title, l.mediaMap, l.docRefIds);
        newIndex = syncUsedIn(newIndex, noteId, c.doc.title, n.mediaMap, n.docRefIds);
        expect(newIndex).toEqual(legacyIndex);
      }
      for (const m of newIndex.media) usedInTotal += m.usedIn.length;
      expect(usedInTotal).toBeGreaterThan(10);
      expect(newIndex).toEqual(legacyIndex);
    });
  }
});

afterAll(() => {
  // eslint-disable-next-line no-console
  console.log("asset-usage differential totals", JSON.stringify(totals));
  // 空振り防止: 壊し方が届いていること・新しい経路を十分に通っていること
  expect(totals.entryDiffs).toBe(0);
  expect(totals.diffsWhileWellFormed).toBe(0);
  // 壊した変種の数（実測 56700。実測の 7 割ほどを下限にする）
  expect(totals.broken).toBeGreaterThanOrEqual(40_000);
  // 壊した変種のうち、新しい経路を通ったもの（実測 36 千台）・前の読み方へ落ちたもの（実測 20 千台）
  expect(totals.brokenNewPath).toBeGreaterThanOrEqual(25_000);
  expect(totals.brokenFallback).toBeGreaterThanOrEqual(14_000);
  // 壊した結果、出力が元の文書と変わった変種（実測 16609）・前の読み方が例外を投げた変種（実測 2295）
  expect(totals.outputChanged).toBeGreaterThanOrEqual(11_000);
  expect(totals.legacyThrew).toBeGreaterThanOrEqual(1_600);
  // 判定を無視すると差が出た変種（実測 2946。判定が効いている証拠）
  expect(totals.guardedDiffs).toBeGreaterThanOrEqual(2_000);
});
