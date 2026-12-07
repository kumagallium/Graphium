// 関係の線の書き出しの突き合わせ。
//
// 書き出しの入口（collectProvExtrasLines・collectNoteEdges）は、関係の欄の形が整っている文書
// （hasWellFormedRelationFields が true）だけ関係の抽出から線を組み、そうでなければ書き換え前の読み方
// （relation-lines-legacy.ts）のまま読む。どんな入力でも、出力（例外のメッセージを含む）が書き換え前と
// 同じであることを、次で確かめる:
//   (a) 見本の束の全文書 × app / raw の両経路（壊していない文書は全部「形が整っている」）
//   (b) 束の各文書を、乱数の種を固定して壊した変種（各文書・各経路 400 個。壊し方は全部）
//   - 入口の結果が、書き換え前の読み方と deep equal（書き換え前が例外なら、入口も同じメッセージの例外）
//   - 形が整っていると判定された変種では、関係からの経路そのものも書き換え前と同じ（本体の保証）
//   - 判定を常に true にしたら差が出ること（判定が実際に差を防いでいること）
// 固定値は「きれいな見本」しか通らない。利用者の実データの壊れた形・古い形でも出力が変わらないことを確かめる。

import { isDeepStrictEqual } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { extractNoteRelations } from "../relations/extract-note-relations";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { appWikiEntities } from "../../test-support/relation-corpus/golden/app-inputs";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import type { WikiEntityInfo } from "./export-jsonld";
import { collectNoteEdges, isIriSafeId } from "./bulk-export";
import { collectNoteProvExtras } from "./note-extras";
import {
  bulkEdgesFromRelations,
  collectProvExtrasLines,
  hasWellFormedRelationFields,
  provExtrasLinesFromRelations,
} from "./relation-lines";
import { legacyNoteEdges, legacyProvLines } from "./relation-lines-legacy";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
const VARIANTS_PER_DOC = 200;
/** 1 文書分（200 変種 × 2 回）は軽いが、負荷の高い CI でも切れないように長めに取る */
const TIMEOUT = 60_000;

// ── 比べる対象 ──

type Case = {
  doc: GraphiumDocument;
  noteId: string;
  mediaIndex: MediaIndexEntry[] | null;
  noteIndex: GraphiumIndex | null;
  wikiEntities: WikiEntityInfo[] | undefined;
};

type Outcome = { value: unknown } | { threw: string };
const run = (fn: () => unknown): Outcome => {
  try {
    return { value: fn() };
  } catch (e) {
    return { threw: String((e as Error)?.message ?? e) };
  }
};

/** undefined の欄を落とす（値の有る無しだけを比べる） */
function norm(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) o[k] = norm(x);
    return o;
  }
  return v;
}

const mediaMapOf = (c: Case) => new Map((c.mediaIndex ?? []).map((m) => [m.fileId, m]));

type Diff = { kind: string; label: string; ref?: unknown; mine?: unknown };

/** 書き換え前（ref）と比べる。例外は、投げたことと、メッセージまで同じであること */
function compare(kind: string, label: string, ref: Outcome, mine: Outcome): Diff | null {
  if ("threw" in ref) {
    if ("threw" in mine) return ref.threw === mine.threw ? null : { kind: `${kind}: 例外のメッセージが違う`, label, ref: ref.threw, mine: mine.threw };
    return { kind: `${kind}: 書き換え前は例外・新は値`, label, ref: ref.threw, mine: mine.value };
  }
  if ("threw" in mine) return { kind: `${kind}: 書き換え前は値・新は例外`, label, ref: ref.value, mine: mine.threw };
  return isDeepStrictEqual(norm(ref.value), norm(mine.value)) ? null : { kind: `${kind}: 値が違う`, label, ref: ref.value, mine: mine.value };
}

