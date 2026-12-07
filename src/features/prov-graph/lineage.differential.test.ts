// 来歴（lineage.ts）の突き合わせ（新旧）。
//
// 来歴の公開の入口（upstreamOf・downstreamOf・connectionsOf・upstreamKnowledgeOf・downstreamKnowledgeOf・
// traceLineage）は、ノートの本体を読む 4 か所（LineageBodyReaders: upstreamOf・noteLinksOf・notesDerivedFromSource・upstreamKnowledgeOf）で、形が整っている（hasWellFormed… が true）ときだけ
// 関係の抽出から線を組み、そうでなければ前の読み方（legacy…）のまま読む。保存された JSON として現れうる入力では、結果（順番・undefined の欄の有無・
// undefined のキーの並び・キーの順まで）と例外（種類・メッセージ）が、前の読み方に固定した版（…With(…, legacyReaders)）と同じであることを、次で確かめる:
// 読むと投げる getter・Proxy を持つメモリ上の文書は、対象外（判定が見ない欄の読み出しは、絞った抽出でも、判定が見る欄と
// 同じ欄に限られるが、getter の呼び出しの有無までは前の読み方と一致させない）。
// （downstreamKnowledgeOf は本体の読み方を乗せ替えていないので、両側で同じ関数を呼ぶ。traceLineage の下流の中で使われる）
//   (a) 見本の束の全文書 × app / raw の両経路 × 本体がある reader / 本体が無い（索引だけの）reader
//   (b) テストの中で合成した文書（自分宛・重複・2 ページ目・元資料 3 種・接頭辞つき・派生とつながりの混在・wikiMeta の各欄）と、
//       前の読み方が投げる・結果が分かれうる形
//   (c) 束・合成の各文書を、乱数の種を固定して壊した変種（新経路に乗った件数と前の読み方へ回った件数を数える）
//   (d) 判定を常に true にした対照（判定が実際に効いていること）
//   (e) 整った形を乱数で大量に作った、複数ノートの保管庫（互いに線を張る・自分宛・接頭辞つき・__proto__・絵文字・長い id）
//   (f) 大きい文書（200 ページ × 500 ブロック・チャート 5,000 個）でも同じ結果
//   (g) reader への呼び出し（entries・readNote・sourceTitle の回数・順・引数）が新旧で同じ
//   (h) 重い形（活動 2,000・版 500／表 5 × 2,000 行／page.links 500 本／derivedFromClaims 5,000 件）でも同じ結果

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { RelationSite } from "../../lib/prov-types";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { appGraphReader } from "../ai-assistant/prov-graph-tools";
import { buildIndexEntry, type NoteIndexEntry } from "../navigation/index-file";
import { extractNoteRelations } from "../relations/extract-note-relations";
import {
  connectionsOf,
  connectionsOfWith,
  downstreamKnowledgeOf,
  downstreamOf,
  downstreamOfWith,
  legacyReaders,
  traceLineage,
  traceLineageWith,
  upstreamKnowledgeOf,
  upstreamKnowledgeOfWith,
  upstreamOf,
  upstreamOfWith,
  type LineageBodyReaders,
} from "./lineage";
import {
  externalSourceIdsFromRelations,
  hasWellFormedKnowledgeUpstreamFields,
  hasWellFormedNoteLinksField,
  hasWellFormedSourceFields,
  hasWellFormedUpstreamFields,
  KNOWLEDGE_UPSTREAM_SITES,
  knowledgeUpstreamFromRelations,
  NOTE_LINKS_SITES,
  noteLinksFromRelations,
  SOURCE_SITES,
  UPSTREAM_SITES,
  upstreamFromRelations,
} from "./lineage-from-relations";
import type { ProvGraphReader } from "./reader";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const VARIANTS_PER_DOC = 75;
const GENERATED_VAULTS = 5_000;
const TIMEOUT = 600_000;

// ── 比べる対象 ──

type Outcome = { value: unknown } | { threw: string };

const run = (fn: () => unknown): Outcome => {
  try {
    return { value: fn() };
  } catch (e) {
    const err = e as Error;
    return { threw: `${err?.constructor?.name ?? "?"}: ${String(err?.message ?? e)}` };
  }
};

/**
 * キーを出てきた順に並べ、undefined を目印の文字列に置き換えた直列化。
 * JSON.stringify は undefined のキーを落とすので、{a:undefined,b:1} と {b:1,a:undefined} の違い
 * （undefined のキーの有無・並び）が見えない。これは見える
 */
