// 複数ノートをまとめて書き出す（全件・選んだノート）。何を入れるかは選べる:
// 来歴（PROV-JSON-LD）・Markdown（読む用）・素材（実体と読み取った文字）。
// 画面は features/export-bundle（ノート一覧の「書き出す…」と設定の「全ノートを書き出す…」）。
//
// 1 ノートの中身は、保存済みのノートから組む buildNoteProvJsonLdText（MCP の export_prov と
// 共有フォルダの読める写しと同じ関数）をそのまま使う。新しく PROV を組み立てない。
// 計画ノートには、計画の PROV（buildPlanProvJsonLd。ノートの ⋯ →「計画の PROV を書き出す」と同じ）も足す。
//
// ZIP の形:
//   index.jsonld            … 書き出したノートの一覧とノート間の線（下記）。外の道具が ZIP だけで全体を組めるように
//   notes/<題>.jsonld       … 来歴を選んだとき。1 ノート 1 ファイル（ノートの ⋯ →「来歴データ（PROV-JSON-LD）」と同じ形）
//   notes/<題>.md           … Markdown を選んだとき。素材も入れたら、素材の URL は ZIP の中のファイルへの相対リンクにする
//   plans/<題>.plan.jsonld  … 来歴を選んだとき、計画ノートだけ。計画と工程ノート（入れ子も。選んでいなくても）をまとめた計画の PROV
//   knowledge/<題>.md       … ナレッジのページ（AI がまとめたページ）を選び、Markdown も選んだとき。index.jsonld にはページごとの
//                             Entity（@id は graphium:note/<id>。ノートからの線の相手がそのまま解決する。bulk-knowledge.ts）
//   materials/…             … 素材つきのときだけ。ノートが使う素材の実体と読み取った文字（bulk-materials.ts）。
//                             index.jsonld に素材の行（各ノートの .jsonld の素材 Entity と同じ @id）を足す
// ノートを notes/ に分けるのは、題が「index」のノートと索引のファイル名がぶつからないようにするため。
// 1 ノートの .jsonld / .md / .plan.jsonld は同じ名前（拡張子だけ違う）にそろえる。
//
// ノート間の線は各ノートの .jsonld にも出ている（派生 = prov:wasDerivedFrom、本文の @ などの
// つながり = dcterms:references、他ノートの出力の利用 = 工程が使った graphium:note/<id>/output/<id>）。
// index.jsonld は、それをノート単位に畳んだ要約。どのノートもファイルを開かずに一覧でき、
// 線の相手が ZIP に入っているか（graphium:file の有無）も分かる。
//
// 読むのは保存済みの内容（エディタで開いている未保存の編集は含まない）。Markdown の一括書き出しと同じ。
// 1 件の失敗では止めず、失敗した件数を返し、index.jsonld にも残す。

import { isTrashedMedia } from "../asset-browser/media-index";
import type { ExcludedSets } from "../source-trust/trust-resolve";
import type { GraphiumDocument } from "../../lib/document-types";
import type { CaptureIndex } from "../mobile-capture/capture-store";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import { isPlanNote } from "../note-context/reserved-folders";
import { collectOperationRows, findPlanNotesOf, PLAN_FLOW_MAX_DEPTH } from "../network-graph/plan-flow";
import { generateProvDocument } from "../prov-generator/generator";
import { pageToGeneratorInput } from "../prov-generator/page-input";
import { assignZipNames } from "../markdown-export/filenames";
import { buildNoteProvJsonLdText } from "./note-jsonld-text";
import { collectNoteProvExtras } from "./note-extras";
import { bulkEdgesFromRelations, hasWellFormedRelationFields, type BulkEdges } from "./relation-lines";
import { legacyNoteEdges } from "./relation-lines-legacy";
import { extractNoteRelations } from "../relations/extract-note-relations";
import { buildPlanProvJsonLd, type PlanProvExportInput } from "./plan-export";
import { buildProvExportContext, noteIriOf } from "./note-export";
import { toW3CLabel } from "./export-jsonld";
import { buildMaterialIndexNodes, collectMaterialFiles, type MaterialReader } from "./bulk-materials";
import {
  buildKnowledgeNode,
  knowledgeMaterialIds,
  type KnowledgePage,
  type KnowledgeSource,
} from "./bulk-knowledge";