/** 集計（全部のテストの合計。最後のテストで確かめる） */
const totals = {
  variants: 0,
  wellFormed: 0,
  legacyThrew: 0,
  entryThrewSame: 0,
  /** 判定を無視して新しい経路を直接呼ぶと、書き換え前と違う出力になった入力の数（判定が防いだ差） */
  guardedDiffs: 0,
  /** そのうち、判定が true だったもの（0 のはず） */
  guardedDiffsWhileWellFormed: 0,
  changed: 0,
  byMode: { strict: { variants: 0, wellFormed: 0 }, known: { variants: 0, wellFormed: 0 } },
  kinds: new Set<string>(),
};

type CaseResult = { diffs: Diff[]; wellFormed: boolean };

function checkCase(c: Case, label: string): CaseResult {
  const diffs: Diff[] = [];
  const wellFormed = hasWellFormedRelationFields(c.doc, c.noteId);
  const media = mediaMapOf(c);
  const linesInput = { doc: c.doc, noteId: c.noteId, media, refIndex: c.noteIndex, wikiEntities: c.wikiEntities };

  // 付属情報の線
  const legacy = run(() => legacyProvLines(linesInput));
  const entry = run(() => collectProvExtrasLines(linesInput));
  const direct = run(() => provExtrasLinesFromRelations(extractNoteRelations(c.noteId, c.doc), linesInput));
  const viaExtras = run(() => {
    const e = collectNoteProvExtras({
      doc: c.doc,
      noteId: c.noteId,
      captureIndex: corpus.captureIndex,
      mediaIndex: c.mediaIndex,
      wikiEntities: c.wikiEntities,
      noteIndex: c.noteIndex,
    });
    return { sources: e.sources, influences: e.influences, references: e.references, partOfPlanNoteId: e.partOfPlanNoteId, folders: e.folders };
  });
  const push = (d: Diff | null) => void (d && diffs.push(d));
  push(compare("入口（付属情報の線）", label, legacy, entry));
  // collectNoteProvExtras は線以外の部分（メモ・チャットなど）で壊れた形に当たると投げるので、
  // 書き換え前が値を返すのに経由だけ投げたときは、線の違いとは数えない（入口の関数と比べて確かめている）
  if (!("threw" in viaExtras) || "threw" in legacy) push(compare("collectNoteProvExtras 経由", label, legacy, viaExtras));
  if (wellFormed) push(compare("関係からの経路そのもの（付属情報の線）", label, legacy, direct));
  const linesGuarded = compare("", label, legacy, direct) !== null;

  // 一括書き出しの線
  const entryById = new Map((c.noteIndex?.notes ?? []).map((n) => [n.noteId, n]));
  const parentOf = (id: string) => entryById.get(id)?.derivedFromNoteId;
  const eLegacy = run(() => legacyNoteEdges(c.noteId, c.doc, parentOf, isIriSafeId));
  const eEntry = run(() => collectNoteEdges(c.noteId, c.doc, parentOf));
  const eDirect = run(() => bulkEdgesFromRelations(c.noteId, extractNoteRelations(c.noteId, c.doc), parentOf, isIriSafeId));
  push(compare("入口（一括の線）", label, eLegacy, eEntry));
  if (wellFormed) push(compare("関係からの経路そのもの（一括の線）", label, eLegacy, eDirect));
  const edgesGuarded = compare("", label, eLegacy, eDirect) !== null;

  totals.variants++;
  if (wellFormed) totals.wellFormed++;
  if ("threw" in legacy || "threw" in eLegacy) {
    totals.legacyThrew++;
    if (("threw" in legacy ? "threw" in entry : true) && ("threw" in eLegacy ? "threw" in eEntry : true)) totals.entryThrewSame++;
  }
  if (linesGuarded || edgesGuarded) {
    totals.guardedDiffs++;
    if (wellFormed) totals.guardedDiffsWhileWellFormed++;
  }
  return { diffs, wellFormed };
}

// ── (a) 見本の束の全文書 ──

const ROUTES: Route[] = ["app", "raw"];

function caseOf(id: string, doc: GraphiumDocument): Case {
  const noteId = id.replace(/^(wiki|skill):/, "");
  return { doc, noteId, mediaIndex: corpus.mediaIndex.media, noteIndex: corpus.noteIndex, wikiEntities: appWikiEntities(corpus, noteId) };
}

