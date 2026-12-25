// export_prov の本体: ノートの PROV-DM（W3C PROV JSON-LD）を組む。
//
// scope = "note": 1 件のノート（buildNoteProvJsonLd。メモ・素材・フォルダ・出典なども含む）
// scope = "plan": 計画ノートと工程ノート（入れ子も）をまとめた計画の PROV（buildPlanProvJsonLd）
// 対象は pages[0]（Graphium の文書は 1 ページ）。DOM には依存しない（MCP bundle は Node で動く）。
// バレル（prov-generator/index.ts）は通さず、個別ファイルから import する。

import type { GraphiumDocument } from "../lib/document-types";
import type { GraphiumIndex } from "../features/navigation/index-file";
import { syncLocale } from "../i18n";
import { generateProvDocument } from "../features/prov-generator/generator";
import { pageToGeneratorInput } from "../features/prov-generator/page-input";
import { buildNoteProvJsonLdText } from "../features/prov-export/note-jsonld-text";
import { collectNoteProvExtras } from "../features/prov-export/note-extras";
import { noteIriOf } from "../features/prov-export/note-export";
import { buildPlanProvJsonLd, type PlanProvExportInput } from "../features/prov-export/plan-export";
import { collectOperationRows, findPlanNotesOf } from "../features/network-graph/plan-flow";
import { isPlanNote } from "../features/note-context/reserved-folders";
import { readCaptureIndex } from "./captures";
import { readMediaIndex } from "./sources";
import { hiddenRefs, withoutHiddenMemoRefs, withoutHiddenRefs } from "./trashed-links";
import { readNote, readNoteIndex } from "./vault";

export type ExportProvScope = "note" | "plan";

export type ExportProvOptions = {
  /** 省略時: 対象が計画ノートなら plan、それ以外は note */
  scope?: ExportProvScope;
  /** チャットを含めるか（既定 false） */
  includeChats?: boolean;
  /** 本文（ノート全文）を含めるか（既定 true） */
  includeBody?: boolean;
  /** vault のルート。指定すると索引・メモ・素材・工程ノートを読む。省略時は doc 単体から組む */
  root?: string;
};

/** 入れ子の工程ノートを読む深さの上限（plan-flow と同じ） */
const MAX_DEPTH = 8;

/** ファイル名・label 用の表示名。title が空なら noteId を使う（アプリ側も同じ規則） */
export function exportDisplayTitle(title: string | undefined | null, noteId: string): string {
  return title && title.trim() ? title : noteId;
}

/**
 * 要求された scope を、対象ノートの種別と突き合わせて決める。
 * 種別は索引のエントリ（kind）を優先し、エントリが無い・kind を持たない古い索引なら doc で見る
 * （MCP が書いたノートは索引に載るまで時間がかかる）。
 */
export function resolveExportScope(
  requested: ExportProvScope | undefined,
  noteId: string,
  index: GraphiumIndex | null,
  doc?: Pick<GraphiumDocument, "noteContexts" | "kind">,
): { scope: ExportProvScope } | { error: string } {
  // 明示した "plan" は、索引が読めないと種別を確かめられない
  if (requested === "plan" && !index && !doc) {
    return { error: "索引を読めません。Graphium を一度起動してください" };
  }
  const entry = index?.notes.find((n) => n.noteId === noteId);
  const isPlan = isPlanNote(entry?.kind ? entry : (doc ?? entry));
  if (!requested) return { scope: isPlan ? "plan" : "note" };
  if (requested === "plan" && !isPlan) {
    return {
      error:
        `scope: "plan" は計画ノートにだけ使えます: ${noteId}\n` +
        "このノートは計画ノートではありません。scope を省略するか \"note\" にしてください。",
    };
  }
  return { scope: requested };
}

function noteProvDoc(doc: GraphiumDocument) {
  const page = doc.pages?.[0];
  if (!page) return null;
  const provDoc = generateProvDocument({
    ...pageToGeneratorInput(page),
    documentProvenance: doc.documentProvenance,
  });
  return { page, provDoc };
}

/**
 * 計画ノートから工程ノートを読み、docs に集める（幅優先）。
 * 索引で計画ノートと分かる行ノートだけ再帰する。深さは plan-flow と同じ
 * （ルートの行ノート = 0、MAX_DEPTH まで。循環は processed で止める）。
 */
function loadPlanDocs(
  planId: string,
  rootDoc: GraphiumDocument,
  index: GraphiumIndex,
  root: string,
): Map<string, GraphiumDocument> {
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
          child = readNote(row.noteId, root) ?? undefined;
          if (!child) continue;
          docs.set(row.noteId, child);
        }
        if (planIds.has(row.noteId) && !processed.has(row.noteId) && depth < MAX_DEPTH) {
          processed.add(row.noteId);
          next.push({ doc: child, depth: depth + 1 });
        }
      }
    }
    queue = next;
  }
  return docs;
}