const UNDEF = "«undefined»";
function strictSerialize(v: unknown): string {
  if (v === undefined) return UNDEF;
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? String(v);
  if (Array.isArray(v)) {
    const parts: string[] = [];
    for (let i = 0; i < v.length; i++) parts.push(i in v ? strictSerialize(v[i]) : "«hole»");
    return `[${parts.join(",")}]`;
  }
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${strictSerialize(k)}=>${strictSerialize(x)}`).join(",")}}`;
  return `{${Object.keys(v).map((k) => `${JSON.stringify(k)}:${strictSerialize((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

/**
 * 完全一致。順番・undefined の欄の有無は isDeepStrictEqual（{a:undefined} と {} を区別する）、
 * キーの順・undefined のキーの並びは strictSerialize の一致で見る
 */
const same = (a: Outcome, b: Outcome): boolean => {
  if ("threw" in a || "threw" in b) return "threw" in a && "threw" in b && a.threw === b.threw;
  return isDeepStrictEqual(a.value, b.value) && strictSerialize(a.value) === strictSerialize(b.value);
};

/** 判定を無視して、新しい経路を直接呼ぶ（本番と同じく、ブロックの中身は読まず、読み手が要る site だけ読む） */
const relationsOf = (noteId: string, doc: GraphiumDocument, sites: ReadonlySet<RelationSite>) =>
  extractNoteRelations(noteId, doc, { blockContents: false, sites });
const directReaders: LineageBodyReaders = {
  upstreamBody: (n, d, r) => upstreamFromRelations(n, d, relationsOf(n, d, UPSTREAM_SITES), r),
  noteLinks: (n, d) => noteLinksFromRelations(relationsOf(n, d, NOTE_LINKS_SITES)),
  derivesFromSource: (n, d, s) => {
    if (!d || d.source === "ai") return false;
    return externalSourceIdsFromRelations(relationsOf(n, d, SOURCE_SITES)).includes(s);
  },
  upstreamKnowledge: (n, d, r) => {
    const meta = d?.wikiMeta;
    if (!meta || !d) return [];
    return knowledgeUpstreamFromRelations(n, meta.kind, relationsOf(n, d, KNOWLEDGE_UPSTREAM_SITES), r);
  },
};

type Opts = { direction?: "upstream" | "downstream" | "both"; depth?: number };
const TRACES: { key: string; opts: Opts }[] = [
  { key: "trace-both-2", opts: {} },
  { key: "trace-up-3", opts: { direction: "upstream", depth: 3 } },
  { key: "trace-down-3", opts: { direction: "downstream", depth: 3 } },
];

/** 入口を全部呼ぶ。readers が無ければ本番の入口、あれば差し替えた版 */
function callAll(id: string, r: ProvGraphReader, readers: LineageBodyReaders | undefined, withTrace: boolean): Record<string, Outcome> {
  const out: Record<string, Outcome> = {
    up: run(() => (readers ? upstreamOfWith(id, r, readers) : upstreamOf(id, r))),
    down: run(() => (readers ? downstreamOfWith(id, r, readers) : downstreamOf(id, r))),
    conn: run(() => (readers ? connectionsOfWith(id, r, readers) : connectionsOf(id, r))),
    kup: run(() => (readers ? upstreamKnowledgeOfWith(id, r, readers) : upstreamKnowledgeOf(id, r))),
    kdown: run(() => downstreamKnowledgeOf(id, r)),
  };
  if (withTrace) {
    for (const t of TRACES) out[t.key] = run(() => (readers ? traceLineageWith(id, t.opts, r, readers) : traceLineage(id, t.opts, r)));
  }
  return out;
}

// ── 集計 ──

const OPS = ["up", "noteLinks", "source", "knowUp"] as const;
type Op = (typeof OPS)[number];
const newStats = () => ({
  /** 突き合わせた入口の呼び出し */
  calls: 0,
  /** 入口で前の読み方と違った（0 のはず） */
  entryDiffs: 0,
  /** 結果が空でなかった呼び出し（入口ごと） */
  nonEmpty: {} as Record<string, number>,
  /** 前の読み方が例外を投げた呼び出し */
  legacyThrew: 0,
  /** 本体の読み方 4 か所ごとの、判定の true / false・判定を無視したときの差・判定が true なのに出た差（0 のはず） */
  ops: Object.fromEntries(OPS.map((o) => [o, { wf: 0, notWf: 0, guardedDiffs: 0, diffsWhileWf: 0 }])) as Record<Op, { wf: number; notWf: number; guardedDiffs: number; diffsWhileWf: number }>,
});
type Stats = ReturnType<typeof newStats>;
const snapshot = (s: Stats): Stats => JSON.parse(JSON.stringify(s)) as Stats;

type Diff = { label: string; key: string; legacy: Outcome; prod: Outcome };

/** 1 つの起点について、本番の入口と前の読み方に固定した版を突き合わせる */
function compareStart(stats: Stats, diffs: Diff[], label: string, id: string, r: ProvGraphReader, withTrace: boolean): void {
  const prod = callAll(id, r, undefined, withTrace);
  const legacy = callAll(id, r, legacyReaders, withTrace);
  for (const key of Object.keys(prod)) {
    stats.calls++;
    const l = legacy[key];
    if ("threw" in l) stats.legacyThrew++;
    else if (Array.isArray(l.value) ? l.value.length > 0 : (l.value as { upstream: unknown[]; downstream: unknown[]; connections: unknown[] }).upstream.length + (l.value as { downstream: unknown[] }).downstream.length + (l.value as { connections: unknown[] }).connections.length > 0) {
      stats.nonEmpty[key] = (stats.nonEmpty[key] ?? 0) + 1;
    }
    if (!same(prod[key], l)) {
      stats.entryDiffs++;
      if (diffs.length < 5) diffs.push({ label, key, legacy: l, prod: prod[key] });
    }
  }
}

/** 本体の読み方 4 か所を、1 文書について単独で突き合わせる（判定・判定を無視した差・判定が true なのに出た差を数える） */
function compareOps(stats: Stats, noteId: string, doc: GraphiumDocument, r: ProvGraphReader, sourceIds: string[]): void {
  const rec = (op: Op, wf: boolean, l: Outcome, d: Outcome) => {
    const s = stats.ops[op];
    if (wf) s.wf++;
    else s.notWf++;
    if (!same(l, d)) {
      s.guardedDiffs++;
      if (wf) s.diffsWhileWf++;
    }
  };
  rec(
    "up",
    hasWellFormedUpstreamFields(doc),
    run(() => legacyReaders.upstreamBody(noteId, doc, r)),
    run(() => directReaders.upstreamBody(noteId, doc, r)),
  );
  rec(
    "noteLinks",
    hasWellFormedNoteLinksField(doc),
    run(() => legacyReaders.noteLinks(noteId, doc)),
    run(() => directReaders.noteLinks(noteId, doc)),
  );
  for (const s of sourceIds) {
    rec(
      "source",
      hasWellFormedSourceFields(doc),
      run(() => legacyReaders.derivesFromSource(noteId, doc, s)),
      run(() => directReaders.derivesFromSource(noteId, doc, s)),
    );
  }
  rec(
    "knowUp",
    hasWellFormedKnowledgeUpstreamFields(doc),
    run(() => legacyReaders.upstreamKnowledge(noteId, doc, r)),
    run(() => directReaders.upstreamKnowledge(noteId, doc, r)),
  );
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const totalOf = (s: Stats, f: (o: Stats["ops"][Op]) => number) => OPS.reduce((n, o) => n + f(s.ops[o]), 0);
const delta = (after: Stats, before: Stats, op: Op, k: "wf" | "notWf" | "guardedDiffs" | "diffsWhileWf") => after.ops[op][k] - before.ops[op][k];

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
type R = () => number;

// ── 保管庫（メモリ上の reader） ──

type Vault = Map<string, GraphiumDocument>;

/** 壊れた文書でも索引の行は作れるように、作れなければ題だけの文書で作る */
function entryOf(id: string, doc: GraphiumDocument): NoteIndexEntry {
  try {
    return buildIndexEntry(id, clone(doc));
  } catch {
    return buildIndexEntry(id, { version: 6, title: id, createdAt: "x", modifiedAt: "x", pages: [] } as unknown as GraphiumDocument);
  }
}

/** 索引（全ノート分）と、本体を読めるかどうかを選べる reader */
function memReader(vault: Vault, entries: NoteIndexEntry[], withBody: boolean): ProvGraphReader {
  const titles = new Map(entries.map((e) => [e.noteId, e.title]));
  return {
    entries: () => entries,
    readNote: (id) => (withBody ? (vault.get(id) ?? null) : null),
    sourceTitle: (id, t) => (t ?? titles).get(id) ?? `T:${id}`,
  };
}

function vaultOf(docs: { id: string; doc: GraphiumDocument }[]): { vault: Vault; entries: NoteIndexEntry[] } {
  const vault: Vault = new Map(docs.map((d) => [d.id, d.doc]));
  return { vault, entries: docs.map((d) => entryOf(d.id, d.doc)) };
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
const wikiDoc = (kind: string, wikiMeta: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  mkDoc([mkPage(0)], { title: `w-${kind}`, wikiMeta: { kind, ...wikiMeta }, ...extra });
const pl = (targetNoteId: string, extra: Record<string, unknown> = {}) => ({
  id: `l-${targetNoteId}`,
  sourceBlockId: "sb-1",
  targetBlockId: "tb-1",
  targetNoteId,
  type: "used",
  layer: "prov",
  createdBy: "human",
  ...extra,
});

/** 合成の保管庫 1 つ分（互いに線を張る）。キー: 文書の id */
function syntheticDocs(): { id: string; doc: GraphiumDocument }[] {
  const docs: { id: string; doc: GraphiumDocument }[] = [
    // 自分宛の provLinks・同じノート内の参照（targetBlockId だけ）・派生元が自分
    {
      id: "s-self",
      doc: mkDoc(
        [mkPage(0, { provLinks: [pl("s-self"), { id: "x", sourceBlockId: "sb-1", targetBlockId: "tb-9", type: "used" }, pl("s-dup")] })],
        { derivedFromNoteId: "s-self", derivedFromBlockId: "b-self" },
      ),
    },
    // 同じ相手・同じブロックの重複（畳む）・相手が同じでもブロックが違えば別の線・2 ページ目・3 ページ目の provLinks
    {
      id: "s-dup",
      doc: mkDoc(
        [
          mkPage(0, { provLinks: [pl("s-src"), pl("s-src"), pl("s-src", { targetBlockId: "tb-2" }), pl("s-src", { sourceBlockId: "sb-2" })] }),
          mkPage(1, { provLinks: [pl("s-src"), pl("s-parent", { type: "informed_by", targetNoteTitle: "親", targetStepTitle: "手順", targetEntityLabel: "試料" })] }),
          mkPage(2, { provLinks: [pl("s-child", { createdBy: "ai", sourceBlockId: "" })] }),
        ],
        { derivedFromNoteId: "s-parent", derivedFromBlockId: "blk-d" },
      ),
    },
    // 2 ページ目にだけ provLinks（先頭ページだけ読む読み手と違い、来歴は全ページを読む）
    { id: "s-p2", doc: mkDoc([mkPage(0), mkPage(1, { provLinks: [pl("s-src", { targetBlockId: undefined, sourceBlockId: "sb-p2" })] }), mkPage(2)]) },
    // AI 生成ノートは元資料を出さない
    { id: "s-ai", doc: mkDoc([mkPage(0)], { source: "ai", sourcePdfFileId: "f-1", sourceDocumentFileId: "f-3", sourceUrl: "https://a.example/" }) },
    // 元資料 3 種（pdf → document → url の順）
    { id: "s-src", doc: mkDoc([mkPage(0)], { sourcePdfFileId: "f-1", sourceDocumentFileId: "f-3", sourceUrl: "https://a.example/", noteLinks: [{ targetNoteId: "s-child", sourceBlockId: "b-1", type: "derived_from" }] }) },
    { id: "s-pdf-only", doc: mkDoc([mkPage(0)], { sourcePdfFileId: "f-2" }) },
    { id: "s-url-prefix", doc: mkDoc([mkPage(0)], { sourceUrl: "pdf:f-1" }) },
    // 接頭辞つきの id（外部資料の id・ノート id に似たもの）を相手にした provLinks と派生元
    { id: "s-prefixed", doc: mkDoc([mkPage(0, { provLinks: [pl("pdf:f-1"), pl("url:https://a.example/"), pl("wiki:x"), pl("a:b:c"), pl("__proto__")] })], { derivedFromNoteId: "pdf:f-1" }) },
    // 派生元の鍵（`<相手>:doc`）が provLinks の鍵と衝突する形（前の読み方は派生元の線を出さない）
    { id: "s-collide", doc: mkDoc([mkPage(0, { provLinks: [pl("s-src", { sourceBlockId: "sb-1", targetBlockId: "doc" })] })], { derivedFromNoteId: "s-src:sb-1" }) },
    // noteLinks: 派生（相手の derivedFromNoteId が自分）とつながり（それ以外）の混在
    {
      id: "s-parent",
      doc: mkDoc([mkPage(0)], {
        noteLinks: [
          { targetNoteId: "s-child", sourceBlockId: "b-1", type: "derived_from" },
          { targetNoteId: "s-friend", sourceBlockId: "b-2", type: "reference" },
          { targetNoteId: "s-friend" },
          { targetNoteId: "s-parent", sourceBlockId: "b-3" },
          { targetNoteId: "s-missing", sourceBlockId: "" },
        ],
      }),
    },
    { id: "s-child", doc: mkDoc([mkPage(0, { provLinks: [pl("s-src", { sourceBlockId: "sb-c" })] })], { derivedFromNoteId: "s-parent", derivedFromBlockId: "blk-c" }) },
    { id: "s-friend", doc: mkDoc([mkPage(0)], { noteLinks: [{ targetNoteId: "s-parent", sourceBlockId: "b-f" }] }) },
    // wikiMeta の各欄
    { id: "w-claim", doc: wikiDoc("claim", { derivedFromNotes: ["s-parent", "s-src"], derivedFromClaims: ["s-parent"] }) },
    {
      id: "w-topic",
      doc: wikiDoc("topic", {
        derivedFromClaims: ["w-claim", "s-parent", "w-topic", "w-claim"],
        derivedFromNotes: ["s-src", "pdf:f-1", "url:https://a.example/", "url:", "pdf:", "chat:c1", "memo:m1", "shared:s1", "w-claim", "conversation:c1", "w-topic"],
      }),
    },
    { id: "w-atom", doc: wikiDoc("atom", { derivedFromClaims: ["w-claim", "s-child"], derivedFromNotes: ["w-topic", "document:f-3"] }) },
    // topic・atom 以外の種類は derivedFromClaims を上流に出さない
    { id: "w-answer", doc: wikiDoc("answer", { derivedFromClaims: ["w-claim"], derivedFromNotes: ["s-parent", "pdf:f-2"] }) },
    { id: "w-nometa-claims", doc: wikiDoc("topic", {}) },
    // 前の読み方が例外を投げる・結果が分かれうる形（判定は false で、同じ例外か同じ出力になる）
    { id: "x-null-link", doc: mkDoc([mkPage(0, { provLinks: [null] })]) },
    { id: "x-notelink-null", doc: mkDoc([mkPage(0)], { noteLinks: [null] }) },
    { id: "x-target-number", doc: mkDoc([mkPage(0, { provLinks: [pl("s-src", { targetNoteId: 5 })] })], { noteLinks: [{ targetNoteId: 7 }] }) },
    { id: "x-no-source-block", doc: mkDoc([mkPage(0, { provLinks: [{ targetNoteId: "s-src", targetBlockId: "tb-1" }] })]) },
    { id: "x-notelink-no-target", doc: mkDoc([mkPage(0)], { noteLinks: [{ sourceBlockId: "b" }] }) },
    { id: "x-source-number", doc: mkDoc([mkPage(0)], { sourcePdfFileId: 5, sourceUrl: ["https://a.example/"] }) },
    { id: "x-wikimeta-string", doc: mkDoc([mkPage(0)], { wikiMeta: "x" }) },
    { id: "x-claims-string", doc: mkDoc([mkPage(0)], { wikiMeta: { kind: "topic", derivedFromClaims: "w-claim", derivedFromNotes: "s-src" } }) },
    { id: "x-claims-null-el", doc: mkDoc([mkPage(0)], { wikiMeta: { kind: "topic", derivedFromClaims: [null, "w-claim"], derivedFromNotes: [5] } }) },
    { id: "x-claims-empty-el", doc: mkDoc([mkPage(0)], { wikiMeta: { kind: "atom", derivedFromClaims: ["", "w-claim"], derivedFromNotes: [""] } }) },
    { id: "x-pages-string", doc: mkDoc([] as Record<string, unknown>[], { pages: "ab" }) },
    { id: "x-pages-null-page", doc: mkDoc([null as unknown as Record<string, unknown>, mkPage(0, { provLinks: [pl("s-src")] })]) },
    { id: "x-provlinks-object", doc: mkDoc([mkPage(0, { provLinks: {} })]) },
    { id: "x-derived-number", doc: mkDoc([mkPage(0)], { derivedFromNoteId: 5, derivedFromBlockId: 7 }) },
    { id: "x-sparse", doc: mkDoc([mkPage(0, { provLinks: new Array(3) })], { noteLinks: new Array(2) }) },
  ];
  return docs;
}

const SYN_SOURCE_IDS = ["pdf:f-1", "pdf:f-2", "pdf:5", "document:f-3", "url:https://a.example/", "url:pdf:f-1", "url:"];

// ──────────────────────────────────────────────
// (a) 見本の束
// ──────────────────────────────────────────────

describe("突き合わせ (a): 見本の束の全文書", () => {
  for (const route of ROUTES) {
    for (const withBody of [true, false]) {
      it(
        `全ノート・全外部資料 ID を起点に、入口の結果が前の読み方と同じ（${route}・${withBody ? "本体あり" : "索引だけ"}）`,
        () => {
          const docs = docsOf(corpus, route);
          const cache = new Map(docs.map((c) => [c.dir === "wiki" ? `wiki:${c.id}` : c.id, c.doc]));
          const reader = appGraphReader({
            entries: () => corpus.visibleNoteIndex.notes,
            getCachedDoc: (key) => (withBody ? cache.get(key) : undefined),
            media: () => corpus.mediaIndex.media,
          });
          const ext = new Set<string>();
          for (const c of docs) {
            const d = c.doc as unknown as Record<string, unknown>;
            if (typeof d.sourcePdfFileId === "string") ext.add(`pdf:${d.sourcePdfFileId}`);
            if (typeof d.sourceDocumentFileId === "string") ext.add(`document:${d.sourceDocumentFileId}`);
            if (typeof d.sourceUrl === "string") ext.add(`url:${d.sourceUrl}`);
            const meta = d.wikiMeta as { derivedFromNotes?: unknown[] } | undefined;
            for (const v of meta?.derivedFromNotes ?? []) if (typeof v === "string" && /^(pdf|document|url|chat|memo|conversation|shared|data|image):/.test(v)) ext.add(v);
          }
          const stats = newStats();
          const diffs: Diff[] = [];
          const noteIds = docs.map((c) => c.id);
          for (const id of noteIds) {
            compareStart(stats, diffs, `${route}:${id}`, id, reader, true);
            const doc = reader.readNote(id);
            if (doc) compareOps(stats, id, doc, reader, [...ext].slice(0, 6));
          }
          for (const id of ext) compareStart(stats, diffs, `${route}:${id}`, id, reader, true);
          expect(diffs).toEqual([]);
          expect(stats.entryDiffs).toBe(0);
          expect(totalOf(stats, (o) => o.diffsWhileWf)).toBe(0);
          // 空振り防止（束は 47 件以上・外部資料の起点がある・上流・下流・つながり・ナレッジ層のどれも空でない）
          expect(noteIds.length).toBeGreaterThanOrEqual(47);
          expect(ext.size).toBeGreaterThanOrEqual(3);
          expect(stats.nonEmpty.up ?? 0).toBeGreaterThan(5);
          expect(stats.nonEmpty.down ?? 0).toBeGreaterThan(withBody ? 3 : 1);
          expect(stats.nonEmpty.conn ?? 0).toBeGreaterThan(3);
          expect(stats.nonEmpty.kdown ?? 0).toBeGreaterThan(1);
          expect(stats.nonEmpty["trace-both-2"] ?? 0).toBeGreaterThan(10);
          if (withBody) {
            expect(stats.nonEmpty.kup ?? 0).toBeGreaterThan(3);
            // 束の文書は、本体の読み方 4 か所のすべてで判定が true になる文書を持つ（新しい経路を通っている）
            for (const op of OPS) expect(stats.ops[op].wf, op).toBeGreaterThan(0);
            // 外部資料を起点にした下流が空でない
            expect([...ext].some((id) => downstreamOf(id, reader).length > 0)).toBe(true);
          }
        },
        TIMEOUT,
      );
    }
  }
});

// ──────────────────────────────────────────────
// (b) 合成した文書
// ──────────────────────────────────────────────

describe("突き合わせ (b): 合成した文書", () => {
  const docs = syntheticDocs();
  const { vault, entries } = vaultOf(docs);
  const ids = docs.map((d) => d.id);

  for (const withBody of [true, false]) {
    it(`全文書・全外部資料 ID を起点に、前の読み方と同じ（${withBody ? "本体あり" : "索引だけ"}）`, () => {
      const reader = memReader(vault, entries, withBody);
      const stats = newStats();
      const diffs: Diff[] = [];
      for (const id of ids) {
        compareStart(stats, diffs, id, id, reader, true);
        compareOps(stats, id, vault.get(id) as GraphiumDocument, reader, SYN_SOURCE_IDS);
      }
      for (const id of SYN_SOURCE_IDS) compareStart(stats, diffs, id, id, reader, true);
      expect(diffs).toEqual([]);
      expect(stats.entryDiffs).toBe(0);
      expect(totalOf(stats, (o) => o.diffsWhileWf)).toBe(0);
      expect(stats.nonEmpty.up ?? 0).toBeGreaterThan(5);
      expect(stats.nonEmpty.conn ?? 0).toBeGreaterThan(2);
      if (withBody) {
        // 判定が true の文書も false の文書も、全部の読み方にある
        for (const op of OPS) {
          expect(stats.ops[op].wf, `${op} wf`).toBeGreaterThan(10);
          expect(stats.ops[op].notWf, `${op} notWf`).toBeGreaterThan(0);
        }
        // 前の読み方が例外を投げる形がある（同じ例外になっていること）
        expect(stats.legacyThrew).toBeGreaterThanOrEqual(4);
        // 判定を無視すると差か例外が出る形がある
        expect(totalOf(stats, (o) => o.guardedDiffs)).toBeGreaterThanOrEqual(8);
      }
    });
  }

  it("線の形（空振りしていない）: 自分宛・重複・2 ページ目・派生元の鍵の衝突・元資料 3 種・AI 生成・派生とつながり・wikiMeta", () => {
    const reader = memReader(vault, entries, true);
    const L = (id: string) => upstreamOfWith(id, reader, legacyReaders).map((e) => `${e.noteId}|${e.sourceBlockId}|${e.targetBlockId}`);
    // 自分宛・派生元が自分は出ない。targetNoteId の無い線も出ない
    expect(L("s-self")).toEqual(["s-dup|sb-1|tb-1"]);
    // 同じ（相手・元ブロック・相手ブロック）は 1 本。ブロックが違えば別。2・3 ページ目も読む。派生元は最後（元資料の前）
    expect(L("s-dup")).toEqual(["s-src|sb-1|tb-1", "s-src|sb-1|tb-2", "s-src|sb-2|tb-1", "s-parent|sb-1|tb-1", "s-child||tb-1", "s-parent|blk-d|blk-d"]);
    expect(L("s-p2")).toEqual(["s-src|sb-p2|undefined"]);
    // 派生元の鍵が provLinks の鍵と衝突すると、派生元の線は出ない
    expect(L("s-collide")).toEqual(["s-src|sb-1|doc"]);
    expect(L("s-ai")).toEqual([]);
    expect(L("s-src")).toEqual(["pdf:f-1||", "document:f-3||", "url:https://a.example/||"]);
    expect(L("s-prefixed")).toEqual(["pdf:f-1|sb-1|tb-1", "url:https://a.example/|sb-1|tb-1", "wiki:x|sb-1|tb-1", "a:b:c|sb-1|tb-1", "__proto__|sb-1|tb-1", "pdf:f-1||"]);
    expect(L("s-child")).toEqual(["s-src|sb-c|tb-1", "s-parent|blk-c|blk-c"]);
    // 派生（相手の derivedFromNoteId が自分）とつながり
    const down = downstreamOfWith("s-parent", reader, legacyReaders).map((e) => e.noteId);
    expect(down).toContain("s-child");
    expect(down).not.toContain("s-friend");
    expect(connectionsOfWith("s-parent", reader, legacyReaders).map((e) => e.noteId)).toEqual(["s-friend", "s-missing"]);
    // 外部資料を起点にした下流（AI 生成は除く・pdf のみ・url の取り違えなし）
    expect(downstreamOfWith("pdf:f-1", reader, legacyReaders).map((e) => e.noteId)).toEqual(["s-src"]);
    expect(downstreamOfWith("url:pdf:f-1", reader, legacyReaders).map((e) => e.noteId)).toEqual(["s-url-prefix"]);
    // ナレッジ層
    const K = (id: string) => upstreamKnowledgeOfWith(id, reader, legacyReaders).map((e) => e.noteId);
    expect(K("w-topic")).toEqual(["w-claim", "s-parent", "s-src", "pdf:f-1", "url:https://a.example/", "url:", "pdf:", "chat:c1", "memo:m1", "shared:s1", "conversation:c1"]);
    expect(K("w-answer")).toEqual(["s-parent", "pdf:f-2"]);
    expect(K("w-atom")).toEqual(["w-claim", "s-child", "w-topic", "document:f-3"]);
    const kd = downstreamKnowledgeOf("w-claim", reader).map((e) => e.noteId);
    expect(kd).toContain("w-topic");
    expect(kd).toContain("w-atom");
  });

  it("前の読み方が投げる形・結果が分かれうる形は、判定が false で、同じ例外か同じ出力になる", () => {
    const reader = memReader(vault, entries, true);
    const bad = ["x-null-link", "x-notelink-null", "x-target-number", "x-no-source-block", "x-notelink-no-target", "x-source-number", "x-wikimeta-string", "x-claims-string", "x-claims-null-el", "x-pages-string", "x-pages-null-page", "x-provlinks-object", "x-derived-number", "x-sparse"];
    let threw = 0;
    for (const id of bad) {
      const doc = vault.get(id) as GraphiumDocument;
      const wf = [hasWellFormedUpstreamFields(doc), hasWellFormedNoteLinksField(doc), hasWellFormedSourceFields(doc), hasWellFormedKnowledgeUpstreamFields(doc)];
      // どれか 1 つは false（その読み方だけ前の読み方へ回る）
      expect(wf.includes(false), id).toBe(true);
      const diffs: Diff[] = [];
      compareStart(newStats(), diffs, id, id, reader, true);
      expect(diffs, id).toEqual([]);
      if ("threw" in run(() => upstreamOfWith(id, reader, legacyReaders)) || "threw" in run(() => downstreamOfWith(id, reader, legacyReaders))) threw++;
    }
    expect(threw).toBeGreaterThanOrEqual(2);
  });

  it("本体が文書でない値（文字列・配列・数値）を返す reader でも、判定は投げず、同じ結果か同じ例外になる", () => {
    for (const weird of ["abc", ["a"], 5, true, "", 0] as unknown[]) {
      const vw: Vault = new Map([["a", weird as GraphiumDocument], ["b", weird as GraphiumDocument]]);
      const es = [entryOf("a", mkDoc([mkPage(0)])), entryOf("b", wikiDoc("topic", {}))];
      const r = memReader(vw, es, true);
      for (const f of [hasWellFormedUpstreamFields, hasWellFormedNoteLinksField, hasWellFormedSourceFields, hasWellFormedKnowledgeUpstreamFields]) {
        expect(() => f(weird)).not.toThrow();
        expect(f(weird)).toBe(false);
      }
      const diffs: Diff[] = [];
      for (const id of ["a", "b", "pdf:f-1"]) compareStart(newStats(), diffs, `${String(weird)}:${id}`, id, r, true);
      expect(diffs).toEqual([]);
    }
  });
});

// ──────────────────────────────────────────────
// (c) 壊した変種
// ──────────────────────────────────────────────

type Slot = { parent: Record<string | number, unknown>; key: string | number };
const ROOT_KEYS = ["pages", "derivedFromNoteId", "derivedFromBlockId", "noteLinks", "sourcePdfFileId", "sourceDocumentFileId", "sourceUrl", "source", "wikiMeta"];

/** 文書の中を歩いて、壊す場所を集める（来歴が読む欄の下を深さ 6 まで） */
function slotsIn(doc: GraphiumDocument): Slot[] {
  const out: Slot[] = [];
  const walk = (parent: Record<string | number, unknown>, key: string | number, depth: number) => {
    out.push({ parent, key });
    const v = parent[key];
    if (depth <= 0 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) v.forEach((_, i) => walk(v as unknown as Record<number, unknown>, i, depth - 1));
    else for (const k of Object.keys(v)) walk(v as Record<string, unknown>, k, depth - 1);
  };
  const d = doc as unknown as Record<string, unknown>;
  for (const k of Object.keys(d)) if (ROOT_KEYS.includes(k)) walk(d, k, 6);
  return out;
}

const ID_POOL = ["s-parent", "s-src", "n-1", "n-2", "pdf:f-1", "document:f-3", "url:https://a.example/", "url:", "pdf:", "chat:1", "memo:m", "", "  x  ", "shared:s1", "conversation:c1", "w-claim", "__proto__"];
const LIKES: unknown[] = [
  { targetNoteId: "n-w", targetBlockId: "b-w", sourceBlockId: "sb" },
  { targetNoteId: "" },
  { targetNoteId: 5 },
  { targetBlockId: "only-block", sourceBlockId: "sb" },
  { targetNoteId: "n-x", sourceBlockId: "sb" },
  { targetNoteId: "n-y", sourceBlockId: 7 },
  { targetNoteId: "n-z" },
  [{ targetNoteId: "n-l", sourceBlockId: "sb" }],
  [{ targetNoteId: "n-l" }, null],
  { kind: "topic", derivedFromClaims: ["n-1"], derivedFromNotes: ["pdf:f-1"] },
  { kind: "atom", derivedFromClaims: "n-1" },
  { derivedFromClaims: [null] },
  { kind: 5 },
];
const WEIRD: unknown[] = [null, 5, "文字列", [], ["a"], [[null]], {}, { x: 1 }, true, false, 0, "", "abc", ...ID_POOL, ...LIKES];

/** 1 つの壊し方を、場所に当てる */
function mutate(r: R, doc: GraphiumDocument): void {
  const slots = slotsIn(doc);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const roll = r();
  const d = doc as unknown as Record<string, unknown>;
  if (roll < 0.2) {
    // 来歴が読む欄を、整った形で足す・差し替える（新しい経路に乗る文書を増やす）
    if (r() < 0.5) d.derivedFromNoteId = pick(ID_POOL);
    if (r() < 0.4) d.derivedFromBlockId = pick(ID_POOL);
    if (r() < 0.5) d.noteLinks = [{ targetNoteId: pick(ID_POOL.filter(Boolean)), ...(r() < 0.5 ? { sourceBlockId: pick(ID_POOL) } : {}) }];
    if (r() < 0.4) d.sourcePdfFileId = pick(ID_POOL.filter(Boolean));
    if (r() < 0.3) d.sourceUrl = pick(ID_POOL.filter(Boolean));
    if (r() < 0.2) d.source = pick(["ai", "user", "x"]);
    if (r() < 0.4) d.wikiMeta = { kind: pick(["topic", "atom", "claim", "answer"]), derivedFromClaims: [pick(ID_POOL), pick(ID_POOL)], derivedFromNotes: [pick(ID_POOL), pick(ID_POOL)] };
    const p = (d.pages as Record<string, unknown>[] | undefined)?.[Math.floor(r() * 2)];
    if (p && typeof p === "object" && r() < 0.6) p.provLinks = [pl(pick(ID_POOL.filter(Boolean)), { sourceBlockId: pick(["sb-1", "sb-2", ""]), targetBlockId: pick(["tb-1", "", "doc"]) })];
    return;
  }
  if (slots.length === 0) return;
  const s = pick(slots);
  const cur = s.parent[s.key];
  if (roll < 0.5) {
    // 共有の見本を差し込むと、後の壊し方が見本そのものを書き換える（変種をまたいで巡回ができる）ので、複製を入れる
    s.parent[s.key] = structuredClone(pick(WEIRD));
  } else if (roll < 0.62 && typeof cur === "string") {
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
    s.parent[s.key] = cur && typeof cur === "object" && !Array.isArray(cur) ? { id: "wrap", children: [cur, null, cur] } : [cur];
  } else if (roll < 0.9) {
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
        const base = docsOf(corpus, route);
        const syn = syntheticDocs().filter((d) => !d.id.startsWith("x-"));
        const synEntries = syn.map((d) => entryOf(d.id, d.doc));
        const entries = [...corpus.visibleNoteIndex.notes, ...synEntries];
        const baseCache = new Map<string, GraphiumDocument>();
        for (const c of base) baseCache.set(c.dir === "wiki" ? `wiki:${c.id}` : c.id, c.doc);
        for (const d of syn) baseCache.set(d.id, d.doc);
        const subjects = [...base.map((c) => ({ id: c.id, key: c.dir === "wiki" ? `wiki:${c.id}` : c.id, doc: c.doc })), ...syn.map((d) => ({ id: d.id, key: d.id, doc: d.doc }))];
        const allIds = subjects.map((s) => s.id);

        let seed = route === "app" ? 31_000 : 77_000;
        const diffs: Diff[] = [];
        const stats = newStats();
        const before = snapshot(stats);
        let variants = 0;
        let changed = 0;
        let throwing = 0;
        let allNew = 0;
        let anyFallback = 0;
        for (const s of subjects) {
          for (let v = 0; v < VARIANTS_PER_DOC; v++) {
            const r = rng(seed++);
            const doc = structuredClone(s.doc);
            const n = 1 + Math.floor(r() * 3);
            for (let k = 0; k < n; k++) mutate(r, doc);
            const cache = new Map(baseCache);
            cache.set(s.key, doc);
            const reader = appGraphReader({ entries: () => entries, getCachedDoc: (key) => cache.get(key), media: () => corpus.mediaIndex.media });
            // 起点: 壊した文書そのもの・その元資料・メンバー知見・ほかの文書
            const dd = doc as unknown as Record<string, unknown>;
            const srcIds = [
              typeof dd.sourcePdfFileId === "string" ? `pdf:${dd.sourcePdfFileId}` : "",
              typeof dd.sourceDocumentFileId === "string" ? `document:${dd.sourceDocumentFileId}` : "",
              typeof dd.sourceUrl === "string" ? `url:${dd.sourceUrl}` : "",
              "pdf:f-1",
            ].filter(Boolean);
            const wm = dd.wikiMeta as { derivedFromClaims?: unknown } | undefined;
            const claims = Array.isArray(wm?.derivedFromClaims) ? (wm?.derivedFromClaims as unknown[]).filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, 2) : [];
            const other = allIds[Math.floor(r() * allIds.length)];
            const starts = [s.id, ...srcIds.slice(0, 2), ...claims, other];
            const b0 = snapshot(stats);
            compareStart(stats, diffs, `${route}:${s.id} seed=${seed - 1}`, s.id, reader, true);
            for (const st of starts.slice(1)) compareStart(stats, diffs, `${route}:${s.id}→${st} seed=${seed - 1}`, st, reader, false);
            compareOps(stats, s.id, doc, reader, [...srcIds, "url:", "pdf:5"]);
            variants++;
            const a1 = snapshot(stats);
            const wfAll = OPS.every((o) => a1.ops[o].wf - b0.ops[o].wf > 0 && a1.ops[o].notWf - b0.ops[o].notWf === 0);
            if (wfAll) allNew++;
            else anyFallback++;
            if (JSON.stringify(doc) !== JSON.stringify(s.doc)) changed++;
            if (a1.legacyThrew > b0.legacyThrew) throwing++;
          }
        }
        expect(diffs).toEqual([]);
        expect(stats.entryDiffs).toBe(0);
        const d = (op: Op, k: "wf" | "notWf" | "guardedDiffs" | "diffsWhileWf") => delta(stats, before, op, k);
        // 判定が true なのに前の読み方と違った（0 のはず）
        for (const op of OPS) expect(d(op, "diffsWhileWf"), op).toBe(0);
        // 空振り防止（実測を見て下限を置く）: 壊し方が届いていること・新しい経路と前の読み方の両方を十分に通っていること
        expect(variants).toBeGreaterThanOrEqual(5_000);
        expect(changed).toBeGreaterThanOrEqual(3_000);
        expect(allNew).toBeGreaterThanOrEqual(2_000);
        expect(anyFallback).toBeGreaterThanOrEqual(800);
        expect(throwing).toBeGreaterThanOrEqual(150);
        for (const op of OPS) {
          expect(d(op, "wf"), `${op} wf`).toBeGreaterThanOrEqual(1_500);
          expect(d(op, "notWf"), `${op} notWf`).toBeGreaterThanOrEqual(150);
        }
        // 判定を無視すると差が出た（判定が効いている証拠）
        expect(OPS.reduce((n, o) => n + d(o, "guardedDiffs"), 0)).toBeGreaterThanOrEqual(400);
        totalsC.variants += variants;
        totalsC.newPath += allNew;
        totalsC.fallback += anyFallback;
      },
      TIMEOUT,
    );
  }
  it("2 経路合わせて 1 万変種以上（新経路 4 か所すべてに乗った件数と、どこか 1 か所は前の読み方へ回った件数を数える）", () => {
    expect(totalsC.variants).toBeGreaterThanOrEqual(10_000);
    expect(totalsC.newPath + totalsC.fallback).toBe(totalsC.variants);
    expect(totalsC.newPath).toBeGreaterThan(0);
    expect(totalsC.fallback).toBeGreaterThan(0);
  });
});
const totalsC = { variants: 0, newPath: 0, fallback: 0 };

// ──────────────────────────────────────────────
// (d) 判定を常に true にした対照
// ──────────────────────────────────────────────

describe("突き合わせ (d): 判定が実際に効いている", () => {
  it("判定を無視して新しい経路を直接呼ぶと、前の読み方と違う結果（出力か例外）になる文書がある。判定はその文書で false", () => {
    const cases: { name: string; op: Op; doc: GraphiumDocument; wf: (d: unknown) => boolean }[] = [
      { name: "targetNoteId が数値（前は truthy なら通す）", op: "up", doc: mkDoc([mkPage(0, { provLinks: [pl("x", { targetNoteId: 5, targetBlockId: undefined })] })]), wf: hasWellFormedUpstreamFields },
      { name: "sourceBlockId が無い（前は undefined・抽出は空文字）", op: "up", doc: mkDoc([mkPage(0, { provLinks: [{ targetNoteId: "n", targetBlockId: "t" }] })]), wf: hasWellFormedUpstreamFields },
      { name: "provLinks に null（前は例外・抽出は飲み込む）", op: "up", doc: mkDoc([mkPage(0, { provLinks: [null] })]), wf: hasWellFormedUpstreamFields },
      { name: "derivedFromBlockId が数値", op: "up", doc: mkDoc([mkPage(0)], { derivedFromNoteId: "n", derivedFromBlockId: 7 }), wf: hasWellFormedUpstreamFields },
      { name: "sourcePdfFileId が数値", op: "up", doc: mkDoc([mkPage(0)], { sourcePdfFileId: 5 }), wf: hasWellFormedUpstreamFields },
      { name: "noteLinks の targetNoteId が無い", op: "noteLinks", doc: mkDoc([mkPage(0)], { noteLinks: [{ sourceBlockId: "b" }] }), wf: hasWellFormedNoteLinksField },
      { name: "noteLinks に null", op: "noteLinks", doc: mkDoc([mkPage(0)], { noteLinks: [null] }), wf: hasWellFormedNoteLinksField },
      { name: "元資料が数値", op: "source", doc: mkDoc([mkPage(0)], { sourcePdfFileId: 5 }), wf: hasWellFormedSourceFields },
      { name: "derivedFromNotes の要素が数値", op: "knowUp", doc: mkDoc([mkPage(0)], { wikiMeta: { kind: "topic", derivedFromNotes: [5, "n-1"] } }), wf: hasWellFormedKnowledgeUpstreamFields },
      { name: "derivedFromClaims が文字列（前は 1 字ずつ読む）", op: "knowUp", doc: mkDoc([mkPage(0)], { wikiMeta: { kind: "topic", derivedFromClaims: "ab" } }), wf: hasWellFormedKnowledgeUpstreamFields },
    ];
    let differed = 0;
    const sourceIds = ["pdf:5", "pdf:f-1", "url:"];
    for (const c of cases) {
      expect(c.wf(c.doc), c.name).toBe(false);
      const r = memReader(new Map([["x", c.doc]]), [entryOf("x", mkDoc([mkPage(0)]))], true);
      const stats = newStats();
      compareOps(stats, "x", c.doc, r, sourceIds);
      expect(stats.ops[c.op].diffsWhileWf).toBe(0);
      if (stats.ops[c.op].guardedDiffs > 0) differed++;
      // 本番の入口は前の読み方と同じ
      const diffs: Diff[] = [];
      compareStart(newStats(), diffs, c.name, "x", r, true);
      expect(diffs, c.name).toEqual([]);
    }
    expect(differed).toBe(cases.length);
  });
});

// ──────────────────────────────────────────────
// (e) 整った形の乱数
// ──────────────────────────────────────────────

const VAULT_IDS = ["gen-a", "gen-b", "gen-c", "gen-d", "gen-e", "gen-w1", "gen-w2", "__proto__"];
/** 接頭辞つき・__proto__・空白入り・長い文字列・絵文字を含む、空でない id の候補（vault の id は自分宛・相互の線になる） */
const G_IDS = [
  ...VAULT_IDS,
  ...VAULT_IDS,
  "pdf:x", "url:https://example.test/a", "wiki:x", "a:b:c", "gen-b:sb-1", "  空白 入り  ", "x".repeat(300), "😀", "日本語ノート", "n-missing", "constructor",
];
const G_REFS = ["pdf:f-1", "pdf:f-2", "document:f-3", "url:https://a.example/", "url:", "pdf:", "chat:123", "memo:m1", "shared:s1", "conversation:c1", "data:f-1", "image:f-2"];
const gpick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: R, p: number) => r() < p;
const many = <T,>(r: R, max: number, f: () => T): T[] => Array.from({ length: Math.floor(r() * (max + 1)) }, f);

function genProvLink(r: R): Record<string, unknown> {
  const l: Record<string, unknown> = { id: `l${Math.floor(r() * 1000)}` };
  const roll = r();
  if (roll < 0.1) l.targetNoteId = chance(r, 0.5) ? "" : null;
  else if (roll >= 0.15) l.targetNoteId = chance(r, 0.15) ? gpick(r, G_REFS) : gpick(r, G_IDS);
  // targetNoteId が空でない線は sourceBlockId が必ず文字列（整った形）
  l.sourceBlockId = gpick(r, ["sb-1", "sb-2", "sb-3", ""]);
  if (chance(r, 0.6)) l.targetBlockId = gpick(r, ["tb-1", "tb-2", "doc", "", null]);
  if (chance(r, 0.3)) l.targetNoteTitle = gpick(r, ["題 A", "", "😀"]);
  if (chance(r, 0.3)) l.targetStepTitle = "手順";
  if (chance(r, 0.3)) l.targetEntityLabel = "試料";
  if (chance(r, 0.5)) l.createdBy = gpick(r, ["human", "ai", "system"]);
  if (chance(r, 0.7)) l.type = gpick(r, ["used", "derived_from", "informed_by", "generated"]);
  return l;
}

function genDoc(r: R, selfId: string, wiki: boolean): GraphiumDocument {
  const laterOnly = chance(r, 0.2);
  const pageCount = laterOnly ? 2 + Math.floor(r() * 2) : chance(r, 0.08) ? 0 : 1 + Math.floor(r() * 3);
  const pages = Array.from({ length: pageCount }, (_, pi) => {
    const page: Record<string, unknown> = { id: `p${pi}`, title: "p", blocks: [para(`b${pi}`)], labels: {} };
    if (laterOnly && pi === 0) return page;
    if (chance(r, 0.85)) page.provLinks = many(r, 4, () => genProvLink(r));
    return page;
  });
  const doc: Record<string, unknown> = { version: 6, title: `t-${selfId}`, createdAt: "x", modifiedAt: "x", pages };
  if (chance(r, 0.03)) delete doc.pages;
  if (chance(r, 0.4)) doc.derivedFromNoteId = chance(r, 0.1) ? "" : gpick(r, G_IDS);
  if (chance(r, 0.3)) doc.derivedFromBlockId = gpick(r, ["db", "", "db-2"]);
  if (chance(r, 0.5)) {
    doc.noteLinks = many(r, 4, () => ({
      targetNoteId: gpick(r, G_IDS),
      ...(chance(r, 0.6) ? { sourceBlockId: gpick(r, ["sb-1", "sb-2", ""]) } : {}),
      ...(chance(r, 0.4) ? { type: gpick(r, ["derived_from", "reference", "used"]) } : {}),
    }));
  }
  if (chance(r, 0.03)) {
    // 派生元の鍵の衝突（`<相手>:doc` と provLinks の鍵）
    const first = (doc.pages as Record<string, unknown>[] | undefined)?.[0];
    if (first) first.provLinks = [{ id: "c", targetNoteId: "gen-b", sourceBlockId: "sb-1", targetBlockId: "doc" }];
    doc.derivedFromNoteId = "gen-b:sb-1";
  }
  if (chance(r, 0.3)) doc.sourcePdfFileId = gpick(r, ["f-1", "f-2"]);
  if (chance(r, 0.2)) doc.sourceDocumentFileId = "f-3";
  if (chance(r, 0.25)) doc.sourceUrl = gpick(r, ["https://a.example/", "https://b.example/", "pdf:f-1"]);
  if (chance(r, 0.15)) doc.source = "ai";
  if (wiki || chance(r, 0.05)) {
    const meta: Record<string, unknown> = { kind: gpick(r, ["topic", "atom", "claim", "answer", "summary", "synthesis"]) };
    if (chance(r, 0.8)) meta.derivedFromClaims = many(r, 4, () => gpick(r, G_IDS));
    if (chance(r, 0.8)) meta.derivedFromNotes = many(r, 5, () => (chance(r, 0.4) ? gpick(r, G_REFS) : gpick(r, G_IDS)));
    doc.wikiMeta = meta;
  }
  return doc as unknown as GraphiumDocument;
}

describe("突き合わせ (e): 整った形の乱数", () => {
  it(
    `${GENERATED_VAULTS} 保管庫（各 ${VAULT_IDS.length} 文書）: 全部、前の読み方へ落ちずに新しい経路を通り、一致する`,
    () => {
      const stats = newStats();
      const diffs: Diff[] = [];
      let docsN = 0;
      let allWellFormed = 0;
      let selfLinkDocs = 0;
      let selfDerived = 0;
      let exotic = 0;
      let collision = 0;
      let laterOnlyDocs = 0;
      let withUp = 0;
      let withKnowledge = 0;
      let aiWithSource = 0;
      const startsExt = ["pdf:f-1", "pdf:f-2", "document:f-3", "url:https://a.example/", "url:https://b.example/", "url:pdf:f-1"];
      for (let i = 0; i < GENERATED_VAULTS; i++) {
        const r = rng(1_900_000 + i);
        const docs = VAULT_IDS.map((id, k) => ({ id, doc: genDoc(r, id, k >= 5 && k <= 6) }));
        const { vault, entries } = vaultOf(docs);
        const reader = memReader(vault, entries, true);
        for (const { id, doc } of docs) {
          docsN++;
          const wf = [hasWellFormedUpstreamFields(doc), hasWellFormedNoteLinksField(doc), hasWellFormedSourceFields(doc), hasWellFormedKnowledgeUpstreamFields(doc)];
          if (wf.every(Boolean)) allWellFormed++;
          const up = upstreamOf(id, reader);
          if (up.length > 0) withUp++;
          const dd = doc as unknown as Record<string, unknown>;
          // 入力に自分宛の線がある文書（来歴は自分宛を出さない）
          const pgs0 = (dd.pages as { provLinks?: { targetNoteId?: unknown }[] }[] | undefined) ?? [];
          if (pgs0.some((p) => (p.provLinks ?? []).some((l) => l.targetNoteId === id)) || (dd.noteLinks as { targetNoteId?: unknown }[] | undefined)?.some((l) => l.targetNoteId === id)) selfLinkDocs++;
          if (dd.derivedFromNoteId === id) selfDerived++;
          if (dd.derivedFromNoteId === "gen-b:sb-1" && up.every((e) => e.noteId !== "gen-b:sb-1")) collision++;
          if (up.some((e) => ["__proto__", "😀", "a:b:c"].includes(e.noteId) || e.noteId.length === 300)) exotic++;
          const pgs = (dd.pages as { provLinks?: unknown[] }[] | undefined) ?? [];
          if (pgs.length >= 2 && (pgs[0].provLinks ?? []).length === 0 && pgs.slice(1).some((p) => (p.provLinks ?? []).length > 0)) laterOnlyDocs++;
          if (upstreamKnowledgeOf(id, reader).length > 0) withKnowledge++;
          if (dd.source === "ai" && (dd.sourcePdfFileId || dd.sourceUrl)) aiWithSource++;
          compareStart(stats, diffs, `gen seed=${1_900_000 + i}:${id}`, id, reader, i % 10 === 0);
          compareOps(stats, id, doc, reader, startsExt);
        }
        for (const e of startsExt) compareStart(stats, diffs, `gen seed=${1_900_000 + i}:${e}`, e, reader, false);
        if (diffs.length > 0) break;
      }
      expect(diffs).toEqual([]);
      expect(stats.entryDiffs).toBe(0);
      for (const op of OPS) {
        expect(stats.ops[op].diffsWhileWf, op).toBe(0);
        // 空振り防止: 全部の文書で判定が true（前の読み方へ落ちない）
        expect(stats.ops[op].notWf, op).toBe(0);
      }
      expect(docsN).toBe(GENERATED_VAULTS * VAULT_IDS.length);
      expect(allWellFormed).toBe(docsN);
      expect(docsN).toBeGreaterThanOrEqual(30_000);
      // 空でない結果・自分宛・派生元が自分・特殊な id・派生元の鍵の衝突・2 ページ目だけの線・ナレッジ層・AI 生成の元資料が、十分に出ている
      expect(withUp).toBeGreaterThan(docsN * 0.5);
      expect(selfLinkDocs).toBeGreaterThan(docsN * 0.1);
      expect(selfDerived).toBeGreaterThan(docsN * 0.01);
      expect(exotic).toBeGreaterThan(docsN * 0.1);
      expect(collision).toBeGreaterThan(10);
      expect(laterOnlyDocs).toBeGreaterThan(docsN * 0.05);
      expect(withKnowledge).toBeGreaterThan(1_000);
      expect(aiWithSource).toBeGreaterThan(500);
      expect(stats.nonEmpty.down ?? 0).toBeGreaterThan(docsN * 0.2);
      expect(stats.nonEmpty.conn ?? 0).toBeGreaterThan(docsN * 0.1);
      expect(stats.nonEmpty.kdown ?? 0).toBeGreaterThan(1_000);
      // 外部資料を起点にした下流が空でない
      expect(stats.calls).toBeGreaterThan(docsN * 5);
    },
    TIMEOUT,
  );
});

// ──────────────────────────────────────────────
// (f) 大きい文書
// ──────────────────────────────────────────────

describe("突き合わせ (f): 大きい文書でも判定は true のまま、同じ結果", () => {
  const link = (i: number) => ({ id: `l${i}`, targetNoteId: `n-${i}`, targetBlockId: `tb-${i}`, sourceBlockId: `sb-${i}` });
  const OPTS = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };

  function checkBig(label: string, id: string, doc: GraphiumDocument): void {
    const { vault, entries } = vaultOf([{ id, doc: mkDoc([mkPage(0)]) }]);
    vault.set(id, doc);
    const reader = memReader(vault, entries, true);
    expect(hasWellFormedUpstreamFields(doc)).toBe(true);
    expect(hasWellFormedNoteLinksField(doc)).toBe(true);
    const stats = newStats();
    const diffs: Diff[] = [];
    compareStart(stats, diffs, label, id, reader, true);
    compareOps(stats, id, doc, reader, ["pdf:f-1"]);
    expect(diffs).toEqual([]);
    expect(stats.entryDiffs).toBe(0);
    expect(stats.ops.up.diffsWhileWf).toBe(0);
    expect(stats.ops.up.wf).toBe(1);
  }

  it(
    "200 ページ × 500 ブロック（各ページに provLinks 5 本）",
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
      const doc = mkDoc(pages, { derivedFromNoteId: "n-d", sourcePdfFileId: "f-1", noteLinks: [{ targetNoteId: "n-0", sourceBlockId: "b" }] });
      checkBig("200x500", "big", doc);
      const reader = memReader(new Map([["big", doc]]), [entryOf("big", mkDoc([mkPage(0)]))], true);
      // 5 本（ページをまたぐ重複は畳む）＋派生元 1 本＋元資料 1 本
      expect(upstreamOf("big", reader)).toHaveLength(7);
    },
    TIMEOUT,
  );

  it(
    "1 ページにチャート 5,000 個（設定つき）",
    () => {
      const config = JSON.stringify({ assetSources: [{ fileId: "f-c", fileName: "c.csv", options: OPTS }], series: [{ sourceBlockId: "asset:f-c", yColumn: "y" }] });
      const blocks = Array.from({ length: 5_000 }, (_, i) => ({ id: `c${i}`, type: "chart", props: { config, sourceBlockId: "" }, content: [], children: [] }));
      const doc = mkDoc([mkPage(0, { blocks, provLinks: [link(1), link(2)] })]);
      checkBig("chart-5000", "big", doc);
    },
    TIMEOUT,
  );

  it(
    "children が 6,000 段の文書（ブロックは歩かないので判定は true・結果は同じ）",
    () => {
      let inner: unknown = para("leaf");
      for (let i = 0; i < 6_000; i++) inner = { id: `n${i}`, type: "paragraph", props: {}, content: [], children: [inner] };
      const doc = mkDoc([mkPage(0, { blocks: [inner], provLinks: [link(1)] })], { derivedFromNoteId: "n-d" });
      checkBig("deep", "deep", doc);
    },
    TIMEOUT,
  );
});

