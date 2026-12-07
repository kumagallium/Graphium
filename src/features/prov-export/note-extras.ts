// ──────────────────────────────────────────────
// ノートの PROV 書き出しに渡す付属情報の収集（純関数）
//
// doc（保存済みノート）・メモ一覧・素材の索引・計画の表から、buildNoteProvJsonLd の
// 入力 NoteProvExtras を作る。I/O（ファイルや索引の読み込み）は呼び出し側が済ませて渡す。
// DOM / React / Node 固有 API に依存しない（MCP サーバーの Node からも呼ぶ）。
// ──────────────────────────────────────────────

import type { GraphiumDocument, TableSource } from "../../lib/document-types";
import type { BlockLink } from "../block-link/link-types";
import type { CaptureIndex } from "../mobile-capture/capture-store";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { isLinkedEntry, sanitizeMediaLink } from "../linked-files/link-url";
import { noteLinkKind } from "../../lib/note-link-kind";
import { parseExternalSource, type ExternalSourceKind } from "../network-graph/external-source";
import { splitMemoBodyAndSource } from "../mobile-capture/memo-insert";
import { collectOperationRows, findPlanNotesOf, normalizeOperationName } from "../network-graph/plan-flow";
import type {
  AssetExportEntry,
  ChatExportEntry,
  MemoExportEntry,
  NoteProvExtras,
} from "./note-export";
import { stripDocKeyPrefix } from "./note-export";
import { collectQuoteBlockIds, liveMemoQuoteEntries } from "../memo-quote/memo-quote";
import type { WikiEntityInfo } from "./export-jsonld";

export type CollectNoteProvExtrasInput = {
  doc: GraphiumDocument;
  noteId: string;
  /** メモ（captures.json）。無ければメモは出さない */
  captureIndex?: CaptureIndex | null;
  /** 素材の索引。配列でも fileId → エントリの Map でもよい */
  mediaIndex?: MediaIndexEntry[] | Map<string, MediaIndexEntry> | null;
  /** 知見リンクの表示名（title）を引くために使う */
  wikiEntities?: WikiEntityInfo[];
  /** 書き出す人（メモ・チャットの Agent に使う） */
  identity?: { name?: string; email?: string };
  /** ノートの索引（noteLinks の相手の種類と題を引く）。未指定なら planContext.index を使う */
  noteIndex?: GraphiumIndex | null;
  /** 計画の線の名前（実績）を引くための材料。無ければ edgeLabelForLink は作らない */
  planContext?: {
    index: GraphiumIndex | null;
    /** 計画ノート ID → 計画ノートの doc */
    planDocs: Map<string, GraphiumDocument>;
  };
  /**
   * 素材に指定した元データ（リンクした素材）を来歴に含めるか。既定は含める。
   * 共有フォルダの読める写しでは切る（本文で引用していないファイルの名前と場所を、共有先へ出さない）
   */
  includeSourceData?: boolean;
};

