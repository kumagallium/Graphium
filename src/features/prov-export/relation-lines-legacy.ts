// ──────────────────────────────────────────────
// 関係の欄の形が整っていない文書のための、書き換え前の読み方。出力を変えないために残す。
// 消すときは利用者に見える動きが変わるので、決めてから。
//
// 関係の抽出（extractNoteRelations）に乗せ替える前の、
//   - collectNoteProvExtras のうち sources・influences・references・partOfPlanNoteId・folders を集める部分
//   - collectNoteEdges（一括書き出しの index.jsonld の線）
// を、書き換え前の形のまま写してある。relation-lines.ts の hasWellFormedRelationFields が false の文書
// （配列でない欄・文字列でない ID など、新旧で出力が変わりうる形を含むもの）は、こちらで読む。
// 例外の出方（メッセージ）も書き換え前と同じ。ここは直さない。
// ──────────────────────────────────────────────

import type { GraphiumDocument } from "../../lib/document-types";
import { noteLinkKind } from "../../lib/note-link-kind";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { parseExternalSource, type ExternalSourceKind } from "../network-graph/external-source";
import type { WikiEntityInfo } from "./export-jsonld";
import type { NoteProvExtras } from "./note-export";
import { normalizeNfc } from "../../lib/normalize-text";

const ASSET_SOURCE_KINDS: ReadonlySet<ExternalSourceKind> = new Set<ExternalSourceKind>([
  "pdf",
  "document",
  "data",
  "image",
  "conversation",
]);

const nfc = (s: string) => normalizeNfc(s).trim();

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

export type LegacyProvLines = Pick<NoteProvExtras, "sources" | "influences" | "references" | "partOfPlanNoteId" | "folders">;

