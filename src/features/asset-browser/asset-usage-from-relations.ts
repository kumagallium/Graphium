// 素材の使用先（素材の索引の usedIn の元）を、関係（Relation）から組み立てる（純関数）
//
// 前の読み方（media-index.ts の extractMediaFromBlocks・collectSourceAssetFileIdsFromDoc）は、
// 保存されたノートを自前で読んでいた。ここは extractNoteRelations の結果から、同じ出力を作る:
//   - mediaMapFromRelations: URL → blockId の Map（先頭ページだけ。Map の挿入順・blockId まで同じ）
//   - docRefIdsFromRelations: 文書単位の素材の参照（fileId・"url:<URL>"）の Set（挿入順まで同じ）
//   - hasWellFormedAssetUsageFields: 「抽出から組んだ結果が前の読み方と必ず同じになる」と言える形か
//
// このファイルは media-index.ts を import しない（循環を作らない）。
// 形が整っていない文書は、media-index.ts の collectAssetUsage が前の読み方へ回す。

import { collectChartAssetFileIds, parseChartBlockConfig } from "../../blocks/chart/chart-config";
import { parseDataTableSource } from "../../blocks/data-table/source";
import type { Relation } from "../../lib/prov-types";
import { parseConversationFileId } from "../../lib/conversation/types";
import { ownGet } from "../../lib/own-table";

// ──────────────────────────────────────────────
// 1. URL → blockId の Map（extractMediaFromBlocks の再現）
// ──────────────────────────────────────────────

type BlockNode = { id: string; urls: string[]; links: string[]; children: Map<number, BlockNode> };

/**
 * extractMediaFromBlocks(先頭ページのブロック) を、関係だけから作り直す（Map の並び順・blockId まで）。
 * 読み手の癖: 先頭ページだけ／ブロックを順に見て、素材ブロックの url は上書きで set／そのブロック直下の
 * リンク（direct）は未登録のときだけ set／そのあと子の結果を全部上書きで set（子の中も同じ規則）。
 * blockPath から木を組み直して同じ手順を踏む。
 */
export function mediaMapFromRelations(rels: Relation[]): Map<string, string> {
  const root = new Map<number, BlockNode>();
  for (const r of rels) {
    if (r.pageIndex !== 0) continue;
    const isUrl = r.site === "block.props.url";
    const isLink = r.site === "block.inlineLink" && r.attrs?.direct === true;
    if (!isUrl && !isLink) continue;
    const path = r.attrs?.blockPath as number[];
    let level = root;
    let node: BlockNode | undefined;
    for (const i of path) {
      node = level.get(i);
      if (!node) level.set(i, (node = { id: "", urls: [], links: [], children: new Map() }));
      level = node.children;
    }
    node!.id = r.from.kind === "block" ? r.from.id : "";
    if (r.to.kind !== "url") continue;
    const url = r.to.url;
    (isUrl ? node!.urls : node!.links).push(url);
  }
  const build = (level: Map<number, BlockNode>): Map<string, string> => {
    const map = new Map<string, string>();
    for (const i of [...level.keys()].sort((x, y) => x - y)) {
      const node = level.get(i)!;
      for (const url of node.urls) map.set(url, node.id);
      for (const url of node.links) if (!map.has(url)) map.set(url, node.id);
      for (const [url, id] of build(node.children)) map.set(url, id);
    }
    return map;
  };
  return build(root);
}

// ──────────────────────────────────────────────
// 2. 文書単位の素材の参照（collectSourceAssetFileIdsFromDoc の再現）
// ──────────────────────────────────────────────

type PageBucket = {
  tableSource: { index: number; id: string }[];
  tableDerivation: { index: number; id: string }[];
  chart: string[];
  inlineImage: string[];
  dataSource: { path: number[]; id: string }[];
  dataDerivation: { path: number[]; id: string }[];
  meeting: string[];
  mcp: string[];
};

const newBucket = (): PageBucket => ({
  tableSource: [],
  tableDerivation: [],
  chart: [],
  inlineImage: [],
  dataSource: [],
  dataDerivation: [],
  meeting: [],
  mcp: [],
});

