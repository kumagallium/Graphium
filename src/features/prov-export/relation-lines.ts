// ──────────────────────────────────────────────
// PROV の書き出しの「ノート間・出典の線」を、関係（Relation）から組み立てる（純関数）
//
// ノートの保存データから線を取り出すのは features/relations/extract-note-relations.ts の 1 関数。
// ここはその結果を、書き出しの形に並べ直すだけ。取り出す側は畳まない・絞らないので、
// 書き出しの決まり（先頭ページだけ・重複と自分宛を除く・派生の子や索引に無い相手を除く・
// 並び順・label の付け方）はここで持つ。
//   - 1 ノートの付属情報（NoteProvExtras）の sources・influences・references・partOfPlanNoteId・folders
//   - 一括書き出し（index.jsonld）の線（派生・参照・影響）
// DOM / React / Node 固有 API に依存しない（MCP サーバーの Node からも呼ぶ）。
// ──────────────────────────────────────────────

import type { GraphiumDocument } from "../../lib/document-types";
import { noteLinkKind } from "../../lib/note-link-kind";
import type { Relation } from "../../lib/prov-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { parseExternalSource, type ExternalSourceKind } from "../network-graph/external-source";
import { extractNoteRelations } from "../relations/extract-note-relations";
import type { WikiEntityInfo } from "./export-jsonld";
import type { NoteProvExtras } from "./note-export";
import { legacyNoteEdges, legacyProvLines } from "./relation-lines-legacy";
import { ownGet } from "../../lib/own-table";
import { normalizeNfc } from "../../lib/normalize-text";

/** 関係の相手の ID（ノート・素材など ID を持つ端） */
const idOf = (r: { to: object }): string => (r.to as unknown as { id: string }).id;

/** 先頭ページだけを読むための絞り込み（pageIndex を持たない欄は通す） */
const onFirstPage = (r: Relation) => r.pageIndex === undefined || r.pageIndex === 0;

/** 関係の「元の文字列」。接頭辞つきは rawId、そうでなければノートの ID */
const rawTarget = (r: Relation): string => (r.attrs?.rawId as string | undefined) ?? (r.to.kind === "note" ? r.to.id : "");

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

const nfc = (s: string) => normalizeNfc(s).trim();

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
 * MCP からも呼ぶこのファイルには持ち込まず、同じ読み方を小さく書いている。
 * 本文の読み取りで、関係の抽出の対象ではない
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

// ── 0. 形の判定 ──

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const absent = (v: unknown) => v === undefined || v === null;
/** 無い（undefined・null）か、空でない文字列。書き換え前が truthy で読む ID の欄の、新旧で結果が同じになる形 */
const idOrAbsent = (v: unknown) => absent(v) || (typeof v === "string" && v !== "");
/** 無いか、文字列。label に使う控え（書き換え前は truthy なら値をそのまま label にする） */
const textOrAbsent = (v: unknown) => absent(v) || typeof v === "string";
/**
 * 無いか、配列で、要素がすべて ok。穴のある配列（疎配列）は整っていない扱いにする
 * （every は穴を飛ばすが、書き換え前の for…of は穴を undefined として読む。JSON からは作れない形）
 */
const listOf = (v: unknown, ok: (el: unknown) => boolean) => {
  if (absent(v)) return true;
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) {
    if (!(i in v) || !ok(v[i])) return false;
  }
  return true;
};
/** 無いか、オブジェクトで、中身が ok */
const objOf = (v: unknown, ok: (o: Rec) => boolean) => absent(v) || (isObj(v) && ok(v));

