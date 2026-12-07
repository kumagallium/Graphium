// 関係の線の書き出し（relation-lines.ts）を、書き換え前の実装（参照実装）と突き合わせる。
//   (a) 見本の束の全文書 × app / raw の両経路で、出力が同じ
//   (b) 束の各文書を、乱数の種を固定して壊した変種（各文書・各経路 200 個）でも、出力が同じ。
//       参照実装が例外を投げる入力では、新しい実装も投げる
// 固定値は「きれいな見本」しか通らない。利用者の実データの壊れた形・古い形でも出力が変わらないことを確かめる。

import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { appWikiEntities } from "../../test-support/relation-corpus/golden/app-inputs";
import { useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import type { WikiEntityInfo } from "./export-jsonld";
import { collectNoteEdges, isIriSafeId } from "./bulk-export";
import { collectNoteProvExtras } from "./note-extras";
import { collectProvExtrasLines } from "./relation-lines";
import { referenceNoteEdges, referenceProvLines } from "./relation-lines.reference.test-helpers";

useFixedClock();
const corpus = buildCorpus();
const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
const VARIANTS_PER_DOC = 200;
/** 変種を数万回回すので、負荷の高い CI でも切れないように長めに取る */
const TIMEOUT = 120_000;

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

/** 付属情報の線: 新しい実装（collectNoteProvExtras の経由と、線だけの関数）と参照実装 */
function provLinesOutcomes(c: Case) {
  const ref = run(() =>
    referenceProvLines({ doc: c.doc, noteId: c.noteId, media: mediaMapOf(c), refIndex: c.noteIndex, wikiEntities: c.wikiEntities }),
  );
  const mine = run(() =>
    collectProvExtrasLines({ doc: c.doc, noteId: c.noteId, media: mediaMapOf(c), refIndex: c.noteIndex, wikiEntities: c.wikiEntities }),
  );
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
  return { ref, mine, viaExtras };
}

/** 一括書き出しの線 */
function edgesOutcomes(c: Case) {
  const entryById = new Map((c.noteIndex?.notes ?? []).map((n) => [n.noteId, n]));
  const parentOf = (id: string) => entryById.get(id)?.derivedFromNoteId;
  const ref = run(() => referenceNoteEdges(c.noteId, c.doc, parentOf, isIriSafeId));
  const mine = run(() => collectNoteEdges(c.noteId, c.doc, parentOf));
  return { ref, mine };
}

type Diff = { kind: string; label: string; ref?: unknown; mine?: unknown };

/** 参照と新しい実装を比べて、違いを返す */
function compare(kind: string, label: string, ref: Outcome, mine: Outcome): Diff | null {
  if ("threw" in ref) {
    return "threw" in mine ? null : { kind: `${kind}: 参照は例外・新は値`, label, ref: ref.threw, mine: mine.value };
  }
  if ("threw" in mine) return { kind: `${kind}: 参照は値・新は例外`, label, ref: ref.value, mine: mine.threw };
  return isDeepStrictEqual(norm(ref.value), norm(mine.value)) ? null : { kind: `${kind}: 値が違う`, label, ref: ref.value, mine: mine.value };
}

function diffsOf(c: Case, label: string): Diff[] {
  const out: Diff[] = [];
  const p = provLinesOutcomes(c);
  for (const [k, o] of [
    ["付属情報の線", p.mine],
    ["collectNoteProvExtras 経由", p.viaExtras],
  ] as const) {
    // collectNoteProvExtras は線以外の部分（メモ・チャットなど）で壊れた形に当たると投げるので、
    // 参照が値を返すのに経由だけ投げたときは、線の違いとは数えない（線だけの関数と比べて確かめている）
    if (k === "collectNoteProvExtras 経由" && "threw" in o && !("threw" in p.ref)) continue;
    const d = compare(k, label, p.ref, o);
    if (d) out.push(d);
  }
  const e = edgesOutcomes(c);
  const d = compare("一括の線", label, e.ref, e.mine);
  if (d) out.push(d);
  return out;
}

// ── (a) 見本の束の全文書 ──

const ROUTES: Route[] = ["app", "raw"];

function caseOf(id: string, doc: GraphiumDocument): Case {
  const noteId = id.replace(/^(wiki|skill):/, "");
  return { doc, noteId, mediaIndex: corpus.mediaIndex.media, noteIndex: corpus.noteIndex, wikiEntities: appWikiEntities(corpus, noteId) };
}

describe("突き合わせ (a): 見本の束の全文書", () => {
  for (const route of ROUTES) {
    it(`参照実装と同じ出力（${route}）`, () => {
      const docs = docsOf(corpus, route);
      const diffs: Diff[] = [];
      for (const c of docs) diffs.push(...diffsOf(caseOf(c.id, clone(c.doc)), `${route}:${c.id}`));
      expect(diffs).toEqual([]);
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
 * known: 新しい実装が書き換え前と同じにならない壊し方（理由つき）。無ければ null。
 * 抽出は「文字列でない・空の ID は飛ばす」「例外を投げない」を決まりにしている（extract-note-relations.test.ts）。
 * 書き換え前の実装は、そういう値をそのまま出力に載せたり、例外を投げたりしていた。ここは合わせ込まず、
 * 別のテストで「新しい実装は例外を投げず、書き換え前が値を返した入力では新も値を返す」ことだけを確かめる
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

/** 全文書 × 全変種を回して、差を集める */
function runVariants(route: Route, mode: Mode) {
  const docs = docsOf(corpus, route);
  const diffs: Found[] = [];
  let variants = 0;
  let refThrew = 0;
  const reasons = new Map<string, number>();
  const kinds = new Set<string>();
  // 壊したことで出力が変わった変種の数（壊しても何も変わらない変種ばかりでないことの確認）
  let changed = 0;
  for (let di = 0; di < docs.length; di++) {
    const base = docs[di];
    const noteId = base.id.replace(/^(wiki|skill):/, "");
    const baseRef = provLinesOutcomes(caseOf(base.id, clone(base.doc))).ref;
    const baseOut = JSON.stringify(norm("threw" in baseRef ? { threw: true } : baseRef.value));
    for (let v = 0; v < VARIANTS_PER_DOC; v++) {
      // 前半は壊し方 1 つ、後半は 2〜3 つ重ねる
      const ops = v < VARIANTS_PER_DOC / 2 ? 1 : 2 + (v % 2);
      const seed = (route === "app" ? 1000 : 500000) + di * 1000 + v + (mode === "known" ? 90000000 : 0);
      const { c, descs, reasons: rs } = variantOf(base.doc, noteId, seed, ops, mode);
      variants++;
      for (const x of new Set(rs)) reasons.set(x, (reasons.get(x) ?? 0) + 1);
      for (const d of descs) kinds.add(d);
      const outcomes = provLinesOutcomes(c);
      if ("threw" in outcomes.ref) refThrew++;
      if (JSON.stringify(norm("threw" in outcomes.ref ? { threw: true } : outcomes.ref.value)) !== baseOut) changed++;
      for (const d of diffsOf(c, `${route}:${base.id}#${v}`)) diffs.push({ ...d, descs });
    }
  }
  return { docs, diffs, variants, refThrew, reasons, kinds, changed };
}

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
    .filter(([k]) => verbose || !k.startsWith("collectNoteProvExtras 経由"))
    .map(([k, v]) => {
      const base = `${v.n} 件 ${k}`;
      if (!verbose) return base;
      return `${base}\n   例 ${v.first.label} ${v.first.descs.join(" + ")}\n   ref=${JSON.stringify(v.first.ref)?.slice(0, 200)}\n   new=${JSON.stringify(v.first.mine)?.slice(0, 200)}`;
    })
    .join("\n");
}

describe("突き合わせ (b): 壊した変種（合わせられる壊し方）", () => {
  for (const route of ROUTES) {
    it(`各文書 ${VARIANTS_PER_DOC} 個の変種で、参照実装と同じ出力（${route}）`, () => {
      const { docs, diffs, variants, kinds, changed } = runVariants(route, "strict");
      expect(variants).toBeGreaterThanOrEqual(docs.length * 200);
      // 壊し方が広く当たっていて、出力を実際に変えている
      expect(kinds.size).toBeGreaterThanOrEqual(150);
      expect(changed).toBeGreaterThan(variants * 0.2);
      expect(summarize(diffs)).toBe("");
    }, TIMEOUT);
  }
});

describe("突き合わせ (b): 壊した変種（合わせない壊し方。差の範囲を確かめる）", () => {
  // 抽出は「例外を投げない」「文字列でない・空の ID は飛ばす」を決まりにしている。書き換え前は、そういう入力で
  // 例外を投げたり、壊れた値をそのまま出力に載せたりしていた。合わせ込まず、差が次の範囲に収まることだけ確かめる:
  //   - 新しい実装は、書き換え前が値を返した入力で例外を投げない
  //   - 差は「書き換え前が例外」か「書き換え前が壊れた値を出していた」に限られる（新の側が値を作り損ねる形）
  for (const route of ROUTES) {
    it(`新しい実装は例外を投げない（${route}）`, () => {
      const { diffs, variants, refThrew, reasons } = runVariants(route, "known");
      expect(variants).toBeGreaterThanOrEqual(docsOfCount() * 200);
      expect(diffs.filter((d) => d.kind.includes("参照は値・新は例外"))).toEqual([]);
      // 理由の一覧が空でないこと（この壊し方が実際に当たっている）
      expect(reasons.size).toBeGreaterThanOrEqual(5);
      expect(refThrew).toBeGreaterThan(0);
    }, TIMEOUT);
  }
});

function docsOfCount(): number {
  return docsOf(corpus, "raw").length;
}