/** ブロックの位置（blockPath）の前順。親が子より先 */
function comparePath(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/**
 * collectSourceAssetFileIdsFromDoc(doc) を、関係だけから作り直す。Set の挿入順まで同じ。
 *
 * 前の読み方の順:
 *   sourcePdfFileId → derivedFromNotes の pdf:（保存順）→ sourceDocumentFileId → sourceTextFileId →
 *   citedAssetFileIds → "url:"+sourceUrl → derivedFromNotes を保存順に（url: はそのまま・document: は中身・
 *   conversation: は会話の素材 id の形のものだけ）→ 編集の履歴を版ごとに（paperInputs → voiceInputs）→
 *   ページごとに（表の元の素材を表ごとに fileId → fromFileId、チャート、inlineImage、データ表をブロックごとに
 *   fileId → fromFileId、文字起こし、MCP アプリの静止画）。
 * 読み手の癖: derivedFromNotes のうち数えるのは pdf・document・url と、会話の素材 id の形をしたもの
 * （data・image・chat・memo・shared は数えない）／チャートは assetSources だけ（series は数えない）。
 * 版・表の順は attrs.revisionIndex・attrs.tableIndex、データ表の fileId → fromFileId は blockPath で戻す。
 */
export function docRefIdsFromRelations(rels: Relation[]): Set<string> {
  const ids = new Set<string>();
  const sourcePdf: string[] = [];
  const sourceDocument: string[] = [];
  const sourceText: string[] = [];
  const sourceUrl: string[] = [];
  const cited: string[] = [];
  const derived: Relation[] = [];
  const paper: { rev: number; id: string }[] = [];
  const voice: { rev: number; id: string }[] = [];
  const pages = new Map<number, PageBucket>();
  const bucket = (r: Relation): PageBucket => {
    const i = r.pageIndex ?? 0;
    let b = pages.get(i);
    if (!b) pages.set(i, (b = newBucket()));
    return b;
  };

  for (const r of rels) {
    const to = r.to;
    switch (r.site) {
      case "doc.sourcePdfFileId":
        if (to.kind === "asset") sourcePdf.push(to.id);
        break;
      case "doc.sourceDocumentFileId":
        if (to.kind === "asset") sourceDocument.push(to.id);
        break;
      case "doc.sourceTextFileId":
        if (to.kind === "asset") sourceText.push(to.id);
        break;
      case "doc.sourceUrl":
        if (to.kind === "external") sourceUrl.push(`url:${to.url}`);
        break;
      case "doc.citedAssetFileIds":
        if (to.kind === "asset") cited.push(to.id);
        else if (to.kind === "external") cited.push(String(r.attrs?.rawId));
        break;
      case "wikiMeta.derivedFromNotes":
        derived.push(r);
        break;
      case "documentProvenance.revisions.paperInputs":
        if (to.kind === "asset") paper.push({ rev: Number(r.attrs?.revisionIndex), id: to.id });
        break;
      case "documentProvenance.revisions.voiceInputs":
        if (to.kind === "asset") voice.push({ rev: Number(r.attrs?.revisionIndex), id: to.id });
        break;
      case "page.tableMeta.source":
        if (to.kind === "asset") bucket(r).tableSource.push({ index: Number(r.attrs?.tableIndex), id: to.id });
        break;
      case "page.tableMeta.source.derivation":
        if (to.kind === "asset") bucket(r).tableDerivation.push({ index: Number(r.attrs?.tableIndex), id: to.id });
        break;
      case "block.chart.assetSources":
        if (to.kind === "asset") bucket(r).chart.push(to.id);
        break;
      case "block.inlineImage":
        if (to.kind === "asset") bucket(r).inlineImage.push(to.id);
        break;
      case "block.dataTable.source":
        if (to.kind === "asset") bucket(r).dataSource.push({ path: r.attrs?.blockPath as number[], id: to.id });
        break;
      case "block.dataTable.source.derivation":
        if (to.kind === "asset") bucket(r).dataDerivation.push({ path: r.attrs?.blockPath as number[], id: to.id });
        break;
      case "block.meetingTranscript.fileId":
        if (to.kind === "asset") bucket(r).meeting.push(to.id);
        break;
      case "block.mcpApp.snapshotFileId":
      case "block.mcpApp.htmlFileId":
      case "block.python.output.image":
        if (to.kind === "asset") bucket(r).mcp.push(to.id);
        break;
    }
  }

  for (const id of sourcePdf) ids.add(id);
  for (const r of derived) if (r.to.kind === "asset" && r.to.assetKind === "pdf") ids.add(r.to.id);
  for (const id of sourceDocument) ids.add(id);
  for (const id of sourceText) ids.add(id);
  for (const id of cited) ids.add(id);
  for (const id of sourceUrl) ids.add(id);
  for (const r of derived) {
    const to = r.to;
    if (to.kind === "external") ids.add(String(r.attrs?.rawId));
    else if (to.kind === "asset" && to.assetKind === "document") ids.add(to.id);
    else if (to.kind === "asset" && to.assetKind === "conversation" && parseConversationFileId(to.id)) ids.add(to.id);
  }

  // 編集の履歴: 版ごとに paperInputs → voiceInputs
  for (let i = 0, j = 0; i < paper.length || j < voice.length; ) {
    const rev = Math.min(i < paper.length ? paper[i].rev : Infinity, j < voice.length ? voice[j].rev : Infinity);
    while (i < paper.length && paper[i].rev === rev) ids.add(paper[i++].id);
    while (j < voice.length && voice[j].rev === rev) ids.add(voice[j++].id);
  }

  // ページごと
  const pageOrder = [...pages.keys()].sort((a, b) => a - b);
  for (const pageIndex of pageOrder) {
    const b = pages.get(pageIndex)!;
    // 表の元の素材: 表ごとに fileId → fromFileId
    for (let i = 0, j = 0; i < b.tableSource.length || j < b.tableDerivation.length; ) {
      const t = Math.min(
        i < b.tableSource.length ? b.tableSource[i].index : Infinity,
        j < b.tableDerivation.length ? b.tableDerivation[j].index : Infinity,
      );
      while (i < b.tableSource.length && b.tableSource[i].index === t) ids.add(b.tableSource[i++].id);
      while (j < b.tableDerivation.length && b.tableDerivation[j].index === t) ids.add(b.tableDerivation[j++].id);
    }
    for (const id of b.chart) ids.add(id);
    for (const id of b.inlineImage) ids.add(id);
    // データ表: ブロックごとに fileId → fromFileId（ブロックの前順で合わせる）
    for (let i = 0, j = 0; i < b.dataSource.length || j < b.dataDerivation.length; ) {
      if (j >= b.dataDerivation.length) {
        ids.add(b.dataSource[i++].id);
      } else if (i >= b.dataSource.length) {
        ids.add(b.dataDerivation[j++].id);
      } else {
        const c = comparePath(b.dataSource[i].path, b.dataDerivation[j].path);
        if (c <= 0) ids.add(b.dataSource[i++].id);
        if (c >= 0) ids.add(b.dataDerivation[j++].id);
      }
    }
    for (const id of b.meeting) ids.add(id);
    for (const id of b.mcp) ids.add(id);
  }
  return ids;
}

// ──────────────────────────────────────────────
// 3. 形の判定
// ──────────────────────────────────────────────

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const absent = (v: unknown) => v === undefined || v === null;
/** 無い（undefined・null）か、文字列（空文字も可。読み手は空を飛ばす点で前も今も同じ） */
const strOrAbsent = (v: unknown) => absent(v) || typeof v === "string";
/** 穴のない配列（疎配列は、前の for…of が穴を undefined として読むため整っていない扱い） */
const dense = (v: unknown): v is unknown[] => {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) if (!(i in v)) return false;
  return true;
};
/** 無いか、穴のない配列で、要素がすべて ok */
const listOf = (v: unknown, ok: (el: unknown) => boolean) => absent(v) || (dense(v) && v.every(ok));
/** 無いか、オブジェクトで、中身が ok */
const objOf = (v: unknown, ok: (o: Rec) => boolean) => absent(v) || (isObj(v) && ok(v));

