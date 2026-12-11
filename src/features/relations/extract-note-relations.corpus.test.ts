// 抽出（extractNoteRelations）を、見本の束（test-support/relation-corpus）の全文書で確かめる。
//   1. 今の読み手 5 つを、関係だけから作り直して一致させる（app・raw の両方の経路）
//   2. 拾い漏れの検査: 文書の中の「束の中の ID」が、関係に出ているか、理由つきで除外されているか
//   3. 全文書で、例外を投げない・同じ入力に同じ出力・入力を書き換えない・ordinal が連番

import { describe, expect, it } from "vitest";
import { appGraphReader } from "../ai-assistant/prov-graph-tools";
import { collectSourceAssetFileIdsFromDoc, extractMediaFromBlocks } from "../asset-browser/media-index";
import { buildIndexEntry, legacyOutgoingLinks } from "../navigation/index-file";
import { buildProvZipFiles, isIriSafeId } from "../prov-export/bulk-export";
import { noteIriOf } from "../prov-export/note-export";
import { collectNoteProvExtras } from "../prov-export/note-extras";
import { legacyReaders, upstreamOfWith } from "../prov-graph/lineage";
import type { GraphiumDocument } from "../../lib/document-types";
import { RELATION_SITE_VALUES, type Relation } from "../../lib/prov-types";
import { parseExternalSource } from "../network-graph/external-source";
import { appWikiEntities, IDENTITY } from "../../test-support/relation-corpus/golden/app-inputs";
import { FIXED_NOW, useFixedClock } from "../../test-support/relation-corpus/golden/golden-helpers";
import { buildCorpus, docsOf, type Route } from "../../test-support/relation-corpus/corpus";
import { bulkEdgesFromRelations, provExtrasLinesFromRelations } from "../prov-export/relation-lines";
import { extractNoteRelations } from "./extract-note-relations";
import {
  blockAssetIdsFromRelations,
  mediaMapFromRelations,
  outgoingLinksFromRelations,
  sourceAssetIdsFromRelations,
  upstreamFromRelations,
} from "./relation-readers.test-helpers";

useFixedClock();
const corpus = buildCorpus();
const ROUTES: Route[] = ["app", "raw"];
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 読み手が例外を投げたときは、投げたことを残して比べない（その文書は件数に数えない） */
function tryRead<T>(fn: () => T): { value?: T; threw?: string } {
  try {
    return { value: fn() };
  } catch (e) {
    return { threw: String((e as Error)?.message ?? e) };
  }
}

describe("束: 文書の数", () => {
  it("束は 47 件以上ある", () => {
    expect(corpus.raw.length).toBeGreaterThanOrEqual(47);
  });
});

