// アプリの呼び出し元が読み手に渡している引数の組み立てを、テストの側で再現する
//
// 固定値のテストは「本番の呼び出し元が実際に渡している形」で読み手を呼ぶ。呼び出し元（React の中）を
// そのまま呼べないものは、ここに写しを置く。写した元（パス:行）を各関数に書く。
// 呼び出し元の渡し方を変えたら、ここも直す（直さないと固定値が本番とずれる）。

import type { ProvJsonLd } from "../../../features/prov-generator/generator";
import { generateProvDocument } from "../../../features/prov-generator/generator";
import { pageToGeneratorInput } from "../../../features/prov-generator/page-input";
import type { WikiEntityInfo } from "../../../features/prov-export/export-jsonld";
import { buildNoteProvJsonLd } from "../../../features/prov-export/note-export";
import { collectNoteProvExtras } from "../../../features/prov-export/note-extras";
import { selectNoteScopedWikiIds } from "../../../features/prov-export/note-scope";
import { buildPlanProvJsonLd, type PlanProvExportInput } from "../../../features/prov-export/plan-export";
import { collectOperationRows } from "../../../features/network-graph/plan-flow";
import { PLAN_FLOW_MAX_DEPTH } from "../../../features/network-graph/plan-flow";
import { isPlanNote } from "../../../features/note-context/reserved-folders";
import type { GraphiumDocument } from "../../../lib/document-types";
import { buildProcessEntry, type ProcessIndex, type ProcessIndexEntry } from "../../../features/network-graph/process-index";
import { PROCESS_INDEX_VERSION } from "../../../features/network-graph/process-index-version";
import { T_FILE } from "../builders";
import { fileOf, type Corpus, type CorpusDoc } from "../corpus";

/** 書き出す人（アプリは設定の自己申告 identity。見本は作り話の値） */
export const IDENTITY = { name: "書き出す人", email: "exporter@example.com" };

/** ページ 1 枚分の手順のグラフ。note-app.tsx:5557（ノートの書き出し）と同じ組み立て */
export function provDocOf(doc: GraphiumDocument): ProvJsonLd | null {
  const page = doc.pages?.[0];
  if (!page) return null;
  return generateProvDocument({ ...pageToGeneratorInput(page), documentProvenance: doc.documentProvenance });
}

/**
 * アプリのノートの書き出しが渡す wikiEntities。note-app.tsx:11851（provWikiEntities）の写し。
 * 開いているノートから直接取り出されたナレッジだけ（selectNoteScopedWikiIds）。
 * asterism は、設定でオフ（claimBaseIri なし）の形のみ: ナレッジ自身の asterism（typeSlug・evidenceIris）だけを渡す
 * （claimIri は付かない）。
 */
export function appWikiEntities(corpus: Corpus, rootNoteId: string): WikiEntityInfo[] {
  const wikis = corpus.migrated.filter((c) => c.dir === "wiki" && c.doc.wikiMeta);
  const indexById = new Map(corpus.noteIndex.notes.map((n) => [n.noteId, n]));
  const entries = wikis.map((c) => ({ id: c.id, derivedFromNotes: c.doc.wikiMeta?.derivedFromNotes ?? [] }));
  const scope = selectNoteScopedWikiIds(rootNoteId, entries);
  const out: WikiEntityInfo[] = [];
  for (const c of wikis) {
    if (!scope.has(c.id)) continue;
    const wm = c.doc.wikiMeta!;
    const entry = indexById.get(c.id);
    if (!entry) continue;
    out.push({
      id: c.id,
      title: entry.title,
      kind: wm.kind,
      status: wm.status ?? "active",
      generatedAt: wm.generatedAt,
      model: wm.generatedBy?.model ?? "unknown",
      derivedFromNotes: wm.derivedFromNotes,
      citedKnowledgeIds: wm.citedKnowledgeIds,
      derivedFromClaims: wm.derivedFromClaims,
      derivedFromChats: wm.derivedFromChats,
      documentProvenance: c.doc.documentProvenance,
      atomType: wm.atomType,
      synthesisMode: wm.synthesisMode,
      hypothesisStatus: wm.hypothesisStatus,
      claimRole: wm.claimRole,
      level: wm.level,
      confidence: wm.confidence,
      procedureContext: wm.procedureContext,
      ...(wm.topicType ? { topicType: wm.topicType } : {}),
      ...(wm.theme ? { theme: wm.theme } : {}),
      // note-app.tsx:11914-11933 と同じ: 人が書く・確認する欄（無ければキーごと省く）
      ...(() => {
        const reviewState = wm.decisionFrame?.reviewState ?? wm.ruleFrame?.reviewState ?? wm.observationFrame?.reviewState;
        return reviewState ? { reviewState } : {};
      })(),
      ...(wm.decisionFrame?.rationale
        ? {
            rationale: {
              text: wm.decisionFrame.rationale,
              ...(wm.decisionFrame.rationaleBy ? { by: wm.decisionFrame.rationaleBy } : {}),
            },
          }
        : {}),
      ...(wm.asterism && (wm.asterism.typeSlug || wm.asterism.evidenceIris?.[0])
        ? {
            asterism: {
              ...(wm.asterism.typeSlug ? { typeSlug: wm.asterism.typeSlug } : {}),
              ...(wm.asterism.evidenceIris?.some(Boolean) ? { evidenceIris: wm.asterism.evidenceIris.filter(Boolean) } : {}),
            },
          }
        : {}),
    });
  }
  return out;
}