/** 抽出の行内要素の入れ子の上限は 500 段。余裕を持って、届きそうな文書は前の読み方へ回す */
const MAX_INLINE_DEPTH = 400;
/** 前の読み方は配列を push(...) で広げる。巨大な配列は前の読み方が RangeError で落ちうるので回す */
const MAX_INLINE_ARRAY = 20_000;

/** ブロックの入れ子（children）の深さの上限。深い鎖では前の読み方と再帰の限界がずれるので、超えたら前の読み方へ回す */
const MAX_BLOCK_DEPTH = 200;

const URL_BLOCK_TYPES = new Set(["image", "video", "audio", "file", "pdf", "bookmark"]);

/**
 * 行内要素（本文・表の中身・セル）が、前の読み方と抽出で同じに読める形か。
 * 読み方は抽出の visit と同じ辿り方（配列・content・rows → cells）。
 */
function inlineOk(el: unknown, depth: number): boolean {
  if (depth > MAX_INLINE_DEPTH) return false;
  if (el === null || el === undefined || typeof el !== "object") return true;
  if (Array.isArray(el)) {
    if (!dense(el) || el.length > MAX_INLINE_ARRAY) return false;
    return el.every((x) => inlineOk(x, depth + 1));
  }
  const o = el as Rec;
  if (o.type === "link" && !strOrAbsent(o.href)) return false;
  if (o.type === "inlineImage" && !objOf(o.props, (p) => strOrAbsent(p.fileId))) return false;
  if (!absent(o.content)) {
    if (!dense(o.content) || o.content.length > MAX_INLINE_ARRAY) return false;
    if (!o.content.every((x) => inlineOk(x, depth + 1))) return false;
  }
  if (!absent(o.rows)) {
    if (!dense(o.rows)) return false;
    for (const row of o.rows) {
      if (!isObj(row)) return false;
      if (absent(row.cells)) continue;
      if (!dense(row.cells)) return false;
      for (const cell of row.cells) if (!inlineOk(cell, depth + 1)) return false;
    }
  }
  return true;
}