/**
 * 関係の欄の形が整っているか。true の文書だけ、関係の抽出（新しい経路）で線を組む。
 * false なら、書き換え前の読み方（relation-lines-legacy.ts）のまま。
 *
 * 保守的に判定する。新しい経路と前の経路で出力（例外の出方を含む）が変わりうる形を 1 つでも含めば false:
 * - 配列のはずの欄（noteLinks・noteContexts・citedAssetFileIds・pages・各ページの knowledgeLinks・provLinks）が
 *   無い以外で配列でない／要素がオブジェクトでない（文字列の欄を 1 文字ずつ読む・null で例外になる、など）
 * - ID の欄（derivedFromNoteId・partOfPlanNoteId・出どころの 4 欄・templateFrom の 3 つの ID・forkedFrom.sharedId・
 *   importSource.contentHash・リンクの targetNoteId / targetEntityId・citedAssetFileIds と noteContexts の要素）が、
 *   無い（undefined・null。citedAssetFileIds の要素は不可）か空でない文字列以外（空文字は、
 *   templateFrom では ?? と || で選び方が分かれる。文字列でない値は新しい経路が飛ばす）
 * - templateFrom・forkedFrom・importSource・ページ・tableMeta とその noteLinks がオブジェクトでない
 * - label に使う控え（sourceTitle・sourcePdfName・sourceDocumentName・templateFrom.title・importSource.path・
 *   targetNoteTitle）が文字列でない
 * noteId を渡したときは、文字列であること。索引・素材の索引・ナレッジの一覧は、新旧とも同じコードで読むので見ない
 */
export function hasWellFormedRelationFields(doc: GraphiumDocument, noteId?: string): boolean {
  if (noteId !== undefined && typeof noteId !== "string") return false;
  if (!isObj(doc)) return false;
  const d = doc as unknown as Rec;
  const link = (idKeys: string[], textKeys: string[]) => (el: unknown) =>
    isObj(el) && idKeys.every((k) => idOrAbsent(ownGet(el, k))) && textKeys.every((k) => textOrAbsent(ownGet(el, k)));
  const single = (v: unknown) => typeof v === "string" && v !== "";

  if (!["derivedFromNoteId", "partOfPlanNoteId", "sourceUrl", "sourcePdfFileId", "sourceDocumentFileId", "sourceTextFileId"].every((k) => idOrAbsent(ownGet(d, k)))) return false;
  if (!["sourceTitle", "sourcePdfName", "sourceDocumentName"].every((k) => textOrAbsent(ownGet(d, k)))) return false;
  if (!objOf(d.templateFrom, (t) => ["sharedId", "userTemplateId", "officialTemplateId"].every((k) => idOrAbsent(ownGet(t, k))) && textOrAbsent(t.title))) return false;
  if (!objOf(d.forkedFrom, (f) => idOrAbsent(f.sharedId))) return false;
  if (!objOf(d.importSource, (i) => idOrAbsent(i.contentHash) && textOrAbsent(i.path))) return false;
  if (!listOf(d.noteContexts, single)) return false;
  if (!listOf(d.citedAssetFileIds, single)) return false;
  if (!listOf(d.noteLinks, link(["targetNoteId"], []))) return false;
  const pageOk = (p: unknown) => {
    if (!isObj(p)) return false;
    if (!listOf(p.knowledgeLinks, link(["targetNoteId"], ["targetNoteTitle"]))) return false;
    if (!listOf(p.provLinks, link(["targetNoteId", "targetEntityId"], []))) return false;
    return objOf(p.tableMeta, (tm) => Object.values(tm).every((m) => objOf(m, (meta) => objOf(meta.noteLinks, () => true))));
  };
  return listOf(d.pages, pageOk);
}

// ── 1. ノート 1 件の付属情報の線 ──

export type ProvExtrasLines = Pick<NoteProvExtras, "sources" | "influences" | "references" | "partOfPlanNoteId" | "folders">;

export type ProvExtrasLinesInput = {
  doc: GraphiumDocument;
  noteId: string;
  /** 素材の索引（fileId → エントリ）。媒体の種類・名前を引く */
  media: Map<string, MediaIndexEntry>;
  /** ノートの索引（相手の種類と題を引く）。無ければ references は出さない */
  refIndex: GraphiumIndex | null;
  /** ナレッジのページの一覧（題を引く・ナレッジの相手を見分ける） */
  wikiEntities?: WikiEntityInfo[];
};