/** 書き出しに使う、ノート以外の保存済みデータ（呼び出し側が読んで渡す） */
export type BulkProvContext = {
  /** ノートの索引（アーカイブ・ゴミ箱の行も含む保存済みのもの） */
  noteIndex: GraphiumIndex | null;
  captureIndex?: CaptureIndex | null;
  mediaIndex?: MediaIndexEntry[] | null;
  identity?: { name?: string; email?: string };
};

export type BulkProgress = { phase: "notes" | "knowledge" | "materials" | "writing"; done: number; total: number };

export type BulkProvOptions = {
  /** 渡すと、ノートが使っている素材の実体と読み取った文字も materials/ に入れる（bulk-materials.ts） */
  materials?: MaterialReader;
  /** 来歴（.jsonld と計画の .plan.jsonld）を入れるか。既定は入れる */
  prov?: boolean;
  /** 渡すと、各ノートを Markdown（notes/<題>.md）にも書き出す。ノートを Markdown ファイルの中身にする関数 */
  markdown?: (doc: GraphiumDocument, title: string) => Promise<string>;
  /** 渡すと、ナレッジのページ（knowledge/<題>.md と index.jsonld の行）も入れる。来歴か Markdown のどちらかが選ばれているときだけ働く */
  knowledge?: KnowledgeSource;
  /**
   * 「参照しない」の ID の集合。渡すと、そのノート・ナレッジ・素材（読み取った文字も）・メモは入れない
   *（書き出し先を外の AI に読ませても渡らないように）
   */
  excluded?: ExcludedSets;
  /** 進み具合（ノートを読む段・ナレッジを読む段・素材を集める段） */
  onProgress?: (p: BulkProgress) => void;
};

export type BulkProvEntries = {
  /** ZIP のパス → 中身（JSON 文字列。素材の読み取った文字 materials/*.txt も含む） */
  files: Map<string, string>;
  /** ZIP のパス → 素材の実体（素材つきのときだけ） */
  binaries: Map<string, Uint8Array>;
  /** 入れた素材の実体の数（素材つきのときだけ 1 以上になりうる。reader.place で置いた分も含む） */
  materials: number;
  /** reader.place で置いた素材の合計バイト数（置かなければ 0。binaries の分は含まない） */
  placedBytes: number;
  /** 入れられなかった素材の数（URL のブックマークは数えない） */
  skippedMaterials: number;
  /** 書き出せたノートの数（計画の PROV は数えない） */
  exported: number;
  /** 書き出せなかったファイルの数（ノートの来歴・Markdown・計画の PROV） */
  failed: number;
  /** 計画の PROV を書き出せた数 */
  plans: number;
  /** 書き出せたナレッジのページの数 */
  knowledge: number;
};

/** index.jsonld のパス */
export const PROV_ZIP_INDEX = "index.jsonld";

/** 一覧が固まらないよう、この件数ごとに描画へ手番を返す */
const YIELD_EVERY = 10;

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const ref = (id: string) => ({ "@id": id });

/**
 * IRI に使える ID か。対になっていない UTF-16 の片割れ（孤立サロゲート）を含む ID は
 * encodeURIComponent が URIError を投げるので、索引の線や素材の行には使わない
 * （他人のノートに仕込まれた 1 件で、書き出し全体が止まらないように）。
 */
export function isIriSafeId(id: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(id);
}