/** 指定のノートの点（外部の控え）と、そこを指す欄（rdfs:seeAlso・知らせの相手など）を落とす */
function withoutNotes(out: unknown, noteIds: string[]): unknown {
  if (noteIds.length === 0) return out;
  const iris = new Set(noteIds.map(noteIriOf));
  const gone = (v: unknown): boolean => !!v && typeof v === "object" && iris.has((v as { "@id"?: string })["@id"] ?? "");
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.filter((v) => !gone(v)).map(walk);
    if (!node || typeof node !== "object") return node;
    return Object.fromEntries(
      Object.entries(node).filter(([, v]) => !gone(v)).map(([k, v]) => [k, walk(v)]),
    );
  };
  return walk(out);
}

/** ノートの PROV-DM を JSON-LD の文字列（整形済み）で返す。ページが無ければ null */
export function buildProvJsonLdText(
  doc: GraphiumDocument,
  noteId: string,
  opts: ExportProvOptions = {},
): string | null {
  const page = doc.pages?.[0];
  if (!page) return null;
  // ラベルの無い名前などを毎回同じ言語で出す
  syncLocale("ja");

  const root = opts.root;
  const fullIndex = root ? readNoteIndex(root) : null;
  // ゴミ箱の題は書き出しに渡さない。エントリと deletedAt は残す（消すと「ふつうのノート」や
  // ゴミ箱の工程だと見分けられず、控えの題が出たり、生きた行として扱われたりする）
  const index = fullIndex
    ? { ...fullIndex, notes: fullIndex.notes.map((n) => (n.deletedAt ? { ...n, title: "" } : n)) }
    : null;
  const captureIndex = root ? withoutHiddenMemoRefs(readCaptureIndex(root), root) : null;
  // ゴミ箱の素材も名前と ID を出さないので、素材の一覧からも外す（「参照しない」は readMediaIndex が外す）
  const hidden = root ? hiddenRefs(root) : null;
  const mediaIndex = root && hidden ? new Map([...readMediaIndex(root)].filter(([id]) => !hidden.media(id))) : undefined;
  const sanitize = (d: GraphiumDocument) => (root && hidden ? withoutHiddenRefs(d, root, hidden) : d);
  const options = { includeBody: opts.includeBody ?? true, includeChats: opts.includeChats ?? false };

  const resolved = resolveExportScope(opts.scope, noteId, index, doc);
  if ("error" in resolved) throw new Error(resolved.error);

  if (resolved.scope === "plan" && root && index) {
    const saved = loadPlanDocs(noteId, doc, index, root);
    // 行のリンクは残して組み、できた出力から相手の ID を含む部分だけを落とす
    //（行そのものと「使えない行」の知らせは、今までどおり出すため）
    const docs = new Map([...saved].map(([id, d]) => [id, hidden ? withoutHiddenRefs(d, root, hidden, { keepRowLinks: true }) : d]));
    const hiddenRowNotes = [...docs.values()]
      .flatMap((d) => collectOperationRows(d, index))
      .map((row) => row.noteId)
      .filter((id): id is string => !!id && !!hidden?.ref(id));
    const notes: PlanProvExportInput["notes"] = new Map();
    for (const [id, d] of docs) {
      const built = noteProvDoc(d);
      if (!built) continue;
      notes.set(id, {
        provDoc: built.provDoc,
        title: exportDisplayTitle(d.title, id),
        page: built.page,
        hashPage: saved.get(id)?.pages?.[0],
        extras: collectNoteProvExtras({
          doc: d,
          noteId: id,
          captureIndex,
          mediaIndex,
          noteIndex: index,
          planContext: { index, planDocs: docs },
        }),
      });
    }
    const out = buildPlanProvJsonLd({ planNoteId: noteId, index, docs, notes, options });
    return JSON.stringify(withoutNotes(out, hiddenRowNotes), null, 2);
  }

  // note: このノートを工程に持つ計画ノートを読み、線の名前（実績）を引けるようにする
  const planDocs = new Map<string, GraphiumDocument>();
  if (root && index) {
    for (const p of findPlanNotesOf(index, noteId)) {
      const pd = readNote(p.noteId, root);
      if (pd) planDocs.set(p.noteId, sanitize(pd));
    }
  }
  return buildNoteProvJsonLdText(sanitize(doc), noteId, {
    captureIndex,
    mediaIndex,
    noteIndex: index,
    planContext: { index, planDocs },
    options,
    hashPage: page,
  });
}
