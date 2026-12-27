// 改訂案を、いまのノートと比べられる形にする（純関数）。右のパネルと、本文に重ねる表示の両方が使う

import type { GraphiumDocument } from "../../lib/document-types";
import type { ProposalDiff } from "../sharing/proposal-diff";
import { alignTableRows } from "./align-table-rows";
import { carryOverTableExtras } from "./carry-over-table";
import type { NoteRevisionOffer, RevisionOfferPage } from "./offer-file";

/** note-app の取り込み処理へ渡すもの */
export type AdoptRevisionOfferRequest = {
  offer: NoteRevisionOffer;
  mine: GraphiumDocument;
  theirs: GraphiumDocument;
  diff: ProposalDiff;
  selected: Set<string>;
};

/** 案の 1 ページぶんを、いまのノートの形に載せたもの（題と 1 ページ目のブロックだけ差し替える） */
export function docFromOfferPage(mine: GraphiumDocument, page: RevisionOfferPage): GraphiumDocument {
  const first = mine.pages?.[0];
  return {
    ...mine,
    title: page.title,
    pages: [{ ...(first ?? { id: "page-1", title: page.title }), blocks: page.blocks } as GraphiumDocument["pages"][number], ...(mine.pages?.slice(1) ?? [])],
  };
}

export function offerDocs(offer: NoteRevisionOffer, mine: GraphiumDocument): { base: GraphiumDocument; theirs: GraphiumDocument } {
  // 案の表は Markdown 由来でリンクと画像を持てないので、文字が同じ所は元の中身を引き継いでから比べる
  const base = { ...offer.base, blocks: alignTableRows(mine.pages?.[0]?.blocks ?? [], offer.base.blocks) };
  const proposed = { ...offer.proposed, blocks: alignTableRows(base.blocks, carryOverTableExtras(base.blocks, offer.proposed.blocks)) };
  return { base: docFromOfferPage(mine, base), theirs: docFromOfferPage(mine, proposed) };
}