/** 索引・メモから「参照しない」の分を落とした写し（題や素材の名前も出さない） */
function withoutExcluded(ctx: BulkProvContext, excluded: ExcludedSets): BulkProvContext {
  return {
    ...ctx,
    noteIndex: ctx.noteIndex && {
      ...ctx.noteIndex,
      notes: ctx.noteIndex.notes.filter((n) => !excluded.noteIds.has(n.noteId)),
    },
    mediaIndex: ctx.mediaIndex?.filter((m) => !excluded.mediaIds.has(m.fileId)),
    captureIndex: ctx.captureIndex && {
      ...ctx.captureIndex,
      captures: ctx.captureIndex.captures.filter((c) => !excluded.sourceIds.has(`memo:${c.id}`)),
    },
  };
}

/** ナレッジのページの派生元から、外した資料を指す ID（URL を含むことがある）を落とす */
function withoutExcludedSources(doc: GraphiumDocument, excluded: ExcludedSets): GraphiumDocument {
  const meta = doc.wikiMeta;
  if (!meta) return doc;
  const keep = (ids: string[]) => ids.filter((id) => !excluded.noteIds.has(id) && !excluded.sourceIds.has(id));
  const next = { ...meta };
  if (meta.derivedFromNotes) next.derivedFromNotes = keep(meta.derivedFromNotes);
  if (meta.citedKnowledgeIds) next.citedKnowledgeIds = keep(meta.citedKnowledgeIds);
  if (meta.derivedFromClaims) next.derivedFromClaims = keep(meta.derivedFromClaims);
  if (meta.derivedFromChats) next.derivedFromChats = keep(meta.derivedFromChats);
  return { ...doc, wikiMeta: next };
}

/** 題が空のときはノート ID を題にする（ノートメニューの書き出し・MCP と同じ規則） */
function displayTitle(doc: GraphiumDocument, noteId: string): string {
  return doc.title && doc.title.trim() ? doc.title : noteId;
}

/** 読んだノートを覚えておく読み手（計画の工程ノートを何度も読まない） */
function cachedLoader(load: (noteId: string) => Promise<GraphiumDocument>) {
  const docs = new Map<string, GraphiumDocument | null>();
  return async (noteId: string): Promise<GraphiumDocument | null> => {
    if (docs.has(noteId)) return docs.get(noteId) ?? null;
    let doc: GraphiumDocument | null = null;
    try {
      doc = await load(noteId);
    } catch {
      doc = null;
    }
    docs.set(noteId, doc);
    return doc;
  };
}

/**
 * 計画ノートから工程ノート（入れ子も）を読む（幅優先）。
 * 「計画の PROV を書き出す」（note-app の handleExportPlanProv）・MCP の export_prov と同じ辿り方:
 * 索引で計画ノートと分かる行ノートだけ再帰し、深さは plan-flow と同じ上限。循環は processed で止める。
 */