/** ブロック 1 つ（children の中身は呼び出し側が辿る） */
function blockOk(b: unknown): boolean {
  if (!isObj(b)) return false;
  if (typeof b.id !== "string" || b.id === "") return false;
  if (typeof b.type !== "string") return false;
  if (!absent(b.props) && !isObj(b.props)) return false;
  const p: Rec = isObj(b.props) ? b.props : {};

  // 本文: 無い・文字列・行内要素の配列・表の中身（オブジェクト）
  const content = b.content;
  if (!absent(content) && typeof content !== "string") {
    if (Array.isArray(content)) {
      if (!dense(content) || content.length > MAX_INLINE_ARRAY) return false;
      for (const x of content) if (!inlineOk(x, 1)) return false;
    } else if (isObj(content)) {
      if (!inlineOk(content, 0)) return false;
    } else {
      return false;
    }
  }

  if (URL_BLOCK_TYPES.has(b.type) && !strOrAbsent(p.url)) return false;
  switch (b.type) {
    case "dataTable": {
      if (!strOrAbsent(p.source)) return false;
      let src: unknown;
      try {
        src = parseDataTableSource(p.source);
      } catch {
        return false;
      }
      if (src) {
        const s = src as Rec;
        if (!strOrAbsent(s.fileId)) return false;
        if (!objOf(s.derivation, (d) => strOrAbsent(d.fromFileId))) return false;
      }
      break;
    }
    case "meetingTranscript":
      if (!strOrAbsent(p.fileId)) return false;
      break;
    case "mcpApp":
      if (!strOrAbsent(p.snapshotFileId) || !strOrAbsent(p.htmlFileId)) return false;
      break;
    case "python":
      if (!strOrAbsent(p.output)) return false;
      break;
    case "chart":
      if (!strOrAbsent(p.config) || !strOrAbsent(p.sourceBlockId)) return false;
      try {
        // 前の読み方は例外をそのまま投げる。抽出は飲み込んで空にする。投げうる形は前の読み方へ回す
        collectChartAssetFileIds(parseChartBlockConfig(String(p.config ?? ""), String(p.sourceBlockId ?? "")));
      } catch {
        return false;
      }
      break;
  }
  return true;
}