describe("突き合わせ (a): 見本の束の全文書", () => {
  for (const route of ROUTES) {
    it(`書き換え前と同じ出力で、全部「形が整っている」（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const diffs: Diff[] = [];
      const notWellFormed: string[] = [];
      for (const c of docs) {
        const r = checkCase(caseOf(c.id, clone(c.doc)), `${route}:${c.id}`);
        diffs.push(...r.diffs);
        if (!r.wellFormed) notWellFormed.push(c.id);
      }
      expect(diffs).toEqual([]);
      expect(notWellFormed).toEqual([]);
      expect(docs.length).toBeGreaterThanOrEqual(47);
    });
  }
});

// ── (b) 壊した変種 ──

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

/** 関係を持つ欄（文書の直下） */
const DOC_FIELDS = [
  "noteLinks",
  "derivedFromNoteId",
  "derivedFromBlockId",
  "sourceUrl",
  "sourceTitle",
  "sourcePdfFileId",
  "sourcePdfName",
  "sourceDocumentFileId",
  "sourceDocumentName",
  "sourceTextFileId",
  "citedAssetFileIds",
  "partOfPlanNoteId",
  "noteContexts",
  "templateFrom",
  "forkedFrom",
  "importSource",
  "sharedRef",
  "wikiMeta",
  "skillMeta",
  "source",
  "documentProvenance",
  "pages",
];
/** 関係を持つ欄（ページの中） */
const PAGE_FIELDS = ["provLinks", "knowledgeLinks", "links", "tableMeta", "indexTables", "memoQuotes", "blocks"];

type Site = { parent: Record<string, unknown> | unknown[]; key: string | number; path: string };

/** 欄の中身を歩いて、壊す場所（親と鍵）を集める */
function sitesIn(parent: Record<string, unknown> | unknown[], key: string | number, path: string, depth: number, out: Site[]) {
  out.push({ parent, key, path });
  const v = (parent as Record<string | number, unknown>)[key];
  if (depth <= 0 || !v || typeof v !== "object") return;
  if (Array.isArray(v)) {
    v.forEach((_, i) => sitesIn(v, i, `${path}[]`, depth - 1, out));
  } else {
    for (const k of Object.keys(v)) sitesIn(v as Record<string, unknown>, k, `${path}.${k}`, depth - 1, out);
  }
}

/** 壊した値の候補（ID の欄に入れる） */
function weirdValues(doc: GraphiumDocument, noteId: string, current: unknown): [string, unknown][] {
  const list: [string, unknown][] = [
    ["空文字", ""],
    ["null", null],
    ["数値", 5],
    ["オブジェクト", { x: 1 }],
    ["配列", ["a"]],
    ["自分の ID", noteId],
    ["pdf: だけ", "pdf:"],
    ["url: だけ", "url:"],
    ["知らない接頭辞", "foo:bar"],
    ["data: 素材", "data:dd-1"],
    ["前後に空白", "  x-note  "],
    ["孤立サロゲート", "bad\ud800id"],
    ["別のノート", "note-bread-1"],
  ];
  if (typeof current === "string") {
    list.push(["前後に空白（元の値）", ` ${current} `]);
    list.push(["元の値に :", `${current}:x`]);
  }
  void doc;
  return list;
}

/**
 * known: 抽出の決まり（文字列でない・空の ID は飛ばす・例外を投げない）のために、関係からの経路が
 * 書き換え前と同じにならない壊し方（理由つき）。無ければ null。
 * 入口は、こういう文書では書き換え前の読み方に回る（hasWellFormedRelationFields が false）。
 * それでも入口の出力が書き換え前と同じであることを確かめるため、この壊し方も全部使う
 */
type Mutation = { desc: string; known: string | null; apply: () => void };

/** 文字列の ID を読む欄（文書の直下とページの中。接頭辞の doc. / page. は外した形） */
const SCALAR_ID_PATHS = new Set([
  "derivedFromNoteId",
  "sourceUrl",
  "sourcePdfFileId",
  "sourceDocumentFileId",
  "sourceTextFileId",
  "partOfPlanNoteId",
  "templateFrom.sharedId",
  "templateFrom.userTemplateId",
  "templateFrom.officialTemplateId",
  "forkedFrom.sharedId",
  "importSource.contentHash",
  "noteLinks[].targetNoteId",
  "knowledgeLinks[].targetNoteId",
  "provLinks[].targetNoteId",
]);
/** 配列を読む欄 */
const ARRAY_PATHS = new Set(["noteLinks", "noteContexts", "citedAssetFileIds", "knowledgeLinks", "provLinks", "pages"]);
/** 要素がオブジェクトであることを前提に読む配列 */
const LINK_ELEMENT_PATHS = new Set(["noteLinks[]", "knowledgeLinks[]", "provLinks[]"]);

function knownReason(path: string, value: unknown): string | null {
  const truthyNonString = !!value && typeof value !== "string";
  if (SCALAR_ID_PATHS.has(path) && truthyNonString) return "ID が文字列でない";
  if ((path === "templateFrom.sharedId" || path === "templateFrom.userTemplateId") && value === "") return "テンプレートの選び方（?? と ||）";
  if (path === "citedAssetFileIds[]" && !(typeof value === "string" && value !== "")) return "素材 ID が空・文字列でない";
  if (ARRAY_PATHS.has(path) && value !== null && !Array.isArray(value)) return "配列の欄が配列でない";
  if (LINK_ELEMENT_PATHS.has(path) && (value === null || value === undefined)) return "リンクの要素が null";
  return null;
}

function mutationFor(r: () => number, c: Case): Mutation {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const doc = c.doc;
  const roll = r();

  // 索引・素材の索引・ナレッジの一覧を変える
  if (roll < 0.15) {
    const choice = pick(["索引なし", "索引の項目なし", "素材の索引なし", "素材の索引 null", "wikiEntities 空", "wikiEntities なし", "相手をゴミ箱", "相手を派生の子", "相手を AI のページ", "相手の項目を消す"]);
    return {
      desc: `index:${choice}`,
      known: null,
      apply: () => {
        const notes = c.noteIndex?.notes ?? [];
        // doc の中の相手（noteLinks / knowledgeLinks の先）を 1 つ選ぶ
        const targets: string[] = [];
        const arr = (v: unknown): { targetNoteId?: unknown }[] => (Array.isArray(v) ? v : []);
        for (const l of arr(doc.noteLinks)) if (typeof l?.targetNoteId === "string") targets.push(l.targetNoteId);
        for (const p of arr(doc.pages)) for (const l of arr((p as { knowledgeLinks?: unknown } | null)?.knowledgeLinks)) if (typeof l?.targetNoteId === "string") targets.push(l.targetNoteId);
        const entry = notes.find((n) => targets.includes(n.noteId)) ?? pick(notes.length ? notes : [undefined as never]);
        switch (choice) {
          case "索引なし":
            c.noteIndex = null;
            break;
          case "索引の項目なし":
            if (c.noteIndex) c.noteIndex.notes = [];
            break;
          case "素材の索引なし":
            c.mediaIndex = [];
            break;
          case "素材の索引 null":
            c.mediaIndex = null;
            break;
          case "wikiEntities 空":
            c.wikiEntities = [];
            break;
          case "wikiEntities なし":
            c.wikiEntities = undefined;
            break;
          case "相手をゴミ箱":
            if (entry) entry.deletedAt = "2026-03-02T12:00:00.000Z";
            break;
          case "相手を派生の子":
            if (entry) entry.derivedFromNoteId = c.noteId;
            break;
          case "相手を AI のページ":
            if (entry) entry.source = "ai";
            break;
          case "相手の項目を消す":
            if (c.noteIndex && entry) c.noteIndex.notes = c.noteIndex.notes.filter((n) => n !== entry);
            break;
        }
      },
    };
  }

  // ページを 0 枚・2 枚以上に
  if (roll < 0.25) {
    const choice = pick(["0 枚", "先頭を 2 枚に複製", "先頭の前に空のページ", "逆順", "先頭を null に", "2 枚目に先頭のコピー"]);
    return {
      desc: `pages:${choice}`,
      // ページの無い文書（先頭が無い・null）を複製すると、null のページができる
      known:
        choice === "先頭を null に" || (choice !== "0 枚" && choice !== "先頭の前に空のページ" && !(doc.pages?.[0] && typeof doc.pages[0] === "object"))
          ? "ページが null"
          : null,
      apply: () => {
        const pages = (Array.isArray(doc.pages) ? doc.pages : []) as unknown[];
        const first = pages[0];
        switch (choice) {
          case "0 枚":
            doc.pages = [];
            break;
          case "先頭を 2 枚に複製":
            doc.pages = [first, clone(first)] as never;
            break;
          case "先頭の前に空のページ":
            doc.pages = [{ blocks: [] }, ...pages] as never;
            break;
          case "逆順":
            doc.pages = [...pages].reverse() as never;
            break;
          case "先頭を null に":
            doc.pages = [null, ...pages.slice(1)] as never;
            break;
          case "2 枚目に先頭のコピー":
            doc.pages = [...pages, clone(first)] as never;
            break;
        }
      },
    };
  }

  // 関係の欄を選び、その中の場所を 1 つ壊す
  const d = doc as unknown as Record<string, unknown>;
  const groups: { name: string; sites: Site[] }[] = [];
  for (const f of DOC_FIELDS) {
    const sites: Site[] = [];
    sitesIn(d, f, `doc.${f}`, f === "pages" ? 0 : 4, sites);
    groups.push({ name: f, sites });
  }
  const pageList = Array.isArray(doc.pages) ? doc.pages : [];
  pageList.forEach((p, i) => {
    if (!p || typeof p !== "object") return;
    for (const f of PAGE_FIELDS) {
      if ((p as unknown as Record<string, unknown>)[f] === undefined) continue;
      const sites: Site[] = [];
      sitesIn(p as unknown as Record<string, unknown>, f, `page.${f}`, f === "blocks" ? 2 : 4, sites);
      groups.push({ name: `page${i}.${f}`, sites });
    }
  });
  // 欄が無いところにも、欄そのものを足す（古い形の混入）
  const group = pick(groups);
  const site = pick(group.sites);
  const parent = site.parent as Record<string | number, unknown>;
  const value = parent[site.key];
  const isElement = Array.isArray(site.parent);
  const ops: { name: string; known: string | null; run: () => void }[] = [];
  const bare = site.path.replace(/^(doc|page)\./, "");
  if (isElement) {
    const arr = site.parent as unknown[];
    const i = site.key as number;
    ops.push({ name: "重複", known: null, run: () => void arr.splice(i, 0, clone(arr[i])) });
    ops.push({
      name: "並べ替え",
      known: null,
      run: () => {
        const j = Math.floor(r() * arr.length);
        [arr[i], arr[j]] = [arr[j], arr[i]];
      },
    });
    ops.push({ name: "削除", known: null, run: () => void arr.splice(i, 1) });
  } else {
    ops.push({ name: "欄を消す", known: null, run: () => void delete parent[site.key] });
  }
  for (const [label, w] of weirdValues(doc, c.noteId, value)) {
    ops.push({ name: `置換:${label}`, known: knownReason(bare, w), run: () => void (parent[site.key] = clone(w)) });
  }
  if (value && typeof value === "object") {
    ops.push({ name: "空にする", known: null, run: () => void (parent[site.key] = Array.isArray(value) ? [] : {}) });
  }
  const op = pick(ops);
  return { desc: `${group.name.replace(/^page\d+/, "page")}:${bare}:${op.name}`, known: op.known, apply: op.run };
}

type Mode = "strict" | "known";

/** strict: 書き換え前と同じになるはずの壊し方だけ。known: 1 つ目を、合わせられない壊し方にする */
function variantOf(base: GraphiumDocument, noteId: string, seed: number, ops: number, mode: Mode): { c: Case; descs: string[]; reasons: string[] } {
  const r = rng(seed);
  const c: Case = {
    doc: clone(base),
    noteId,
    mediaIndex: clone(corpus.mediaIndex.media),
    noteIndex: clone(corpus.noteIndex),
    wikiEntities: appWikiEntities(corpus, noteId),
  };
  const descs: string[] = [];
  const reasons: string[] = [];
  for (let i = 0; i < ops; i++) {
    let m = mutationFor(r, c);
    for (let tries = 0; tries < 200; tries++) {
      const ok = mode === "strict" ? !m.known : i > 0 || !!m.known;
      if (ok) break;
      m = mutationFor(r, c);
    }
    descs.push(m.desc);
    if (m.known) reasons.push(m.known);
    m.apply();
  }
  return { c, descs, reasons };
}


type Found = Diff & { descs: string[] };

/** 差を種類ごとに数えて、読める文字列にする（空なら差なし） */
function summarize(diffs: Found[]): string {
  const verbose = !!process.env.DIFF_VERBOSE;
  const byKind = new Map<string, { n: number; first: Found }>();
  for (const d of diffs) {
    const key = `${d.kind} | ${d.descs.length === 1 ? d.descs[0] : "(複数)"}`;
    const cur = byKind.get(key);
    if (cur) cur.n++;
    else byKind.set(key, { n: 1, first: d });
  }
  return [...byKind.entries()]
    .map(([k, v]) => {
      const base = `${v.n} 件 ${k}`;
      if (!verbose) return base;
      return `${base}\n   例 ${v.first.label} ${v.first.descs.join(" + ")}\n   ref=${JSON.stringify(v.first.ref)?.slice(0, 200)}\n   new=${JSON.stringify(v.first.mine)?.slice(0, 200)}`;
    })
    .join("\n");
}

/** 1 文書分の変種を回して、差を集める */
function runDoc(route: Route, mode: Mode, docIndex: number): Found[] {
  const base = docsOf(corpus, route)[docIndex];
  const noteId = base.id.replace(/^(wiki|skill):/, "");
  const baseCase = caseOf(base.id, clone(base.doc));
  const baseOut = JSON.stringify(
    norm(run(() => legacyProvLines({ doc: baseCase.doc, noteId, media: mediaMapOf(baseCase), refIndex: baseCase.noteIndex, wikiEntities: baseCase.wikiEntities }))),
  );
  const diffs: Found[] = [];
  for (let v = 0; v < VARIANTS_PER_DOC; v++) {
    // 前半は壊し方 1 つ、後半は 2〜3 つ重ねる
    const ops = v < VARIANTS_PER_DOC / 2 ? 1 : 2 + (v % 2);
    const seed = (route === "app" ? 1000 : 500000) + docIndex * 1000 + v + (mode === "known" ? 90000000 : 0);
    const { c, descs } = variantOf(base.doc, noteId, seed, ops, mode);
    for (const d of descs) totals.kinds.add(d);
    const mediaMap = mediaMapOf(c);
    const out = JSON.stringify(
      norm(run(() => legacyProvLines({ doc: c.doc, noteId, media: mediaMap, refIndex: c.noteIndex, wikiEntities: c.wikiEntities }))),
    );
    if (out !== baseOut) totals.changed++;
    totals.byMode[mode].variants++;
    if (hasWellFormedRelationFields(c.doc, noteId)) totals.byMode[mode].wellFormed++;
    for (const d of checkCase(c, `${route}:${base.id}#${v}`).diffs) diffs.push({ ...d, descs });
  }
  return diffs;
}

const MODES: { mode: Mode; title: string }[] = [
  { mode: "strict", title: "整った形を保つ壊し方" },
  { mode: "known", title: "配列でない欄・文字列でない ID など、形を崩す壊し方" },
];

for (const { mode, title } of MODES) {
  for (const route of ROUTES) {
    describe(`突き合わせ (b): 壊した変種 ${title}（${route}）`, () => {
      docsOf(corpus, route).forEach((base, di) => {
        it(`${base.id}: ${VARIANTS_PER_DOC} 個の変種で、入口が書き換え前と同じ`, () => {
          expect(summarize(runDoc(route, mode, di))).toBe("");
        }, TIMEOUT);
      });
    });
  }
}

// 穴のある配列（JSON からは作れない形）は、整っていない扱いにして書き換え前の読み方に回す
describe("突き合わせ (c): 穴のある配列", () => {
  const sparse = <T,>(el: T): T[] => {
    const a: T[] = [];
    a[1] = el;
    return a;
  };
  const base = docsOf(corpus, "raw")[0];
  const cases: [string, (doc: Record<string, unknown>) => void][] = [
    ["noteLinks", (d) => (d.noteLinks = sparse({ targetNoteId: "note-a", type: "derived_from" }))],
    ["citedAssetFileIds", (d) => (d.citedAssetFileIds = sparse("file-x"))],
    ["noteContexts", (d) => (d.noteContexts = sparse("パン"))],
    ["pages", (d) => (d.pages = sparse({ blocks: [], knowledgeLinks: [{ targetNoteId: "note-a" }] }))],
    [
      "knowledgeLinks",
      (d) => (d.pages = [{ blocks: [], knowledgeLinks: sparse({ targetNoteId: "note-a" }) }]),
    ],
    ["provLinks", (d) => (d.pages = [{ blocks: [], provLinks: sparse({ targetNoteId: "note-a", type: "informed_by" }) }])],
  ];
  const outcome = (fn: () => unknown) => {
    try {
      return { value: fn() };
    } catch (e) {
      return { threw: (e as Error).message };
    }
  };
  for (const [name, breakIt] of cases) {
    it(`${name} に穴があれば、判定は false で、入口は書き換え前と同じ`, () => {
      const doc = structuredClone(base.doc) as unknown as Record<string, unknown>;
      breakIt(doc);
      const d = doc as unknown as GraphiumDocument;
      expect(hasWellFormedRelationFields(d, base.id)).toBe(false);
      const parentOf = () => undefined;
      expect(outcome(() => collectNoteEdges(base.id, d, parentOf))).toEqual(
        outcome(() => legacyNoteEdges(base.id, d, parentOf, isIriSafeId)),
      );
      const linesInput = { doc: d, noteId: base.id, media: new Map<string, MediaIndexEntry>(), refIndex: corpus.noteIndex, wikiEntities: [] };
      expect(outcome(() => collectProvExtrasLines(linesInput))).toEqual(outcome(() => legacyProvLines(linesInput)));
    });
  }
});

// 全文書・全変種の集計（上のテストのあとに走る）
describe("突き合わせ (b): 集計", () => {
  it("新しい経路が実際に使われ、判定が差を防いでいる", () => {
    const docs = docsOf(corpus, "raw").length;
    expect(totals.variants).toBeGreaterThanOrEqual(docs * 2 * 2 * VARIANTS_PER_DOC);
    // 形が整っていると判定された変種の割合（＝新しい経路が使われた割合）
    if (process.env.DIFF_STATS) console.log("STATS", JSON.stringify({ ...totals, kinds: totals.kinds.size }));
    expect(totals.wellFormed / totals.variants).toBeGreaterThan(MIN_SHARE_ALL);
    const strict = totals.byMode.strict;
    expect(strict.wellFormed / strict.variants).toBeGreaterThan(MIN_SHARE_STRICT);
    // 書き換え前が例外を投げた変種では、入口も同じように投げている
    expect(totals.legacyThrew).toBeGreaterThan(0);
    expect(totals.entryThrewSame).toBe(totals.legacyThrew);
    // 判定を常に true にしたら（新しい経路を直接呼ぶと）差が出る。その差は全部、判定が false の変種
    expect(totals.guardedDiffs).toBeGreaterThan(0);
    expect(totals.guardedDiffsWhileWellFormed).toBe(0);
    // 壊し方が広く当たっていて、出力を実際に変えている
    expect(totals.kinds.size).toBeGreaterThanOrEqual(150);
    expect(totals.changed).toBeGreaterThan(totals.variants * 0.2);
  });
});

/** 判定が true になる変種の割合の下限（実測して決めた値）。全変種と、整った形を保つ壊し方だけ */
const MIN_SHARE_ALL = 0.35;
const MIN_SHARE_STRICT = 0.7;