async function loadPlanDocs(
  planId: string,
  rootDoc: GraphiumDocument,
  index: GraphiumIndex,
  load: (noteId: string) => Promise<GraphiumDocument | null>,
): Promise<Map<string, GraphiumDocument>> {
  const planIds = new Set(index.notes.filter((n) => isPlanNote(n)).map((n) => n.noteId));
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
          child = (await load(row.noteId)) ?? undefined;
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

/** 計画の PROV を JSON 文字列で組む */
async function buildPlanText(
  planId: string,
  doc: GraphiumDocument,
  index: GraphiumIndex,
  ctx: BulkProvContext,
  load: (noteId: string) => Promise<GraphiumDocument | null>,
): Promise<string> {
  const docs = await loadPlanDocs(planId, doc, index, load);
  const notes: PlanProvExportInput["notes"] = new Map();
  for (const [id, d] of docs) {
    const page = d.pages?.[0];
    if (!page) continue;
    const provDoc = generateProvDocument({
      ...pageToGeneratorInput(page),
      documentProvenance: d.documentProvenance,
    });
    const extras = collectNoteProvExtras({
      doc: d,
      noteId: id,
      captureIndex: ctx.captureIndex ?? null,
      mediaIndex: ctx.mediaIndex ?? null,
      identity: ctx.identity,
      noteIndex: index,
      planContext: { index, planDocs: docs },
    });
    notes.set(id, { provDoc, title: displayTitle(d, id), page, extras });
  }
  const jsonLd = buildPlanProvJsonLd({ planNoteId: planId, index, docs, notes });
  return JSON.stringify(jsonLd, null, 2);
}

/** ノート 1 件の、ほかのノートへの線（index.jsonld 用） */
type NoteEdges = BulkEdges;

/**
 * ノートの保存済みの内容から、ほかのノートへの線を集める。全体グラフ（graph-builder の buildNoteGraph）と同じ読み方:
 * - derivedFromNoteId → 派生（prov:wasDerivedFrom）
 * - noteLinks → 相手の派生元がこのノートなら派生の子（子の側に出るので省く）、それ以外は向きの無いつながり（dcterms:references）
 * - knowledgeLinks → 参照（dcterms:references）
 * - provLinks の informed_by で他ノートを指すもの（他ノートの出力を使った）→ prov:wasInfluencedBy
 * 関係の抽出（extractNoteRelations）の結果から組む。畳み方・除き方は relation-lines.ts の bulkEdgesFromRelations
 * （テストから突き合わせるために export している）
 */
export function collectNoteEdges(
  noteId: string,
  doc: GraphiumDocument,
  parentOf: (targetId: string) => string | undefined,
): NoteEdges {
  // 関係の欄の形が整っていない文書は、書き換え前の読み方のまま
  if (!hasWellFormedRelationFields(doc, noteId)) return legacyNoteEdges(noteId, doc, parentOf, isIriSafeId);
  return bulkEdgesFromRelations(noteId, extractNoteRelations(noteId, doc), parentOf, isIriSafeId);
}

type IndexItem = {
  noteId: string;
  title: string;
  /** 来歴（.jsonld）。来歴を選ばなかったときは無い */
  file?: string;
  markdownFile?: string;
  planFile?: string;
  entry?: NoteIndexEntry;
  edges: NoteEdges;
};

type Failure = { noteId: string; title?: string; file: "note" | "markdown" | "plan" | "knowledge" };

/** index.jsonld の中身を組む */
function buildIndexJsonLd(
  items: IndexItem[],
  failures: Failure[],
  exportedAt: string,
  materialNodes: Record<string, unknown>[] = [],
  knowledgeNodes: Record<string, unknown>[] = [],
) {
  const graph: Record<string, unknown>[] = [];
  for (const item of items) {
    const node: Record<string, unknown> = {
      "@id": noteIriOf(item.noteId),
      "@type": "Entity",
      label: toW3CLabel(item.title),
      "graphium:noteId": item.noteId,
    };
    if (item.file) node["graphium:file"] = item.file;
    if (item.markdownFile) node["graphium:markdownFile"] = item.markdownFile;
    if (item.planFile) node["graphium:planFile"] = item.planFile;
    const e = item.entry;
    if (e?.kind) node["graphium:noteKind"] = e.kind;
    if (e?.createdAt) node["dcterms:created"] = e.createdAt;
    if (e?.modifiedAt) node["dcterms:modified"] = e.modifiedAt;
    if (e?.archivedAt) node["graphium:archivedAt"] = e.archivedAt;
    if (e?.deletedAt) node["graphium:trashedAt"] = e.deletedAt;
    if (item.edges.derivedFrom.length > 0) node["prov:wasDerivedFrom"] = item.edges.derivedFrom.map((id) => ref(noteIriOf(id)));
    if (item.edges.references.length > 0) node["dcterms:references"] = item.edges.references.map((id) => ref(noteIriOf(id)));
    if (item.edges.influencedBy.length > 0) node["prov:wasInfluencedBy"] = item.edges.influencedBy.map((id) => ref(noteIriOf(id)));
    graph.push(node);
  }
  const exportNode: Record<string, unknown> = {
    "@id": `graphium:export/${exportedAt}`,
    "@type": ["Entity", "prov:Collection"],
    label: toW3CLabel("Graphium PROV-JSON-LD export"),
    "prov:generatedAtTime": exportedAt,
    "prov:hadMember": items.map((i) => ref(noteIriOf(i.noteId))),
  };
  // ナレッジのページは束のメンバーには足さない（既存の利用者のためにノートだけのまま）
  if (knowledgeNodes.length > 0) exportNode["graphium:knowledgePages"] = knowledgeNodes.map((n) => ref(n["@id"] as string));
  if (failures.length > 0) {
    exportNode["graphium:failed"] = failures.map((f) => ({
      "graphium:noteId": f.noteId,
      ...(f.title ? { label: toW3CLabel(f.title) } : {}),
      "graphium:failedFile": f.file,
    }));
  }
  return { "@context": buildProvExportContext(), "@graph": [exportNode, ...graph, ...knowledgeNodes, ...materialNodes] };
}

/**
 * 選んだノート（または全ノート）の PROV-JSON-LD を、ZIP に入れるファイルの集まりにする。
 * 読み込みは load（保存済みのノートを返す）。1 件の失敗は数えて続ける。
 */
export async function buildProvZipFiles(
  allNoteIds: string[],
  load: (noteId: string) => Promise<GraphiumDocument>,
  allCtx: BulkProvContext,
  now: Date = new Date(),
  options: BulkProvOptions = {},
): Promise<BulkProvEntries> {
  const excluded = options.excluded;
  const noteIds = excluded ? allNoteIds.filter((id) => !excluded.noteIds.has(id)) : allNoteIds;
  const ctx = excluded ? withoutExcluded(allCtx, excluded) : allCtx;
  // 計画の工程ノートのように、対象の外から読むものにも効かせる
  const loadCached = cachedLoader(async (id) => {
    if (excluded?.noteIds.has(id)) throw new Error("excluded from AI use");
    return load(id);
  });
  const index = ctx.noteIndex;
  const withProv = options.prov !== false;
  const entryById = new Map((index?.notes ?? []).map((n) => [n.noteId, n]));
  const failures: Failure[] = [];
  const built: { noteId: string; title: string; text?: string; markdown?: string; planText?: string; doc: GraphiumDocument }[] = [];

  const ids = [...new Set(noteIds)];
  for (let i = 0; i < ids.length; i++) {
    const noteId = ids[i];
    if ((i + 1) % YIELD_EVERY === 0) await yieldToUi();
    options.onProgress?.({ phase: "notes", done: i, total: ids.length });
    const doc = await loadCached(noteId);
    if (!doc) {
      console.warn(`[prov-export] failed to load ${noteId}`);
      failures.push({ noteId, title: entryById.get(noteId)?.title, file: "note" });
      continue;
    }
    const title = displayTitle(doc, noteId);
    let text: string | undefined;
    let planText: string | undefined;
    if (withProv) {
      let built1: string | null = null;
      try {
        // このノートを工程に持つ計画ノートを読み、線の名前（実績）を引けるようにする（MCP と同じ）
        const planDocs = new Map<string, GraphiumDocument>();
        if (index) {
          for (const p of findPlanNotesOf(index, noteId)) {
            const pd = await loadCached(p.noteId);
            if (pd) planDocs.set(p.noteId, pd);
          }
        }
        built1 = buildNoteProvJsonLdText(doc, noteId, {
          noteIndex: index,
          captureIndex: ctx.captureIndex ?? null,
          mediaIndex: ctx.mediaIndex ?? null,
          identity: ctx.identity,
          planContext: { index, planDocs },
          // チャットは含めない（ノートメニューの書き出し・MCP と同じ既定）
          options: { includeChats: false },
        });
      } catch (e) {
        console.warn(`[prov-export] failed to build ${noteId}:`, e);
      }
      if (built1) {
        text = built1;
        const entry = entryById.get(noteId);
        if (index && isPlanNote(entry?.kind ? entry : doc)) {
          try {
            planText = await buildPlanText(noteId, doc, index, ctx, loadCached);
          } catch (e) {
            console.warn(`[prov-export] failed to build the plan PROV of ${noteId}:`, e);
            failures.push({ noteId, title, file: "plan" });
          }
        }
      } else {
        failures.push({ noteId, title, file: "note" });
      }
    }
    let markdown: string | undefined;
    if (options.markdown) {
      try {
        markdown = await options.markdown(doc, title);
      } catch (e) {
        console.warn(`[prov-export] failed to convert ${noteId} to Markdown:`, e);
        failures.push({ noteId, title, file: "markdown" });
      }
    }
    // 選んだものを 1 つも作れなかったノートは載せない（失敗に残っている）
    if ((withProv || options.markdown) && text === undefined && markdown === undefined) continue;
    built.push({ noteId, title, text, markdown, planText, doc });
  }
  options.onProgress?.({ phase: "notes", done: ids.length, total: ids.length });

  // ナレッジのページ（来歴か Markdown のどちらかが選ばれているときだけ）
  const knowledgePages: { page: KnowledgePage; markdown?: string }[] = [];
  if (options.knowledge && (withProv || options.markdown)) {
    const kIds = [...new Set(options.knowledge.ids)].filter((id) => !excluded?.noteIds.has(id));
    for (let i = 0; i < kIds.length; i++) {
      const id = kIds[i];
      if ((i + 1) % YIELD_EVERY === 0) await yieldToUi();
      options.onProgress?.({ phase: "knowledge", done: i, total: kIds.length });
      let doc: GraphiumDocument | null = null;
      try {
        doc = await options.knowledge.load(id);
      } catch {
        doc = null;
      }
      // IRI にできない id のページは載せない（索引の組み立てごと止まらないように）
      if (!doc || !isIriSafeId(id)) {
        console.warn(`[prov-export] failed to load the knowledge page ${id}`);
        failures.push({ noteId: id, file: "knowledge" });
        continue;
      }
      const title = displayTitle(doc, id);
      let markdown: string | undefined;
      if (options.markdown) {
        try {
          markdown = await options.markdown(doc, title);
        } catch (e) {
          console.warn(`[prov-export] failed to convert the knowledge page ${id} to Markdown:`, e);
          failures.push({ noteId: id, title, file: "knowledge" });
          // Markdown だけを選んでいて作れなかったページは載せない
          if (!withProv) continue;
        }
      }
      knowledgePages.push({ page: { id, title, doc: excluded ? withoutExcludedSources(doc, excluded) : doc }, markdown });
    }
    options.onProgress?.({ phase: "knowledge", done: kIds.length, total: kIds.length });
  }

  // .jsonld / .md / .plan.jsonld は同じ名前にそろえる
  const baseNames = assignZipNames(built.map((b) => ({ id: b.noteId, title: b.title })), "");
  const files = new Map<string, string>();
  let plans = 0;
  const builtById = new Map(built.map((b) => [b.noteId, b]));
  // noteLinks の線が派生か見分ける相手の派生元。読んだノートを優先し、無ければ索引で引く
  const parentOf = (id: string) => builtById.get(id)?.doc.derivedFromNoteId ?? entryById.get(id)?.derivedFromNoteId;
  const items: IndexItem[] = [];
  const markdownFiles: { path: string; markdown: string }[] = [];
  for (const b of built) {
    const base = baseNames.get(b.noteId)!;
    let file: string | undefined;
    if (b.text) {
      file = `notes/${base}.jsonld`;
      files.set(file, b.text);
    }
    let markdownFile: string | undefined;
    if (b.markdown !== undefined) {
      markdownFile = `notes/${base}.md`;
      // 素材のリンクの書き換えは素材を集めたあと（下）
      markdownFiles.push({ path: markdownFile, markdown: b.markdown });
    }
    let planFile: string | undefined;
    if (b.planText) {
      planFile = `plans/${base}.plan.jsonld`;
      files.set(planFile, b.planText);
      plans++;
    }
    items.push({
      noteId: b.noteId,
      title: b.title,
      file,
      markdownFile,
      planFile,
      entry: entryById.get(b.noteId),
      edges: collectNoteEdges(b.noteId, b.doc, parentOf),
    });
  }
  // ナレッジ: knowledge/<題>.md（ノートとはフォルダが違うので名前は衝突しない。ナレッジどうしの重複だけ解く）
  const knowledgeNames = assignZipNames(knowledgePages.map((k) => ({ id: k.page.id, title: k.page.title })), "");
  for (const k of knowledgePages) {
    if (k.markdown === undefined) continue;
    k.page.markdownFile = `knowledge/${knowledgeNames.get(k.page.id)!}.md`;
    markdownFiles.push({ path: k.page.markdownFile, markdown: k.markdown });
  }
  // 素材の索引（fileId と、Web のブックマークは URL でも引けるように）
  const mediaById = new Map((ctx.mediaIndex ?? []).map((m) => [m.fileId, m]));
  const mediaByKey = new Map(mediaById);
  for (const m of ctx.mediaIndex ?? []) if (m.type === "url" && m.url && !mediaByKey.has(m.url)) mediaByKey.set(m.url, m);
  const knowledgeNodes = knowledgePages.map((k) => buildKnowledgeNode(k.page, mediaByKey));

  // 素材（素材つきのとき）: 各ノートの .jsonld と同じ決め方で、書き出したノートが使う素材を集める
  let binaries = new Map<string, Uint8Array>();
  const materialPathOf = new Map<string, string>();
  let materialNodes: Record<string, unknown>[] = [];
  let skippedMaterials = 0;
  let placedMaterials = 0;
  let placedBytes = 0;
  if (options.materials) {
    const usedBy = new Map<string, { entry: MediaIndexEntry; noteIds: Set<string> }>();
    for (const b of built) {
      let assets: { fileId: string }[] = [];
      try {
        assets = collectNoteProvExtras({
          doc: b.doc,
          noteId: b.noteId,
          captureIndex: ctx.captureIndex ?? null,
          mediaIndex: ctx.mediaIndex ?? null,
          noteIndex: index,
        }).assets ?? [];
      } catch (e) {
        console.warn(`[prov-export] failed to collect the materials of ${b.noteId}:`, e);
      }
      for (const a of assets) {
        const entry = mediaById.get(a.fileId);
        // IRI にできない ID の素材は載せない（索引の組み立てごと止まらないように）
        if (!entry || !isIriSafeId(a.fileId)) continue;
        const row = usedBy.get(a.fileId) ?? { entry, noteIds: new Set<string>() };
        row.noteIds.add(b.noteId);
        usedBy.set(a.fileId, row);
      }
    }
    // ナレッジの派生元のうち素材の索引にあるもの（pdf:<fileId> など）も、ノートが使う素材と同じ集め方に足す
    for (const k of knowledgePages) {
      for (const fileId of knowledgeMaterialIds(k.page.doc, mediaByKey)) {
        const entry = mediaById.get(fileId);
        if (!entry || !isIriSafeId(fileId)) continue;
        // ゴミ箱の素材は、派生元としてだけでは入れない（ノートが今も使っている分は上で拾っている）
        if (isTrashedMedia(entry) && !usedBy.has(fileId)) continue;
        const row = usedBy.get(fileId) ?? { entry, noteIds: new Set<string>() };
        row.noteIds.add(k.page.id);
        usedBy.set(fileId, row);
      }
    }
    const collected = await collectMaterialFiles(usedBy, options.materials, (done, total) =>
      options.onProgress?.({ phase: "materials", done, total }),
    );
    binaries = collected.binaries;
    for (const [path, text] of collected.texts) files.set(path, text);
    materialNodes = buildMaterialIndexNodes(collected.rows);
    skippedMaterials = collected.skipped;
    placedMaterials = collected.placed;
    placedBytes = collected.placedBytes;
    for (const row of collected.rows) if (row.file) materialPathOf.set(row.entry.fileId, row.file);
  } else if (knowledgePages.length > 0) {
    // 素材のファイルを選んでいなくても、ナレッジが元にした素材は名前と種類だけ載せる。
    // ノートは自分の .jsonld に素材の Entity を持つが、ナレッジの行は index.jsonld にしか無いので、
    // ここで載せないと「元にした資料」の線の相手が ID だけになり、何の資料か分からない
    const usedBy = new Map<string, { entry: MediaIndexEntry; noteIds: Set<string> }>();
    for (const k of knowledgePages) {
      for (const fileId of knowledgeMaterialIds(k.page.doc, mediaByKey)) {
        const entry = mediaById.get(fileId);
        if (!entry || !isIriSafeId(fileId)) continue;
        // ゴミ箱の素材は、派生元としてだけでは入れない（ノートが今も使っている分は上で拾っている）
        if (isTrashedMedia(entry) && !usedBy.has(fileId)) continue;
        const row = usedBy.get(fileId) ?? { entry, noteIds: new Set<string>() };
        row.noteIds.add(k.page.id);
        usedBy.set(fileId, row);
      }
    }
    materialNodes = buildMaterialIndexNodes(
      [...usedBy.values()].map((u) => ({
        entry: u.entry,
        usedBy: [...u.noteIds],
        notIncluded: u.entry.type === "url" ? ("url" as const) : ("not-selected" as const),
      })),
    );
  }

  // Markdown: ZIP に入れた素材の URL を、ZIP の中のファイルへの相対リンクにする
  for (const { path, markdown } of markdownFiles) files.set(path, rewriteMaterialLinks(markdown, materialPathOf));

  files.set(
    PROV_ZIP_INDEX,
    JSON.stringify(buildIndexJsonLd(items, failures, now.toISOString(), materialNodes, knowledgeNodes), null, 2),
  );
  return {
    files,
    binaries,
    materials: binaries.size + placedMaterials,
    placedBytes,
    skippedMaterials,
    exported: built.length,
    failed: failures.length,
    plans,
    knowledge: knowledgePages.length,
  };
}

/** ノートの中の素材 URL（media-server:// / file-media:// / local-media://） */
const MEDIA_URL_GLOBAL = /(?:media-server|file-media|local-media):\/\/([^\s"'()<>?#\\]+)/g;

function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 文中の画像の行き先（sanitize-blocks.ts の `![名前](media:<素材 id>)`）。本文の media: の文字は対象にしない */
const INLINE_MEDIA_IMAGE = /(?<!\\)(!\[(?:\\.|[^\]\\\n])*\]\()media:([^()\s\\]+)(?=\))/g;

/**
 * Markdown の中の素材 URL を、ZIP の中のファイルへの相対リンク（notes/ から見た ../materials/…）にする。
 * ZIP に入れなかった素材はそのまま残す。パスは URL として符号化する（括弧や空白でリンクが途切れないように）。
 */
export function rewriteMaterialLinks(markdown: string, pathOf: Map<string, string>): string {
  if (pathOf.size === 0) return markdown;
  const linkTo = (raw: string): string | null => {
    const path = pathOf.get(decodeId(raw));
    if (!path) return null;
    const encoded = path
      .split("/")
      .map((seg) => encodeURIComponent(seg).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
      .join("/");
    return `../${encoded}`;
  };
  return markdown
    .replace(MEDIA_URL_GLOBAL, (whole, raw: string) => linkTo(raw) ?? whole)
    .replace(INLINE_MEDIA_IMAGE, (whole, head: string, raw: string) => {
      const link = linkTo(raw);
      return link ? head + link : whole;
    });
}
