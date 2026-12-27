// 一覧の索引の outgoingLinks の突き合わせ（新旧）。
//
// buildIndexEntry は、形が整っている文書（hasWellFormedIndexLinkFields が true）だけ関係の抽出から
// outgoingLinks を組み、そうでなければ前の読み方（legacyOutgoingLinks）のまま読む。どんな入力でも、
// 索引エントリ全体（線の順・undefined の欄の有無・線以外の欄）と例外（種類・メッセージ）が
// 前の読み方と同じであることを、次で確かめる。比べる相手は buildIndexEntryWith に legacyOutgoingLinks を
// 渡したもの（線以外の欄・例外の出る位置は同じ関数なので、違いは線の作り方だけ）:
//   (a) 見本の束の全文書 × app / raw の両経路
//   (b) テストの中で合成した文書（線の各形・表の行の 2 形・2 ページ目・pages が空）と、前の読み方が投げる形
//   (c) 束・合成の各文書を、乱数の種を固定して壊した変種
//   (d) 判定を常に true にした対照（判定が実際に効いていること）
//   (e) 整った形を乱数で大量に作った文書（判定が true になった件数・自分宛の線の件数を数える）
//   (f) 大きい文書（多ページ・多ブロック・チャート 5,000 個・深い children）でも判定は true のまま、同じ結果

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { buildCorpus, docsOf, fileOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { extractNoteRelations } from "../relations/extract-note-relations";
import { buildIndexEntry, buildIndexEntryWith, legacyOutgoingLinks, type NoteIndexEntry } from "./index-file";
import { shapeIndexEntry } from "./index-entry-shape";
import { hasWellFormedIndexLinkFields, INDEX_LINK_SITES, outgoingLinksFromRelations } from "./index-links-from-relations";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const VARIANTS_PER_DOC = 120;
const GENERATED_DOCS = 30_000;
const TIMEOUT = 180_000;

// ── 比べる対象 ──

type Outcome = { value: NoteIndexEntry } | { threw: string };
type LinksOf = (noteId: string, doc: GraphiumDocument) => NoteIndexEntry["outgoingLinks"];

/** 前の読み方（buildIndexEntry が作っていた線そのもの） */
const legacyLinks: LinksOf = (_n, d) => legacyOutgoingLinks(d);
/** 判定を無視して、新しい経路を直接呼ぶ（本番と同じく、ブロックの中身は読まない） */
const directLinks: LinksOf = (n, d) => outgoingLinksFromRelations(extractNoteRelations(n, d, { blockContents: false, sites: INDEX_LINK_SITES }), !!d.pages[0]?.tableMeta);

const FILE = { id: "x", name: "x.graphium.json", modifiedTime: "2026-01-01T00:00:00.000Z", createdTime: "2026-01-01T00:00:00.000Z" };

const run = (fn: () => NoteIndexEntry): Outcome => {
  try {
    return { value: fn() };
  } catch (e) {
    const err = e as Error;
    return { threw: `${err?.constructor?.name ?? "?"}: ${String(err?.message ?? e)}` };
  }
};

/**
 * 完全一致。順番・undefined の欄の有無は isDeepStrictEqual（{a:undefined} と {} を区別する）、
 * キーの順は JSON.stringify した文字列の一致で見る
 */
const same = (a: Outcome, b: Outcome): boolean => {
  if ("threw" in a || "threw" in b) return "threw" in a && "threw" in b && a.threw === b.threw;
  return isDeepStrictEqual(a.value, b.value) && JSON.stringify(a.value) === JSON.stringify(b.value);
};

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const totals = {
  variants: 0,
  broken: 0,
  brokenNewPath: 0,
  brokenFallback: 0,
  newPath: 0,
  fallback: 0,
  legacyThrew: 0,
  /** 壊した結果、元の文書と出力が変わった変種 */
  outputChanged: 0,
  /** 判定を無視すると前の読み方と違う結果（出力か例外）になった変種（判定が防いだ差） */
  guardedDiffs: 0,
  /** 判定が true なのに違った（0 のはず） */
  diffsWhileWellFormed: 0,
  /** 入口（buildIndexEntry）が前の読み方と違った（0 のはず） */
  entryDiffs: 0,
};

type Diff = { label: string; legacy: Outcome; entry: Outcome };

function checkDoc(noteId: string, doc: GraphiumDocument, label: string, base?: Outcome): { diff: Diff | null; wellFormed: boolean } {
  const wellFormed = hasWellFormedIndexLinkFields(doc);
  const legacy = run(() => buildIndexEntryWith(noteId, doc, FILE, legacyLinks));
  const entry = run(() => buildIndexEntry(noteId, doc, FILE));
  const direct = run(() => buildIndexEntryWith(noteId, doc, FILE, directLinks));
  totals.variants++;
  if (wellFormed) totals.newPath++;
  else totals.fallback++;
  if ("threw" in legacy) totals.legacyThrew++;
  if (!same(legacy, direct)) {
    totals.guardedDiffs++;
    if (wellFormed) totals.diffsWhileWellFormed++;
  }
  if (base && !same(base, legacy)) totals.outputChanged++;
  // 入口は、組んだ結果を型どおりに整えて返す。比べる相手（前の読み方）にも同じ整えをかける
  const shapedLegacy: Outcome = "value" in legacy ? { value: shapeIndexEntry(legacy.value)! } : legacy;
  const ok = same(shapedLegacy, entry);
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

// ── 合成の文書 ──

const t = (text: string) => ({ type: "text", text, styles: {} });
const para = (id: string, text = "t") => ({ id, type: "paragraph", props: {}, content: [t(text)], children: [] });
const mkPage = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `p${i}`,
  title: "p",
  blocks: [para(`b${i}`)],
  labels: {},
  provLinks: [],
  knowledgeLinks: [],
  ...extra,
});
const mkDoc = (pages: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
  ({ version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages, ...extra }) as unknown as GraphiumDocument;

function syntheticDocs(): { id: string; doc: GraphiumDocument }[] {
  const docs: { id: string; doc: GraphiumDocument }[] = [
    {
      id: "prov-target-missing-or-empty",
      doc: mkDoc([
        mkPage(0, {
          provLinks: [
            { id: "1", targetBlockId: "tb" },
            { id: "2", targetNoteId: "" },
            { id: "3", targetNoteId: "n1" },
            { id: "4", targetNoteId: "n2", targetBlockId: "" },
            { id: "5", targetNoteId: "n3", targetBlockId: "tb3", sourceBlockId: "sb" },
            { id: "6", targetNoteId: null, targetBlockId: "x" },
          ],
        }),
      ]),
    },
    {
      id: "knowledge-prefixed-and-empty",
      doc: mkDoc([
        mkPage(0, {
          knowledgeLinks: [
            { id: "1", targetNoteId: "pdf:f1" },
            { id: "2", targetNoteId: "url:https://x.example/", targetBlockId: "tb" },
            { id: "3", targetNoteId: "url:" },
            { id: "4", targetNoteId: "chat:1" },
            { id: "5", targetNoteId: "memo:m" },
            { id: "6", targetNoteId: "shared:s" },
            { id: "7", targetNoteId: "note-a", targetBlockId: "" },
            { id: "8", targetNoteId: "" },
            { id: "9" },
            { id: "10", targetNoteId: "document:f" },
            { id: "11", targetNoteId: "conversation:c1" },
          ],
        }),
      ]),
    },
    {
      id: "table-both",
      doc: mkDoc([mkPage(0, { tableMeta: { t1: { noteLinks: { r1: "n-a", r2: "n-b" } } }, indexTables: { t9: { r1: "n-old" } } })]),
    },
    { id: "table-meta-only", doc: mkDoc([mkPage(0, { tableMeta: { t1: { noteLinks: { r1: "n-a" } }, t2: {}, t3: { noteLinks: {} }, t4: { source: { fileId: "f" } } } })]) },
    { id: "index-tables-only", doc: mkDoc([mkPage(0, { indexTables: { t1: { r1: "n-a", r2: "n-b" }, t2: {} } })]) },
    { id: "table-meta-empty-object", doc: mkDoc([mkPage(0, { tableMeta: {}, indexTables: { t9: { r1: "n-old" } } })]) },
    {
      id: "note-links",
      doc: mkDoc([mkPage(0)], {
        noteLinks: [
          { targetNoteId: "n1", sourceBlockId: "sb" },
          { targetNoteId: "n2" },
          { targetNoteId: "n3", sourceBlockId: "" },
          { targetNoteId: "n4", sourceBlockId: null, type: "x" },
        ],
      }),
    },
    { id: "derived-from-self", doc: mkDoc([mkPage(0)], { derivedFromNoteId: "gen", derivedFromBlockId: "b" }) },
    {
      id: "links-only-on-second-page",
      doc: mkDoc(
        [
          mkPage(0),
          mkPage(1, {
            provLinks: [{ id: "1", targetNoteId: "n-second" }],
            knowledgeLinks: [{ id: "2", targetNoteId: "n-second-k" }],
            tableMeta: { t1: { noteLinks: { r: "n-second-t" } } },
            indexTables: { t2: { r: "n-second-i" } },
          }),
        ],
        { derivedFromNoteId: "n-d" },
      ),
    },
    { id: "pages-empty", doc: mkDoc([], { derivedFromNoteId: "n-d", noteLinks: [{ targetNoteId: "n1" }] }) },
    {
      id: "all-combined",
      doc: mkDoc(
        [
          mkPage(0, {
            provLinks: [{ id: "1", targetNoteId: "n1", targetBlockId: "tb" }, { id: "2", targetNoteId: "n2" }],
            knowledgeLinks: [{ id: "3", targetNoteId: "pdf:f" }, { id: "4", targetNoteId: "n3" }],
            tableMeta: { t1: { noteLinks: { r1: "n4" } }, t2: { noteLinks: { r1: "n5", r2: "n6" } } },
          }),
          mkPage(1, { provLinks: [{ id: "5", targetNoteId: "n-p1" }] }),
        ],
        { derivedFromNoteId: "n7", noteLinks: [{ targetNoteId: "n8", sourceBlockId: "b0" }] },
      ),
    },
    { id: "page-without-fields", doc: mkDoc([{ id: "p0", title: "p", blocks: [para("b0")] }]) },
  ];
  return docs;
}

// ── (a) 見本の束の全文書 ──

describe("突き合わせ (a): 見本の束の全文書", () => {
  for (const route of ROUTES) {
    it(`前の読み方と同じ出力で、全部「形が整っている」（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const diffs: Diff[] = [];
      const notWellFormed: string[] = [];
      let withLinks = 0;
      for (const c of docs) {
        const r = checkDoc(c.id, c.doc, `${route}:${c.id}`);
        if (r.diff) diffs.push(r.diff);
        if (!r.wellFormed) notWellFormed.push(c.id);
        const e = run(() => buildIndexEntryWith(c.id, c.doc, fileOf(c.id, c.doc), legacyLinks));
        if ("value" in e && e.value.outgoingLinks.length > 0) withLinks++;
      }
      expect(diffs).toEqual([]);
      expect(notWellFormed).toEqual([]);
      expect(docs.length).toBeGreaterThanOrEqual(47);
      // 空振りでないこと（線が空の文書ばかりを比べていない）
      expect(withLinks).toBeGreaterThanOrEqual(8);
    });
  }
});

// ── (b) 合成した文書 ──

describe("突き合わせ (b): 合成した文書", () => {
  const docs = syntheticDocs();
  for (const { id, doc } of docs) {
    it(`${id}: 前の読み方と同じ出力で、形が整っている`, () => {
      const r = checkDoc(id, clone(doc), id);
      expect(r.diff).toBeNull();
      expect(r.wellFormed).toBe(true);
    });
  }

  it("線の数が十分ある（空振り防止）・順は provLinks → knowledgeLinks → 表の行 → 派生元 → noteLinks", () => {
    const all = docs.find((d) => d.id === "all-combined")!;
    const e = run(() => buildIndexEntry("x", all.doc, FILE));
    if ("threw" in e) throw new Error(e.threw);
    expect(e.value.outgoingLinks.map((l) => l.targetNoteId)).toEqual(["n1", "n2", "pdf:f", "n3", "n4", "n5", "n6", "n7", "n8"]);
    const total = docs.reduce((n, d) => n + legacyOutgoingLinks(clone(d.doc)).length, 0);
    expect(total).toBeGreaterThanOrEqual(30);
  });

  it("前の読み方が投げる形・結果が分かれうる形: 判定は false で、同じ例外か同じ出力になる", () => {
    const bad: GraphiumDocument[] = [
      mkDoc([mkPage(0, { provLinks: [null] })]),
      mkDoc([mkPage(0, { provLinks: 5 })]),
      mkDoc([mkPage(0, { knowledgeLinks: [undefined] })]),
      mkDoc([mkPage(0, { knowledgeLinks: { a: 1 } })]),
      mkDoc([mkPage(0, { tableMeta: { a: null } })]),
      mkDoc([mkPage(0, { tableMeta: { a: { noteLinks: "abc" } } })]),
      mkDoc([mkPage(0, { tableMeta: [1, 2] })]),
      mkDoc([mkPage(0, { indexTables: { a: null } })]),
      mkDoc([mkPage(0, { indexTables: { a: "xyz" } })]),
      mkDoc([mkPage(0, { indexTables: { a: { r: 5 } } })]),
      mkDoc([mkPage(0, { provLinks: [{ targetNoteId: 5 }] })]),
      mkDoc([mkPage(0, { knowledgeLinks: [{ targetNoteId: ["n"] }] })]),
      mkDoc([mkPage(0)], { noteLinks: {} }),
      mkDoc([mkPage(0)], { noteLinks: [null] }),
      mkDoc([mkPage(0)], { noteLinks: [{ sourceBlockId: "b" }] }),
      mkDoc([mkPage(0)], { noteLinks: [{ targetNoteId: "" }] }),
      mkDoc([mkPage(0)], { derivedFromNoteId: 5 }),
      mkDoc([null as never]),
      mkDoc([mkPage(0), null as never]),
      { title: "t", createdAt: "x", modifiedAt: "x" } as never,
      { title: "t", createdAt: "x", modifiedAt: "x", pages: "p" } as never,
    ];
    let threw = 0;
    let differed = 0;
    for (const d of bad) {
      expect(hasWellFormedIndexLinkFields(d)).toBe(false);
      const legacy = run(() => buildIndexEntryWith("x", d, FILE, legacyLinks));
      if ("threw" in legacy) threw++;
      if (!same(legacy, run(() => buildIndexEntryWith("x", d, FILE, directLinks)))) differed++;
      expect(checkDoc("x", d, "bad").diff).toBeNull();
    }
    expect(threw).toBeGreaterThanOrEqual(8);
    expect(differed).toBeGreaterThanOrEqual(15);
  });

  it("ブロックの深さ・行内要素の深さ・巨大な配列でも、判定は true のまま同じ結果（ブロックは歩かない）", () => {
    const chain = (depth: number) => {
      let inner: unknown = para("leaf");
      for (let i = 0; i < depth; i++) inner = { id: `n${i}`, type: "paragraph", props: {}, content: [], children: [inner] };
      return mkDoc([mkPage(0, { blocks: [inner] })], { derivedFromNoteId: "n-d" });
    };
    const nest = (depth: number) => {
      let inner: unknown = t("x");
      for (let i = 0; i < depth; i++) inner = { type: "link", href: "https://a.example/", content: [inner] };
      return mkDoc([mkPage(0, { blocks: [{ id: "d", type: "paragraph", props: {}, content: [inner], children: [] }] })], { derivedFromNoteId: "n-d" });
    };
    const big = mkDoc([mkPage(0, { blocks: [{ id: "big", type: "paragraph", props: {}, content: Array.from({ length: 20_001 }, () => t("x")), children: [] }] })], { derivedFromNoteId: "n-d" });
    let checked = 0;
    for (const [name, d] of [["chain-150", chain(150)], ["chain-250", chain(250)], ["nest-300", nest(300)], ["nest-450", nest(450)], ["nest-800", nest(800)], ["big", big]] as const) {
      expect(hasWellFormedIndexLinkFields(d), name).toBe(true);
      expect(checkDoc("c", d, name).diff, name).toBeNull();
      checked++;
    }
    expect(checked).toBe(6);
  });
});

// ── (c) 壊した変種 ──

type Slot = { parent: Record<string | number, unknown>; key: string | number; path: string };

/** 文書の中を歩いて、壊す場所を集める（深さ 7 まで） */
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
  for (const k of Object.keys(d)) if (k === "pages" || k === "derivedFromNoteId" || k === "noteLinks" || k === "derivedFromBlockId") walk(d, k, k, 7);
  return out;
}

const ID_POOL = ["n-1", "n-2", "pdf:f-1", "document:f-3", "url:https://a.example/", "url:", "pdf:", "chat:1", "memo:m", "", "  x  ", "shared:s1", "conversation:c1"];
const LINK_LIKES: unknown[] = [
  { targetNoteId: "n-w", targetBlockId: "b-w" },
  { targetNoteId: "" },
  { targetNoteId: 5 },
  { targetBlockId: "only-block" },
  { targetNoteId: "n-x", sourceBlockId: "sb" },
  { targetNoteId: "n-y", sourceBlockId: 7 },
  { r1: "n-r", r2: "" },
  { r1: 5 },
  { noteLinks: { r: "n-z" } },
  { noteLinks: { r: 5 } },
  { noteLinks: null },
  [{ targetNoteId: "n-l" }],
  [{ targetNoteId: "n-l" }, null],
];
const WEIRD: unknown[] = [null, 5, "文字列", [], ["a"], [[null]], {}, { x: 1 }, true, false, 0, "", "abc", ...ID_POOL, ...LINK_LIKES];

/** 1 つの壊し方を、場所に当てる */
function mutate(r: () => number, doc: GraphiumDocument): void {
  const slots = slotsIn(doc);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const roll = r();
  const d = doc as unknown as Record<string, unknown>;
  if (roll < 0.1) {
    // 文書直下の欄を、読み手が読む形で足す・差し替える
    d.derivedFromNoteId = pick(ID_POOL);
    if (r() < 0.6) d.noteLinks = [{ targetNoteId: pick(ID_POOL), ...(r() < 0.5 ? { sourceBlockId: pick(ID_POOL) } : {}) }];
    return;
  }
  if (roll < 0.15) {
    // 先頭ページに線の欄を足す
    const p = (d.pages as Record<string, unknown>[] | undefined)?.[0];
    if (p && typeof p === "object") {
      p.provLinks = [{ targetNoteId: pick(ID_POOL), targetBlockId: pick(ID_POOL) }];
      p.knowledgeLinks = [{ targetNoteId: pick(ID_POOL) }];
      if (r() < 0.5) p.tableMeta = { t: { noteLinks: { r: pick(ID_POOL) } } };
      else p.indexTables = { t: { r: pick(ID_POOL) } };
    }
    return;
  }
  if (slots.length === 0) return;
  const s = pick(slots);
  const cur = s.parent[s.key];
  if (roll < 0.45) {
    s.parent[s.key] = pick(WEIRD);
  } else if (roll < 0.6 && typeof cur === "string") {
    s.parent[s.key] = pick(ID_POOL);
  } else if (roll < 0.72) {
    // 同じ文書の別の場所の値と入れ替える（巡回を作らないよう、複製を差し込む）
    const other = pick(slots);
    const a = cur === undefined ? cur : structuredClone(cur);
    const ov = other.parent[other.key];
    const b = ov === undefined ? ov : structuredClone(ov);
    s.parent[s.key] = b;
    other.parent[other.key] = a;
  } else if (roll < 0.8) {
    // 入れ子にする
    s.parent[s.key] = cur && typeof cur === "object" && !Array.isArray(cur) ? { id: "wrap", children: [cur, null, cur] } : [cur];
  } else if (roll < 0.9) {
    // 値を複製して並べる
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
      `束・合成の全文書 × ${VARIANTS_PER_DOC} 変種（${route}）`,
      () => {
        const docs = [...docsOf(corpus, route), ...syntheticDocs()];
        let seed = route === "app" ? 21_000 : 65_000;
        const diffs: Diff[] = [];
        const before = { ...totals };
        for (const c of docs) {
          const base = run(() => buildIndexEntryWith(c.id, c.doc, FILE, legacyLinks));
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
        // この route だけの件数で見る（-t で一部だけ走らせても落ちない）
        const d = (k: keyof typeof totals) => totals[k] - before[k];
        // eslint-disable-next-line no-console
        expect(d("entryDiffs")).toBe(0);
        expect(d("diffsWhileWellFormed")).toBe(0);
        // 空振り防止（実測を見て下限を置く）: 壊し方が届いていること・新しい経路を十分に通っていること
        expect(d("broken")).toBeGreaterThanOrEqual(5_000);
        expect(d("brokenNewPath")).toBeGreaterThanOrEqual(1_500);
        expect(d("brokenFallback")).toBeGreaterThanOrEqual(1_500);
        expect(d("outputChanged")).toBeGreaterThanOrEqual(1_500);
        expect(d("legacyThrew")).toBeGreaterThanOrEqual(250);
        // 判定を無視すると差が出た変種（判定が効いている証拠）
        expect(d("guardedDiffs")).toBeGreaterThanOrEqual(250);
      },
      TIMEOUT,
    );
  }
});

// ── (d) 判定を常に true にした対照 ──

describe("突き合わせ (d): 判定が実際に効いている", () => {
  it("判定を無視して新しい経路を直接呼ぶと、前の読み方と違う結果になる文書がある（判定が true の文書では 0）", () => {
    const bad: GraphiumDocument[] = [
      // 前の読み方は truthy なら何でも通す（数値の targetNoteId）
      mkDoc([mkPage(0, { provLinks: [{ targetNoteId: 5 }] })]),
      // noteLinks の targetNoteId が無い（前は undefined のまま線にする）
      mkDoc([mkPage(0)], { noteLinks: [{ sourceBlockId: "b" }] }),
      // 表の行の値が数値
      mkDoc([mkPage(0, { tableMeta: { t: { noteLinks: { r: 5 } } } })]),
      // 旧 indexTables の中身が文字列（Object.values が 1 字ずつ読む）
      mkDoc([mkPage(0, { indexTables: { a: "xyz" } })]),
      // 前の読み方が例外を投げる（抽出は飲み込んで読まない）
      mkDoc([mkPage(0, { provLinks: [null] })]),
      mkDoc([mkPage(0)], { noteLinks: [null] }),
      mkDoc([mkPage(0, { tableMeta: { a: null } })]),
    ];
    let differed = 0;
    for (const d of bad) {
      expect(hasWellFormedIndexLinkFields(d)).toBe(false);
      if (!same(run(() => buildIndexEntryWith("x", d, FILE, legacyLinks)), run(() => buildIndexEntryWith("x", d, FILE, directLinks)))) differed++;
      expect(checkDoc("x", d, "bad").diff).toBeNull();
    }
    expect(differed).toBe(bad.length);
  });
});

// ── (e) 整った形の乱数 ──

type R = () => number;
/** 自分宛になる id（noteId と同じ） */
const SELF_ID = "gen";
/** 接頭辞つき・__proto__・空白入り・長い文字列・絵文字を含む、空でない id の候補（"gen" が自分宛） */
const G_IDS = [
  "n-1", "n-2", "n-3", "n-4", "gen-1", SELF_ID, SELF_ID,
  "pdf:x", "url:https://example.test/a", "wiki:x", "a:b:c", "__proto__", "  空白 入り  ", "x".repeat(300), "😀", "日本語ノート",
];
const G_REFS = ["pdf:f-1", "document:f-3", "url:https://a.example/", "url:", "pdf:", "chat:123", "memo:m1", "shared:s1", "conversation:c1", "data:f-1", "image:f-2"];
const gpick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: R, p: number) => r() < p;
const many = <T,>(r: R, max: number, f: () => T): T[] => Array.from({ length: Math.floor(r() * (max + 1)) }, f);

function genLink(r: R, prefixed: boolean): Record<string, unknown> {
  const l: Record<string, unknown> = { id: `l${Math.floor(r() * 1000)}` };
  const roll = r();
  if (roll < 0.1) l.targetNoteId = chance(r, 0.5) ? "" : null;
  else if (roll < 0.15) {
    // 無い
  } else l.targetNoteId = prefixed && chance(r, 0.4) ? gpick(r, G_REFS) : gpick(r, G_IDS);
  if (chance(r, 0.5)) l.targetBlockId = gpick(r, ["tb-1", "tb-2", "", null]);
  if (chance(r, 0.4)) l.sourceBlockId = gpick(r, ["sb-1", "sb-2", ""]);
  if (chance(r, 0.3)) l.type = "x";
  return l;
}

function genLinkMap(r: R): Record<string, string> {
  const m: Record<string, string> = {};
  for (let i = 0; i < Math.floor(r() * 4); i++) m[`r${i}`] = gpick(r, G_IDS);
  return m;
}

function genBlock(r: R, depth: number): unknown {
  const b: Record<string, unknown> = { id: `g${Math.floor(r() * 1e6)}`, type: gpick(r, ["paragraph", "heading", "step", "columnList", "column"]), props: { level: 2 }, children: [] };
  b.content = chance(r, 0.8) ? many(r, 3, () => t("a")) : undefined;
  if (depth < 3 && chance(r, 0.3)) b.children = many(r, 3, () => genBlock(r, depth + 1));
  if (chance(r, 0.1)) delete b.children;
  return b;
}

function genDoc(r: R): GraphiumDocument {
  // 2 割は「2 ページ目以降にだけ線がある」文書（先頭ページしか読まない読み手が、そこを拾わないこと）
  const laterOnly = chance(r, 0.2);
  const pageCount = laterOnly ? 2 + Math.floor(r() * 2) : chance(r, 0.1) ? 0 : 1 + Math.floor(r() * 3);
  const pages = Array.from({ length: pageCount }, (_, pi) => {
    const page: Record<string, unknown> = { id: "p", title: "p", blocks: many(r, 4, () => genBlock(r, 0)), labels: {} };
    if (laterOnly) {
      if (pi > 0) {
        page.provLinks = [genLink(r, false), ...many(r, 2, () => genLink(r, false))];
        page.knowledgeLinks = [genLink(r, true)];
        page.tableMeta = { t0: { noteLinks: genLinkMap(r) } };
      }
      return page;
    }
    if (chance(r, 0.8)) page.provLinks = many(r, 4, () => genLink(r, false));
    if (chance(r, 0.8)) page.knowledgeLinks = many(r, 4, () => genLink(r, true));
    if (chance(r, 0.4)) {
      const tm: Record<string, unknown> = {};
      for (let i = 0; i < Math.floor(r() * 4); i++) tm[`t${i}`] = chance(r, 0.25) ? {} : chance(r, 0.1) ? { source: { fileId: "f" } } : { noteLinks: genLinkMap(r) };
      page.tableMeta = tm;
    }
    if (chance(r, 0.4)) {
      const it: Record<string, unknown> = {};
      for (let i = 0; i < Math.floor(r() * 3); i++) it[`i${i}`] = genLinkMap(r);
      page.indexTables = it;
    }
    if (chance(r, 0.05)) delete page.blocks;
    return page;
  });
  const doc: Record<string, unknown> = { version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages };
  if (chance(r, 0.3)) doc.derivedFromNoteId = chance(r, 0.15) ? "" : gpick(r, G_IDS);
  if (chance(r, 0.3)) doc.derivedFromBlockId = "db";
  if (chance(r, 0.5)) {
    doc.noteLinks = many(r, 4, () => ({
      targetNoteId: gpick(r, G_IDS),
      ...(chance(r, 0.6) ? { sourceBlockId: gpick(r, ["sb-1", "sb-2", ""]) } : {}),
      ...(chance(r, 0.3) ? { type: "y" } : {}),
    }));
  }
  return doc as unknown as GraphiumDocument;
}

describe("突き合わせ (e): 整った形の乱数", () => {
  it(
    `${GENERATED_DOCS} 文書: 全部、前の読み方へ落ちずに新しい経路を通り、一致する（自分宛の線も作られる）`,
    () => {
      let notWellFormed = 0;
      let wellFormed = 0;
      let nonEmpty = 0;
      let sawBothSources = 0;
      let docsWithSelfLink = 0;
      let selfLinks = 0;
      let laterOnlyDocs = 0;
      let exotic = 0;
      const diffs: Diff[] = [];
      for (let i = 0; i < GENERATED_DOCS; i++) {
        const doc = genDoc(rng(900_000 + i));
        const r = checkDoc(SELF_ID, doc, `gen seed=${900_000 + i}`);
        if (r.wellFormed) wellFormed++;
        else notWellFormed++;
        if (r.diff && diffs.length < 5) diffs.push(r.diff);
        // 本番の入口が返した線で数える（新しい経路の出力）
        const entry = run(() => buildIndexEntry(SELF_ID, doc, FILE));
        const links = "value" in entry ? entry.value.outgoingLinks : [];
        if (links.length > 0) nonEmpty++;
        if (links.some((l) => l.layer === "prov") && links.some((l) => l.layer === "knowledge") && links.length >= 6) sawBothSources++;
        const self = links.filter((l) => l.targetNoteId === SELF_ID).length;
        selfLinks += self;
        if (self > 0) docsWithSelfLink++;
        if (links.some((l) => ["pdf:x", "url:https://example.test/a", "wiki:x", "a:b:c", "__proto__", "😀"].includes(l.targetNoteId) || l.targetNoteId.length === 300)) exotic++;
        const pages = doc.pages as unknown as { provLinks?: unknown[] }[];
        if (pages.length >= 2 && (pages[0].provLinks ?? []).length === 0 && pages.slice(1).some((p) => (p.provLinks ?? []).length > 0)) laterOnlyDocs++;
      }
      expect(diffs).toEqual([]);
      // 空振り防止: 判定が true になった件数（全部のはず）・線が空の文書ばかりでないこと
      expect(wellFormed).toBe(GENERATED_DOCS);
      expect(notWellFormed).toBe(0);
      expect(nonEmpty).toBeGreaterThan(GENERATED_DOCS * 0.8);
      expect(sawBothSources).toBeGreaterThan(GENERATED_DOCS * 0.1);
      // 自分宛の線が実際に作られていること（0 ならこの突き合わせは自分宛を見ていない）
      expect(selfLinks).toBeGreaterThan(0);
      expect(docsWithSelfLink).toBeGreaterThan(GENERATED_DOCS * 0.2);
      expect(laterOnlyDocs).toBeGreaterThan(GENERATED_DOCS * 0.1);
      expect(exotic).toBeGreaterThan(GENERATED_DOCS * 0.2);
      // eslint-disable-next-line no-console
    },
    TIMEOUT,
  );
});

// ── (f) 大きい文書 ──

describe("突き合わせ (f): 大きい文書でも判定は true のまま、同じ結果", () => {
  const link = (i: number) => ({ id: `l${i}`, targetNoteId: `n-${i}`, targetBlockId: `tb-${i}` });
  const OPTS = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };

  it(
    "200 ページ × 500 ブロック（各ページに線 5 本）",
    () => {
      const pages = Array.from({ length: 200 }, (_, pi) =>
        mkPage(pi, {
          blocks: Array.from({ length: 500 }, (_, bi) =>
            bi % 5 === 0
              ? { id: `i${pi}-${bi}`, type: "image", props: { url: "media-server://f-m" }, content: [], children: [] }
              : { id: `b${pi}-${bi}`, type: "paragraph", props: {}, content: [t("a"), { type: "link", href: "https://a.example/", content: [t("x")] }], children: [] },
          ),
          provLinks: Array.from({ length: 5 }, (_, k) => link(k)),
        }),
      );
      const doc = mkDoc(pages, { derivedFromNoteId: "n-d" });
      expect(hasWellFormedIndexLinkFields(doc)).toBe(true);
      const r = checkDoc("big", doc, "200x500");
      expect(r.diff).toBeNull();
      expect(r.wellFormed).toBe(true);
      const e = run(() => buildIndexEntry("big", doc, FILE));
      expect("value" in e && e.value.outgoingLinks.length).toBe(6);
    },
    TIMEOUT,
  );

  it(
    "1 ページにチャート 5,000 個（設定つき）",
    () => {
      const config = JSON.stringify({ assetSources: [{ fileId: "f-c", fileName: "c.csv", options: OPTS }], series: [{ sourceBlockId: "asset:f-c", yColumn: "y" }] });
      const blocks = Array.from({ length: 5_000 }, (_, i) => ({ id: `c${i}`, type: "chart", props: { config, sourceBlockId: "" }, content: [], children: [] }));
      const doc = mkDoc([mkPage(0, { blocks, provLinks: [link(1), link(2)] })]);
      expect(hasWellFormedIndexLinkFields(doc)).toBe(true);
      const r = checkDoc("big", doc, "chart-5000");
      expect(r.diff).toBeNull();
      expect(r.wellFormed).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "children が 6,000 段の文書（旧も新も線より前の収集で同じ結果になる）",
    () => {
      let inner: unknown = para("leaf");
      for (let i = 0; i < 6_000; i++) inner = { id: `n${i}`, type: "paragraph", props: {}, content: [], children: [inner] };
      const doc = mkDoc([mkPage(0, { blocks: [inner], provLinks: [link(1)] })], { derivedFromNoteId: "n-d" });
      expect(hasWellFormedIndexLinkFields(doc)).toBe(true);
      const legacy = run(() => buildIndexEntryWith("deep", doc, FILE, legacyLinks));
      const entry = run(() => buildIndexEntry("deep", doc, FILE));
      expect(same(legacy, entry)).toBe(true);
      // 例外になるなら同じ例外であること（上の same が見ている）。どちらだったかは記録に残す
      // eslint-disable-next-line no-console
    },
    TIMEOUT,
  );
});
