// 来歴・近接グラフを組む 3 つの関数（buildReverseParentIndex・buildLineageStack の逆引き・buildNoteGraph の本体から組む道）が
// 読む「関係の欄」の、読み取り用の姿。
//
// 前の読み方（legacyDocLinkView）は文書そのものを返す。ビルダーは doc.X と同じ形で view.X を読むので、
// 前の実装と完全に同じ（同じオブジェクト・同じ順・同じ遅延）になる。
// 新しい読み方（docLinkViewFromRelations）は extractNoteRelations（{ blockContents: false, sites: 8 つ }）の結果から同じ形を組む。
// 形が整っていない文書は、docLinkViewOf が前の読み方へ回す（結果と例外の出方を前と同じに保つため）。
//
// このファイルは 3 つのビルダーを import しない（ビルダーがここを import する）。

import type { GraphiumDocument } from "../../lib/document-types";
import type { Relation, RelationSite } from "../../lib/prov-types";
import { extractNoteRelations } from "../relations/extract-note-relations";

/** 3 つのビルダーが読む欄だけを持つ、文書と同じ形の読み取り用の姿 */
export type DocLinkView = {
  derivedFromNoteId?: string;
  derivedFromBlockId?: string;
  noteLinks?: { targetNoteId: string; sourceBlockId: string }[];
  sourceUrl?: string;
  sourcePdfFileId?: string;
  wikiMeta?: { derivedFromNotes?: string[]; derivedFromClaims?: string[]; topicIds?: string[] };
  pages: { knowledgeLinks?: { targetNoteId?: string; sourceBlockId: string }[] }[];
};

/** 姿を作る関数（ビルダーの注入口。本番は docLinkViewOf、前の実装との突き合わせは legacyDocLinkView） */
export type DocLinkViewOf = (noteId: string, doc: GraphiumDocument) => DocLinkView;

/** 抽出に渡す site（姿が読む 8 つだけ。ここに無い欄は読みも歩きもしない） */
export const DOC_LINK_VIEW_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>([
  "doc.derivedFromNoteId",
  "doc.noteLinks",
  "doc.sourceUrl",
  "doc.sourcePdfFileId",
  "wikiMeta.derivedFromNotes",
  "wikiMeta.derivedFromClaims",
  "wikiMeta.topicIds",
  "page.knowledgeLinks",
]);

/**
 * 来歴の 2 つ（buildLineageTree・buildLineageStack）が読む 6 つ。
 * この 2 つは knowledgeLinks と topicIds を読まないので、抽出でも歩かない（knowledgeLinks の多いノートで効く）
 */
export const DOC_LINEAGE_VIEW_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>([
  "doc.derivedFromNoteId",
  "doc.noteLinks",
  "doc.sourceUrl",
  "doc.sourcePdfFileId",
  "wikiMeta.derivedFromNotes",
  "wikiMeta.derivedFromClaims",
]);

// ──────────────────────────────────────────────
// 前の読み方（文書そのもの）
// ──────────────────────────────────────────────

/** 前の読み方: 文書そのものを返す（ビルダーが doc.X を読むのと同じ） */
export function legacyDocLinkView(_noteId: string, doc: GraphiumDocument): DocLinkView {
  return doc as unknown as DocLinkView;
}

// ──────────────────────────────────────────────
// 抽出の結果から組む
// ──────────────────────────────────────────────

/** 関係の相手を、保存されていた文字列に戻す（接頭辞つきは attrs.rawId、無ければ to の id） */
function storedIdOf(rel: Relation): string {
  const raw = rel.attrs?.rawId;
  if (typeof raw === "string") return raw;
  return (rel.to as unknown as { id: string }).id;
}

/** 関係の from が block のときその id、そうでなければ空文字（元の sourceBlockId が空文字だった形） */
const blockIdOf = (rel: Relation): string => (rel.from.kind === "block" ? rel.from.id : "");

/**
 * 抽出の結果から姿を組む。形が整っている文書（hasWellFormedDocLinkFields が true）で使う。
 * - 各欄の中の並びは保存された順（ordinal の順＝抽出が出す順）
 * - 関係が 1 件も無い欄は組まない（undefined）。ビルダーの結果は、無い欄と空配列で変わらない
 * - pages は元の doc.pages と同じ長さ（knowledgeLinks を pageIndex で振り分ける）
 */
