// 今の読み手の出力を、関係（Relation）だけから作り直す関数（テスト用の補助）
//
// 「読み手の癖」と書いた所が、今の読み手が独自に持っている決まり（抽出の側では畳まない・
// 絞らないので、読み手の側で再現する）。次の段で読み手を関係の上に乗せ替えるとき、
// この癖の一覧がそのまま移す先の仕様になる。

import type { GraphiumDocument } from "../../lib/document-types";
import { noteLinkKind } from "../../lib/note-link-kind";
import type { Relation } from "../../lib/prov-types";
import {
  collectChartAssetFileIdsFromBlocks,
  collectDataTableAssetFileIdsFromBlocks,
  collectInlineImageFileIdsFromBlocks,
  collectMcpAppSnapshotFileIdsFromBlocks,
  collectMeetingTranscriptFileIdsFromBlocks,
  type MediaIndexEntry,
} from "../asset-browser/media-index";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import { parseExternalSource, type ExternalSourceKind } from "../network-graph/external-source";
import type { LineageEdge } from "../prov-graph/lineage";
import type { ProvGraphReader } from "../prov-graph/reader";
import type { WikiEntityInfo } from "../prov-export/export-jsonld";
import type { NoteProvExtras } from "../prov-export/note-export";

const idOf = (r: { to: object }): string => (r.to as unknown as { id: string }).id;

/** 読み手が先頭ページだけを読むための絞り込み（pageIndex を持たない欄は通す） */
const onFirstPage = (r: Relation) => r.pageIndex === undefined || r.pageIndex === 0;

/** 関係の「元の文字列」。接頭辞つきは rawId、そうでなければノートの ID */
const rawTarget = (r: Relation): string => (r.attrs?.rawId as string | undefined) ?? (r.to.kind === "note" ? r.to.id : "");

// ── 1. 一覧の索引の outgoingLinks ──

/**
 * buildIndexEntry の outgoingLinks。
 * 読み手の癖: 先頭ページだけ読む／provLinks は targetNoteId のあるものだけ／tableMeta を持つページは
 * tableMeta だけ、無ければ古い indexTables／出す順は provLinks → knowledgeLinks → 表の行 → 派生元 → noteLinks
 * ／重複・自分宛・相手の存在は見ない。
 */
export function outgoingLinksFromRelations(rels: Relation[], page0HasTableMeta: boolean): NoteIndexEntry["outgoingLinks"] {
  const out: NoteIndexEntry["outgoingLinks"] = [];
  const on = (site: string) => rels.filter((r) => r.site === site && onFirstPage(r));
  for (const r of on("page.provLinks")) {
    const targetNoteId = r.attrs?.targetNoteId;
    if (typeof targetNoteId !== "string" || !targetNoteId) continue;
    out.push({ targetNoteId, targetBlockId: (r.attrs?.targetBlockId as string) || undefined, layer: "prov" });
  }
  for (const r of on("page.knowledgeLinks")) {
    out.push({ targetNoteId: rawTarget(r), targetBlockId: (r.attrs?.targetBlockId as string) || undefined, layer: "knowledge" });
  }
  for (const r of on(page0HasTableMeta ? "page.tableMeta.noteLinks" : "page.indexTables")) {
    out.push({ targetNoteId: idOf(r), layer: "knowledge" });
  }
  for (const r of on("doc.derivedFromNoteId")) out.push({ targetNoteId: idOf(r), layer: "prov" });
  for (const r of on("doc.noteLinks")) {
    out.push({
      targetNoteId: idOf(r),
      targetBlockId: r.from.kind === "block" ? r.from.id : undefined,
      layer: "prov",
      via: "noteLink",
    });
  }
  return out;
}

// ── 2. 素材の索引（ブロックの中身に由来しない分）──

/**
 * collectSourceAssetFileIdsFromDoc のうち、ブロックの中身に由来しない分。
 * 読み手の癖: derivedFromNotes のうち数えるのは pdf・document・url と、会話の素材 id の形をしたもの
 * （data・image・chat・memo・shared は数えない）／URL は "url:<URL>" の形で持つ。
 */
export function sourceAssetIdsFromRelations(rels: Relation[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rels) {
    const to = r.to;
    switch (r.site) {
      case "doc.sourcePdfFileId":
      case "doc.sourceDocumentFileId":
      case "doc.sourceTextFileId":
      case "documentProvenance.revisions.paperInputs":
      case "documentProvenance.revisions.voiceInputs":
      case "page.tableMeta.source":
      case "page.tableMeta.source.derivation":
        if (to.kind === "asset") ids.add(to.id);
        break;
      case "doc.sourceUrl":
        if (to.kind === "external") ids.add(`url:${to.url}`);
        break;
      case "doc.citedAssetFileIds":
        if (to.kind === "asset") ids.add(to.id);
        else if (to.kind === "external") ids.add(String(r.attrs?.rawId));
        break;
      case "wikiMeta.derivedFromNotes":
        if (to.kind === "external") ids.add(`url:${to.url}`);
        else if (to.kind === "asset" && (to.assetKind === "pdf" || to.assetKind === "document")) ids.add(to.id);
        else if (to.kind === "asset" && to.assetKind === "conversation" && to.id.startsWith("conv-claude-code-")) ids.add(to.id);
        break;
    }
  }
  return ids;
}