for (const route of ROUTES) {
  const docs = docsOf(corpus, route);

  describe(`再現 1: buildIndexEntry（${route}）`, () => {
    it("outgoingLinks（並び順まで）と派生元・テンプレート・出典・取り込みの欄が全文書で一致する", () => {
      let compared = 0;
      const threw: string[] = [];
      let withLinks = 0;
      for (const c of docs) {
        const read = tryRead(() => buildIndexEntry(c.id, clone(c.doc)));
        if (read.threw !== undefined) {
          threw.push(c.id);
          continue;
        }
        const entry = read.value!;
        if (entry.outgoingLinks.length > 0) withLinks++;
        const rels = extractNoteRelations(c.id, c.doc);
        // 比べる相手は前の読み方（独立した検証。buildIndexEntry は今は同じ関数を通る）
        expect(outgoingLinksFromRelations(rels, !!c.doc.pages?.[0]?.tableMeta), c.id).toEqual(legacyOutgoingLinks(c.doc));
        const first = (site: string) => rels.find((r) => r.site === site);
        expect((first("doc.derivedFromNoteId")?.to as { id: string } | undefined)?.id, c.id).toBe(entry.derivedFromNoteId);
        const tpl = first("doc.templateFrom")?.to;
        expect(tpl && tpl.kind === "template" ? { kind: tpl.templateKind, id: tpl.id } : undefined, c.id).toEqual(entry.templateFrom);
        const notes = rels.filter((r) => r.site === "wikiMeta.derivedFromNotes");
        expect(notes.length ? notes.map((r) => r.attrs?.rawId ?? (r.to as { id: string }).id) : undefined, c.id).toEqual(
          entry.derivedFromNotes?.length ? entry.derivedFromNotes : undefined,
        );
        const claims = rels.filter((r) => r.site === "wikiMeta.derivedFromClaims");
        expect(claims.length ? claims.map((r) => (r.to as { id: string }).id) : undefined, c.id).toEqual(
          entry.derivedFromClaims?.length ? entry.derivedFromClaims : undefined,
        );
        expect((first("doc.importSource")?.to as { contentHash: string } | undefined)?.contentHash, c.id).toBe(entry.importSourceHash);
        compared++;
      }
      expect(threw).toEqual([]);
      expect(compared).toBe(docs.length);
      expect(withLinks).toBeGreaterThan(20);
    });
  });

  describe(`再現 2: collectSourceAssetFileIdsFromDoc（${route}）`, () => {
    it("関係（ブロックの中身を含む）から作った集合が、読み手の集合と全文書で一致する（差 0）", () => {
      const unexplained: string[] = [];
      let nonEmpty = 0;
      let withBlockIds = 0;
      for (const c of docs) {
        const reader = tryRead(() => collectSourceAssetFileIdsFromDoc(clone(c.doc) as never));
        if (reader.threw !== undefined) {
          unexplained.push(`${c.id}: 読み手が例外 ${reader.threw}`);
          continue;
        }
        const expected = reader.value!;
        const rels = extractNoteRelations(c.id, c.doc);
        const blockSide = blockAssetIdsFromRelations(rels);
        const mine = new Set([...sourceAssetIdsFromRelations(rels), ...blockSide]);
        if (mine.size > 0) nonEmpty++;
        if (blockSide.size > 0) withBlockIds++;
        for (const id of mine) if (!expected.has(id)) unexplained.push(`${c.id}: 関係にだけある ${id}`);
        for (const id of expected) if (!mine.has(id)) unexplained.push(`${c.id}: 読み手にだけある ${id}`);
      }
      expect(unexplained).toEqual([]);
      expect(nonEmpty).toBeGreaterThan(10);
      expect(withBlockIds).toBeGreaterThan(0);
    });
  });

  describe(`再現 6: extractMediaFromBlocks（${route}）`, () => {
    it("先頭ページの url → blockId の Map が、並び順・blockId まで全文書で一致する", () => {
      let compared = 0;
      let nonEmpty = 0;
      for (const c of docs) {
        const read = tryRead(() => extractMediaFromBlocks(clone(c.doc.pages?.[0]?.blocks ?? [])));
        if (read.threw !== undefined) continue;
        const mine = mediaMapFromRelations(extractNoteRelations(c.id, c.doc));
        expect([...mine.entries()], c.id).toEqual([...read.value!.entries()]);
        compared++;
        if (mine.size > 0) nonEmpty++;
      }
      expect(compared).toBe(docs.length);
      // 束で Map が空でない文書（今は 4 件・11 エントリ）。空振りで通っていないことの確認
      expect(nonEmpty).toBeGreaterThanOrEqual(4);
    });
  });

  describe(`再現 3: upstreamOf（${route}）`, () => {
    it("本体が読める文書の上流が、並び順まで一致する", () => {
      const cache = new Map(docs.map((c) => [c.dir === "wiki" ? `wiki:${c.id}` : c.id, c.doc]));
      const reader = appGraphReader({
        entries: () => corpus.visibleNoteIndex.notes,
        getCachedDoc: (key) => cache.get(key),
        media: () => corpus.mediaIndex.media,
      });
      let compared = 0;
      let nonEmpty = 0;
      for (const c of docs) {
        const doc = reader.readNote(c.id);
        if (!doc) continue; // 本体が読めないときの読み手は索引の写しから読む（関係の対象外）
        // 比べる相手は前の読み方に固定した版（本番の upstreamOf は関係の抽出から組むので、新しい関数どうしの比較にしない）
        const read = tryRead(() => upstreamOfWith(c.id, reader, legacyReaders));
        if (read.threw !== undefined) continue;
        const mine = upstreamFromRelations(c.id, doc, extractNoteRelations(c.id, doc), reader);
        expect(mine, c.id).toEqual(read.value);
        compared++;
        if (mine.length > 0) nonEmpty++;
      }
      expect(compared).toBe(docs.length);
      expect(nonEmpty).toBeGreaterThan(5);
    });
  });

  describe(`再現 4: 一括の書き出しの index.jsonld（${route}）`, () => {
    it("各ノートの prov:wasDerivedFrom・dcterms:references・prov:wasInfluencedBy の ID の並びが一致する", async () => {
      const notes = docs.filter((c) => c.dir === "notes");
      const byId = new Map(docs.map((c) => [c.id, c.doc]));
      const entryById = new Map(corpus.noteIndex.notes.map((n) => [n.noteId, n]));
      const result = await buildProvZipFiles(
        notes.map((c) => c.id),
        async (id) => clone(byId.get(id)) as GraphiumDocument,
        {
          noteIndex: corpus.noteIndex,
          captureIndex: corpus.captureIndex,
          mediaIndex: corpus.mediaIndex.media,
          identity: IDENTITY,
        },
        new Date(FIXED_NOW),
        { prov: true },
      );
      const graph = (JSON.parse(result.files.get("index.jsonld")!) as { "@graph": Record<string, unknown>[] })["@graph"].filter(
        (n) => typeof n["graphium:noteId"] === "string",
      );
      const built = new Set(graph.map((n) => n["graphium:noteId"] as string));
      // 読み手は「書き出せたノート」の派生元を先に引く
      const parentOf = (id: string) => (built.has(id) ? byId.get(id)?.derivedFromNoteId : undefined) ?? entryById.get(id)?.derivedFromNoteId;
      const ids = (v: unknown) => (Array.isArray(v) ? (v as { "@id": string }[]).map((x) => x["@id"]) : []);
      let nonEmpty = 0;
      for (const node of graph) {
        const id = node["graphium:noteId"] as string;
        const doc = byId.get(id)!;
        const edges = bulkEdgesFromRelations(id, extractNoteRelations(id, doc), parentOf, isIriSafeId);
        const iris = (list: string[]) => list.map((x) => noteIriOf(x));
        expect(ids(node["prov:wasDerivedFrom"]), `${id} wasDerivedFrom`).toEqual(iris(edges.derivedFrom));
        expect(ids(node["dcterms:references"]), `${id} references`).toEqual(iris(edges.references));
        expect(ids(node["prov:wasInfluencedBy"]), `${id} influencedBy`).toEqual(iris(edges.influencedBy));
        if (edges.derivedFrom.length + edges.references.length + edges.influencedBy.length > 0) nonEmpty++;
      }
      expect(graph.length).toBeGreaterThan(20);
      expect(nonEmpty).toBeGreaterThan(5);
    });
  });

  describe(`再現 5: collectNoteProvExtras の線の部分（${route}）`, () => {
    it("sources・influences・references・partOfPlanNoteId・folders が、並び順・label まで一致する", () => {
      let compared = 0;
      const kinds = new Set<string>();
      for (const c of docs) {
        const noteId = c.id.replace(/^(wiki|skill):/, "");
        const wikiEntities = appWikiEntities(corpus, noteId);
        const read = tryRead(() =>
          collectNoteProvExtras({
            doc: clone(c.doc),
            noteId,
            captureIndex: corpus.captureIndex,
            mediaIndex: corpus.mediaIndex.media,
            wikiEntities,
            identity: IDENTITY,
            noteIndex: corpus.noteIndex,
          }),
        );
        if (read.threw !== undefined) continue;
        const e = read.value!;
        for (const k of ["sources", "influences", "references", "folders", "partOfPlanNoteId"] as const) if (e[k]) kinds.add(k);
        const expected = { sources: e.sources, influences: e.influences, references: e.references, partOfPlanNoteId: e.partOfPlanNoteId, folders: e.folders };
        const mine = provExtrasLinesFromRelations(extractNoteRelations(noteId, c.doc), {
          noteId,
          doc: c.doc,
          media: new Map(corpus.mediaIndex.media.map((m) => [m.fileId, m])),
          refIndex: corpus.noteIndex,
          wikiEntities,
        });
        expect(mine, c.id).toEqual(expected);
        compared++;
      }
      expect(compared).toBe(docs.length);
      expect(kinds.size).toBeGreaterThanOrEqual(5);
    });
  });
}