export function docLinkViewFromRelations(
  noteId: string,
  doc: GraphiumDocument,
  sites: ReadonlySet<RelationSite> = DOC_LINK_VIEW_SITES,
): DocLinkView {
  const rels = extractNoteRelations(noteId, doc, { blockContents: false, sites });
  const d = doc as unknown as Record<string, unknown>;
  // ページごとの線を読まない読み手（来歴の 2 つ）には、pages を組まない
  const pageCount = sites.has("page.knowledgeLinks") && Array.isArray(d.pages) ? d.pages.length : 0;
  const pages: DocLinkView["pages"] = Array.from({ length: pageCount }, () => ({}));
  const view: DocLinkView = { pages };
  const meta: NonNullable<DocLinkView["wikiMeta"]> = {};
  for (const rel of rels) {
    switch (rel.site) {
      case "doc.derivedFromNoteId":
        view.derivedFromNoteId = storedIdOf(rel);
        if (typeof rel.attrs?.blockId === "string") view.derivedFromBlockId = rel.attrs.blockId;
        break;
      case "doc.noteLinks":
        (view.noteLinks ??= []).push({ targetNoteId: storedIdOf(rel), sourceBlockId: blockIdOf(rel) });
        break;
      case "doc.sourceUrl": {
        const to = rel.to;
        if (to.kind === "external") view.sourceUrl = to.url;
        break;
      }
      case "doc.sourcePdfFileId": {
        const to = rel.to;
        if (to.kind === "asset") view.sourcePdfFileId = to.id;
        break;
      }
      case "wikiMeta.derivedFromNotes":
        (meta.derivedFromNotes ??= []).push(storedIdOf(rel));
        break;
      case "wikiMeta.derivedFromClaims":
        (meta.derivedFromClaims ??= []).push(storedIdOf(rel));
        break;
      case "wikiMeta.topicIds":
        (meta.topicIds ??= []).push(storedIdOf(rel));
        break;
      case "page.knowledgeLinks": {
        const page = rel.pageIndex === undefined ? undefined : pages[rel.pageIndex];
        if (page) (page.knowledgeLinks ??= []).push({ targetNoteId: storedIdOf(rel), sourceBlockId: blockIdOf(rel) });
        break;
      }
    }
  }
  if (d.wikiMeta !== undefined && d.wikiMeta !== null) view.wikiMeta = meta;
  return view;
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
/** 空でない文字列（抽出が拾う値と、ビルダーが読む値が一致する形） */
const nonEmptyStr = (v: unknown) => typeof v === "string" && v.length > 0;
/** 穴のない配列（疎配列は、ビルダーの for…of が穴を undefined として読むため整っていない扱い） */
const dense = (v: unknown): v is unknown[] => {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) if (!(i in v)) return false;
  return true;
};
/** 無いか、穴のない配列で、要素がすべて ok */
const listOf = (v: unknown, ok: (el: unknown) => boolean) => absent(v) || (dense(v) && v.every(ok));

/**
 * 3 つのビルダーが読む欄の形が整っているか。true の文書だけ、関係の抽出から姿を組む。
 * false なら前の読み方（文書そのもの）のまま。この関数は投げない。
 *
 * ビルダーは truthy の判定・for…of・?.・?? で読み、抽出は空でない文字列・レコードだけ拾う。この差が出ない形だけ true にする:
 * - 文書がレコードでない → false
 * - derivedFromBlockId・sourceUrl・sourcePdfFileId が、無い・null・文字列以外 → false
 *   （ビルダーは truthy なら数や配列もそのまま ID として使い、抽出は捨てる。空文字は両方とも「無い」と同じ扱い）
 * - derivedFromNoteId が、無い・null・空でない文字列以外 → false
 *   （空文字は抽出が捨てて姿では undefined になる。ビルダーは相手の派生元を noteLinkKind で自分の ID と === で比べるので、
 *   ノートの ID が空文字のときだけ "" と undefined で結果が分かれる。空文字は前の読み方へ回す）
 * - noteLinks が、無い・null 以外で穴のない配列でない／要素がレコードでない／targetNoteId が空でない文字列でない
 *   （ビルダーは空文字・欠けた値もそのまま相手の ID にし、抽出は線にしない）／sourceBlockId が文字列でない（抽出は "" にそろえる）→ false
 * - wikiMeta が、無い・null 以外でレコードでない → false（ビルダーは文字列・配列も truthy として読む）
 * - wikiMeta.derivedFromNotes・derivedFromClaims・topicIds が、無い・null 以外で穴のない配列でない／要素が空でない文字列でない → false
 *   （ビルダーは空文字・数もそのまま ID にし、抽出は捨てる）
 * - pages が、穴のない配列でない／要素がレコードでない → false
 *   （buildNoteGraph は doc.pages を for…of で読む。欠けた pages は前の読み方で同じ例外にする）
 * - 各ページの knowledgeLinks が、無い・null 以外で穴のない配列でない／要素がレコードでない／targetNoteId が無い・null・文字列以外／
 *   targetNoteId が空でない文字列なのに sourceBlockId が文字列でない → false
 *   （targetNoteId が無いか空の線は、ビルダーも抽出も線にしないので sourceBlockId は見ない）
 * ブロックの中身は見ない（抽出も blockContents: false で呼ぶ）
 *
 * opts.lineageOnly: 来歴の 2 つ（knowledgeLinks・topicIds・pages を読まない）向け。その 3 つの形は見ない
 */
