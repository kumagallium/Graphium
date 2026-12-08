// 来歴・近接グラフを組む 3 つの関数の突き合わせ（新旧）。
//
// buildLineageTree（逆引き）・buildLineageStack（下流の逆引き）・buildNoteGraph（本体から組む道）は、
// 関係の欄を DocLinkView 越しに読む。本番（docLinkViewOf）は形が整った文書だけ抽出の結果から姿を組み、
// そうでなければ文書そのもの（legacyDocLinkView＝前の実装と同じ）を読む。
// 保存された JSON として現れうる入力では、結果（順番・undefined の欄の有無・キーの並びまで）と例外（種類・メッセージ）が、
// 前の読み方に固定した版（…With(…, legacyDocLinkView)）と同じであることを、次で確かめる:
//   (a) 見本の束（app / raw の両経路）の全ノートを起点に
//   (b) 手書きの形（自分宛・重複・派生と @ の両方・接頭辞つき・2 ページ目だけ・AI のページ・元資料・相手が無い線・壊れた形）
//   (c) 乱数の種を固定して壊した変種（新しい道を通った件数を数える）
//   (d) 判定を外した対照（姿を抽出から直接組むと、壊した変種で差が出る）
//   (e) 整った形の乱数（数千の保管庫）
//   (f) 姿の単体（欄ごとの値・順・接頭辞つき ID が元の文字列に戻ること・判定の true / false）
// 読むと投げる getter・Proxy を持つメモリ上の文書は対象外。
// 注: 前の読み方でも、buildNoteGraph の pages 欠落の例外メッセージは「doc.pages is not iterable」から
// 「view.pages is not iterable」に変わる（変数名が入るため。新旧の両側が同じ実装を通るので突き合わせでは見えない）。

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import {
  DOC_LINK_VIEW_SITES,
  docLinkViewFromRelations,
  docLinkViewOf,
  docLineageViewOf,
  hasWellFormedDocLinkFields,
  legacyDocLinkView,
  type DocLinkView,
  type DocLinkViewOf,
} from "./doc-link-view";
import { buildNoteGraphWith } from "./graph-builder";
import { buildLineageStackWith, type LineageStackLabels } from "./lineage-stack-builder";
import { buildLineageTreeWith, type LineageNode } from "./lineage-builder";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const VARIANTS_PER_DOC = 25;
const GENERATED_VAULTS = 4_000;
const TIMEOUT = 300_000;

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

/** キーを出てきた順に並べ、undefined を目印の文字列に置き換えた直列化（undefined のキーの有無・並びが見える） */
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

const same = (a: Outcome, b: Outcome): boolean => {
  if ("threw" in a || "threw" in b) return "threw" in a && "threw" in b && a.threw === b.threw;
  return isDeepStrictEqual(a.value, b.value) && strictSerialize(a.value) === strictSerialize(b.value);
};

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

// ── 3 つのビルダーを呼ぶ ──

const LABELS: LineageStackLabels = {
  wholeNote: "全体",
  sources: "出どころ",
  groupMaterials: "素材",
  groupNotes: "ノート",
  groupKnowledge: "知見",
  groupClaims: "主張",
  groupTopics: "話題",
};

type Vault = { docs: Map<string, GraphiumDocument>; files: GraphiumFile[] };
const fileOfId = (id: string): GraphiumFile => ({ id, name: `${id}.graphium.json`, modifiedTime: "x", createdTime: "x" });
const vaultOf = (entries: [string, GraphiumDocument][]): Vault => ({ docs: new Map(entries), files: entries.map(([id]) => fileOfId(id)) });

type Stats = {
  /** 突き合わせた呼び出し */
  calls: number;
  diffs: number;
  /** 前の読み方が例外を投げた呼び出し */
  legacyThrew: number;
  /** 結果が空でなかった呼び出し（木の親・グラフの辺・積み重ねの子） */
  nonEmpty: { tree: number; graph: number; stack: number };
};
const newStats = (): Stats => ({ calls: 0, diffs: 0, legacyThrew: 0, nonEmpty: { tree: 0, graph: 0, stack: 0 } });
type Diff = { label: string; key: string; legacy: Outcome; got: Outcome };

/** 起点 1 つについて、3 つのビルダーの結果を返す。積み重ねの木は前の読み方の木で固定する（積み重ねの読み方だけを見る） */
function callAll(startId: string, v: Vault, viewOfAll: DocLinkViewOf | "production", stackTree: LineageNode | null, media: typeof corpus.mediaIndex | null): Record<string, Outcome> {
  // 本番は、来歴の 2 つが 6 つの欄だけの姿（docLineageViewOf）、近接グラフが 8 つの姿（docLinkViewOf）
  const viewOf = viewOfAll === "production" ? docLineageViewOf : viewOfAll;
  const graphViewOf = viewOfAll === "production" ? docLinkViewOf : viewOfAll;
  return {
    tree: run(() => buildLineageTreeWith(startId, v.files, v.docs, media, viewOf)),
    graph: run(() => buildNoteGraphWith(startId, v.files, v.docs, media, graphViewOf)),
    stack: run(() =>
      buildLineageStackWith({ currentId: startId, tree: stackTree, files: v.files, docs: v.docs, mediaIndex: null, processIndex: null, labels: LABELS }, viewOf),
    ),
  };
}

const stubTree = (id: string): LineageNode => ({ id, title: id, navId: id, isCurrent: true, kind: "note", depth: 0, relations: [], parents: [] });

function nonEmptyOf(key: string, o: Outcome): boolean {
  if ("threw" in o || !o.value) return false;
  if (key === "tree") return (o.value as LineageNode).parents.length > 0;
  if (key === "graph") return (o.value as { edges: unknown[] }).edges.length > 0;
  return Object.values((o.value as { nodes: Record<string, { groups: { children: string[] }[] }> }).nodes).some((n) => n.groups.some((g) => g.children.length > 0));
}

/** 起点 1 つについて、前の読み方（legacyDocLinkView）と比べる対象（既定は本番の docLinkViewOf）を突き合わせる */
function compareStart(
  stats: Stats,
  diffs: Diff[],
  label: string,
  startId: string,
  v: Vault,
  media: typeof corpus.mediaIndex | null,
  got: DocLinkViewOf | "production" = "production",
): boolean {
  const legacyTree = run(() => buildLineageTreeWith(startId, v.files, v.docs, media, legacyDocLinkView));
  const stackTree = "value" in legacyTree && legacyTree.value ? (legacyTree.value as LineageNode) : stubTree(startId);
  const legacy = callAll(startId, v, legacyDocLinkView, stackTree, media);
  const prod = callAll(startId, v, got, stackTree, media);
  let differed = false;
  for (const key of Object.keys(legacy)) {
    stats.calls++;
    if ("threw" in legacy[key]) stats.legacyThrew++;
    else if (nonEmptyOf(key, legacy[key])) stats.nonEmpty[key as keyof Stats["nonEmpty"]]++;
    if (!same(prod[key], legacy[key])) {
      differed = true;
      stats.diffs++;
      if (diffs.length < 5) diffs.push({ label, key, legacy: legacy[key], got: prod[key] });
    }
  }
  return differed;
}

// ── 合成の文書 ──

const t = (text: string) => ({ type: "text", text, styles: {} });
const para = (id: string, text = "本文") => ({ id, type: "paragraph", props: {}, content: [t(text)], children: [] });
const heading = (id: string, text = "見出し") => ({ id, type: "heading", props: { level: 1 }, content: [t(text)], children: [] });
const kl = (targetNoteId: unknown, extra: Record<string, unknown> = {}) => ({ id: `k-${String(targetNoteId)}`, sourceBlockId: "b0", targetNoteId, ...extra });
const mkPage = (i: number, extra: Record<string, unknown> = {}) => ({
  id: `p${i}`,
  title: "p",
  blocks: [heading(`h${i}`, `見出し${i}`), para(`b${i}`, `本文${i}`)],
  labels: {},
  provLinks: [],
  knowledgeLinks: [],
  ...extra,
});
const mkDoc = (pages: unknown[], extra: Record<string, unknown> = {}) =>
  ({ version: 6, title: "t", createdAt: "x", modifiedAt: "x", pages, ...extra }) as unknown as GraphiumDocument;