// ──────────────────────────────────────────────
// 拾い漏れの検査
// ──────────────────────────────────────────────

type Hit = { path: string; value: string };

/** 実在のパスの「型」にするための、中身が動く入れ物（キーが ID・行の名前など）の判定 */
function childKey(parentPath: string, key: string): string {
  if (/\.(tableMeta|memoQuotes|mediaInlineLabels|mediaOcr|blockAlignments|logTables|labels|indexTables)$/.test(parentPath)) return "*";
  if (/\.indexTables\.\*$/.test(parentPath)) return "*";
  if (/\.tableMeta\.\*\.(noteLinks|edgeLabels|columns)$/.test(parentPath)) return "*";
  if (/\.edgeLabels\.\*$/.test(parentPath)) return "*";
  return key;
}

/** JSON の文字列値（ブロックの props に JSON 文字列で入る欄）も、中身を開いて歩く */
function tryParseJson(s: string): unknown | undefined {
  if (!/^[[{]/.test(s)) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/** 文書の JSON を歩き、文字列の値を（パスの型つきで）全部集める。ブロックの木の入れ子（children[]）は 1 段にたたむ */
function collectStrings(v: unknown, path: string, out: Hit[]): void {
  if (typeof v === "string") {
    out.push({ path: path.replace(/(\.children\[\])+/g, ""), value: v });
    const parsed = tryParseJson(v);
    if (parsed !== undefined) collectStrings(parsed, `${path}{json}`, out);
  } else if (Array.isArray(v)) {
    for (const x of v) collectStrings(x, `${path}[]`, out);
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      const key = childKey(path, k);
      collectStrings(x, path ? `${path}.${key}` : key, out);
    }
  }
}

/** 束の中の ID の全体: ノート・ナレッジ・素材・メモ・共有の ID */
function corpusIdUniverse(): Set<string> {
  const ids = new Set<string>();
  for (const c of corpus.raw) ids.add(c.id);
  for (const n of corpus.noteIndex.notes) ids.add(n.noteId);
  for (const m of corpus.mediaIndex.media) ids.add(m.fileId);
  for (const c of corpus.captureIndex.captures) ids.add(c.id);
  // 共有の ID は束に一覧が無いので、sharedId・sharedRef.id の欄から集める（どの文書のどの欄でも）
  const walk = (v: unknown, key = "") => {
    if (typeof v === "string") {
      if (key === "sharedId") ids.add(v);
      const parsed = tryParseJson(v);
      if (parsed !== undefined) walk(parsed);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (key === "sharedRef" && typeof o.id === "string") ids.add(o.id);
      for (const [k, x] of Object.entries(o)) walk(x, k);
    }
  };
  for (const c of corpus.raw) walk(c.doc);
  return ids;
}

const MEDIA_URL_RE = /^(?:media-server|file-media|local-media):\/\/([^?#]+)/;

/** 値が「束の中の ID」か（そのもの・接頭辞つき・素材の URL の形） */
function isCorpusId(value: string, universe: Set<string>): boolean {
  if (universe.has(value)) return true;
  const p = parseExternalSource(value);
  // 接頭辞つきは、束に無い（切れている）ID も数える
  if (p && p.key) return true;
  const m = MEDIA_URL_RE.exec(value);
  if (m) {
    try {
      return universe.has(decodeURIComponent(m[1]));
    } catch {
      return universe.has(m[1]);
    }
  }
  return false;
}

/** 取り出している欄: パスの型 → 関係の site。ID が関係の to・from・attrs の中に、その site で出ていることを確かめる */
const EXTRACTED: { path: RegExp; sites: string[] }[] = [
  { path: /^derivedFromNoteId$/, sites: ["doc.derivedFromNoteId"] },
  { path: /^noteLinks\[\]\.targetNoteId$/, sites: ["doc.noteLinks"] },
  { path: /^partOfPlanNoteId$/, sites: ["doc.partOfPlanNoteId"] },
  { path: /^sourcePdfFileId$/, sites: ["doc.sourcePdfFileId"] },
  { path: /^sourceDocumentFileId$/, sites: ["doc.sourceDocumentFileId"] },
  { path: /^sourceTextFileId$/, sites: ["doc.sourceTextFileId"] },
  { path: /^sourceUrl$/, sites: ["doc.sourceUrl"] },
  { path: /^citedAssetFileIds\[\]$/, sites: ["doc.citedAssetFileIds"] },
  { path: /^templateFrom\.sharedId$/, sites: ["doc.templateFrom"] },
  { path: /^forkedFrom\.sharedId$/, sites: ["doc.forkedFrom"] },
  { path: /^sharedRef\.id$/, sites: ["doc.sharedRef"] },
  { path: /^pages\[\]\.provLinks\[\]\.targetNoteId$/, sites: ["page.provLinks"] },
  { path: /^pages\[\]\.knowledgeLinks\[\]\.targetNoteId$/, sites: ["page.knowledgeLinks"] },
  { path: /^pages\[\]\.links\[\]\.targetNoteId$/, sites: ["page.links"] },
  { path: /^pages\[\]\.tableMeta\.\*\.noteLinks\.\*$/, sites: ["page.tableMeta.noteLinks"] },
  { path: /^pages\[\]\.indexTables\.\*\.\*$/, sites: ["page.indexTables"] },
  { path: /^pages\[\]\.tableMeta\.\*\.source\.fileId$/, sites: ["page.tableMeta.source"] },
  { path: /^pages\[\]\.tableMeta\.\*\.source\.derivation\.fromFileId$/, sites: ["page.tableMeta.source.derivation"] },
  { path: /^pages\[\]\.memoQuotes\.\*\.captureId$/, sites: ["page.memoQuotes"] },
  { path: /^documentProvenance\.activities\[\]\.used\[\]$/, sites: ["documentProvenance.activities.used"] },
  { path: /^documentProvenance\.revisions\[\]\.summary\.paperInputs\[\]\.sourceFileId$/, sites: ["documentProvenance.revisions.paperInputs"] },
  { path: /^documentProvenance\.revisions\[\]\.summary\.voiceInputs\[\]\.sourceFileId$/, sites: ["documentProvenance.revisions.voiceInputs"] },
  { path: /^wikiMeta\.derivedFromNotes\[\]$/, sites: ["wikiMeta.derivedFromNotes"] },
  { path: /^wikiMeta\.derivedFromClaims\[\]$/, sites: ["wikiMeta.derivedFromClaims"] },
  { path: /^wikiMeta\.derivedFromChats\[\]$/, sites: ["wikiMeta.derivedFromChats"] },
  { path: /^wikiMeta\.citedKnowledgeIds\[\]$/, sites: ["wikiMeta.citedKnowledgeIds"] },
  { path: /^wikiMeta\.topicIds\[\]$/, sites: ["wikiMeta.topicIds"] },
  { path: /^wikiMeta\.conflictsWith\[\]$/, sites: ["wikiMeta.conflictsWith"] },
  { path: /^wikiMeta\.relatedAtoms\[\]\.atomId$/, sites: ["wikiMeta.relatedAtoms"] },
  { path: /^wikiMeta\.reconciledWith\[\]$/, sites: ["wikiMeta.reconciledWith"] },
  // ブロックの中身
  { path: /^pages\[\]\.blocks\[\]\.props\.url$/, sites: ["block.props.url"] },
  { path: /^pages\[\]\.blocks\[\]\.content\[\]\.href$/, sites: ["block.inlineLink"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.fileId$/, sites: ["block.meetingTranscript.fileId"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.(minutesNoteId|memoNoteIds\{json\}\[\])$/, sites: ["block.meetingTranscript.notes"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.snapshotFileId$/, sites: ["block.mcpApp.snapshotFileId"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.sharedId$/, sites: ["block.sharedCitation"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.source\{json\}\.fileId$/, sites: ["block.dataTable.source"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.source\{json\}\.derivation\.fromFileId$/, sites: ["block.dataTable.source.derivation"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.config\{json\}\.assetSources\[\]\.fileId$/, sites: ["block.chart.assetSources"] },
  { path: /^pages\[\]\.blocks\[\]\.props\.config\{json\}\.series\[\]\.sourceBlockId$/, sites: ["block.chart.series"] },
  { path: /^pages\[\]\.blocks\[\](\.content)?(\.rows\[\]\.cells\[\])?\[\]\.props\.fileId$/, sites: ["block.inlineImage"] },
];

/** 今は取り出していない置き場所（extract-note-relations.ts の冒頭コメントと対応。あとの段で足す） */
const EXCLUDED: { path: RegExp; reason: string; /** 束に例が無い（当たらなくてよい） */ optional?: true }[] = [
  { path: /^chats\[\]\.messages\[\]\.(attachments\[\]\.id|readRefs\[\]|walkedEdges\[\]\.(from|to))$/, reason: "チャット（chats[] の添付・読んだもの・たどった線）" },
  { path: /^wikiMeta\.procedureContext\./, reason: "wikiMeta.procedureContext" },
  { path: /^wikiMeta\.passageContexts\[\]\./, reason: "wikiMeta.passageContexts" },
  { path: /^wikiMeta\.sourceCheck\./, reason: "wikiMeta.sourceCheck" },
  { path: /^wikiMeta\.backing\[\]\./, reason: "wikiMeta.backing" },
  { path: /^wikiMeta\.(decisionFrame|ruleFrame|observationFrame)\./, reason: "wikiMeta.decisionFrame（と ruleFrame・observationFrame）" },
  { path: /^wikiMeta\.asterism\./, reason: "wikiMeta.asterism", optional: true },
  { path: /^wikiMeta\.skillsUsed\[\]$/, reason: "wikiMeta.skillsUsed（書くだけで読み手が無い）" },
];

/** 関係の to・from・attrs に出ている文字列を全部集める */
function relationStrings(rels: Relation[]): Set<string> {
  const set = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") set.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const r of rels) walk([r.from, r.to, r.attrs]);
  return set;
}

type LeakReport = {
  hits: number;
  covered: number;
  excluded: Map<string, number>;
  unclassified: string[];
  missing: string[];
  pathTypes: Set<string>;
  /** 取り出している欄（EXTRACTED の項目）ごとに、関係に出ていた件数 */
  extractedHits: Map<string, number>;
};

/** 1 文書分の検査。relsOf を差し替えると（関係を削ると）検出力の確認ができる */
function checkLeaks(universe: Set<string>, docs: ReturnType<typeof docsOf>, relsOf: (id: string, doc: GraphiumDocument) => Relation[]): LeakReport {
  const report: LeakReport = { hits: 0, covered: 0, excluded: new Map(), unclassified: [], missing: [], pathTypes: new Set(), extractedHits: new Map() };
  for (const c of docs) {
    const rels = relsOf(c.id, c.doc);
    const out: Hit[] = [];
    collectStrings(c.doc, "", out);
    for (const { path, value } of out) {
      if (!isCorpusId(value, universe)) continue;
      report.hits++;
      report.pathTypes.add(path);
      const excluded = EXCLUDED.find((e) => e.path.test(path));
      if (excluded) {
        report.excluded.set(excluded.reason, (report.excluded.get(excluded.reason) ?? 0) + 1);
        continue;
      }
      const extracted = EXTRACTED.find((e) => e.path.test(path));
      if (!extracted) {
        report.unclassified.push(`${c.id}: ${path} = ${value}`);
        continue;
      }
      const key = parseExternalSource(value)?.key;
      const strings = relationStrings(rels.filter((r) => extracted.sites.includes(r.site)));
      if (strings.has(value) || (key !== undefined && strings.has(key))) {
        report.covered++;
        const label = extracted.sites.join("・");
        report.extractedHits.set(label, (report.extractedHits.get(label) ?? 0) + 1);
      }
      else report.missing.push(`${c.id}: ${path} = ${value}（${extracted.sites.join("・")} に出ていない）`);
    }
  }
  return report;
}

describe("拾い漏れの検査（raw の全文書）", () => {
  const universe = corpusIdUniverse();
  const docs = docsOf(corpus, "raw");
  const report = checkLeaks(universe, docs, extractNoteRelations);

  it("束の中の ID の値は、関係に出ているか、理由つきの除外リストに当たる", () => {
    expect(report.unclassified).toEqual([]);
    expect(report.missing).toEqual([]);
    expect(report.hits).toBe(report.covered + [...report.excluded.values()].reduce((a, b) => a + b, 0));
  });

  it("検査が空振りしていない（件数が十分あり、除外リストの項目はすべて 1 件以上当たる）", () => {
    expect(report.hits).toBeGreaterThan(150);
    expect(report.covered).toBeGreaterThan(100);
    const used = new Set(report.excluded.keys());
    const unused = EXCLUDED.filter((e) => !e.optional).map((e) => e.reason).filter((r) => !used.has(r));
    // 同じ理由の項目が複数あるので、理由ごとに 1 件以上
    expect(unused).toEqual([]);
  });

  it("ブロックの中身の欄が、束の例に 1 件以上当たっている（欄ごと）", () => {
    const blockSites = EXTRACTED.flatMap((e) => e.sites).filter((s) => s.startsWith("block."));
    expect(blockSites.length).toBe(11);
    const unhit = blockSites.filter((s) => !report.extractedHits.has(s));
    // 当たらない 2 欄（この検査は「束の中の ID」だけ数える）:
    //   block.inlineLink … 束のリンクは外部 URL で、束の ID ではない（単体テストと再現 6 で確かめている）
    //   block.chart.series … 束に asset: の系列が無い（単体テストで確かめている）
    expect(unhit).toEqual(["block.inlineLink", "block.chart.series"]);
  });

  it("取り出している欄の関係を消すと、検査が落ちる（検出力の確認）", () => {
    const cut = checkLeaks(universe, docs, (id, doc) => extractNoteRelations(id, doc).filter((r) => r.site !== "doc.noteLinks"));
    expect(cut.missing.length).toBeGreaterThan(0);
    const cutKnowledge = checkLeaks(universe, docs, (id, doc) => extractNoteRelations(id, doc).filter((r) => r.site !== "page.knowledgeLinks"));
    expect(cutKnowledge.missing.length).toBeGreaterThan(0);
    // ブロックの中身の site を 1 つ消しても落ちる
    const cutUrl = checkLeaks(universe, docs, (id, doc) => extractNoteRelations(id, doc).filter((r) => r.site !== "block.props.url"));
    expect(cutUrl.missing.length).toBeGreaterThan(0);
    const cutSnapshot = checkLeaks(universe, docs, (id, doc) => extractNoteRelations(id, doc).filter((r) => r.site !== "block.mcpApp.snapshotFileId"));
    expect(cutSnapshot.missing.length).toBeGreaterThan(0);
  });

  it("除外リストに当たる ID の件数（報告用）", () => {
    const rows = [...report.excluded.entries()].map(([reason, n]) => `${n}\t${reason}`);
    expect(rows.length).toBeGreaterThan(0);
    // 件数は実行ごとに出す（仕様の変化で数が動いたら、除外の理由を読み直す）
    const hitRows = [...report.extractedHits.entries()].filter(([k]) => k.startsWith("block.")).map(([k, n]) => `${n}\t${k}`);
    console.info(`拾い漏れの検査（ブロックの中身の欄ごと）\n${hitRows.join("\n")}`);
    console.info(`拾い漏れの検査: 取り出している ${report.covered} 件／除外 ${report.hits - report.covered} 件\n${rows.join("\n")}`);
  });
});

// ──────────────────────────────────────────────
// 全文書の決まりごと
// ──────────────────────────────────────────────

describe("束の全文書で: 例外・決定性・入力の不変・ordinal", () => {
  for (const route of ROUTES) {
    it(`例外を投げず、同じ結果で、入力を書き換えず、ordinal が連番、site 順（ブロックの中身の site も）（${route}）`, () => {
      const blockSitesSeen = new Set<string>();
      for (const c of docsOf(corpus, route)) {
        const before = clone(c.doc);
        let first: Relation[] = [];
        expect(() => {
          first = extractNoteRelations(c.id, c.doc);
        }, c.id).not.toThrow();
        expect(extractNoteRelations(c.id, c.doc), c.id).toEqual(first);
        expect(c.doc, c.id).toEqual(before);
        const next = new Map<string, number>();
        let lastSite = -1;
        let lastPage = -1;
        for (const r of first) {
          // 出力の順: site 順 → ページ順（ブロックの中身の site は既存の site のうしろ）
          const siteIdx = RELATION_SITE_VALUES.indexOf(r.site);
          expect(siteIdx, `${c.id} ${r.site} は RELATION_SITE_VALUES にある`).toBeGreaterThanOrEqual(0);
          expect(siteIdx, `${c.id} site 順`).toBeGreaterThanOrEqual(lastSite);
          if (siteIdx !== lastSite) lastPage = -1;
          expect(r.pageIndex ?? -1, `${c.id} ページ順`).toBeGreaterThanOrEqual(lastPage);
          lastSite = siteIdx;
          lastPage = r.pageIndex ?? -1;
          if (r.site.startsWith("block.")) {
            blockSitesSeen.add(r.site);
            expect(r.attrs?.blockPath, `${c.id} ${r.site}`).toBeInstanceOf(Array);
            expect(r.pageIndex, `${c.id} ${r.site}`).toBeTypeOf("number");
          }
          const key = `${r.site}|${r.pageIndex ?? ""}`;
          const want = next.get(key) ?? 0;
          expect(r.ordinal, `${c.id} ${key}`).toBe(want);
          next.set(key, want + 1);
          if (r.site.startsWith("page.")) expect(r.pageIndex, `${c.id} ${r.site}`).toBeTypeOf("number");
        }
      }
      // 束に例があるブロックの site（block.chart.series は束に asset: の系列が無い。block.python.output.image は束に Python の結果が無い。
      // 後者は extract-note-relations.test.ts と sites.test.ts の合成文書で見る）
      expect([...blockSitesSeen].sort()).toEqual(
        RELATION_SITE_VALUES.filter((x) => x.startsWith("block.") && x !== "block.chart.series" && x !== "block.python.output.image").sort(),
      );
    });
  }

  it("2 ページ以上ある文書で、2 ページ目の関係が pageIndex: 1 で出る", () => {
    const multi = docsOf(corpus, "raw").find((c) => c.id === "multi-page")!;
    const rels = extractNoteRelations(multi.id, multi.doc);
    expect(rels.some((r) => r.pageIndex === 1)).toBe(true);
  });
});
