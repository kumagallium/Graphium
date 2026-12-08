// まとめての書き出しに、ナレッジのページ（AI がまとめたページ。保存上は wiki ドキュメント）を添える。
// 保存先に触れない純粋な関数だけを置く（読み込みは download.ts が渡す。bulk-export.ts の buildProvZipFiles が呼ぶ）。
//
// ZIP の形（ナレッジつきのとき）:
//   knowledge/<題>.md … Markdown を選んだとき。ノートと同じ変換。題が重複したら id で見分ける
//   index.jsonld      … ページごとに 1 つの Entity。@id は graphium:note/<id>
//
// @id をノートと同じ graphium:note/<id> にするのは、ノートの .jsonld・index.jsonld の
// knowledgeLinks（dcterms:references）がすでにこの @id でナレッジを指しているため（題は一意でない）。
// 属性名は 1 ノートの書き出し（export-jsonld.ts の WikiEntityInfo）に揃える。
// procedureContext・rationale・asterism・編集履歴の Bundle は今回は出さない。

import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { parseExternalSource } from "../network-graph/external-source";
import { assetIriOf, noteIriOf } from "./note-export";
import { resolveSourceEntity, toW3CLabel } from "./export-jsonld";

/** 書き出すナレッジの読み込み口（buildProvZipFiles は保存先に触れない） */
export type KnowledgeSource = {
  /** 書き出すページの id */
  ids: string[];
  /** 保存済みのページを読む */
  load: (id: string) => Promise<GraphiumDocument>;
};

/** 読めたナレッジ 1 ページ */
export type KnowledgePage = {
  id: string;
  title: string;
  doc: GraphiumDocument;
  /** Markdown を書き出せたときの ZIP のパス */
  markdownFile?: string;
};

/** IRI にできない id か（bulk-export の isIriSafeId と同じ判定。循環 import を避けて持つ） */
function iriSafe(id: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(id);
}

/** ページの派生元 id（4 つの来歴の欄を合わせ、重複を除く） */
export function knowledgeSourceIds(doc: GraphiumDocument): string[] {
  const m = doc.wikiMeta;
  if (!m) return [];
  return [
    ...new Set([
      ...(m.derivedFromNotes ?? []),
      ...(m.citedKnowledgeIds ?? []),
      ...(m.derivedFromClaims ?? []),
      ...(m.derivedFromChats ?? []),
    ]),
  ].filter((id) => typeof id === "string" && id.length > 0);
}

/**
 * 派生元の @id（解決先が同じものは 1 つにまとめる。IRI にできない id は載せない）。
 *
 * 素材の索引にある素材は、素材の行と同じ @id（assetIriOf。種類は索引のもの）にする。
 * 派生元 id の prefix は取り込み経路の名前で、索引の種類と一致しないことがある
 * （`document:<fileId>` の素材の種類が pdf など）。prefix のまま組むと、index.jsonld の素材の行にも
 * ノートの .jsonld の素材の Entity にもつながらない。
 */
export function knowledgeDerivedFromIris(
  doc: GraphiumDocument,
  mediaByKey: Map<string, MediaIndexEntry> = new Map(),
): string[] {
  const out = new Set<string>();
  for (const id of knowledgeSourceIds(doc)) {
    if (!iriSafe(id)) continue;
    const ext = parseExternalSource(id);
    const entry = ext ? mediaByKey.get(ext.key) : undefined;
    out.add(entry && iriSafe(entry.fileId) ? assetIriOf(entry.type, entry.fileId, entry.url) : resolveSourceEntity(id).usedEntity);
  }
  return [...out];
}

/**
 * ページの派生元のうち、素材の索引にある素材の fileId。
 * `mediaByKey` は fileId で引ける索引（Web のブックマークは URL でも引ける）。pdf:<fileId> などの prefix を外した key で引く
 */
export function knowledgeMaterialIds(doc: GraphiumDocument, mediaByKey: Map<string, MediaIndexEntry>): string[] {
  const out = new Set<string>();
  for (const id of knowledgeSourceIds(doc)) {
    const ext = parseExternalSource(id);
    const entry = ext ? mediaByKey.get(ext.key) : undefined;
    if (entry) out.add(entry.fileId);
  }
  return [...out];
}

/** index.jsonld に足すナレッジのページの行 */
export function buildKnowledgeNode(
  page: KnowledgePage,
  mediaByKey: Map<string, MediaIndexEntry> = new Map(),
): Record<string, unknown> {
  const m = page.doc.wikiMeta;
  const node: Record<string, unknown> = {
    "@id": noteIriOf(page.id),
    "@type": "Entity",
    label: toW3CLabel(page.title),
    "graphium:noteId": page.id,
  };
  if (m?.kind) node["graphium:wikiKind"] = m.kind;
  if (m?.status) node["graphium:wikiStatus"] = m.status;
  if (m?.generatedAt) node["graphium:generatedAt"] = m.generatedAt;
  if (m?.generatedBy?.model) node["graphium:generatedBy"] = m.generatedBy.model;
  if (m?.level) node["graphium:claimLevel"] = m.level;
  if (m?.claimRole && m.claimRole.length > 0) node["graphium:claimRole"] = m.claimRole;
  if (m?.atomType) node["graphium:atomType"] = m.atomType;
  if (m?.synthesisMode) node["graphium:synthesisMode"] = m.synthesisMode;
  if (m?.hypothesisStatus) node["graphium:hypothesisStatus"] = m.hypothesisStatus;
  if (typeof m?.confidence === "number") node["graphium:confidence"] = m.confidence;
  if (m?.topicType) node["graphium:topicType"] = m.topicType;
  if (m?.theme) node["graphium:theme"] = m.theme;
  if (page.markdownFile) node["graphium:markdownFile"] = page.markdownFile;
  if (page.doc.createdAt) node["dcterms:created"] = page.doc.createdAt;
  if (page.doc.modifiedAt) node["dcterms:modified"] = page.doc.modifiedAt;
  const derived = knowledgeDerivedFromIris(page.doc, mediaByKey);
  if (derived.length > 0) node["prov:wasDerivedFrom"] = derived.map((id) => ({ "@id": id }));
  return node;
}