export function hasWellFormedDocLinkFields(doc: unknown, opts: { lineageOnly?: boolean } = {}): boolean {
  try {
    if (!isObj(doc)) return false;
    const d = doc;
    const lineageOnly = opts.lineageOnly === true;
    if (!(absent(d.derivedFromNoteId) || nonEmptyStr(d.derivedFromNoteId)) || !strOrAbsent(d.derivedFromBlockId)) return false;
    if (!strOrAbsent(d.sourceUrl) || !strOrAbsent(d.sourcePdfFileId)) return false;
    const noteLinkOk = (l: unknown) => isObj(l) && nonEmptyStr(l.targetNoteId) && isStr(l.sourceBlockId);
    if (!listOf(d.noteLinks, noteLinkOk)) return false;
    const meta = d.wikiMeta;
    if (!absent(meta)) {
      if (!isObj(meta)) return false;
      if (!listOf(meta.derivedFromNotes, nonEmptyStr)) return false;
      if (!listOf(meta.derivedFromClaims, nonEmptyStr)) return false;
      if (!lineageOnly && !listOf(meta.topicIds, nonEmptyStr)) return false;
    }
    if (lineageOnly) return true;
    if (!dense(d.pages)) return false;
    const knowledgeLinkOk = (l: unknown) => {
      if (!isObj(l)) return false;
      if (!strOrAbsent(l.targetNoteId)) return false;
      if (!nonEmptyStr(l.targetNoteId)) return true; // 線にならない（ビルダーも飛ばす）
      return isStr(l.sourceBlockId);
    };
    for (const page of d.pages) {
      if (!isObj(page)) return false;
      if (!listOf(page.knowledgeLinks, knowledgeLinkOk)) return false;
    }
    return true;
  } catch {
    // 判定は投げない。読めない形は前の読み方へ回す
    return false;
  }
}

// ──────────────────────────────────────────────
// 控え（文書ごと）
// ──────────────────────────────────────────────
//
// 3 つのビルダーは、ノートを切り替えるたび・一覧が変わるたび（保存のあとも）に、読み込み済みの全文書の姿を作る。
// 文書は保存のたびに新しいオブジェクトへ差し替わるので、姿を文書のオブジェクトごとに控えておけば、
// 差し替わった文書だけ組み直し、ほかは引くだけで済む。
// 控えには、組んだときに読んだ欄の「印」を一緒に持ち、引くたびに今の文書と突き合わせる。印は:
//   - 文字列の欄（derivedFromNoteId・derivedFromBlockId・sourceUrl・sourcePdfFileId）は値そのもの
//   - 配列の欄（noteLinks・wikiMeta の 3 つ・各ページの knowledgeLinks・pages）は、配列の参照と長さ
//   - wikiMeta と各ページは、オブジェクトの参照
// 欄がその場で代入された・配列が差し替えられた・伸び縮みした文書は、印が合わないので組み直す（古い線を出さない）。
// 以前あった形: エディタが開いたノートの noteLinks の配列を読み込み済みの文書と共有していて、表の注釈を復元するときに
// その配列へ push していた（今は写しを持ち、共有していない。features/block-link/row-note-links.ts）。
// 同じ書き方がまた入っても、長さが変わるので組み直しになる。
//
// 前提（印では分からない形）: 配列の長さを変えずに、要素の中身だけをその場で書き換える
// （link.targetNoteId = … や、同じ長さでの要素の入れ替え）。アプリにこの書き方は見つかっていない
// （保存は新しい文書を作って差し替える）。もし起きると、保存される中身は変わらないが、
// グラフのパネルの表示は、その文書が次に差し替わる（保存・読み直し）まで古い線のままになる。
// 読み込み済みの文書の関係の欄を、要素単位でその場で書き換えるコードを足さないこと。