/** ブロックの木（children の入れ子を含む）が、すべて整っているか。明示のスタックで歩く */
function blocksOk(blocks: unknown): boolean {
  if (absent(blocks)) return true;
  if (!dense(blocks)) return false;
  // children の入れ子は MAX_BLOCK_DEPTH 段まで。これより深い文書は前の読み方へ回す
  // （mediaMapFromRelations の build の再帰と、抽出の blockPath の複製は、この上限の内側でしか本番では走らない）
  const stack: { list: unknown[]; depth: number }[] = [{ list: blocks, depth: 0 }];
  while (stack.length > 0) {
    const { list, depth } = stack.pop()!;
    if (depth > MAX_BLOCK_DEPTH) return false;
    for (const b of list) {
      if (!blockOk(b)) return false;
      const children = (b as Rec).children;
      if (absent(children)) continue;
      if (!dense(children)) return false;
      if (children.length > 0) stack.push({ list: children, depth: depth + 1 });
    }
  }
  return true;
}

/**
 * 素材の使用先の読み手が読む欄の形が整っているか。true の文書だけ、関係の抽出から
 * mediaMap・docRefIds を組む。false なら、前の読み方（extractMediaFromBlocks・
 * collectSourceAssetFileIdsFromDoc）のまま。
 *
 * 保守的に判定する。前の読み方と出力（例外の出方を含む）が変わりうる形を 1 つでも含めば false:
 * - pages が配列でない（呼び出し側が doc.pages[0] を直接読むので、無い文書は前の読み方で同じ例外を出す）／
 *   ページがオブジェクトでない／blocks が無い以外で配列でない／tableMeta・その中身（source・derivation）が
 *   オブジェクトでない
 * - children の入れ子が 200 段を超える
 * - ブロックがオブジェクトでない・id が空でない文字列でない・type が文字列でない・props が無い以外でオブジェクトでない・
 *   children が無い以外で配列でない・content が無い／文字列／行内要素の配列／表の中身以外
 * - 行内要素の link の href・inlineImage の props.fileId が文字列でない／rows・cells・content の形が崩れている／
 *   入れ子が 400 段を超える（抽出の上限は 500）／行内の配列が 2 万要素を超える
 * - 読む props（素材ブロックの url・dataTable の source とその fileId・derivation.fromFileId・meetingTranscript の
 *   fileId・mcpApp の snapshotFileId・htmlFileId・python の output・chart の config と sourceBlockId）の値が文字列でない／チャートの設定の読み取りが例外を投げる
 * - 文書の欄（sourcePdfFileId・sourceDocumentFileId・sourceTextFileId・sourceUrl）が文字列でない／citedAssetFileIds・
 *   wikiMeta.derivedFromNotes が配列でない・要素が文字列でない／wikiMeta・documentProvenance・revisions の各版・summary・
 *   paperInputs・voiceInputs（とその要素の sourceFileId）の形が崩れている
 * - 疎配列（穴のある配列）
 */
export function hasWellFormedAssetUsageFields(doc: unknown): boolean {
  if (!isObj(doc)) return false;
  const d = doc;
  if (!["sourcePdfFileId", "sourceDocumentFileId", "sourceTextFileId", "sourceUrl"].every((k) => strOrAbsent(ownGet(d, k)))) return false;
  const str = (v: unknown) => typeof v === "string";
  if (!listOf(d.citedAssetFileIds, str)) return false;
  if (!objOf(d.wikiMeta, (w) => listOf(w.derivedFromNotes, str))) return false;
  const inputOk = (rec: unknown) => isObj(rec) && strOrAbsent(rec.sourceFileId);
  const revOk = (rev: unknown) =>
    isObj(rev) &&
    objOf(rev.summary, (s) => listOf(s.paperInputs, inputOk) && listOf(s.voiceInputs, inputOk));
  if (!objOf(d.documentProvenance, (p) => listOf(p.revisions, revOk))) return false;

  if (!dense(d.pages)) return false;
  for (const page of d.pages) {
    if (!isObj(page)) return false;
    const tableOk = (m: unknown) =>
      objOf(m, (meta) =>
        objOf(meta.source, (s) => strOrAbsent(s.fileId) && objOf(s.derivation, (der) => strOrAbsent(der.fromFileId))),
      );
    if (!objOf(page.tableMeta, (tm) => Object.values(tm).every(tableOk))) return false;
    if (!blocksOk(page.blocks)) return false;
  }
  return true;
}
