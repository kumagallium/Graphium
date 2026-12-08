// 来歴（lineage.ts）の線を、関係（Relation）から組み立てる（純関数）
//
// 前の読み方（lineage.ts の legacy…）は、ノートの本体を自前で読んで線を集めていた。
// ここは extractNoteRelations（{ blockContents: false, sites: 読み手ごとの site }）の結果から、同じ線を作る:
//   - upstreamFromRelations              … upstreamOf の本体がある経路
//   - noteLinksFromRelations             … noteLinksOf の本体がある経路
//   - externalSourceIdsFromRelations     … 元資料の ID（upstreamOf・notesDerivedFromSource）
//   - knowledgeUpstreamFromRelations     … upstreamKnowledgeOf
//   - hasWellFormed…                     … 「抽出から組んだ結果が前の読み方と必ず同じになる」と言える形か
//
// このファイルは lineage.ts を import しない（型だけ import type）。
// 形が整っていない文書は、lineage.ts が前の読み方へ回す。

import type { LinkType } from "../../lib/block-link-types";
import type { GraphiumDocument } from "../../lib/document-types";
import type { Relation, RelationSite } from "../../lib/prov-types";
import type { LineageEdge } from "./lineage";
import type { ProvGraphReader } from "./reader";

const idOf = (r: { to: object }): string => (r.to as unknown as { id: string }).id;

// ──────────────────────────────────────────────
// 抽出に渡す site（組み立ての関数が実際に読む site と一致させる）
// extractNoteRelations の opts.sites に渡すと、指定していない site の欄は読みも歩きもしない。
// ここに無い欄（活動・版・表の行・page.links・wikiMeta のほかの欄）は、来歴では読まない。
// ──────────────────────────────────────────────

/** 元資料（externalSourceIdsFromRelations が読む 3 つ） */
export const SOURCE_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>([
  "doc.sourcePdfFileId",
  "doc.sourceDocumentFileId",
  "doc.sourceUrl",
]);

/** upstreamFromRelations が読む site（provLinks・派生元・元資料の 3 つ） */
export const UPSTREAM_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>([
  "page.provLinks",
  "doc.derivedFromNoteId",
  ...SOURCE_SITES,
]);

/** noteLinksFromRelations が読む site */
export const NOTE_LINKS_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>(["doc.noteLinks"]);

/** knowledgeUpstreamFromRelations が読む site */
export const KNOWLEDGE_UPSTREAM_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>([
  "wikiMeta.derivedFromClaims",
  "wikiMeta.derivedFromNotes",
]);

// ──────────────────────────────────────────────
// 組み立て
// ──────────────────────────────────────────────

/** 元資料の ID（pdf → document → url の順。AI 生成ノートでは呼ばない側で除く） */
export function externalSourceIdsFromRelations(rels: Relation[]): string[] {
  const ids: string[] = [];
  for (const site of ["doc.sourcePdfFileId", "doc.sourceDocumentFileId", "doc.sourceUrl"]) {
    for (const rel of rels) {
      if (rel.site !== site) continue;
      const to = rel.to;
      ids.push(to.kind === "external" ? `url:${to.url}` : to.kind === "asset" ? `${to.assetKind}:${to.id}` : "");
    }
  }
  return ids;
}

/**
 * upstreamOf（本体が読めるとき）。
 * 読み手の癖: provLinks は全ページ・targetNoteId があり自分宛でないものだけ・（相手, 元ブロック, 相手ブロック）で畳む／
 * 派生元は自分宛なら出さない・畳む相手の鍵は provLinks と同じ入れ物（`<相手>:doc`）／
 * 元資料は AI 生成のページ（source === "ai"）では出さない・pdf → document → url の順で「接頭辞:ID」の形にし、
 * 題は reader から引く（テキストの元（sourceTextFileId）は出さない）。
 */