type Stamp = unknown[];
type Kept = { view: DocLinkView; stamp: Stamp };

const lenOf = (v: unknown): number => (Array.isArray(v) ? v.length : -1);

/** 姿が読む欄の参照と長さを、決まった順に並べる（lineageOnly は 6 つの欄の分だけ） */
function stampOf(doc: unknown, lineageOnly: boolean): Stamp {
  if (!isObj(doc)) return [doc];
  const d = doc;
  const meta = d.wikiMeta;
  const m: Rec = isObj(meta) ? meta : {};
  const stamp: Stamp = [
    d.derivedFromNoteId,
    d.derivedFromBlockId,
    d.sourceUrl,
    d.sourcePdfFileId,
    d.noteLinks,
    lenOf(d.noteLinks),
    meta,
    m.derivedFromNotes,
    lenOf(m.derivedFromNotes),
    m.derivedFromClaims,
    lenOf(m.derivedFromClaims),
  ];
  if (lineageOnly) return stamp;
  stamp.push(m.topicIds, lenOf(m.topicIds), d.pages, lenOf(d.pages));
  if (Array.isArray(d.pages)) {
    for (const page of d.pages) {
      const links = isObj(page) ? page.knowledgeLinks : undefined;
      stamp.push(page, links, lenOf(links));
    }
  }
  return stamp;
}

const sameStamp = (a: Stamp, b: Stamp): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

const keptGraphViews = new WeakMap<object, Kept>();
const keptLineageViews = new WeakMap<object, Kept>();

function keptViewOf(
  kept: WeakMap<object, Kept>,
  noteId: string,
  doc: GraphiumDocument,
  lineageOnly: boolean,
  build: () => DocLinkView,
): DocLinkView {
  // 文書がオブジェクトでなければ控えない（WeakMap の鍵にできない）
  if (typeof doc !== "object" || doc === null) return build();
  let stamp: Stamp;
  try {
    stamp = stampOf(doc, lineageOnly);
  } catch {
    // 印が取れない文書（読むと投げる欄）は控えない。組み立ての側が前と同じに扱う
    return build();
  }
  const hit = kept.get(doc);
  if (hit && sameStamp(hit.stamp, stamp)) return hit.view;
  const view = build();
  kept.set(doc, { view, stamp });
  return view;
}

/** 控えなしで組む（buildNoteGraph 用の 8 つの欄）。突き合わせと測定用 */
export function buildDocLinkView(noteId: string, doc: GraphiumDocument): DocLinkView {
  return hasWellFormedDocLinkFields(doc) ? docLinkViewFromRelations(noteId, doc) : legacyDocLinkView(noteId, doc);
}

/** 控えなしで組む（来歴の 2 つ用の 6 つの欄）。突き合わせと測定用 */
export function buildDocLineageView(noteId: string, doc: GraphiumDocument): DocLinkView {
  return hasWellFormedDocLinkFields(doc, { lineageOnly: true })
    ? docLinkViewFromRelations(noteId, doc, DOC_LINEAGE_VIEW_SITES)
    : legacyDocLinkView(noteId, doc);
}

/**
 * 本番の入口（buildNoteGraph）: 整っていれば抽出から組み、そうでなければ文書そのもの（前の読み方）。
 * 文書のオブジェクトごとに控える（姿はノートの ID に依らない: 抽出の to・attrs だけを使う）
 */
export function docLinkViewOf(noteId: string, doc: GraphiumDocument): DocLinkView {
  return keptViewOf(keptGraphViews, noteId, doc, false, () => buildDocLinkView(noteId, doc));
}

/**
 * 本番の入口（buildLineageTree・buildLineageStack）: 来歴が読む 6 つの欄だけの姿。
 * knowledgeLinks・topicIds・pages は読まないので、形も見ないし抽出でも歩かない（姿の pages は空）
 */
export function docLineageViewOf(noteId: string, doc: GraphiumDocument): DocLinkView {
  return keptViewOf(keptLineageViews, noteId, doc, true, () => buildDocLineageView(noteId, doc));
}
