// 名前の控えを、いまのノートに合わせる（共有の写し用）
//
// ノートは、題や名前の控えを、本文とは別の欄にも持つ。本文や題を直しても、控えには直す前の名前が残ることが
// ある。画面には出ないので、そのまま共有すると、直す前の名前が相手に渡る。
// - ページの題: 横のパネルで題を直すと、変わるのは文書の題だけ
// - 取り込み元の名前: ノートを作ったとき、本文にも「Source: …」などの形で書く。本文から消していれば、控えも落とす
// - つないだ相手のノートの題: 画面には、相手のいまの題が出る。手元で見つからない相手の分は変えない

import type { BlockLink } from "../../lib/block-link-types";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { normalizeNfc } from "../../lib/normalize-text";
import { blocksToPlainText } from "../prov-generator/plain-text";
import type { KnownTargets } from "./gone-links";

const SOURCE_NAMES = ["sourceTitle", "sourcePdfName", "sourceDocumentName"] as const;
const LINK_FIELDS = ["provLinks", "knowledgeLinks", "links"] as const;

/** 名前を比べる形にする（空白の数と、濁点の持ち方の違いをそろえる） */
const nameForm = (text: string) => normalizeNfc(text).replace(/\s+/g, " ").trim();

/** 要素を 1 つずつ直した配列。何も変わらなければ同じ参照 */
function mapSame<T>(list: T[], fn: (item: T, index: number) => T): T[] {
  const next = list.map(fn);
  return next.some((item, i) => item !== list[i]) ? next : list;
}

/** 名前の控えをいまのノートに合わせたノートを返す。直すものが無ければ同じ参照。doc は書き換えない */
export function withCurrentNames(doc: GraphiumDocument, known: KnownTargets = {}): GraphiumDocument {
  if (!Array.isArray(doc?.pages)) return doc;
  const titles = new Map((known.noteIndex?.notes ?? []).map((note) => [note.noteId, note.title]));

  const withTitle = (link: BlockLink): BlockLink => {
    const title = link?.targetNoteTitle && titles.get(link.targetNoteId ?? "");
    return title && title !== link.targetNoteTitle ? { ...link, targetNoteTitle: title } : link;
  };
  const pages = mapSame(doc.pages, (page, i) => {
    if (!page || typeof page !== "object") return page;
    let next: GraphiumPage = page;
    if (i === 0 && typeof doc.title === "string" && page.title !== doc.title) next = { ...next, title: doc.title };
    for (const field of LINK_FIELDS) {
      const links = page[field];
      const renamed = Array.isArray(links) ? mapSame(links, withTitle) : links;
      if (renamed !== links) next = { ...next, [field]: renamed };
    }
    return next;
  });

  let next = pages === doc.pages ? doc : { ...doc, pages };
  const names = SOURCE_NAMES.filter((key) => typeof doc[key] === "string");
  if (names.length > 0) {
    const texts = pages.map((page) => (Array.isArray(page?.blocks) ? blocksToPlainText(page.blocks) : ""));
    const shown = nameForm([doc.title, ...texts].join("\n"));
    const gone = names.filter((key) => !shown.includes(nameForm(doc[key]!)));
    if (gone.length > 0) next = { ...next };
    for (const key of gone) delete next[key];
  }
  return next;
}