// ──────────────────────────────────────────────
// (g) reader への呼び出しの記録（entries・readNote・sourceTitle の回数・順・引数）
// ──────────────────────────────────────────────

/** reader を包み、呼び出し（名前と引数）を log に積む。sourceTitle の titles は「あり・なし」だけ残す */
function recording(r: ProvGraphReader, log: string[]): ProvGraphReader {
  return {
    entries: () => {
      log.push("entries");
      return r.entries();
    },
    readNote: (id) => {
      log.push(`read:${id}`);
      return r.readNote(id);
    },
    sourceTitle: (id, titles) => {
      log.push(`title:${id}:${titles ? "map" : "-"}`);
      return r.sourceTitle(id, titles);
    },
  };
}

/** 入口ごとの呼び出しの記録（readers が無ければ本番の入口） */
function callLogs(id: string, r: ProvGraphReader, readers: LineageBodyReaders | undefined): Record<string, string[]> {
  const entries: [string, (rd: ProvGraphReader) => unknown][] = [
    ["up", (rd) => (readers ? upstreamOfWith(id, rd, readers) : upstreamOf(id, rd))],
    ["down", (rd) => (readers ? downstreamOfWith(id, rd, readers) : downstreamOf(id, rd))],
    ["conn", (rd) => (readers ? connectionsOfWith(id, rd, readers) : connectionsOf(id, rd))],
    ["kup", (rd) => (readers ? upstreamKnowledgeOfWith(id, rd, readers) : upstreamKnowledgeOf(id, rd))],
    ["trace-both-2", (rd) => (readers ? traceLineageWith(id, {}, rd, readers) : traceLineage(id, {}, rd))],
    ["trace-down-3", (rd) => (readers ? traceLineageWith(id, { direction: "downstream", depth: 3 }, rd, readers) : traceLineage(id, { direction: "downstream", depth: 3 }, rd))],
  ];
  const out: Record<string, string[]> = {};
  for (const [key, f] of entries) {
    const log: string[] = [];
    try {
      f(recording(r, log));
    } catch (e) {
      log.push(`threw:${String((e as Error)?.message)}`);
    }
    out[key] = log;
  }
  return out;
}