/**
 * 関係から、NoteProvExtras の sources・influences・references・partOfPlanNoteId・folders を作る。
 *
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
export function provExtrasLinesFromRelations(rels: Relation[], input: ProvExtrasLinesInput): ProvExtrasLines {
  const { doc, noteId, media } = input;
  const out: ProvExtrasLines = {};
  const at = (site: string) => rels.filter((r) => r.site === site);

  // ── フォルダ・計画への所属 ──
  const folders = at("doc.noteContexts")
    .map((r) => (r.to as { name: string }).name)
    .filter((f) => f.trim() !== "");
  if (folders.length > 0) out.folders = folders;
  const plan = at("doc.partOfPlanNoteId")[0];
  if (plan) out.partOfPlanNoteId = idOf(plan);

  // ── 出典・派生元 ──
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
  // 同じ (kind, id) は 1 つに
  const seenSource = new Set<string>();
  const uniqueSources = sources.filter((s) => {
    const key = `${s.kind}\u0000${s.id}`;
    if (seenSource.has(key)) return false;
    seenSource.add(key);
    return true;
  });
  if (uniqueSources.length > 0) out.sources = uniqueSources;

  // ── 影響（@ 引用した素材・知識層リンク）──
  const citedIds = at("doc.citedAssetFileIds").map((r) => (r.to.kind === "external" ? String(r.attrs?.rawId) : idOf(r)));
  const influences: NonNullable<ProvExtrasLines["influences"]> = [];
  for (const fileId of citedIds) {
    const entry = media.get(fileId);
    influences.push({ kind: "asset", id: fileId, ...(entry?.type ? { type: entry.type } : {}), ...(entry?.name ? { label: entry.name } : {}) });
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
  const indexById = input.refIndex ? new Map(input.refIndex.notes.map((n) => [n.noteId, n])) : null;
  const wikiEntityIds = new Set((input.wikiEntities ?? []).map((w) => w.id));
  const citedAssets = new Set(citedIds);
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
    const title = (r.attrs?.targetNoteTitle as string | undefined) || input.wikiEntities?.find((w) => w.id === target)?.title;
    influences.push({ kind: "wiki", id: target, ...(title ? { label: title } : {}) });
  }
  if (influences.length > 0) out.influences = influences;

  // ── ノート間のつながり（向きの無い参照）──
  // noteLinks は派生（このノートから作った子ノート。相手の derivedFromNoteId がこのノート）と
  // つながりが同じ形で混ざる。子ノートは相手側の wasDerivedFrom で出るので入れない（向きが逆になるため）。
  // 相手の種類は索引の derivedFromNoteId で決めるので、索引が無い・索引に相手が無いときは出さない。
  // ゴミ箱の相手は除く（アーカイブは除かない）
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
    // noteLinks に書かれず knowledgeLinks だけに残っている、ふつうのノートへの線も拾う。
    // 線の記録は、本文から @ の文字を消しても残る。題を付けるのは、本文にその `@題` が残っているか、
    // 表の行に紐付いているときだけ（確かめられない相手は、これまでの影響と同じく ID だけで出る）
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

/**
 * ノートから関係を取り出して、付属情報の線を作る（collectNoteProvExtras が使う）。
 * 関係の欄の形が整っていない文書は、書き換え前の読み方のまま（hasWellFormedRelationFields）
 */
export function collectProvExtrasLines(input: ProvExtrasLinesInput): ProvExtrasLines {
  if (!hasWellFormedRelationFields(input.doc, input.noteId)) return legacyProvLines(input);
  return provExtrasLinesFromRelations(extractNoteRelations(input.noteId, input.doc), input);
}

// ── 2. 一括書き出し（index.jsonld）の線 ──

export type BulkEdges = { derivedFrom: string[]; references: string[]; influencedBy: string[] };

/**
 * 関係から、index.jsonld に書く 1 ノートの線を作る。
 * - 派生元（prov:wasDerivedFrom）: 自分宛なら出さない
 * - 参照（dcterms:references）: noteLinks と knowledgeLinks（全ページ）。自分宛と派生の子（相手の派生元が自分。
 *   子の側の wasDerivedFrom に任せる）を除き、Set で畳む。派生元でもある相手は参照から外す
 * - 影響（prov:wasInfluencedBy）: provLinks の informed_by で、相手の出力（targetEntityId）まで分かる他ノート宛だけ
 * - ノートでない相手（data: / pdf: / url: などの接頭辞つき。ノートの ID は「:」を持たない）と、
 *   IRI にできない ID（孤立サロゲート）は 3 つとも外す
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