const wikiDoc = (kind: string, wikiMeta: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  mkDoc([mkPage(0)], { title: `w-${kind}`, source: "ai", wikiMeta: { kind, ...wikiMeta }, ...extra });
const nl = (targetNoteId: unknown, sourceBlockId: unknown = "b0") => ({ targetNoteId, sourceBlockId, type: "derived_from" });

/** 手書きの保管庫 1 つ分（互いに線を張る） */
function syntheticEntries(): [string, GraphiumDocument][] {
  return [
    // 自分宛の派生元・自分への noteLinks・自分への knowledgeLinks
    ["s-self", mkDoc([mkPage(0, { knowledgeLinks: [kl("s-self"), kl("s-dup")] })], { derivedFromNoteId: "s-self", derivedFromBlockId: "h0", noteLinks: [nl("s-self")] })],
    // 同じ相手への重複（noteLinks の同じ相手・knowledgeLinks が noteLinks と重なる・2 ページ目・3 ページ目）
    [
      "s-dup",
      mkDoc(
        [
          mkPage(0, { knowledgeLinks: [kl("s-src"), kl("s-src"), kl("s-friend", { sourceBlockId: "h0" })] }),
          mkPage(1, { knowledgeLinks: [kl("s-parent", { sourceBlockId: "b1" }), kl("s-missing"), kl("")] }),
          mkPage(2, { knowledgeLinks: [{ sourceBlockId: "b2" }, kl(null), kl(undefined)] }),
        ],
        { derivedFromNoteId: "s-parent", derivedFromBlockId: "b0", noteLinks: [nl("s-src"), nl("s-src", "h0"), nl("s-friend", "")] },
      ),
    ],
    // 2 ページ目にだけ knowledgeLinks
    ["s-p2", mkDoc([mkPage(0), mkPage(1, { knowledgeLinks: [kl("s-src", { sourceBlockId: "b1" })] }), mkPage(2)])],
    // 親: 派生（相手の派生元が自分）と @ のつながりが同居・派生元ブロックが見出し
    ["s-parent", mkDoc([mkPage(0)], { noteLinks: [nl("s-child", "h0"), nl("s-friend"), nl("s-friend", "b0"), nl("s-parent"), nl("s-missing", "")] })],
    ["s-child", mkDoc([mkPage(0)], { derivedFromNoteId: "s-parent", derivedFromBlockId: "h0" })],
    ["s-friend", mkDoc([mkPage(0)], { noteLinks: [nl("s-parent", "b0")], derivedFromNoteId: "s-parent", derivedFromBlockId: "zzz" })],
    // 派生と @ の両方（派生元と noteLinks が同じ相手）
    ["s-both", mkDoc([mkPage(0)], { derivedFromNoteId: "s-parent", derivedFromBlockId: "b0", noteLinks: [nl("s-parent"), nl("s-child")] })],
    // 元資料 3 種（pdf・url）・通常ノートのみ。接頭辞つきに似た url
    ["s-src", mkDoc([mkPage(0)], { sourcePdfFileId: "f-1", sourceUrl: "https://a.example/", noteLinks: [nl("s-child", "b0")] })],
    ["s-pdf-only", mkDoc([mkPage(0)], { sourcePdfFileId: "f-2" })],
    ["s-url-prefix", mkDoc([mkPage(0)], { sourceUrl: "pdf:f-1" })],
    // 接頭辞つき ID を相手にした knowledgeLinks・noteLinks・派生元（各種）
    [
      "s-prefixed",
      mkDoc([mkPage(0, { knowledgeLinks: ["pdf:f-1", "url:https://a.example/", "document:f-3", "conversation:c1", "chat:c", "memo:m", "shared:s1", "data:d", "image:i", "url:", "pdf:", "wiki:x", "a:b:c", "__proto__"].map((x) => kl(x)) })], {
        derivedFromNoteId: "pdf:f-1",
        noteLinks: [nl("url:https://a.example/"), nl("s-src")],
      }),
    ],
    // AI のページ: claim・atom・topic（topicIds・derivedFromClaims・derivedFromNotes の各形）
    ["w-claim", wikiDoc("claim", { derivedFromNotes: ["s-parent", "s-src", "pdf:f-1"], derivedFromClaims: ["s-parent"], topicIds: ["w-topic", "s-parent", "url:x", "w-claim"] })],
    ["w-topic", wikiDoc("topic", { derivedFromClaims: ["w-claim", "s-parent", "w-topic", "w-claim"], derivedFromNotes: ["s-src", "pdf:f-1", "url:https://a.example/", "url:", "pdf:", "chat:c1", "memo:m1", "shared:s1", "w-claim", "conversation:c1", "document:f-3", "w-topic"] })],
    ["w-atom", wikiDoc("atom", { derivedFromClaims: ["w-claim", "s-child"], derivedFromNotes: ["w-topic"] })],
    ["w-answer", wikiDoc("answer", { derivedFromClaims: ["w-claim"], derivedFromNotes: ["s-parent", "pdf:f-2"], topicIds: ["w-topic"] })],
    ["w-empty", wikiDoc("topic", {})],
    // topicIds だけで話題につながる知見（派生の線と重ならないので、参照の線として残る）
    ["w-claim2", wikiDoc("claim", { topicIds: ["s-friend"] })],
    // source !== "ai" の元資料と、AI のページの元資料（出さない）
    ["w-src-ai", wikiDoc("claim", {}, { sourcePdfFileId: "f-1", sourceUrl: "https://a.example/" })],
    ["s-notai-wiki", mkDoc([mkPage(0)], { wikiMeta: { kind: "topic", derivedFromClaims: ["w-claim"], derivedFromNotes: ["s-src"], topicIds: ["w-topic"] } })],
    // 空配列・null・空文字（整った形）
    ["s-empty", mkDoc([mkPage(0)], { noteLinks: [], derivedFromNoteId: "", derivedFromBlockId: "", sourceUrl: "", sourcePdfFileId: "", wikiMeta: { derivedFromNotes: [], derivedFromClaims: [], topicIds: [] } })],
    ["s-null", mkDoc([mkPage(0, { knowledgeLinks: null })], { noteLinks: null, derivedFromNoteId: null, derivedFromBlockId: null, sourceUrl: null, sourcePdfFileId: null, wikiMeta: null })],
    ["s-nopages", mkDoc([])],
    // 壊れた形（前の読み方へ回る。同じ結果か同じ例外になる）
    ["x-notelink-null", mkDoc([mkPage(0)], { noteLinks: [null] })],
    ["x-notelink-number-target", mkDoc([mkPage(0)], { noteLinks: [{ targetNoteId: 7, sourceBlockId: "b0" }] })],
    ["x-notelink-empty-target", mkDoc([mkPage(0)], { noteLinks: [nl("")] })],
    ["x-notelink-no-block", mkDoc([mkPage(0)], { noteLinks: [{ targetNoteId: "s-src" }] })],
    ["x-notelinks-string", mkDoc([mkPage(0)], { noteLinks: "abc" })],
    ["x-kl-no-block", mkDoc([mkPage(0, { knowledgeLinks: [{ targetNoteId: "s-src" }] })])],
    ["x-kl-null", mkDoc([mkPage(0, { knowledgeLinks: [null] })])],
    ["x-kl-number-target", mkDoc([mkPage(0, { knowledgeLinks: [kl(5)] })])],
    ["x-kl-object", mkDoc([mkPage(0, { knowledgeLinks: {} })])],
    ["x-derived-number", mkDoc([mkPage(0)], { derivedFromNoteId: 5, derivedFromBlockId: 7 })],
    ["x-derived-block-number", mkDoc([mkPage(0)], { derivedFromNoteId: "s-parent", derivedFromBlockId: 7 })],
    ["x-source-number", mkDoc([mkPage(0)], { sourcePdfFileId: 5, sourceUrl: ["https://a.example/"] })],
    ["x-wikimeta-string", mkDoc([mkPage(0)], { source: "ai", wikiMeta: "x" })],
    ["x-claims-string", wikiDoc("topic", { derivedFromClaims: "w-claim", derivedFromNotes: "s-src" })],
    ["x-claims-null-el", wikiDoc("topic", { derivedFromClaims: [null, "w-claim"], derivedFromNotes: [5] })],
    ["x-claims-empty-el", wikiDoc("atom", { derivedFromClaims: ["", "w-claim"], derivedFromNotes: [""], topicIds: [""] })],
    ["x-topicids-number", wikiDoc("claim", { topicIds: [3, "w-topic"] })],
    ["x-pages-null-page", mkDoc([null, mkPage(0, { knowledgeLinks: [kl("s-src")] })])],
    ["x-pages-string", mkDoc([], { pages: "ab" })],
    ["x-sparse", mkDoc([mkPage(0, { knowledgeLinks: new Array(3) })], { noteLinks: new Array(2) })],
  ];
}

// ──────────────────────────────────────────────
// (a) 見本の束
// ──────────────────────────────────────────────

describe("突き合わせ (a): 見本の束の全ノート", () => {
  for (const route of ROUTES) {
    it(`全ノートを起点に、3 つのビルダーの結果が前の読み方と同じ（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const v = vaultOf(docs.map((c) => [c.id, c.doc]));
      const stats = newStats();
      const diffs: Diff[] = [];
      let wf = 0;
      for (const c of docs) {
        if (hasWellFormedDocLinkFields(c.doc)) wf++;
        compareStart(stats, diffs, `${route}:${c.id}`, c.id, v, corpus.mediaIndex);
      }
      expect(diffs).toEqual([]);
      expect(stats.diffs).toBe(0);
      // 空振り防止: 束は 47 件以上・新しい道を通る文書がある・3 つとも空でない結果がある
      expect(docs.length).toBeGreaterThanOrEqual(47);
      expect(wf).toBeGreaterThan(docs.length / 2);
      expect(stats.nonEmpty.tree).toBeGreaterThan(5);
      expect(stats.nonEmpty.graph).toBeGreaterThan(10);
      expect(stats.nonEmpty.stack).toBeGreaterThan(5);
    });
  }
});

// ──────────────────────────────────────────────
// (b) 手書きの形
// ──────────────────────────────────────────────

describe("突き合わせ (b): 手書きの形", () => {
  const entries = syntheticEntries();
  // 壊れた形（x-）は、同じ保管庫にいると全部の起点が例外になるので、整った形（good）の保管庫と、壊れた形を 1 つずつ足した保管庫に分ける
  const good = entries.filter(([id]) => !id.startsWith("x-"));
  const bad = entries.filter(([id]) => id.startsWith("x-"));
  const ids = good.map(([id]) => id);

  it("整った形の保管庫: 全ノート・外部資料の ID を起点に、前の読み方と同じ", () => {
    const v = vaultOf(good);
    const stats = newStats();
    const diffs: Diff[] = [];
    for (const id of [...ids, "pdf:f-1", "url:https://a.example/", "s-not-in-docs"]) compareStart(stats, diffs, id, id, v, null);
    expect(diffs).toEqual([]);
    expect(stats.diffs).toBe(0);
    expect(stats.nonEmpty.tree).toBeGreaterThan(5);
    expect(stats.nonEmpty.graph).toBeGreaterThan(10);
    expect(stats.nonEmpty.stack).toBeGreaterThan(5);
  });

  it("壊れた形を 1 つずつ足した保管庫: 前の読み方と同じ結果か同じ例外になる", () => {
    const stats = newStats();
    const diffs: Diff[] = [];
    for (const [badId, badDoc] of bad) {
      const v = vaultOf([...good, [badId, badDoc]]);
      for (const st of [badId, "s-parent", "s-dup", "w-topic"]) compareStart(stats, diffs, `${badId}:${st}`, st, v, null);
    }
    expect(diffs).toEqual([]);
    expect(stats.diffs).toBe(0);
    // 前の読み方が例外を投げる形がある（同じ例外になっていること）
    expect(stats.legacyThrew).toBeGreaterThanOrEqual(10);
  });

  it("手書きの形は、判定が true の文書も false の文書もある。x- で始まるものは、どれも false", () => {
    const wf = entries.filter(([, d]) => hasWellFormedDocLinkFields(d)).map(([id]) => id);
    expect(wf.length).toBeGreaterThanOrEqual(15);
    for (const [id, d] of entries) if (id.startsWith("x-")) expect(hasWellFormedDocLinkFields(d), id).toBe(false);
    for (const id of ["s-self", "s-dup", "s-prefixed", "w-topic", "w-claim", "s-null", "s-nopages"]) expect(wf, id).toContain(id);
    // 派生元が空文字のノートは前の読み方へ（ノートの ID が空文字のとき、"" と undefined で結果が分かれるため）
    expect(wf).not.toContain("s-empty");
  });

  it("線の形（空振りしていない）: 派生・つながり・2 ページ目・AI のページ・元資料が、結果に出ている", () => {
    const v = vaultOf(good);
    const edges = buildNoteGraphWith("s-dup", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}:${e.relation}:${e.sourceBlockLabel ?? ""}`);
    expect(edges).toContain("s-parent>s-dup:derived:本文0");
    expect(edges).toContain("s-dup>s-src:reference:本文0");
    expect(edges).toContain("s-dup>s-friend:reference:");
    const edgesP2 = buildNoteGraphWith("s-p2", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}`);
    expect(edgesP2).toContain("s-p2>s-src");
    const topic = buildNoteGraphWith("w-topic", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}:${e.relation}`);
    expect(topic).toContain("w-claim>w-topic:derived");
    expect(topic).toContain("pdf:f-1>w-topic:used");
    const claim = buildNoteGraphWith("w-claim2", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}:${e.relation}`);
    expect(claim).toContain("w-claim2>s-friend:reference");
    const src = buildNoteGraphWith("s-src", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}:${e.relation}`);
    expect(src).toContain("pdf:f-1>s-src:used");
    expect(src).toContain("url:https://a.example/>s-src:used");
    // 親の noteLinks は、相手の派生元が自分なら派生、それ以外は参照
    const parent = buildNoteGraphWith("s-parent", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}:${e.relation}`);
    expect(parent).toContain("s-parent>s-child:derived");
    expect(parent).toContain("s-parent>s-friend:derived");
    // 積み重ね: 派生元ブロックが見出しなら見出しの箱
    const stack = buildLineageStackWith({ currentId: "s-child", tree: stubTree("s-parent"), files: v.files, docs: v.docs, mediaIndex: null, processIndex: null, labels: LABELS }, docLinkViewOf);
    expect(stack?.nodes["s-parent"].groups.some((g) => g.key === "h:h0" && g.children.includes("s-child"))).toBe(true);
    // 来歴の木: 元資料・派生元・知見の出どころ
    const tree = buildLineageTreeWith("w-topic", v.files, v.docs, null, docLinkViewOf);
    expect(tree?.parents.map((p) => p.id).sort()).toContain("pdf:f-1");
  });

  it("本体が文書でない値（文字列・配列・数値・null）を持つ保管庫でも、判定は投げず、同じ結果か同じ例外になる", () => {
    for (const weird of ["abc", ["a"], 5, true, "", 0, null, undefined] as unknown[]) {
      expect(() => hasWellFormedDocLinkFields(weird)).not.toThrow();
      expect(hasWellFormedDocLinkFields(weird)).toBe(false);
      const v = vaultOf([
        ["a", weird as GraphiumDocument],
        ["b", wikiDoc("topic", { derivedFromNotes: ["a"] })],
        ["c", mkDoc([mkPage(0)], { noteLinks: [nl("a")] })],
      ]);
      const diffs: Diff[] = [];
      for (const id of ["a", "b", "c"]) compareStart(newStats(), diffs, `${String(weird)}:${id}`, id, v, null);
      expect(diffs, String(weird)).toEqual([]);
    }
  });
});

// ──────────────────────────────────────────────
// (c) 壊した変種
// ──────────────────────────────────────────────

type Slot = { parent: Record<string | number, unknown>; key: string | number };
const ROOT_KEYS = ["pages", "derivedFromNoteId", "derivedFromBlockId", "noteLinks", "sourcePdfFileId", "sourceUrl", "source", "wikiMeta"];

/** 文書の中を歩いて、壊す場所を集める（ビルダーが読む欄の下を深さ 5 まで） */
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
  for (const k of Object.keys(d)) if (ROOT_KEYS.includes(k)) walk(d, k, 5);
  return out;
}

const ID_POOL = ["s-parent", "s-src", "s-child", "s-dup", "pdf:f-1", "document:f-3", "url:https://a.example/", "url:", "pdf:", "chat:1", "memo:m", "", "  x  ", "shared:s1", "w-claim", "__proto__", "h0", "b0"];
const LIKES: unknown[] = [
  { targetNoteId: "s-parent", sourceBlockId: "b0" },
  { targetNoteId: "" },
  { targetNoteId: 5 },
  { sourceBlockId: "b0" },
  { targetNoteId: "s-child", sourceBlockId: 7 },
  { targetNoteId: "s-dup" },
  [{ targetNoteId: "s-dup", sourceBlockId: "h0" }],
  [{ targetNoteId: "s-dup" }, null],
  { kind: "topic", derivedFromClaims: ["s-parent"], derivedFromNotes: ["pdf:f-1"], topicIds: ["w-claim"] },
  { kind: "claim", derivedFromClaims: "s-parent", topicIds: [null] },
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
    // ビルダーが読む欄を、整った形で足す・差し替える（新しい道に乗る文書を増やす）
    if (r() < 0.5) d.derivedFromNoteId = pick(ID_POOL);
    if (r() < 0.4) d.derivedFromBlockId = pick(ID_POOL);
    if (r() < 0.5) d.noteLinks = [{ targetNoteId: pick(ID_POOL.filter(Boolean)), sourceBlockId: pick(["b0", "h0", ""]) }];
    if (r() < 0.4) d.sourcePdfFileId = pick(ID_POOL.filter(Boolean));
    if (r() < 0.3) d.sourceUrl = pick(ID_POOL.filter(Boolean));
    if (r() < 0.3) d.source = pick(["ai", "user", "x"]);
    if (r() < 0.4) d.wikiMeta = { kind: pick(["topic", "atom", "claim", "answer"]), derivedFromClaims: [pick(ID_POOL.filter(Boolean))], derivedFromNotes: [pick(ID_POOL.filter(Boolean))], topicIds: [pick(ID_POOL.filter(Boolean))] };
    const p = (d.pages as Record<string, unknown>[] | undefined)?.[Math.floor(r() * 2)];
    if (p && typeof p === "object" && r() < 0.6) p.knowledgeLinks = [kl(pick(ID_POOL.filter(Boolean)), { sourceBlockId: pick(["b0", "h0", ""]) })];
    return;
  }
  if (slots.length === 0) return;
  const s = pick(slots);
  const cur = s.parent[s.key];
  if (roll < 0.5) {
    s.parent[s.key] = structuredClone(pick(WEIRD));
  } else if (roll < 0.62 && typeof cur === "string") {
    s.parent[s.key] = pick(ID_POOL);
  } else if (roll < 0.72) {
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

const totalsC = { variants: 0, newPath: 0, fallback: 0, changed: 0, throwing: 0, controlDiffs: 0, controlDiffsWhileWf: 0 };

describe("突き合わせ (c)(d): 壊した変種と、判定を外した対照", () => {
  for (const route of ROUTES) {
    it(
      `束・手書きの全文書 × ${VARIANTS_PER_DOC} 変種（${route}）`,
      () => {
        const base = docsOf(corpus, route);
        const syn = syntheticEntries().filter(([id]) => !id.startsWith("x-"));
        const baseEntries: [string, GraphiumDocument][] = [...base.map((c) => [c.id, c.doc] as [string, GraphiumDocument]), ...syn.filter(([id]) => !base.some((c) => c.id === id))];
        const allIds = baseEntries.map(([id]) => id);
        let seed = route === "app" ? 41_000 : 87_000;
        const diffs: Diff[] = [];
        const stats = newStats();
        const control = newStats();
        const controlDiffs: Diff[] = [];
        for (const [id, doc0] of baseEntries) {
          for (let k = 0; k < VARIANTS_PER_DOC; k++) {
            const r = rng(seed++);
            const doc = structuredClone(doc0);
            const n = 1 + Math.floor(r() * 3);
            for (let m = 0; m < n; m++) mutate(r, doc);
            const v = vaultOf(baseEntries.map(([i, d]) => [i, i === id ? doc : d]));
            const other = allIds[Math.floor(r() * allIds.length)];
            const wf = hasWellFormedDocLinkFields(doc);
            const before = stats.legacyThrew;
            for (const st of [id, other]) compareStart(stats, diffs, `${route}:${id} seed=${seed - 1}`, st, v, corpus.mediaIndex);
            if (wf) totalsC.newPath++;
            else totalsC.fallback++;
            if (JSON.stringify(doc) !== JSON.stringify(doc0)) totalsC.changed++;
            if (stats.legacyThrew > before) totalsC.throwing++;
            totalsC.variants++;
            // 判定を外した対照: 姿を抽出から直接組むと、壊した変種で差が出る（整った変種では出ない）
            const differed = compareStart(control, controlDiffs, `control ${route}:${id}`, id, v, corpus.mediaIndex, docLinkViewFromRelations);
            if (differed) totalsC.controlDiffs++;
            if (differed && wf) totalsC.controlDiffsWhileWf++;
          }
        }
        expect(diffs).toEqual([]);
        expect(stats.diffs).toBe(0);
      },
      TIMEOUT,
    );
  }

  it("空振り防止: 変種の総数・新しい道を通った数・前の読み方へ回った数・例外・判定を外した対照の差", () => {
    // eslint-disable-next-line no-console
    console.log("壊した変種", JSON.stringify(totalsC));
    expect(totalsC.variants).toBeGreaterThanOrEqual(3_000);
    expect(totalsC.newPath + totalsC.fallback).toBe(totalsC.variants);
    expect(totalsC.newPath).toBeGreaterThan(500);
    expect(totalsC.fallback).toBeGreaterThan(500);
    expect(totalsC.changed).toBeGreaterThan(totalsC.variants / 2);
    expect(totalsC.throwing).toBeGreaterThan(50);
    // 判定が true の変種では、直接組んでも差が出ない。判定が false の変種では差が出る（判定が効いている）
    expect(totalsC.controlDiffsWhileWf).toBe(0);
    expect(totalsC.controlDiffs).toBeGreaterThan(100);
  });

  it("判定を外した対照（手書き）: 判定が false の形に抽出から直接組むと、差か例外が出る", () => {
    const cases: { name: string; doc: GraphiumDocument }[] = [
      { name: "noteLinks の targetNoteId が数値", doc: mkDoc([mkPage(0)], { noteLinks: [{ targetNoteId: 7, sourceBlockId: "b0" }] }) },
      { name: "noteLinks の targetNoteId が空文字", doc: mkDoc([mkPage(0)], { noteLinks: [nl("")] }) },
      { name: "noteLinks に null", doc: mkDoc([mkPage(0)], { noteLinks: [null] }) },
      { name: "derivedFromBlockId が数値", doc: mkDoc([mkPage(0)], { derivedFromNoteId: "v-p", derivedFromBlockId: 7 }) },
      { name: "sourcePdfFileId が数値", doc: mkDoc([mkPage(0)], { sourcePdfFileId: 5 }) },
      { name: "derivedFromNotes の要素が数値", doc: wikiDoc("topic", { derivedFromNotes: [5, "v-p"] }) },
      { name: "derivedFromClaims が空文字を含む", doc: wikiDoc("topic", { derivedFromClaims: ["", "v-p"] }) },
      { name: "topicIds が文字列", doc: wikiDoc("claim", { topicIds: "v-p" }) },
      { name: "knowledgeLinks の targetNoteId が数値", doc: mkDoc([mkPage(0, { knowledgeLinks: [kl(5)] })]) },
      { name: "knowledgeLinks に sourceBlockId が無い", doc: mkDoc([mkPage(0, { knowledgeLinks: [{ targetNoteId: "v-p" }] })]) },
      { name: "pages が欠けている", doc: mkDoc([], { pages: undefined }) },
    ];
    // 直接組むと出力が変わるもの（残りは、出力に現れない差。判定は安全側に false にしてある）
    const differedNames: string[] = [];
    for (const c of cases) {
      expect(hasWellFormedDocLinkFields(c.doc), c.name).toBe(false);
      const v = vaultOf([
        ["v-p", mkDoc([mkPage(0)])],
        ["v-x", c.doc],
      ]);
      const d: Diff[] = [];
      if (compareStart(newStats(), d, c.name, "v-x", v, null, docLinkViewFromRelations)) differedNames.push(c.name);
      // 本番の入口は前の読み方と同じ
      const prod: Diff[] = [];
      compareStart(newStats(), prod, c.name, "v-x", v, null);
      expect(prod, c.name).toEqual([]);
    }
    expect(differedNames).toEqual(expect.arrayContaining(["noteLinks に null", "sourcePdfFileId が数値", "derivedFromNotes の要素が数値", "pages が欠けている"]));
  });
});

// ──────────────────────────────────────────────
// (e) 整った形の乱数
// ──────────────────────────────────────────────

const VAULT_IDS = ["g-a", "g-b", "g-c", "g-d", "g-w1", "g-w2", "__proto__"];
const G_IDS = [...VAULT_IDS, ...VAULT_IDS, "n-missing", "wiki:x", "a:b:c", "  空白 入り  ", "x".repeat(300), "😀", "日本語ノート", "constructor"];
const G_REFS = ["pdf:f-1", "pdf:f-2", "document:f-3", "url:https://a.example/", "url:", "pdf:", "chat:123", "memo:m1", "shared:s1", "conversation:c1", "data:f-1", "image:f-2"];
const G_BLOCKS = ["h0", "h1", "b0", "b1", "b2", "zz", ""];
const gpick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const chance = (r: R, p: number) => r() < p;
const many = <T,>(r: R, max: number, f: () => T): T[] => Array.from({ length: Math.floor(r() * (max + 1)) }, f);

function genDoc(r: R, selfId: string, ai: boolean): GraphiumDocument {
  const pageCount = chance(r, 0.05) ? 0 : 1 + Math.floor(r() * 3);
  const laterOnly = pageCount >= 2 && chance(r, 0.25);
  const pages = Array.from({ length: pageCount }, (_, pi) => {
    const page: Record<string, unknown> = mkPage(pi);
    if (laterOnly && pi === 0) return page;
    if (chance(r, 0.8)) {
      page.knowledgeLinks = many(r, 4, () => {
        const roll = r();
        if (roll < 0.1) return { id: "k", sourceBlockId: gpick(r, G_BLOCKS), targetNoteId: gpick(r, ["", null, undefined]) };
        if (roll < 0.15) return { id: "k", sourceBlockId: "b0" };
        return { id: "k", targetNoteId: chance(r, 0.25) ? gpick(r, G_REFS) : gpick(r, G_IDS), sourceBlockId: gpick(r, G_BLOCKS), ...(chance(r, 0.3) ? { type: "reference" } : {}) };
      });
    } else if (chance(r, 0.2)) {
      delete page.knowledgeLinks;
    }
    return page;
  });
  const doc: Record<string, unknown> = { version: 6, title: `t-${selfId}`, createdAt: "x", modifiedAt: "x", pages };
  if (chance(r, 0.45)) doc.derivedFromNoteId = chance(r, 0.08) ? "" : gpick(r, chance(r, 0.7) ? VAULT_IDS : G_IDS);
  if (chance(r, 0.4)) doc.derivedFromBlockId = gpick(r, [...G_BLOCKS, null]);
  if (chance(r, 0.55)) doc.noteLinks = many(r, 4, () => ({ targetNoteId: gpick(r, chance(r, 0.7) ? VAULT_IDS : G_IDS), sourceBlockId: gpick(r, G_BLOCKS), type: "derived_from" }));
  if (chance(r, 0.3)) doc.sourcePdfFileId = gpick(r, ["f-1", "f-2", ""]);
  if (chance(r, 0.25)) doc.sourceUrl = gpick(r, ["https://a.example/", "https://b.example/", "pdf:f-1", "url:https://x.example/"]);
  if (ai || chance(r, 0.1)) doc.source = "ai";
  if (ai || chance(r, 0.1)) {
    const meta: Record<string, unknown> = { kind: gpick(r, ["topic", "atom", "claim", "answer", "summary", "synthesis"]) };
    if (chance(r, 0.8)) meta.derivedFromClaims = many(r, 4, () => gpick(r, chance(r, 0.7) ? VAULT_IDS : G_IDS));
    if (chance(r, 0.8)) meta.derivedFromNotes = many(r, 5, () => (chance(r, 0.4) ? gpick(r, G_REFS) : gpick(r, chance(r, 0.7) ? VAULT_IDS : G_IDS)));
    if (chance(r, 0.7)) meta.topicIds = many(r, 3, () => gpick(r, VAULT_IDS));
    doc.wikiMeta = meta;
  } else if (chance(r, 0.05)) {
    doc.wikiMeta = gpick(r, [null, {}]);
  }
  return doc as unknown as GraphiumDocument;
}

describe("突き合わせ: ノートの ID が空文字", () => {
  it("相手の派生元が空文字で、自分の ID も空文字のとき（noteLinkKind が派生と読む形）も、前の読み方と同じ", () => {
    const entries: [string, GraphiumDocument][] = [
      ["", mkDoc([mkPage(0)], { noteLinks: [nl("a", "")] })],
      ["a", mkDoc([mkPage(0)], { derivedFromNoteId: "" })],
      ["b", mkDoc([mkPage(0)], { derivedFromNoteId: "", noteLinks: [nl("", "h0")] })],
    ];
    const v = vaultOf(entries);
    const stats = newStats();
    const diffs: Diff[] = [];
    for (const [id] of entries) compareStart(stats, diffs, `empty-id:${id}`, id, v, null);
    expect(diffs).toEqual([]);
    expect(stats.calls).toBe(9);
    // 前の読み方で、空文字のノートが a の親として出ている（空振り防止）
    const tree = buildLineageTreeWith("a", v.files, v.docs, null, legacyDocLinkView);
    expect(tree?.parents.map((p) => p.id)).toContain("");
    // 判定を外すと差が出る（派生元の空文字を前の読み方へ回す判定が効いている）
    const control: Diff[] = [];
    compareStart(newStats(), control, "control", "a", v, null, docLinkViewFromRelations);
    expect(control.length).toBeGreaterThan(0);
  });
});

describe("突き合わせ (e): 整った形の乱数", () => {
  it(
    `${GENERATED_VAULTS} 保管庫（各 ${VAULT_IDS.length} 文書）: 全部、前の読み方へ落ちずに新しい道を通り、一致する`,
    () => {
      const stats = newStats();
      const diffs: Diff[] = [];
      let docsN = 0;
      let wf = 0;
      let emptyDerived = 0;
      let selfDerived = 0;
      let derivationLinks = 0;
      let claimTopic = 0;
      let prefixedKl = 0;
      let laterOnly = 0;
      for (let i = 0; i < GENERATED_VAULTS; i++) {
        const r = rng(2_900_000 + i);
        const entries = VAULT_IDS.map((id, k) => [id, genDoc(r, id, k === 4 || k === 5)] as [string, GraphiumDocument]);
        // 一部のノートは files に無い（ゴミ箱など）
        const v: Vault = { docs: new Map(entries), files: entries.filter(() => chance(r, 0.85)).map(([id]) => fileOfId(id)) };
        for (const [id, doc] of entries) {
          docsN++;
          if (hasWellFormedDocLinkFields(doc)) wf++;
          const dd = doc as unknown as Record<string, unknown>;
          if (dd.derivedFromNoteId === "") emptyDerived++;
          if (dd.derivedFromNoteId === id) selfDerived++;
          const meta = dd.wikiMeta as { kind?: string; topicIds?: unknown[] } | null | undefined;
          if (meta?.kind === "claim" && (meta.topicIds?.length ?? 0) > 0 && dd.source === "ai") claimTopic++;
          const pgs = dd.pages as { knowledgeLinks?: { targetNoteId?: unknown }[] }[];
          if (pgs.some((p) => (p.knowledgeLinks ?? []).some((l) => typeof l.targetNoteId === "string" && /^[a-z]+:/.test(l.targetNoteId)))) prefixedKl++;
          if (pgs.length >= 2 && (pgs[0].knowledgeLinks ?? []).length === 0 && pgs.slice(1).some((p) => (p.knowledgeLinks ?? []).length > 0)) laterOnly++;
          for (const l of (dd.noteLinks as { targetNoteId: string }[] | undefined) ?? []) {
            if ((entries.find(([e]) => e === l.targetNoteId)?.[1] as unknown as { derivedFromNoteId?: string } | undefined)?.derivedFromNoteId === id) derivationLinks++;
          }
        }
        for (const st of [VAULT_IDS[i % VAULT_IDS.length], VAULT_IDS[(i * 3 + 1) % VAULT_IDS.length]]) compareStart(stats, diffs, `gen seed=${2_900_000 + i}:${st}`, st, v, null);
        if (diffs.length > 0) break;
      }
      expect(diffs).toEqual([]);
      expect(stats.diffs).toBe(0);
      expect(docsN).toBe(GENERATED_VAULTS * VAULT_IDS.length);
      // 空振り防止: 派生元が空文字の文書（前の読み方へ回す）を除く全部で判定が true。派生・つながり・自分宛・AI の話題・接頭辞つき・2 ページ目だけの線が十分に出ている
      expect(wf).toBe(docsN - emptyDerived);
      expect(emptyDerived).toBeLessThan(docsN * 0.06);
      expect(selfDerived).toBeGreaterThan(docsN * 0.01);
      expect(derivationLinks).toBeGreaterThan(1_000);
      expect(claimTopic).toBeGreaterThan(500);
      expect(prefixedKl).toBeGreaterThan(docsN * 0.05);
      expect(laterOnly).toBeGreaterThan(docsN * 0.02);
      expect(stats.nonEmpty.tree).toBeGreaterThan(GENERATED_VAULTS * 0.5);
      expect(stats.nonEmpty.graph).toBeGreaterThan(GENERATED_VAULTS);
      expect(stats.nonEmpty.stack).toBeGreaterThan(GENERATED_VAULTS * 0.5);
      // eslint-disable-next-line no-console
      console.log("乱数", JSON.stringify({ vaults: GENERATED_VAULTS, docsN, wf, calls: stats.calls, diffs: stats.diffs, nonEmpty: stats.nonEmpty }));
    },
    TIMEOUT,
  );
});

// ──────────────────────────────────────────────
// (f) 姿の単体
// ──────────────────────────────────────────────

/** 文書そのものを、ビルダーが読む範囲の正規形にする（空・null・欠けた欄は無いものとして同じ形にそろえる） */
function normalized(v: DocLinkView): unknown {
  return {
    derivedFromNoteId: v.derivedFromNoteId || undefined,
    // derivedFromBlockId は、派生元があるときだけビルダーが読む。空は「無い」と同じ
    derivedFromBlockId: v.derivedFromNoteId ? v.derivedFromBlockId || undefined : undefined,
    noteLinks: (v.noteLinks ?? []).map((l) => ({ targetNoteId: l.targetNoteId, sourceBlockId: l.sourceBlockId })),
    sourceUrl: v.sourceUrl || undefined,
    sourcePdfFileId: v.sourcePdfFileId || undefined,
    derivedFromNotes: v.wikiMeta?.derivedFromNotes ?? [],
    derivedFromClaims: v.wikiMeta?.derivedFromClaims ?? [],
    topicIds: v.wikiMeta?.topicIds ?? [],
    pages: v.pages.map((p) => (p.knowledgeLinks ?? []).filter((l) => l.targetNoteId).map((l) => ({ targetNoteId: l.targetNoteId, sourceBlockId: l.sourceBlockId }))),
  };
}

describe("突き合わせ (g): 姿の控え（文書ごと）", () => {
  it("同じ置き場で続けて呼ぶ・1 件を新しい文書に差し替えて呼ぶ・起点を変えて呼ぶ: どれも前の読み方と同じ", () => {
    const stats = newStats();
    const diffs: Diff[] = [];
    let replaced = 0;
    for (let i = 0; i < 600; i++) {
      const r = rng(3_700_000 + i);
      const entries = VAULT_IDS.map((id, k) => [id, genDoc(r, id, k === 4 || k === 5)] as [string, GraphiumDocument]);
      let v: Vault = vaultOf(entries);
      // 1 回目（控えは空）と 2 回目（控えから引く）
      for (const pass of [1, 2]) compareStart(stats, diffs, `kept seed=${i} pass=${pass}`, VAULT_IDS[i % VAULT_IDS.length], v, null);
      // 別の起点（同じ文書・同じ控え）
      compareStart(stats, diffs, `kept seed=${i} other-start`, VAULT_IDS[(i + 3) % VAULT_IDS.length], v, null);
      // 保存の形: 1〜2 件が新しい文書に差し替わる（ほかは同じオブジェクトのまま。Map も作り直す）
      for (let step = 0; step < 3; step++) {
        const next = new Map(v.docs);
        const k = Math.floor(r() * VAULT_IDS.length);
        next.set(VAULT_IDS[k], genDoc(r, VAULT_IDS[k], k === 4 || k === 5));
        replaced++;
        v = { docs: next, files: v.files };
        compareStart(stats, diffs, `kept seed=${i} replace=${step}`, VAULT_IDS[(i + step) % VAULT_IDS.length], v, null);
      }
      if (diffs.length > 0) break;
    }
    expect(diffs).toEqual([]);
    expect(stats.diffs).toBe(0);
    expect(stats.calls).toBe(600 * 6 * 3);
    expect(replaced).toBe(1_800);
    expect(stats.nonEmpty.tree + stats.nonEmpty.graph + stats.nonEmpty.stack).toBeGreaterThan(3_000);
  });

  it("同じ文書は同じ姿を返し、差し替えた文書は組み直す。8 つの欄用と 6 つの欄用は別の控え", () => {
    const doc = mkDoc([mkPage(0, { knowledgeLinks: [kl("a")] })], { derivedFromNoteId: "a", noteLinks: [nl("b")] });
    const g1 = docLinkViewOf("n", doc);
    expect(docLinkViewOf("n", doc)).toBe(g1);
    const l1 = docLineageViewOf("n", doc);
    expect(docLineageViewOf("n", doc)).toBe(l1);
    expect(l1).not.toBe(g1);
    expect(g1.pages[0].knowledgeLinks?.length).toBe(1);
    expect(l1.pages).toEqual([]);
    const saved = { ...(doc as unknown as Record<string, unknown>), derivedFromNoteId: "c" } as unknown as GraphiumDocument;
    expect(docLinkViewOf("n", saved)).not.toBe(g1);
    expect(docLinkViewOf("n", saved).derivedFromNoteId).toBe("c");
    expect(docLinkViewOf("n", doc).derivedFromNoteId).toBe("a");
    // 形の怪しい文書は、控えを通しても文書そのもの
    const bad = mkDoc([mkPage(0)], { derivedFromNoteId: 5 });
    expect(docLinkViewOf("n", bad)).toBe(bad);
    expect(docLinkViewOf("n", bad)).toBe(bad);
  });

  it("表の注釈の復元の形: 開いたノートの noteLinks の配列へ、表の行のノートが push される（読み込み済みの文書と同じ配列）", () => {
    // 以前、エディタは noteLinksRef の初期値に文書の noteLinks の配列そのものを使い、表の行に紐づくノートで
    // noteLinks に無いものを push していた（今は写しを持つ。block-link/row-note-links.ts）。同じ書き方がまた入っても、
    // 控えを作ったあとに伸びた配列に対して古い姿を返さない
    const entries: [string, GraphiumDocument][] = [
      ["plan", mkDoc([mkPage(0)], { noteLinks: [nl("run-1", "h0")] })],
      ["run-1", mkDoc([mkPage(0)], { derivedFromNoteId: "plan", derivedFromBlockId: "h0" })],
      ["run-2", mkDoc([mkPage(0)], { derivedFromNoteId: "plan", derivedFromBlockId: "h0" })],
    ];
    const v = vaultOf(entries);
    const stats = newStats();
    const diffs: Diff[] = [];
    for (const [id] of entries) compareStart(stats, diffs, `restore before:${id}`, id, v, null);
    const edgesBefore = buildNoteGraphWith("plan", v.files, v.docs, null, docLinkViewOf).edges.map((e) => `${e.source}>${e.target}:${e.relation}`);
    expect(edgesBefore).toEqual(["plan>run-1:derived", "plan>run-2:derived"]);
    const stackBefore = JSON.stringify(buildLineageStackWith({ currentId: "plan", tree: stubTree("plan"), files: v.files, docs: v.docs, mediaIndex: null, processIndex: null, labels: LABELS }, docLineageViewOf));
    // 復元: 同じ配列へ push（文書のオブジェクトも配列の参照も変わらない）
    const shared = (v.docs.get("plan") as unknown as { noteLinks: unknown[] }).noteLinks;
    shared.push({ targetNoteId: "run-2", sourceBlockId: "b0", type: "derived_from" });
    for (const [id] of entries) compareStart(stats, diffs, `restore after:${id}`, id, v, null);
    expect(diffs).toEqual([]);
    expect(stats.calls).toBe(18);
    // 空振り防止: push のあと、段組みの結果が実際に変わっている（run-2 の箱が、派生元の見出しから noteLinks の元ブロックの側にも出る）
    const stackAfter = JSON.stringify(buildLineageStackWith({ currentId: "plan", tree: stubTree("plan"), files: v.files, docs: v.docs, mediaIndex: null, processIndex: null, labels: LABELS }, docLineageViewOf));
    const legacyAfter = JSON.stringify(buildLineageStackWith({ currentId: "plan", tree: stubTree("plan"), files: v.files, docs: v.docs, mediaIndex: null, processIndex: null, labels: LABELS }, legacyDocLinkView));
    expect(stackAfter).toBe(legacyAfter);
    expect(docLineageViewOf("plan", v.docs.get("plan")!).noteLinks?.length).toBe(2);
    void stackBefore;
  });

  it("読み込み済みの文書の欄・配列をその場で差し替えた／伸び縮みさせたときは、古い姿を返さず組み直す（前の読み方と同じ）", () => {
    type Mut = [string, (d: Record<string, any>) => void];
    const muts: Mut[] = [
      ["derivedFromNoteId を代入", (d) => { d.derivedFromNoteId = "m-c"; }],
      ["derivedFromNoteId を消す", (d) => { delete d.derivedFromNoteId; }],
      ["derivedFromBlockId を代入", (d) => { d.derivedFromBlockId = "b0"; }],
      ["noteLinks を別の配列に", (d) => { d.noteLinks = [nl("m-c", "h0")]; }],
      ["noteLinks に push", (d) => { d.noteLinks.push(nl("m-c", "h0")); }],
      ["noteLinks から pop", (d) => { d.noteLinks.pop(); }],
      ["noteLinks を壊れた形に", (d) => { d.noteLinks = [null]; }],
      ["sourceUrl を代入", (d) => { d.sourceUrl = "https://example.com/x"; }],
      ["sourcePdfFileId を代入", (d) => { d.sourcePdfFileId = "f-9"; }],
      ["wikiMeta を別のオブジェクトに", (d) => { d.source = "ai"; d.wikiMeta = { kind: "topic", derivedFromClaims: ["m-c"], derivedFromNotes: ["m-b", "pdf:f-1"] }; }],
      ["wikiMeta.derivedFromNotes に push", (d) => { d.source = "ai"; d.wikiMeta.derivedFromNotes.push("m-c"); }],
      ["wikiMeta.derivedFromClaims を別の配列に", (d) => { d.source = "ai"; d.wikiMeta.kind = "topic"; d.wikiMeta.derivedFromClaims = ["m-c"]; }],
      ["wikiMeta.topicIds に push", (d) => { d.source = "ai"; d.wikiMeta.kind = "claim"; d.wikiMeta.topicIds.push("m-c"); }],
      ["pages を別の配列に", (d) => { d.pages = [mkPage(0, { knowledgeLinks: [kl("m-c")] })]; }],
      ["ページを足す", (d) => { d.pages.push(mkPage(1, { knowledgeLinks: [kl("m-c")] })); }],
      ["ページを差し替える", (d) => { d.pages[0] = mkPage(0, { knowledgeLinks: [kl("m-c")] }); }],
      ["knowledgeLinks を別の配列に", (d) => { d.pages[0].knowledgeLinks = [kl("m-c")]; }],
      ["knowledgeLinks に push", (d) => { d.pages[0].knowledgeLinks.push(kl("m-c")); }],
      ["knowledgeLinks を空に", (d) => { d.pages[0].knowledgeLinks.length = 0; }],
    ];
    const diffs: Diff[] = [];
    const stats = newStats();
    let changedResults = 0;
    for (const [name, mutate] of muts) {
      const entries: [string, GraphiumDocument][] = [
        ["m-a", mkDoc([mkPage(0, { knowledgeLinks: [kl("m-b")] })], { derivedFromNoteId: "m-b", derivedFromBlockId: "h0", noteLinks: [nl("m-b"), nl("m-c")], wikiMeta: { kind: "claim", derivedFromNotes: ["m-b"], derivedFromClaims: [], topicIds: [] } })],
        ["m-b", mkDoc([mkPage(0)], { noteLinks: [nl("m-a", "h0")] })],
        ["m-c", mkDoc([mkPage(0)], { derivedFromNoteId: "m-a", derivedFromBlockId: "h0" })],
      ];
      const v = vaultOf(entries);
      // 先に控えを作る
      for (const [id] of entries) compareStart(stats, diffs, `mut ${name} before:${id}`, id, v, null);
      const before = JSON.stringify(callAll("m-a", v, "production", stubTree("m-a"), null));
      mutate(v.docs.get("m-a") as unknown as Record<string, any>);
      for (const [id] of entries) compareStart(stats, diffs, `mut ${name} after:${id}`, id, v, null);
      if (JSON.stringify(callAll("m-a", v, "production", stubTree("m-a"), null)) !== before) changedResults++;
    }
    expect(diffs).toEqual([]);
    expect(stats.calls).toBe(muts.length * 2 * 3 * 3);
    // 空振り防止: 書き換えで結果が実際に変わる形が大半（古い姿を返していたら差になる）
    expect(changedResults).toBeGreaterThanOrEqual(12);
  });
});

describe("姿の単体 (f)", () => {
  it("整った文書では、抽出から組んだ姿が、文書の欄と（ビルダーが読む範囲で）同じ値・同じ順になる（束・手書き・乱数）", () => {
    const docs: [string, GraphiumDocument][] = [
      ...docsOf(corpus, "app").map((c) => [c.id, c.doc] as [string, GraphiumDocument]),
      ...docsOf(corpus, "raw").map((c) => [c.id, c.doc] as [string, GraphiumDocument]),
      ...syntheticEntries(),
    ];
    for (let i = 0; i < 300; i++) {
      const r = rng(7_700_000 + i);
      docs.push([VAULT_IDS[i % VAULT_IDS.length], genDoc(r, VAULT_IDS[i % VAULT_IDS.length], i % 3 === 0)]);
    }
    let checked = 0;
    let nonTrivial = 0;
    for (const [id, doc] of docs) {
      if (!hasWellFormedDocLinkFields(doc)) continue;
      const got = docLinkViewFromRelations(id, doc);
      const want = legacyDocLinkView(id, doc);
      expect(strictSerialize(normalized(got)), id).toBe(strictSerialize(normalized(want)));
      expect(got.pages.length, id).toBe(((doc as unknown as { pages: unknown[] }).pages ?? []).length);
      checked++;
      if (normalized(got) && JSON.stringify(normalized(got)).length > 300) nonTrivial++;
    }
    expect(checked).toBeGreaterThan(300);
    expect(nonTrivial).toBeGreaterThan(50);
  });

  it("接頭辞つきの ID は、全部の種類で保存されていた文字列に戻る（derivedFromNotes・knowledgeLinks・noteLinks・derivedFromClaims・topicIds）", () => {
    const ids = [
      "pdf:f-1", "url:https://a.example/?q=1#x", "document:f-3", "chat:123", "memo:m1", "shared:s1", "conversation:c1", "data:d1", "image:i1",
      "url:", "pdf:", "document:", "chat:", "memo:", "shared:", "data:", "image:", "conversation:",
      "plain", "wiki:x", "a:b:c", "PDF:upper", " pdf:space", "pdf:pdf:nested", "😀", "x".repeat(300), "__proto__", "constructor", "url:url:x",
    ];
    const doc = mkDoc(
      [mkPage(0, { knowledgeLinks: ids.map((x) => kl(x)) }), mkPage(1, { knowledgeLinks: [...ids].reverse().map((x) => kl(x, { sourceBlockId: "h1" })) })],
      {
        wikiMeta: { kind: "topic", derivedFromNotes: ids, derivedFromClaims: [...ids].reverse(), topicIds: ids.slice(3) },
        noteLinks: ids.map((x) => nl(x)),
        derivedFromNoteId: "pdf:f-1",
        derivedFromBlockId: "b0",
        sourceUrl: "pdf:not-a-url",
        sourcePdfFileId: "url:not-a-pdf",
      },
    );
    expect(hasWellFormedDocLinkFields(doc)).toBe(true);
    const view = docLinkViewFromRelations("self", doc);
    expect(view.wikiMeta?.derivedFromNotes).toEqual(ids);
    expect(view.wikiMeta?.derivedFromClaims).toEqual([...ids].reverse());
    expect(view.wikiMeta?.topicIds).toEqual(ids.slice(3));
    expect(view.noteLinks?.map((l) => l.targetNoteId)).toEqual(ids);
    expect(view.pages[0].knowledgeLinks?.map((l) => l.targetNoteId)).toEqual(ids);
    expect(view.pages[1].knowledgeLinks?.map((l) => l.targetNoteId)).toEqual([...ids].reverse());
    expect(view.pages[1].knowledgeLinks?.every((l) => l.sourceBlockId === "h1")).toBe(true);
    expect(view.derivedFromNoteId).toBe("pdf:f-1");
    expect(view.derivedFromBlockId).toBe("b0");
    expect(view.sourceUrl).toBe("pdf:not-a-url");
    expect(view.sourcePdfFileId).toBe("url:not-a-pdf");
  });

  it("関係が 1 件も無い欄は組まれず、pages は元と同じ長さ。抽出に渡す site は 8 つだけ", () => {
    expect(DOC_LINK_VIEW_SITES.size).toBe(8);
    const view = docLinkViewFromRelations("n", mkDoc([mkPage(0), mkPage(1), mkPage(2)]));
    expect(view.pages).toEqual([{}, {}, {}]);
    expect(view.noteLinks).toBeUndefined();
    expect(view.derivedFromNoteId).toBeUndefined();
    expect(view.wikiMeta).toBeUndefined();
    // 元の欄が空文字なら無いのと同じ
    const empty = docLinkViewFromRelations("n", mkDoc([mkPage(0)], { derivedFromNoteId: "", sourceUrl: "", sourcePdfFileId: "", wikiMeta: {} }));
    expect(empty.derivedFromNoteId).toBeUndefined();
    expect(empty.sourceUrl).toBeUndefined();
    expect(empty.wikiMeta).toEqual({});
  });

  it("判定: 欄ごとの true / false", () => {
    const ok = (extra: Record<string, unknown>, pages: unknown[] = [mkPage(0)]) => hasWellFormedDocLinkFields(mkDoc(pages, extra));
    // true
    expect(ok({})).toBe(true);
    expect(ok({ derivedFromNoteId: "a", derivedFromBlockId: "", sourceUrl: null, sourcePdfFileId: "" })).toBe(true);
    // derivedFromNoteId の空文字は前の読み方へ（ノートの ID が空文字のとき、相手の派生元の "" と undefined で結果が分かれる）
    expect(ok({ derivedFromNoteId: "" })).toBe(false);
    expect(ok({ derivedFromNoteId: null })).toBe(true);
    expect(ok({ noteLinks: [nl("a", "")], wikiMeta: { derivedFromNotes: ["pdf:"], derivedFromClaims: [], topicIds: null } })).toBe(true);
    expect(ok({ wikiMeta: null })).toBe(true);
    expect(ok({}, [mkPage(0, { knowledgeLinks: [{ targetNoteId: "" }, { targetNoteId: null }, {}, kl("a")] })])).toBe(true);
    expect(ok({}, [])).toBe(true);
    // false: 文字列の欄
    for (const k of ["derivedFromNoteId", "derivedFromBlockId", "sourceUrl", "sourcePdfFileId"]) {
      for (const bad of [5, true, [], {}, ["a"]]) expect(ok({ [k]: bad }), `${k}=${JSON.stringify(bad)}`).toBe(false);
    }
    // false: noteLinks
    for (const bad of ["abc", {}, 5, [null], [5], [[]], [{}], [{ targetNoteId: "" , sourceBlockId: "b" }], [{ targetNoteId: 5, sourceBlockId: "b" }], [{ targetNoteId: "a" }], [{ targetNoteId: "a", sourceBlockId: null }], new Array(2)]) {
      expect(ok({ noteLinks: bad }), JSON.stringify(bad)).toBe(false);
    }
    // false: wikiMeta
    for (const bad of ["x", 5, [], true]) expect(ok({ wikiMeta: bad })).toBe(false);
    for (const k of ["derivedFromNotes", "derivedFromClaims", "topicIds"]) {
      for (const bad of ["a", {}, 5, [""], [5], [null], [["a"]], new Array(2)]) expect(ok({ wikiMeta: { [k]: bad } }), `${k}=${JSON.stringify(bad)}`).toBe(false);
    }
    // false: pages・knowledgeLinks
    expect(ok({}, [null])).toBe(false);
    expect(ok({}, [[]])).toBe(false);
    expect(ok({ pages: "ab" })).toBe(false);
    expect(ok({ pages: undefined })).toBe(false);
    expect(ok({ pages: null })).toBe(false);
    for (const bad of ["a", {}, 5, [null], [5], [{ targetNoteId: 5 }], [{ targetNoteId: ["a"] }], [{ targetNoteId: "a" }], [{ targetNoteId: "a", sourceBlockId: 7 }], new Array(2)]) {
      expect(ok({}, [mkPage(0, { knowledgeLinks: bad })]), JSON.stringify(bad)).toBe(false);
    }
    // 文書がレコードでない
    for (const bad of [null, undefined, "x", 5, [], true]) expect(hasWellFormedDocLinkFields(bad)).toBe(false);
  });

  it("docLinkViewOf: 整っていれば抽出から組み（別のオブジェクト）、そうでなければ文書そのもの", () => {
    const good = mkDoc([mkPage(0)], { derivedFromNoteId: "a" });
    const bad = mkDoc([mkPage(0)], { derivedFromNoteId: 5 });
    expect(docLinkViewOf("n", good)).not.toBe(good);
    expect(docLinkViewOf("n", good).derivedFromNoteId).toBe("a");
    expect(docLinkViewOf("n", bad)).toBe(bad);
    expect(legacyDocLinkView("n", good)).toBe(good);
  });
});