export function upstreamFromRelations(noteId: string, doc: GraphiumDocument, rels: Relation[], r: ProvGraphReader): LineageEdge[] {
  const edges: LineageEdge[] = [];
  const seen = new Set<string>();
  for (const rel of rels) {
    if (rel.site !== "page.provLinks") continue;
    const target = rel.attrs?.targetNoteId as string | undefined;
    if (!target || target === noteId) continue;
    const sourceBlockId = rel.from.kind === "block" ? rel.from.id : "";
    const targetBlockId = rel.attrs?.targetBlockId as string;
    const key = `${target}:${sourceBlockId}:${targetBlockId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({
      noteId: target,
      title: (rel.attrs?.targetNoteTitle as string) ?? "",
      type: rel.attrs?.linkType as LineageEdge["type"],
      layer: "prov",
      sourceBlockId,
      targetBlockId,
      stepTitle: rel.attrs?.targetStepTitle as string | undefined,
      entityLabel: rel.attrs?.targetEntityLabel as string | undefined,
      createdBy: rel.attrs?.createdBy as string | undefined,
    });
  }
  for (const rel of rels) {
    if (rel.site !== "doc.derivedFromNoteId") continue;
    const id = idOf(rel);
    if (id === noteId) continue;
    const key = `${id}:doc`;
    if (seen.has(key)) continue;
    const blockId = (rel.attrs?.blockId as string) ?? "";
    edges.push({ noteId: id, title: "", type: "derived_from", layer: "prov", sourceBlockId: blockId, targetBlockId: blockId });
  }
  if (doc.source !== "ai") {
    for (const id of externalSourceIdsFromRelations(rels)) {
      edges.push({ noteId: id, title: r.sourceTitle(id), type: "used", layer: "prov", sourceBlockId: "", targetBlockId: "" });
    }
  }
  return edges;
}

/** noteLinksOf（本体が読めるとき）。doc.noteLinks を出てきた順に */
export function noteLinksFromRelations(rels: Relation[]): { targetNoteId: string; sourceBlockId: string; type: LinkType }[] {
  const out: { targetNoteId: string; sourceBlockId: string; type: LinkType }[] = [];
  for (const rel of rels) {
    if (rel.site !== "doc.noteLinks") continue;
    out.push({
      targetNoteId: idOf(rel),
      sourceBlockId: rel.from.kind === "block" ? rel.from.id : "",
      type: rel.attrs?.linkType as LinkType,
    });
  }
  return out;
}

/**
 * upstreamKnowledgeOf（wikiMeta を持つとき）。meta.kind は抽出の関係に出ないので、呼び出し側が doc から渡す。
 * 読み手の癖: topic・atom だけ derivedFromClaims を読む／derivedFromNotes はどの種類でも読む（claims → notes の順）／
 * 空・自分宛・重複は出さない／題は reader から引く。
 */
export function knowledgeUpstreamFromRelations(
  noteId: string,
  kind: unknown,
  rels: Relation[],
  r: ProvGraphReader,
): LineageEdge[] {
  const titles = new Map(r.entries().map((e) => [e.noteId, e.title]));
  const edges: LineageEdge[] = [];
  const seen = new Set<string>();
  const push = (targetId: string) => {
    if (!targetId || targetId === noteId || seen.has(targetId)) return;
    seen.add(targetId);
    edges.push({
      noteId: targetId,
      title: r.sourceTitle(targetId, titles),
      type: "derived_from",
      layer: "knowledge",
      sourceBlockId: "",
      targetBlockId: "",
    });
  };
  if (kind === "topic" || kind === "atom") {
    for (const rel of rels) if (rel.site === "wikiMeta.derivedFromClaims") push(idOf(rel));
  }
  // 接頭辞つきの出どころは元の文字列（rawId）で出す
  for (const rel of rels) if (rel.site === "wikiMeta.derivedFromNotes") push((rel.attrs?.rawId as string | undefined) ?? idOf(rel));
  return edges;
}

// ──────────────────────────────────────────────
// 形の判定
// ──────────────────────────────────────────────

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const absent = (v: unknown) => v === undefined || v === null;
/** 無い（undefined・null）か、文字列（空文字も可） */
const strOrAbsent = (v: unknown) => absent(v) || typeof v === "string";
const isStr = (v: unknown) => typeof v === "string";
/** 空でない文字列（抽出が拾う値と、前の読み方が拾う値が一致する形） */
const nonEmptyStr = (v: unknown) => typeof v === "string" && v.length > 0;
/** 穴のない配列（疎配列は、前の for…of が穴を undefined として読むため整っていない扱い） */
const dense = (v: unknown): v is unknown[] => {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) if (!(i in v)) return false;
  return true;
};
/** 無いか、穴のない配列で、要素がすべて ok */
const listOf = (v: unknown, ok: (el: unknown) => boolean) => absent(v) || (dense(v) && v.every(ok));

/** 元資料の 3 欄（truthy なら何でも通す前の読み方と、文字列だけ拾う抽出が一致する形） */
const sourceFieldsOk = (d: Rec) => strOrAbsent(d.sourcePdfFileId) && strOrAbsent(d.sourceDocumentFileId) && strOrAbsent(d.sourceUrl);

/**
 * 元資料の欄（sourcePdfFileId・sourceDocumentFileId・sourceUrl）が整っているか（notesDerivedFromSource 用）。投げない。
 * 前の読み方は truthy なら何でも `pdf:${値}` にする。抽出は文字列だけ読むので、文字列でない値は整っていない扱い
 */
export function hasWellFormedSourceFields(doc: unknown): boolean {
  try {
    return isObj(doc) && sourceFieldsOk(doc);
  } catch {
    return false;
  }
}

/**
 * upstreamOf（本体がある経路）が読む欄の形が整っているか。true の文書だけ、関係の抽出から上流を組む。
 * false なら、前の読み方（legacyUpstreamBody）のまま。この関数は投げない。
 *
 * 保守的に判定する。前の読み方と出力（例外の出方を含む）が変わりうる形を 1 つでも含めば false:
 * - 文書がオブジェクトでない／pages が無い以外で穴のない配列でない／ページがオブジェクトでない
 * - provLinks が、無い以外で穴のない配列でない／要素がオブジェクトでない（前の読み方は null で例外）
 * - 線の targetNoteId が、無い以外で文字列でない（前の読み方は truthy なら何でも通す）。targetNoteId が空でない線は、
 *   さらに sourceBlockId が文字列でない（前の読み方は undefined のまま、抽出は "" にする）／targetBlockId・targetNoteTitle・
 *   targetStepTitle・targetEntityLabel・createdBy・type が、無い以外で文字列でない
 * - derivedFromNoteId・derivedFromBlockId が、無い以外で文字列でない
 * - sourcePdfFileId・sourceDocumentFileId・sourceUrl が、無い以外で文字列でない
 *
 * ブロックは見ない（抽出も blockContents: false で呼び、ブロックを歩かない）
 */
export function hasWellFormedUpstreamFields(doc: unknown): boolean {
  try {
    if (!isObj(doc)) return false;
    const d = doc;
    if (!absent(d.pages)) {
      if (!dense(d.pages)) return false;
      const linkOk = (l: unknown) => {
        if (!isObj(l)) return false;
        if (!strOrAbsent(l.targetNoteId)) return false;
        if (!nonEmptyStr(l.targetNoteId)) return true; // 線にならない（前の読み方も飛ばす）
        return (
          isStr(l.sourceBlockId) &&
          strOrAbsent(l.targetBlockId) &&
          strOrAbsent(l.targetNoteTitle) &&
          strOrAbsent(l.targetStepTitle) &&
          strOrAbsent(l.targetEntityLabel) &&
          strOrAbsent(l.createdBy) &&
          strOrAbsent(l.type)
        );
      };
      for (const page of d.pages) {
        if (!isObj(page)) return false;
        if (!listOf(page.provLinks, linkOk)) return false;
      }
    }
    if (!strOrAbsent(d.derivedFromNoteId) || !strOrAbsent(d.derivedFromBlockId)) return false;
    return sourceFieldsOk(d);
  } catch {
    // 判定は投げない。読めない形は前の読み方へ回す
    return false;
  }
}

/**
 * noteLinksOf（本体がある経路）が読む doc.noteLinks の形が整っているか。投げない。
 * noteLinks が、無い以外で穴のない配列でない／要素がオブジェクトでない／targetNoteId が空でない文字列でない
 * （前の読み方は undefined のまま線にする）／sourceBlockId・type が、無い以外で文字列でない
 */
export function hasWellFormedNoteLinksField(doc: unknown): boolean {
  try {
    if (!isObj(doc)) return false;
    const ok = (l: unknown) => isObj(l) && nonEmptyStr(l.targetNoteId) && strOrAbsent(l.sourceBlockId) && strOrAbsent(l.type);
    return listOf(doc.noteLinks, ok);
  } catch {
    return false;
  }
}

/**
 * upstreamKnowledgeOf が読む doc.wikiMeta の形が整っているか。投げない。
 * wikiMeta が、無い以外でオブジェクトでない（前の読み方は文字列・配列でも truthy として読む）／
 * derivedFromClaims・derivedFromNotes が、無い以外で穴のない配列でない／要素が文字列でない
 * （前の読み方は truthy なら何でも出す）。kind は呼び出し側が doc から直接読む
 */
export function hasWellFormedKnowledgeUpstreamFields(doc: unknown): boolean {
  try {
    if (!isObj(doc)) return false;
    const meta = doc.wikiMeta;
    if (absent(meta)) return true;
    if (!isObj(meta)) return false;
    return listOf(meta.derivedFromClaims, isStr) && listOf(meta.derivedFromNotes, isStr);
  } catch {
    return false;
  }
}