/** ブロックの中身に由来する素材の fileId（collectSourceAssetFileIdsFromDoc が足す分。全ページ） */
export function blockDerivedAssetIds(doc: GraphiumDocument): Set<string> {
  const ids = new Set<string>();
  for (const page of doc.pages ?? []) {
    const blocks = page?.blocks ?? [];
    for (const set of [
      collectChartAssetFileIdsFromBlocks(blocks),
      collectInlineImageFileIdsFromBlocks(blocks),
      collectDataTableAssetFileIdsFromBlocks(blocks),
      collectMeetingTranscriptFileIdsFromBlocks(blocks),
      collectMcpAppSnapshotFileIdsFromBlocks(blocks),
    ]) {
      for (const id of set) ids.add(id);
    }
  }
  return ids;
}

// ── 3. 来歴（lineage.ts）の上流 ──

/**
 * upstreamOf（本体が読めるとき）。
 * 読み手の癖: provLinks は全ページ・targetNoteId があり自分宛でないものだけ・（相手, 元ブロック, 相手ブロック）で畳む／
 * 派生元は自分宛なら出さない／元資料は AI 生成のページ（source === "ai"）では出さない・pdf → document → url の順で
 * 「接頭辞:ID」の形にし、題は reader から引く（テキストの元（sourceTextFileId）は出さない）。
 */