/**
 * アプリの「PROV-JSON-LD を書き出す」。note-app.tsx:5524（handleExportProvJsonLd）の組み立て。
 * 編集中の内容の代わりに、保存済みの文書を渡す（modifiedAt は保存済みの値）。
 */
export function appNoteExport(corpus: Corpus, c: CorpusDoc, extraWikiEntities: WikiEntityInfo[] = []): unknown {
  const noteId = c.id.replace(/^(wiki|skill):/, "");
  const page = c.doc.pages?.[0];
  if (!page) return null;
  // note-app.tsx:5536: メモリ上のリンク（linkStore）のうち、他ノートの出力を指す informed_by
  const crossNoteLinks = (page.provLinks ?? []).filter(
    (l) => l.type === "informed_by" && !!l.targetNoteId && !!l.targetEntityId,
  );
  const wikiEntities = [...appWikiEntities(corpus, noteId), ...extraWikiEntities];
  const extras = collectNoteProvExtras({
    doc: c.doc,
    noteId,
    captureIndex: corpus.captureIndex,
    mediaIndex: corpus.mediaIndex.media,
    wikiEntities,
    identity: IDENTITY,
    noteIndex: corpus.noteIndex,
  });
  return buildNoteProvJsonLd({
    provDoc: provDocOf(c.doc)!,
    title: c.doc.title || noteId,
    noteId,
    page,
    wikiEntities,
    crossNoteLinks,
    extras,
    options: { includeChats: false },
  });
}

/**
 * 計画ノートから工程ノート（入れ子も）を集める。note-app.tsx:13213（handleExportPlanProv）の幅優先。
 * 索引で計画ノートと分かる行ノートだけ再帰する。
 */
export function appPlanDocs(corpus: Corpus, planId: string): Map<string, GraphiumDocument> {
  const byId = new Map(corpus.migrated.map((c) => [c.id, c.doc]));
  // note-app.tsx:13221: 行の集め・計画ノートの判定は fm.noteIndex（ゴミ箱・アーカイブを除いた索引）
  const index = corpus.visibleNoteIndex;
  const planIds = new Set(index.notes.filter((n) => isPlanNote(n)).map((n) => n.noteId));
  const rootDoc = byId.get(planId)!;
  const docs = new Map<string, GraphiumDocument>([[planId, rootDoc]]);
  const processed = new Set<string>([planId]);
  let queue: { doc: GraphiumDocument; depth: number }[] = [{ doc: rootDoc, depth: 0 }];
  while (queue.length > 0) {
    const next: typeof queue = [];
    for (const { doc, depth } of queue) {
      for (const row of collectOperationRows(doc, index)) {
        if (row.state || !row.noteId) continue;
        let child = docs.get(row.noteId);
        if (!child) {
          child = byId.get(row.noteId);
          if (!child) continue;
          docs.set(row.noteId, child);
        }
        if (planIds.has(row.noteId) && !processed.has(row.noteId) && depth < PLAN_FLOW_MAX_DEPTH) {
          processed.add(row.noteId);
          next.push({ doc: child, depth: depth + 1 });
        }
      }
    }
    queue = next;
  }
  return docs;
}

/** アプリの「計画の PROV を書き出す」。note-app.tsx:13200 付近の組み立て */
export function appPlanExport(corpus: Corpus, planId: string): unknown {
  const docs = appPlanDocs(corpus, planId);
  const notes: PlanProvExportInput["notes"] = new Map();
  for (const [noteId, doc] of docs) {
    const page = doc.pages?.[0];
    if (!page) continue;
    const provDoc = provDocOf(doc)!;
    const extras = collectNoteProvExtras({
      doc,
      noteId,
      captureIndex: corpus.captureIndex,
      mediaIndex: corpus.mediaIndex.media,
      identity: IDENTITY,
      // note-app.tsx:13265: noteIndex は rawNoteIndex（全件）、planContext.index は絞った索引
      noteIndex: corpus.noteIndex,
      planContext: { index: corpus.visibleNoteIndex, planDocs: docs },
    });
    notes.set(noteId, { provDoc, title: doc.title || noteId, page, extras });
  }
  return buildPlanProvJsonLd({ planNoteId: planId, index: corpus.visibleNoteIndex, docs, notes });
}

/**
 * 手順の索引（ProcessIndex）。ensureProcessIndex（network-graph/process-index.ts:646）が作る形:
 * ナレッジのページ（source === "ai"）を除き、ノートごとに buildProcessEntry を呼んで並べる
 * （手順が 1 つも無いノートは null で入らない）。ゴミ箱・アーカイブのノートも保存時の更新（
 * use-file-manager.ts:1335）が除くので、ここでも除く。
 */
export function appProcessIndex(corpus: Corpus): ProcessIndex {
  const flagged = new Set(corpus.noteIndex.notes.filter((n) => n.deletedAt || n.archivedAt).map((n) => n.noteId));
  const processes: ProcessIndexEntry[] = [];
  for (const c of corpus.migrated) {
    if (c.doc.source === "ai" || flagged.has(c.id)) continue;
    const entry = buildProcessEntry(c.id, JSON.parse(JSON.stringify(c.doc)) as GraphiumDocument, fileOf(c.id, c.doc));
    if (entry) processes.push(entry);
  }
  return { version: PROCESS_INDEX_VERSION, updatedAt: T_FILE, processes };
}