/** 書き換え前の collectNoteProvExtras の、線を集める部分 */
export function legacyProvLines(input: {
  doc: GraphiumDocument;
  noteId: string;
  media: Map<string, MediaIndexEntry>;
  refIndex: GraphiumIndex | null;
  wikiEntities?: WikiEntityInfo[];
}): LegacyProvLines {
  const { doc, noteId, media } = input;
  const page = doc.pages?.[0];
  const extras: NoteProvExtras = {};

  // ── 時刻・フォルダ・計画への所属 ──
  const folders = (doc.noteContexts ?? []).filter((f) => typeof f === "string" && f.trim() !== "");
  if (folders.length > 0) extras.folders = folders;
  if (doc.partOfPlanNoteId) extras.partOfPlanNoteId = doc.partOfPlanNoteId;

  // ── 出典・派生元 ──
  const sources: NonNullable<NoteProvExtras["sources"]> = [];
  if (doc.sourceUrl) {
    sources.push({ kind: "url", id: doc.sourceUrl, ...(doc.sourceTitle ? { label: doc.sourceTitle } : {}) });
  }
  if (doc.sourcePdfFileId) {
    sources.push({ kind: "pdf", id: doc.sourcePdfFileId, ...(doc.sourcePdfName ? { label: doc.sourcePdfName } : {}) });
  }
  if (doc.sourceDocumentFileId) {
    sources.push({
      kind: "document",
      id: doc.sourceDocumentFileId,
      ...(doc.sourceDocumentName ? { label: doc.sourceDocumentName } : {}),
    });
  }
  if (doc.sourceTextFileId) sources.push({ kind: "text", id: doc.sourceTextFileId });
  if (doc.derivedFromNoteId) sources.push({ kind: "note", id: doc.derivedFromNoteId });
  const tpl = doc.templateFrom;
  const tplId = tpl?.sharedId ?? tpl?.userTemplateId ?? tpl?.officialTemplateId;
  if (tpl && tplId) sources.push({ kind: "template", id: tplId, ...(tpl.title ? { label: tpl.title } : {}) });
  if (doc.forkedFrom?.sharedId) sources.push({ kind: "shared", id: doc.forkedFrom.sharedId });
  if (doc.importSource?.contentHash) {
    sources.push({
      kind: "import",
      id: doc.importSource.contentHash,
      ...(doc.importSource.path ? { label: doc.importSource.path } : {}),
    });
  }
  const seenSource = new Set<string>();
  const uniqueSources = sources.filter((s) => {
    const key = `${s.kind}\u0000${s.id}`;
    if (seenSource.has(key)) return false;
    seenSource.add(key);
    return true;
  });
  if (uniqueSources.length > 0) extras.sources = uniqueSources;

  // ── 影響（@ 引用した素材・知識層リンク）──
  const influences: NonNullable<NoteProvExtras["influences"]> = [];
  for (const fileId of doc.citedAssetFileIds ?? []) {
    const entry = media.get(fileId);
    influences.push({
      kind: "asset",
      id: fileId,
      ...(entry?.type ? { type: entry.type } : {}),
      ...(entry?.name ? { label: entry.name } : {}),
    });
  }
  const classifyTargets = !doc.wikiMeta && !doc.skillMeta && (doc.source ?? "human") === "human";
  const refIndex = input.refIndex;
  const indexById = refIndex ? new Map(refIndex.notes.map((n) => [n.noteId, n])) : null;
  const wikiEntityIds = new Set((input.wikiEntities ?? []).map((w) => w.id));
  const citedAssets = new Set(doc.citedAssetFileIds ?? []);
  const linkedNoteIds: string[] = [];
  const seenTarget = new Set<string>();
  for (const link of page?.knowledgeLinks ?? []) {
    const target = link.targetNoteId;
    if (!target || target === noteId || seenTarget.has(target)) continue;
    seenTarget.add(target);
    if (classifyTargets) {
      const ext = parseExternalSource(target);
      if (ext && ASSET_SOURCE_KINDS.has(ext.kind) && ext.key) {
        if (!citedAssets.has(ext.key)) {
          citedAssets.add(ext.key);
          const entry = media.get(ext.key);
          influences.push({
            kind: "asset",
            id: ext.key,
            type: entry?.type ?? ext.kind,
            ...(entry?.name ? { label: entry.name } : {}),
          });
        }
        continue;
      }
      const entry = ext ? undefined : indexById?.get(target);
      if (entry && !wikiEntityIds.has(target) && (entry.source ?? "human") === "human") {
        linkedNoteIds.push(target);
        continue;
      }
    }
    const label = link.targetNoteTitle || input.wikiEntities?.find((w) => w.id === target)?.title;
    influences.push({ kind: "wiki", id: target, ...(label ? { label } : {}) });
  }
  if (influences.length > 0) extras.influences = influences;

  // ── ノート間のつながり（向きの無い参照）──
  if (indexById) {
    const references: NonNullable<NoteProvExtras["references"]> = [];
    const seenRef = new Set<string>();
    const addReference = (target: string | undefined, withTitle: boolean) => {
      if (!target || target === noteId || seenRef.has(target)) return;
      const entry = indexById.get(target);
      if (!entry || entry.deletedAt) return;
      if (noteLinkKind(noteId, entry.derivedFromNoteId) === "derivation") return;
      seenRef.add(target);
      references.push({ id: target, ...(withTitle && entry.title ? { label: entry.title } : {}) });
    };
    for (const link of doc.noteLinks ?? []) addReference(link.targetNoteId, true);
    if (linkedNoteIds.length > 0) {
      const labels = bodyMentionLabels(page?.blocks);
      const rowLinked = new Set<string>();
      for (const meta of Object.values(page?.tableMeta ?? {})) {
        for (const id of Object.values(meta?.noteLinks ?? {})) rowLinked.add(id);
      }
      for (const target of linkedNoteIds) {
        const title = indexById.get(target)?.title;
        addReference(target, rowLinked.has(target) || (!!title && labels.has(nfc(title))));
      }
    }
    if (references.length > 0) extras.references = references;
  }

  return {
    sources: extras.sources,
    influences: extras.influences,
    references: extras.references,
    partOfPlanNoteId: extras.partOfPlanNoteId,
    folders: extras.folders,
  };
}

/** 書き換え前の collectNoteEdges（bulk-export.ts） */
export function legacyNoteEdges(
  noteId: string,
  doc: GraphiumDocument,
  parentOf: (targetId: string) => string | undefined,
  isIriSafeId: (id: string) => boolean,
): { derivedFrom: string[]; references: string[]; influencedBy: string[] } {
  const derivedFrom = new Set<string>();
  const references = new Set<string>();
  const influencedBy = new Set<string>();
  if (doc.derivedFromNoteId && doc.derivedFromNoteId !== noteId) derivedFrom.add(doc.derivedFromNoteId);
  for (const link of doc.noteLinks ?? []) {
    const target = link.targetNoteId;
    if (!target || target === noteId) continue;
    if (noteLinkKind(noteId, parentOf(target)) === "derivation") continue;
    references.add(target);
  }
  for (const page of doc.pages ?? []) {
    for (const link of page.knowledgeLinks ?? []) {
      const target = link.targetNoteId;
      if (!target || target === noteId) continue;
      if (noteLinkKind(noteId, parentOf(target)) === "derivation") continue;
      references.add(target);
    }
    for (const link of page.provLinks ?? []) {
      if (link.type === "informed_by" && link.targetNoteId && link.targetEntityId && link.targetNoteId !== noteId) {
        influencedBy.add(link.targetNoteId);
      }
    }
  }
  for (const id of derivedFrom) references.delete(id);
  for (const set of [derivedFrom, references, influencedBy]) {
    for (const id of [...set]) if (id.includes(":") || !isIriSafeId(id)) set.delete(id);
  }
  return { derivedFrom: [...derivedFrom], references: [...references], influencedBy: [...influencedBy] };
}