/** media-server:// / file-media:// / local-media:// から fileId を取り出す（既定の resolveFileId） */
const MEDIA_URL_RE = /^(?:media-server|file-media|local-media):\/\/([^?#]+)/;

function defaultResolveFileId(url: string): string | null {
  const m = MEDIA_URL_RE.exec(url);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

function toMediaMap(index: CollectNoteProvExtrasInput["mediaIndex"]): Map<string, MediaIndexEntry> {
  if (!index) return new Map();
  if (index instanceof Map) return index;
  return new Map(index.map((e) => [e.fileId, e]));
}

/** 素材に指定した元データの fileId。リンクした素材で、索引にあるものだけ */
function sourceDataIdsOf(e: MediaIndexEntry, media: Map<string, MediaIndexEntry>): string[] {
  const ids = (e.derivedFromAssets ?? []).filter((id): id is string => {
    if (typeof id !== "string" || id === e.fileId) return false;
    const parent = media.get(id);
    return !!parent && isLinkedEntry(parent);
  });
  return [...new Set(ids)];
}

function toAssetEntry(e: MediaIndexEntry, derivedFrom: string[]): AssetExportEntry {
  // 控えは細工されうるので、形と URL の一致を確かめて整えた値だけ出す
  const clean = isLinkedEntry(e) ? sanitizeMediaLink(e.link) : null;
  // 履歴は書き出さない
  const link = clean
    ? { placeId: clean.placeId, relPath: clean.relPath, size: clean.size, mtimeMs: clean.mtimeMs, recordedAt: clean.recordedAt }
    : null;
  return {
    fileId: e.fileId,
    type: e.type,
    ...(e.name ? { name: e.name } : {}),
    ...(e.url ? { url: e.url } : {}),
    ...(e.mimeType ? { mimeType: e.mimeType } : {}),
    ...(e.sourceInfo ? { sourceInfo: e.sourceInfo } : {}),
    ...(link ? { link } : {}),
    ...(derivedFrom.length > 0 ? { derivedFrom } : {}),
  };
}

/**
 * 素材の fileId をそのまま持つ出どころの種類（"pdf:<fileId>" など）。@ で引いた素材の記録は
 * この形で knowledgeLinks に入る（block-link/mention-insert.ts の insertAssetMention）。
 * 種類の一覧は network-graph/external-source.ts。url: は URL、chat: / memo: / shared: は素材でないので入れない
 */
const ASSET_SOURCE_KINDS: ReadonlySet<ExternalSourceKind> = new Set<ExternalSourceKind>([
  "pdf",
  "document",
  "data",
  "image",
  "conversation",
]);

const nfc = (s: string) => s.normalize("NFC").trim();

/** インライン内容の青い `@ラベル` を集める（別のスタイルで分かれた青文字はつなげて読む） */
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

/**
 * 本文（子ブロックと表のセルを含む）に入っている青い `@ラベル`。
 * 読み方は block-link/mention-paste.ts の mentionLabelsInBlock と同じ（保存のときに本文から消えた
 * つながりを外す note-link-cleanup.ts が使うもの）。あちらは @ メニューや全文の索引まで読み込むので、
 * MCP からも呼ぶこのファイルには持ち込まず、同じ読み方を小さく書いている
 */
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

/**
 * doc とその周辺の索引から NoteProvExtras を集める。
 *
 * - sources: sourceUrl→url / sourcePdfFileId→pdf / sourceDocumentFileId→document /
 *   sourceTextFileId→text / derivedFromNoteId→note / templateFrom→template /
 *   forkedFrom→shared / importSource→import
 * - influences: citedAssetFileIds→asset / 先頭ページの knowledgeLinks のうちナレッジへのリンク→wiki
 *   （ふつうのノートの knowledgeLinks には @ でつないだふつうのノートと、@ で引いた素材の記録も入る。
 *   前者は references に回す。後者は素材として出す — citedAssetFileIds に無ければ、ここで素材の影響に足す。
 *   ナレッジのページとスキルの knowledgeLinks は、今までどおりすべて影響として出す）
 * - memos: archived / deleted を除く。このノートのメモ、このノートが参照する素材のメモ、
 *   このノートに挿入済みのメモ
 * - assets: ノートが参照する素材（引用・出典・メディアの使用・メモの出典素材）のうち索引にあるもの
 * - tableMeta / chats / folders / partOfPlanNoteId / modifiedAt は doc からそのまま
 *
 * - references: doc.noteLinks のうち向きの無い「つながり」（本文の @・貼り付けたリンク・表の行に
 *   紐付けた既存ノート）と、knowledgeLinks のうち索引でふつうのノートと分かった相手。
 *   派生（wasDerivedFrom）や影響とは読ませない。knowledgeLinks だけにある相手の題は、本文に
 *   その `@題` が残っているか、表の行に紐付いているときだけ付ける（本文から消した @ の相手の題を、
 *   共有フォルダの読める写しへ出さないため。確かめられない相手は、これまでと同じく ID だけで出る）。
 *
 * noteLinks は派生（このノートから作った子ノート。相手の derivedFromNoteId がこのノート）と
 * つながりが同じ形で混ざる。子ノートは相手側の wasDerivedFrom で出るので references には入れない
 * （向きが逆になるため）。親は derivedFromNoteId で出る。
 * 相手の種類は索引の derivedFromNoteId で決めるので、索引が無い・索引に相手が無いときは出さない。
 * ゴミ箱の相手は除く（アーカイブは除かない）。
 */
export function collectNoteProvExtras(input: CollectNoteProvExtrasInput): NoteProvExtras {
  const { doc, noteId } = input;
  const page = doc.pages?.[0];
  const media = toMediaMap(input.mediaIndex);
  const extras: NoteProvExtras = {};

  // ── 時刻・フォルダ・計画への所属 ──
  if (doc.modifiedAt) extras.modifiedAt = doc.modifiedAt;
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
  // 同じ (kind, id) は 1 つに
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
  // ふつうのノートの knowledgeLinks には、ナレッジへのリンクのほかに、本文の @ でつないだふつうのノートと、
  // @ で引いた素材（"pdf:<fileId>" のような接頭辞つきの ID）の記録も入る。影響として出すのはナレッジだけ:
  //   - 素材の記録は、素材の影響として出す。citedAssetFileIds にあれば上で出ているので足さない。
  //     無ければここで足す（古いノートで、素材への線がここにしか残っていない場合を落とさない）
  //   - 索引でふつうのノートと分かった相手は、向きの無いつながり（references）に回す
  //   - それ以外（ナレッジ、索引が無い・索引に相手が無くて見分けられない相手、url: / chat: などの
  //     素材でない接頭辞）は、今までどおり影響として出す
  // ナレッジのページとスキルは見分けない（ナレッジのページの knowledgeLinks は出典の引用で、
  // 相手のノートや資料から影響を受けている。今までどおり、すべて影響として出す）
  const classifyTargets = !doc.wikiMeta && !doc.skillMeta && (doc.source ?? "human") === "human";
  const refIndex = input.noteIndex ?? input.planContext?.index ?? null;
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
      // 索引に無い相手は派生かつながりか決められないので出さない。ゴミ箱の相手も出さない
      if (!entry || entry.deletedAt) return;
      if (noteLinkKind(noteId, entry.derivedFromNoteId) === "derivation") return;
      seenRef.add(target);
      references.push({ id: target, ...(withTitle && entry.title ? { label: entry.title } : {}) });
    };
    for (const link of doc.noteLinks ?? []) addReference(link.targetNoteId, true);
    // noteLinks に書かれず knowledgeLinks だけに残っている、ふつうのノートへの線も拾う。
    // 線の記録は、本文から @ の文字を消しても残る。題を付けるのは、本文にその `@題` が残っているか、
    // 表の行に紐付いているときだけ（確かめられない相手は、これまでの影響と同じく ID だけで出る）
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

  // ── 表の名前と取り込み元 ──
  const tableMeta: NonNullable<NoteProvExtras["tableMeta"]> = {};
  for (const [blockId, meta] of Object.entries(page?.tableMeta ?? {})) {
    const caption = meta?.caption?.trim();
    const source: TableSource | undefined = meta?.source;
    if (!caption && !source) continue;
    tableMeta[blockId] = { ...(caption ? { caption } : {}), ...(source ? { source } : {}) };
  }
  if (Object.keys(tableMeta).length > 0) extras.tableMeta = tableMeta;

  // ── チャット ──
  const chats: ChatExportEntry[] = (doc.chats ?? [])
    .filter((c) => (c.messages?.length ?? 0) > 0)
    .map((c) => ({
      id: c.id,
      ...(c.scopeBlockId ? { scopeBlockId: c.scopeBlockId } : {}),
      scopeType: c.scopeType,
      ...(c.generatedBy?.model ? { model: c.generatedBy.model } : {}),
      messages: c.messages.map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp })),
    }));
  if (chats.length > 0) extras.chats = chats;

  // ── 素材（ノートが参照するもの）──
  const ownKey = stripDocKeyPrefix(noteId);
  // 1 パス目: ノートが参照する素材だけで確定する（メモの採否に使う）
  const referenced = new Set<string>();
  for (const id of doc.citedAssetFileIds ?? []) referenced.add(id);
  for (const id of [doc.sourcePdfFileId, doc.sourceDocumentFileId, doc.sourceTextFileId]) {
    if (id) referenced.add(id);
  }
  for (const [fileId, entry] of media) {
    if (entry.usedIn?.some((u) => stripDocKeyPrefix(u.noteId) === ownKey)) referenced.add(fileId);
  }

  // ── メモ（archived / deleted は除く）──
  // 2 パス目: referenced は動かさない（captures の並び順に依存させない）。
  // 採用メモの出典素材は assets 用の別集合に入れる
  const extraAssets = new Set<string>();
  const memos: MemoExportEntry[] = [];
  // 本文の引用ブロック（memoQuotes）に紐づいているメモ。このノートに挿入されたメモとして拾う
  // （usedIn が無い古い /memo ピッカー挿入分でも、新しく紐づけたものは拾える）。
  // 本文に引用ブロックが無いもの（消した・段落などに変えた）は除く
  const quotedMemoIds = new Set(
    liveMemoQuoteEntries(page?.memoQuotes, collectQuoteBlockIds(page?.blocks ?? [])).map(([, ref]) => ref.captureId),
  );
  for (const c of input.captureIndex?.captures ?? []) {
    if (c.archivedAt || c.deletedAt) continue;
    const usedInThisNote =
      (c.usedIn ?? []).some((u) => stripDocKeyPrefix(u.noteId) === ownKey) || quotedMemoIds.has(c.id);
    const ownNote = !!c.sourceNote && stripDocKeyPrefix(c.sourceNote.fileId) === ownKey;
    const ofReferencedAsset = !!c.sourceAsset && referenced.has(c.sourceAsset.fileId);
    if (!usedInThisNote && !ownNote && !ofReferencedAsset) continue;
    memos.push({
      id: c.id,
      text: c.text,
      createdAt: c.createdAt,
      ...(c.modifiedAt ? { modifiedAt: c.modifiedAt } : {}),
      edited: (c.editHistory?.length ?? 0) > 0,
      ...(c.createdBy ? { createdBy: c.createdBy } : {}),
      ...(c.sourceNote
        ? {
            sourceNote: {
              fileId: c.sourceNote.fileId,
              ...(c.sourceNote.blockId ? { blockId: c.sourceNote.blockId } : {}),
              ...(c.sourceNote.blockText ? { blockText: c.sourceNote.blockText } : {}),
            },
          }
        : {}),
      ...(c.sourceEdge
        ? {
            sourceEdge: {
              graph: c.sourceEdge.graph,
              from: c.sourceEdge.from,
              to: c.sourceEdge.to,
              ...(c.sourceEdge.fromLabel ? { fromLabel: c.sourceEdge.fromLabel } : {}),
              ...(c.sourceEdge.toLabel ? { toLabel: c.sourceEdge.toLabel } : {}),
            },
          }
        : {}),
      ...(c.sourceAsset
        ? {
            sourceAsset: {
              fileId: c.sourceAsset.fileId,
              type: c.sourceAsset.type,
              ...(typeof c.sourceAsset.pageNumber === "number" ? { pageNumber: c.sourceAsset.pageNumber } : {}),
              ...(c.sourceAsset.quote?.exact ? { quote: c.sourceAsset.quote } : {}),
            },
          }
        : {}),
      ...(c.generatedBy
        ? {
            generatedBy: {
              activity: c.generatedBy.activity,
              ...(c.generatedBy.sourceFileId ? { sourceFileId: c.generatedBy.sourceFileId } : {}),
              ...(c.generatedBy.model ? { model: c.generatedBy.model } : {}),
              ...(c.generatedBy.edited ? { edited: true as const } : {}),
            },
          }
        : {}),
      usedInThisNote,
      // 選んだ文（quote）を持つメモは、本文の出典行を消しても引用メモのまま
      isQuote: !!c.sourceAsset && (!!c.sourceAsset.quote?.exact || splitMemoBodyAndSource(c.text).source !== null),
    });
    // 書き出すメモの出典素材も、素材として添える
    if (c.sourceAsset) extraAssets.add(c.sourceAsset.fileId);
    // 紙の写真から読んだメモは、読んだ写真も添える（メモの wasDerivedFrom の先）
    if (c.generatedBy?.sourceFileId) extraAssets.add(c.generatedBy.sourceFileId);
  }
  if (memos.length > 0) extras.memos = memos;

  // 元データに指定したリンクした素材も、素材として添える。抽出画像の元 PDF など、ほかの派生元は
  // 添えない（本文で引用していない素材の名前や出典を、来歴に増やさない）
  const includeSourceData = input.includeSourceData !== false;
  const assetIds = new Set([...referenced, ...extraAssets]);
  const assets: AssetExportEntry[] = [];
  for (const fileId of assetIds) {
    const entry = media.get(fileId);
    if (!entry) continue;
    const sourceData = includeSourceData ? sourceDataIdsOf(entry, media) : [];
    assets.push(toAssetEntry(entry, sourceData));
    for (const parentId of sourceData) assetIds.add(parentId);
  }
  if (assets.length > 0) extras.assets = assets;

  // ── メディア URL → fileId ──
  extras.resolveFileId = defaultResolveFileId;

  // ── 書き出す人 ──
  if (input.identity && (input.identity.name || input.identity.email)) {
    extras.humanAgent = {
      ...(input.identity.name ? { name: input.identity.name } : {}),
      ...(input.identity.email ? { email: input.identity.email } : {}),
    };
  }

  // ── 計画の線の名前（実績）──
  const planContext = input.planContext;
  if (planContext?.index) {
    const index = planContext.index;
    const plans = findPlanNotesOf(index, noteId);
    if (plans.length > 0) {
      const rowsByPlan = new Map<string, ReturnType<typeof collectOperationRows>>();
      const rowsOf = (planId: string) => {
        let rows = rowsByPlan.get(planId);
        if (!rows) {
          const planDoc = planContext.planDocs.get(planId);
          rows = planDoc ? collectOperationRows(planDoc, index) : [];
          rowsByPlan.set(planId, rows);
        }
        return rows;
      };
      extras.edgeLabelForLink = (link: BlockLink) => {
        if (!link.targetNoteId) return undefined;
        for (const plan of plans) {
          const rows = rowsOf(plan.noteId);
          const rowB = rows.find((r) => r.noteId === noteId);
          const rowA = rows.find((r) => r.noteId === link.targetNoteId);
          if (!rowA || !rowB) continue;
          const name = rowB.inputLabels?.[normalizeOperationName(rowA.name)];
          if (name) return name;
        }
        return undefined;
      };
    }
  }

  return extras;
}