describe("突き合わせ (g): reader への呼び出しの記録が新旧で同じ", () => {
  const calls = { n: 0, nonTrivial: 0 };
  function compareLogs(starts: string[], r: ProvGraphReader, diffs: string[], label: string): void {
    for (const id of starts) {
      const prod = callLogs(id, r, undefined);
      const legacy = callLogs(id, r, legacyReaders);
      for (const key of Object.keys(prod)) {
        calls.n++;
        if (legacy[key].length > 3) calls.nonTrivial++;
        if (JSON.stringify(prod[key]) !== JSON.stringify(legacy[key])) diffs.push(`${label}:${id}:${key}`);
      }
    }
  }

  for (const route of ROUTES) {
    it(`見本の束（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const cache = new Map(docs.map((c) => [c.dir === "wiki" ? `wiki:${c.id}` : c.id, c.doc]));
      const reader = appGraphReader({
        entries: () => corpus.visibleNoteIndex.notes,
        getCachedDoc: (key) => cache.get(key),
        media: () => corpus.mediaIndex.media,
      });
      const diffs: string[] = [];
      const before = calls.n;
      compareLogs([...docs.map((c) => c.id), "pdf:f-1", "document:f-3"], reader, diffs, route);
      expect(diffs).toEqual([]);
      expect(calls.n - before).toBeGreaterThan(200);
    });
  }

  it("合成した文書（本体あり）", () => {
    const { vault, entries } = vaultOf(syntheticDocs());
    const reader = memReader(vault, entries, true);
    const diffs: string[] = [];
    compareLogs([...vault.keys(), ...SYN_SOURCE_IDS], reader, diffs, "syn");
    expect(diffs).toEqual([]);
    expect(calls.nonTrivial).toBeGreaterThan(20);
  });

  it(
    "整った乱数の保管庫（500 保管庫）",
    () => {
      const diffs: string[] = [];
      for (let i = 0; i < 500; i++) {
        const r = rng(1_900_000 + i);
        const docs = VAULT_IDS.map((id, k) => ({ id, doc: genDoc(r, id, k >= 5 && k <= 6) }));
        const { vault, entries } = vaultOf(docs);
        compareLogs([...VAULT_IDS, "pdf:f-1", "url:https://a.example/"], memReader(vault, entries, true), diffs, `gen${i}`);
        if (diffs.length > 0) break;
      }
      expect(diffs).toEqual([]);
      expect(calls.n).toBeGreaterThan(20_000);
    },
    TIMEOUT,
  );
});

// ──────────────────────────────────────────────
// (h) 重い形（結果が同じこと。時間は assert しない）
// ──────────────────────────────────────────────

describe("突き合わせ (h): 重い形でも同じ結果", () => {
  const link = (i: number) => ({ id: `l${i}`, targetNoteId: `n-${i}`, targetBlockId: `tb-${i}`, sourceBlockId: `sb-${i}` });

  function check(label: string, id: string, doc: GraphiumDocument, sourceId = "pdf:f-1"): void {
    const { vault, entries } = vaultOf([{ id, doc: mkDoc([mkPage(0)]) }, { id: "other", doc: mkDoc([mkPage(0)], { sourcePdfFileId: "f-1" }) }]);
    vault.set(id, doc);
    const reader = memReader(vault, entries, true);
    const stats = newStats();
    const diffs: Diff[] = [];
    compareStart(stats, diffs, label, id, reader, true);
    compareStart(stats, diffs, label, sourceId, reader, true);
    compareOps(stats, id, doc, reader, [sourceId]);
    expect(diffs).toEqual([]);
    expect(stats.entryDiffs).toBe(0);
    expect(totalOf(stats, (o) => o.diffsWhileWf)).toBe(0);
  }

  it(
    "活動 2,000・版 500 のノート",
    () => {
      const activities = Array.from({ length: 2_000 }, (_, i) => ({ id: `a${i}`, type: "edit", used: ["f-1", "pdf:f-2", `n-${i}`] }));
      const revisions = Array.from({ length: 500 }, (_, i) => ({ id: `r${i}`, summary: { paperInputs: [{ sourceFileId: `f-${i}` }], voiceInputs: [{ sourceFileId: `v-${i}` }] } }));
      const doc = mkDoc([mkPage(0, { provLinks: [link(1), link(2)] })], { sourcePdfFileId: "f-1", derivedFromNoteId: "n-d", documentProvenance: { activities, revisions } });
      check("prov-heavy", "heavy", doc);
      const reader = memReader(new Map([["heavy", doc]]), [entryOf("heavy", mkDoc([mkPage(0)]))], true);
      expect(upstreamOf("heavy", reader)).toHaveLength(4);
    },
    TIMEOUT,
  );

  it(
    "表 5 × 2,000 行",
    () => {
      const tableMeta = Object.fromEntries(
        Array.from({ length: 5 }, (_, t) => [
          `tb${t}`,
          { noteLinks: Object.fromEntries(Array.from({ length: 2_000 }, (_, i) => [`row${i}`, `n-${i}`])), source: { fileId: `f-t${t}`, kind: "delimited-file" } },
        ]),
      );
      const doc = mkDoc([mkPage(0, { tableMeta, provLinks: [link(1)] })], { sourcePdfFileId: "f-1" });
      check("tables", "tbl", doc);
    },
    TIMEOUT,
  );

  it(
    "page.links 500 本",
    () => {
      const links = Array.from({ length: 500 }, (_, i) => ({ id: `o${i}`, type: "used", layer: "prov", sourceBlockId: "sb", targetBlockId: "tb", targetNoteId: `n-${i}` }));
      const doc = mkDoc([mkPage(0, { links, provLinks: [link(1)] })], { sourcePdfFileId: "f-1" });
      check("old-links", "old", doc);
    },
    TIMEOUT,
  );

  it(
    "derivedFromClaims 5,000 件のトピック（traceLineage の深さ 3 まで同じ）",
    () => {
      const claims = Array.from({ length: 5_000 }, (_, i) => `c-${i}`);
      const topic = wikiDoc("topic", { derivedFromClaims: claims, derivedFromNotes: ["pdf:f-1", "n-1", "c-0"] });
      const docs = [{ id: "topic-big", doc: topic }, ...claims.slice(0, 50).map((c) => ({ id: c, doc: mkDoc([mkPage(0)], { derivedFromNoteId: "topic-big" }) }))];
      const { vault, entries } = vaultOf(docs);
      const reader = memReader(vault, entries, true);
      const stats = newStats();
      const diffs: Diff[] = [];
      compareStart(stats, diffs, "topic-big", "topic-big", reader, true);
      compareStart(stats, diffs, "topic-big", "c-0", reader, true);
      compareOps(stats, "topic-big", topic, reader, ["pdf:f-1"]);
      expect(diffs).toEqual([]);
      expect(stats.entryDiffs).toBe(0);
      expect(upstreamKnowledgeOf("topic-big", reader).length).toBeGreaterThan(4_000);
    },
    TIMEOUT,
  );
});
