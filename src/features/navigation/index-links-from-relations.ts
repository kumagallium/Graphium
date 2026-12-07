// 一覧の索引（NoteIndexEntry）の outgoingLinks を、関係（Relation）から組み立てる（純関数）
//
// 前の読み方（index-file.ts の legacyOutgoingLinks）は、保存されたノートを自前で読んでいた。
// ここは extractNoteRelations の結果から、同じ配列を作る:
//   - outgoingLinksFromRelations: 関係 → outgoingLinks（順・undefined の欄の有無まで同じ）
//   - hasWellFormedIndexLinkFields: 「抽出から組んだ結果が前の読み方と必ず同じになる」と言える形か
//
// このファイルは index-file.ts を import しない（型だけ import type）。
// 形が整っていない文書は、index-file.ts の buildIndexEntry が前の読み方へ回す。

import type { Relation, RelationSite } from "../../lib/prov-types";
import type { NoteIndexEntry } from "./index-file";

const idOf = (r: { to: object }): string => (r.to as unknown as { id: string }).id;

/** outgoingLinksFromRelations が読む site（抽出の opts.sites に渡す。これ以外の欄は読みも歩きもしない） */
export const INDEX_LINK_SITES: ReadonlySet<RelationSite> = new Set<RelationSite>([
  "page.provLinks",
  "page.knowledgeLinks",
  "page.tableMeta.noteLinks",
  "page.indexTables",
  "doc.derivedFromNoteId",
  "doc.noteLinks",
]);

/** 読み手が先頭ページだけを読むための絞り込み（pageIndex を持たない欄は通す） */
const onFirstPage = (r: Relation) => r.pageIndex === undefined || r.pageIndex === 0;

/** 関係の「元の文字列」。接頭辞つきは rawId、そうでなければノートの ID */
const rawTarget = (r: Relation): string => (r.attrs?.rawId as string | undefined) ?? (r.to.kind === "note" ? r.to.id : "");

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

// ──────────────────────────────────────────────
// 形の判定
// ──────────────────────────────────────────────

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const absent = (v: unknown) => v === undefined || v === null;
/**
 * 無い（undefined・null）か、文字列（空文字も可）。空文字の扱いは両方で違う:
 * 前の読み方は空の targetNoteId を飛ばす。抽出は、provLinks で targetNoteId が空・targetBlockId ありなら
 * 同じノート内の参照として出す。線に出ないのは outgoingLinksFromRelations が attrs.targetNoteId の空を落とすから
 */
const strOrAbsent = (v: unknown) => absent(v) || typeof v === "string";
/** 空でない文字列（抽出が拾う値と、前の読み方が拾う値が一致する形） */
const nonEmptyStr = (v: unknown) => typeof v === "string" && v.length > 0;
/** 穴のない配列（疎配列は、前の for…of が穴を undefined として読むため整っていない扱い） */
const dense = (v: unknown): v is unknown[] => {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i++) if (!(i in v)) return false;
  return true;
};
/** 無いか、穴のない配列で、要素がすべて ok */
const listOf = (v: unknown, ok: (el: unknown) => boolean) => absent(v) || (dense(v) && v.every(ok));

/** 値がすべて空でない文字列のオブジェクト（行 → ノートの紐付け） */
const linkMapOk = (m: unknown) => isObj(m) && Object.values(m).every(nonEmptyStr);

/**
 * outgoingLinks の読み手が読む欄の形が整っているか。true の文書だけ、関係の抽出から outgoingLinks を組む。
 * false なら、前の読み方（legacyOutgoingLinks）のまま。この関数は投げない。
 *
 * 保守的に判定する。前の読み方と出力（例外の出方を含む）が変わりうる形を 1 つでも含めば false:
 * - 文書がオブジェクトでない／pages が（穴のない）配列でない／ページがオブジェクトでない
 * - 先頭ページの provLinks・knowledgeLinks が、無い以外で穴のない配列でない／要素がオブジェクトでない／
 *   targetNoteId・targetBlockId が文字列でない（無いものは可）。前の読み方は truthy なら何でも通すが、抽出は文字列だけ読むため
 * - 先頭ページの tableMeta が、無い以外でオブジェクトでない／中の表がオブジェクトでない（前の読み方は null で例外）／
 *   noteLinks が無い以外でオブジェクトでない／その値が空でない文字列でない
 * - tableMeta が無いとき、先頭ページの indexTables が、無い以外でオブジェクトでない／中の表がオブジェクトでない／その値が
 *   空でない文字列でない（前の読み方は Object.values で文字列を 1 字ずつ読む・null で例外）
 * - derivedFromNoteId が文字列でない（無いものは可）
 * - noteLinks が、無い以外で穴のない配列でない／要素がオブジェクトでない／targetNoteId が空でない文字列でない
 *   （前の読み方は undefined のまま線にする）／sourceBlockId が文字列でない（無いものは可）
 *
 * ブロック・行内要素は見ない（索引の線はブロックの中身を読まないので、抽出も blockContents: false で呼び、
 * ブロックを歩かない。抽出のブロック以外の部分は、欄ごとに 1 回なぞるだけで、深い入れ子・巨大な配列を歩く所は無い）
 */
export function hasWellFormedIndexLinkFields(doc: unknown): boolean {
  try {
    if (!isObj(doc)) return false;
    const d = doc;
    if (!dense(d.pages)) return false;
    const pages = d.pages;
    for (const page of pages) if (!isObj(page)) return false;

    const page0 = pages[0] as Rec | undefined;
    if (page0) {
      const linkOk = (l: unknown) => isObj(l) && strOrAbsent(l.targetNoteId) && strOrAbsent(l.targetBlockId);
      if (!listOf(page0.provLinks, linkOk)) return false;
      if (!listOf(page0.knowledgeLinks, linkOk)) return false;
      const tm = page0.tableMeta;
      if (!absent(tm)) {
        if (!isObj(tm)) return false;
        for (const meta of Object.values(tm)) {
          if (!isObj(meta)) return false;
          if (!absent(meta.noteLinks) && !linkMapOk(meta.noteLinks)) return false;
        }
      } else if (!absent(page0.indexTables)) {
        if (!isObj(page0.indexTables)) return false;
        for (const m of Object.values(page0.indexTables)) if (!linkMapOk(m)) return false;
      }
    }

    if (!strOrAbsent(d.derivedFromNoteId)) return false;
    const noteLinkOk = (l: unknown) => isObj(l) && nonEmptyStr(l.targetNoteId) && strOrAbsent(l.sourceBlockId);
    if (!listOf(d.noteLinks, noteLinkOk)) return false;

    return true;
  } catch {
    // 判定は投げない。読めない形は前の読み方へ回す
    return false;
  }
}