export function upstreamFromRelations(noteId: string, doc: GraphiumDocument, rels: Relation[], r: ProvGraphReader): LineageEdge[] {
  const edges: LineageEdge[] = [];
  const seen = new Set<string>();
  for (const rel of rels.filter((x) => x.site === "page.provLinks")) {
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
  for (const rel of rels.filter((x) => x.site === "doc.derivedFromNoteId")) {
    const id = idOf(rel);
    if (id === noteId) continue;
    const blockId = (rel.attrs?.blockId as string) ?? "";
    edges.push({ noteId: id, title: "", type: "derived_from", layer: "prov", sourceBlockId: blockId, targetBlockId: blockId });
  }
  if (doc.source !== "ai") {
    for (const site of ["doc.sourcePdfFileId", "doc.sourceDocumentFileId", "doc.sourceUrl"]) {
      for (const rel of rels.filter((x) => x.site === site)) {
        const to = rel.to;
        const id = to.kind === "external" ? `url:${to.url}` : to.kind === "asset" ? `${to.assetKind}:${to.id}` : "";
        edges.push({ noteId: id, title: r.sourceTitle(id), type: "used", layer: "prov", sourceBlockId: "", targetBlockId: "" });
      }
    }
  }
  return edges;
}

// ── 4. 一括の書き出し（index.jsonld の線）──

export type BulkEdges = { derivedFrom: string[]; references: string[]; influencedBy: string[] };

/**
 * collectNoteEdges（bulk-export.ts）。
 * 読み手の癖: 派生元は自分宛なら出さない／noteLinks と knowledgeLinks（全ページ）は、自分宛・派生の子（相手の派生元が自分）を
 * 除いて Set で畳む／派生元でもある相手は references から外す／informed_by で targetEntityId まで分かる他ノート宛だけ
 * influencedBy／「:」を含む ID と IRI にできない ID は全部外す。
 */
export function bulkEdgesFromRelations(
  noteId: string,
  rels: Relation[],
  parentOf: (id: string) => string | undefined,
  isIriSafeId: (id: string) => boolean,
): BulkEdges {
  const derivedFrom = new Set<string>();
  const references = new Set<string>();
  const influencedBy = new Set<string>();
  for (const r of rels.filter((x) => x.site === "doc.derivedFromNoteId")) if (idOf(r) !== noteId) derivedFrom.add(idOf(r));
  for (const r of rels.filter((x) => x.site === "doc.noteLinks")) {
    const target = idOf(r);
    if (target === noteId) continue;
    if (noteLinkKind(noteId, parentOf(target)) === "derivation") continue;
    references.add(target);
  }
  for (const r of rels.filter((x) => x.site === "page.knowledgeLinks")) {
    const target = rawTarget(r);
    if (!target || target === noteId) continue;
    if (noteLinkKind(noteId, parentOf(target)) === "derivation") continue;
    references.add(target);
  }
  for (const r of rels.filter((x) => x.site === "page.provLinks")) {
    const target = r.attrs?.targetNoteId as string | undefined;
    if (r.attrs?.linkType === "informed_by" && target && r.attrs?.targetEntityId && target !== noteId) influencedBy.add(target);
  }
  for (const id of derivedFrom) references.delete(id);
  for (const set of [derivedFrom, references, influencedBy]) {
    for (const id of [...set]) if (id.includes(":") || !isIriSafeId(id)) set.delete(id);
  }
  return { derivedFrom: [...derivedFrom], references: [...references], influencedBy: [...influencedBy] };
}

// ── 5. ノートの PROV 書き出しの付属情報（collectNoteProvExtras の線の部分）──

const ASSET_SOURCE_KINDS: ReadonlySet<ExternalSourceKind> = new Set<ExternalSourceKind>(["pdf", "document", "data", "image", "conversation"]);
const nfc = (s: string) => s.normalize("NFC").trim();

function collectMentionLabels(content: unknown, out: Set<string>): void {
  if (!Array.isArray(content)) return;
  let run = "";
  const flush = () => {
    const text = run.trim();
    if (text.startsWith("@") && !text.startsWith("@#")) out.add(nfc(text.slice(1)));
    run = "";
  };
  for (const c of content) {
    if (c?.type === "text" && c.styles?.textColor === "blue") {
      run += c.text ?? "";
      continue;
    }
    flush();
    if (c?.type === "link") collectMentionLabels(c.content, out);
  }
  flush();
}

/** 本文の青い @ラベル（note-extras.ts の bodyMentionLabels と同じ読み方。本文の読み取りで、関係ではない） */
function bodyMentionLabels(blocks: unknown): Set<string> {
  const out = new Set<string>();
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const block of list) {
      if (!block) continue;
      if (block.type === "table") {
        for (const row of block.content?.rows ?? []) {
          for (const cell of row?.cells ?? []) collectMentionLabels(Array.isArray(cell) ? cell : cell?.content, out);
        }
      } else {
        collectMentionLabels(block.content, out);
      }
      walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

export type ProvExtrasLines = Pick<NoteProvExtras, "sources" | "influences" | "references" | "partOfPlanNoteId" | "folders">;

/**
 * collectNoteProvExtras の sources・influences・references・partOfPlanNoteId・folders を、関係と同じ入力から作る。
 * 読み手の癖:
 * - folders: 空白だけの名前は出さない（trim で判定。値は trim しない）
 * - sources: 順は url → pdf → document → text → 派生元 → テンプレート → fork → 取り込み。同じ (kind, id) は 1 つに。
 *   label は元の題・名前・テンプレート名・取り込みのパスが空でなければ付ける
 * - influences: citedAssetFileIds を全部（媒体の種類・名前を素材の索引から付ける）→ 先頭ページの knowledgeLinks。
 *   knowledgeLinks は相手（元の文字列）で畳み、自分宛を除く。人が書くふつうのノートでは、素材の接頭辞（pdf・document・
 *   data・image・conversation）は素材の影響（citedAssetFileIds に無ければ足す）、索引でふつうのノートと分かった相手
 *   （ナレッジの書き出し対象でない人のノート）は references に回し、それ以外は wiki の影響
 * - references: 索引が無ければ全く出さない。noteLinks（全ページの欄でなく doc 直下）→ knowledgeLinks 由来の順。
 *   自分宛・索引に無い・ゴミ箱・派生の子・畳み済みを除く。題は noteLinks 由来なら常に、knowledgeLinks 由来は
 *   表の行に紐付いている（tableMeta のみ。indexTables は見ない）か、本文に「@題」が残っているときだけ
 */
export function provExtrasFromRelations(input: {
  noteId: string;
  doc: GraphiumDocument;
  rels: Relation[];
  mediaIndex: MediaIndexEntry[];
  noteIndex: GraphiumIndex | null;
  wikiEntities: WikiEntityInfo[];
}): ProvExtrasLines {
  const { noteId, doc, rels } = input;
  const media = new Map(input.mediaIndex.map((e) => [e.fileId, e]));
  const out: ProvExtrasLines = {};
  const at = (site: string) => rels.filter((r) => r.site === site);

  const folders = at("doc.noteContexts")
    .map((r) => (r.to as { name: string }).name)
    .filter((f) => f.trim() !== "");
  if (folders.length > 0) out.folders = folders;
  const plan = at("doc.partOfPlanNoteId")[0];
  if (plan) out.partOfPlanNoteId = idOf(plan);

  // sources
  const sources: NonNullable<ProvExtrasLines["sources"]> = [];
  const label = (v: unknown) => (v ? { label: v as string } : {});
  for (const r of at("doc.sourceUrl")) sources.push({ kind: "url", id: (r.to as { url: string }).url, ...label(r.attrs?.sourceTitle) });
  for (const r of at("doc.sourcePdfFileId")) sources.push({ kind: "pdf", id: idOf(r), ...label(r.attrs?.sourcePdfName) });
  for (const r of at("doc.sourceDocumentFileId")) sources.push({ kind: "document", id: idOf(r), ...label(r.attrs?.sourceDocumentName) });
  for (const r of at("doc.sourceTextFileId")) sources.push({ kind: "text", id: idOf(r) });
  for (const r of at("doc.derivedFromNoteId")) sources.push({ kind: "note", id: idOf(r) });
  for (const r of at("doc.templateFrom")) sources.push({ kind: "template", id: idOf(r), ...label(r.attrs?.title) });
  for (const r of at("doc.forkedFrom")) sources.push({ kind: "shared", id: idOf(r) });
  for (const r of at("doc.importSource")) {
    sources.push({ kind: "import", id: (r.to as { contentHash: string }).contentHash, ...label(r.attrs?.path) });
  }
  const seenSource = new Set<string>();
  const uniqueSources = sources.filter((s) => {
    const key = `${s.kind}\u0000${s.id}`;
    if (seenSource.has(key)) return false;
    seenSource.add(key);
    return true;
  });
  if (uniqueSources.length > 0) out.sources = uniqueSources;

  // influences
  const influences: NonNullable<ProvExtrasLines["influences"]> = [];
  for (const r of at("doc.citedAssetFileIds")) {
    const fileId = r.to.kind === "external" ? String(r.attrs?.rawId) : idOf(r);
    const entry = media.get(fileId);
    influences.push({ kind: "asset", id: fileId, ...(entry?.type ? { type: entry.type } : {}), ...(entry?.name ? { label: entry.name } : {}) });
  }
  const classifyTargets = !doc.wikiMeta && !doc.skillMeta && (doc.source ?? "human") === "human";
  const indexById = input.noteIndex ? new Map(input.noteIndex.notes.map((n) => [n.noteId, n])) : null;
  const wikiEntityIds = new Set(input.wikiEntities.map((w) => w.id));
  const citedAssets = new Set(at("doc.citedAssetFileIds").map((r) => (r.to.kind === "external" ? String(r.attrs?.rawId) : idOf(r))));
  const linkedNoteIds: string[] = [];
  const seenTarget = new Set<string>();
  for (const r of at("page.knowledgeLinks").filter(onFirstPage)) {
    const target = rawTarget(r);
    if (!target || target === noteId || seenTarget.has(target)) continue;
    seenTarget.add(target);
    if (classifyTargets) {
      const ext = parseExternalSource(target);
      if (ext && ASSET_SOURCE_KINDS.has(ext.kind) && ext.key) {
        if (!citedAssets.has(ext.key)) {
          citedAssets.add(ext.key);
          const entry = media.get(ext.key);
          influences.push({ kind: "asset", id: ext.key, type: entry?.type ?? ext.kind, ...(entry?.name ? { label: entry.name } : {}) });
        }
        continue;
      }
      const entry = ext ? undefined : indexById?.get(target);
      if (entry && !wikiEntityIds.has(target) && (entry.source ?? "human") === "human") {
        linkedNoteIds.push(target);
        continue;
      }
    }
    const title = (r.attrs?.targetNoteTitle as string | undefined) || input.wikiEntities.find((w) => w.id === target)?.title;
    influences.push({ kind: "wiki", id: target, ...(title ? { label: title } : {}) });
  }
  if (influences.length > 0) out.influences = influences;

  // references
  if (indexById) {
    const references: NonNullable<ProvExtrasLines["references"]> = [];
    const seenRef = new Set<string>();
    const add = (target: string | undefined, withTitle: boolean) => {
      if (!target || target === noteId || seenRef.has(target)) return;
      const entry = indexById.get(target);
      if (!entry || entry.deletedAt) return;
      if (noteLinkKind(noteId, entry.derivedFromNoteId) === "derivation") return;
      seenRef.add(target);
      references.push({ id: target, ...(withTitle && entry.title ? { label: entry.title } : {}) });
    };
    for (const r of at("doc.noteLinks")) add(idOf(r), true);
    if (linkedNoteIds.length > 0) {
      const labels = bodyMentionLabels(doc.pages?.[0]?.blocks);
      const rowLinked = new Set(at("page.tableMeta.noteLinks").filter(onFirstPage).map(idOf));
      for (const target of linkedNoteIds) {
        const title = indexById.get(target)?.title;
        add(target, rowLinked.has(target) || (!!title && labels.has(nfc(title))));
      }
    }
    if (references.length > 0) out.references = references;
  }
  return out;
}
