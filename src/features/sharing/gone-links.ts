// 本文に残っていない「つなぎ」の記録を見つけて落とす（共有の写し用）
//
// @ で入れた相手（ノート・ナレッジ・素材）は、本文の青い文字とは別に、リンクの記録（knowledgeLinks）・
// ノートどうしの線（noteLinks）・ノートの引用素材（citedAssetFileIds）にも残る。`@…` はただの文字なので、
// 消してもこの記録は消えない。画面には出ないので、そのまま共有すると、消したはずの相手の id・URL・一節が
// 渡り、読める写しの来歴には相手の題や素材の名前も出る。手元の保存では、noteLinks と、開いているあいだに
// 回答から足した分だけが片付く。ほかは残す（⌘Z で `@…` が戻ったとき、行き先も戻るように）。
//
// 消えたと決めるのは、言い切れるときだけ。行き先の分からない `@…`（名前を変えた相手の、古い名前など）が
// 同じブロックにあれば残す。保存のときの noteLinks の片付け（note-link-cleanup.ts）と同じ考え方。

import type { BlockLink } from "../../lib/block-link-types";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { normalizeNfc } from "../../lib/normalize-text";
import { ownGet } from "../../lib/own-table";
import { getLatestMediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { liveBlocksOf } from "../block-lifecycle/live-blocks";
import { HEADING_LABEL_RE } from "../block-link/mention-menu";
import { mentionLabelResolver, mentionLabelsInBlock } from "../block-link/mention-paste";
import { noteLinkTargetInfoResolver, pruneDocConnections } from "../block-link/note-link-cleanup";
import { parseExternalSource, type ExternalSourceKind } from "../network-graph/external-source";
import { normalizeOperationName } from "../network-graph/plan-flow";
import { blockToPlainText } from "../prov-generator/plain-text";
import type { ReadableCopyContext } from "./readable-copy";

/** 落とす記録。リンクと線は、文書の中の要素そのもので指す */
export type GoneLinks = {
  links: ReadonlySet<unknown>;
  /** citedAssetFileIds のうち落とすもの */
  citedAssetIds: ReadonlySet<string>;
};

/** 相手の名前を引く材料。省いた素材の一覧は、アプリが持っている最新のものを使う */
export type KnownTargets = Partial<ReadableCopyContext>;

/** 名前を引く一覧が無く、消えたかを確かめられない相手（メモは strip-memo-traces.ts が外す） */
const WITHOUT_NAME: ReadonlySet<ExternalSourceKind> = new Set<ExternalSourceKind>(["memo", "chat", "shared"]);

function hasName(targetId: string): boolean {
  const kind = parseExternalSource(targetId)?.kind;
  return !kind || !WITHOUT_NAME.has(kind);
}

/** ページの中の、ほかのノートや素材を指すリンク */
function outwardLinks(page: GraphiumPage): BlockLink[] {
  return [page.knowledgeLinks, page.provLinks, page.links]
    .flatMap((links) => (Array.isArray(links) ? links : []))
    .filter((link) => typeof link?.targetNoteId === "string" && link.targetNoteId !== "");
}

const nfc = (label: string) => normalizeNfc(label).trim();

/** 手元の素材の一覧 */
export function knownMedia({ mediaIndex }: KnownTargets): MediaIndexEntry[] {
  return [...(mediaIndex ?? getLatestMediaIndex()?.media ?? []).values()];
}

/** 相手の id から、本文での名前と、素材の id を引く */
export function targetLookup(targets: KnownTargets) {
  const media = knownMedia(targets);
  // URL の素材は、fileId で指すものと URL で指すものがある
  const assets = new Map<string, MediaIndexEntry>();
  for (const m of media) if (m.type === "url" && m.url) assets.set(m.url, m);
  for (const m of media) assets.set(m.fileId, m);
  const noteLabel = mentionLabelResolver(targets.noteIndex, null);
  const keyOf = (id: string) => parseExternalSource(id)?.key ?? id;
  return {
    /** 本文の `@` の後ろに入る名前。分からなければ null */
    labelOf: (id: string): string | null => {
      const label = assets.get(keyOf(id))?.name ?? noteLabel(id);
      return label ? nfc(label) : null;
    },
    /** 指し方の違い（"pdf:<fileId>"・fileId・URL）をそろえた、素材の id。同じ URL の素材は 1 つに数える */
    assetIdOf: (id: string): string => {
      const asset = assets.get(keyOf(id));
      return (assets.get(asset?.type === "url" ? asset.url : "") ?? asset)?.fileId ?? keyOf(id);
    },
  };
}

/** 1 つのブロックにある `@…` と、そのブロックに付いた記録 */
type BlockMentions = {
  labels: ReadonlySet<string>;
  /** ブロックの文字（同じ名前の `@…` がいくつあるかを数える） */
  text: string;
  links: BlockLink[];
  /** 名前を引けない相手への記録の数 */
  unnamed: number;
  /** ノートに紐付いた行の名前。1 列目が青い `@行名` でも、行き先はリンクの記録でなく表の側にある */
  rowNames: ReadonlySet<string>;
};

function mentionsByBlock(page: GraphiumPage, links: readonly BlockLink[]): BlockMentions[] {
  const byBlock = new Map<string, BlockMentions>();
  for (const [id, block] of liveBlocksOf(page.blocks)) {
    const rowNames = Object.keys(ownGet(page.tableMeta, id)?.noteLinks ?? {}).map((name) => normalizeOperationName(nfc(name)));
    byBlock.set(id, {
      labels: mentionLabelsInBlock(block, true),
      text: nfc(blockToPlainText(block)),
      links: [],
      unnamed: 0,
      rowNames: new Set(rowNames),
    });
  }
  for (const link of links) {
    // 題の一致だけで張ったもの（via）は、はじめから本文に `@` が無い
    if (link.type !== "reference" || link.via === "title-mention") continue;
    const at = byBlock.get(link.sourceBlockId) ?? { labels: new Set<string>(), text: "", links: [], unnamed: 0, rowNames: new Set<string>() };
    if (hasName(link.targetNoteId!)) at.links.push(link);
    else at.unnamed += 1;
    byBlock.set(link.sourceBlockId, at);
  }
  return [...byBlock.values()];
}

/**
 * 本文に残っていないつなぎの記録を見つける。
 * メモや資料を外す前の本文で呼ぶ（外したあとの本文では、`@…` が固定の語に替わっている）。
 */
export function findGoneLinks(doc: GraphiumDocument, known: KnownTargets = {}): GoneLinks {
  const pages = (Array.isArray(doc?.pages) ? doc.pages : []).filter((page) => !!page && typeof page === "object");
  const { labelOf, assetIdOf } = targetLookup(known);
  const cited = (Array.isArray(doc?.citedAssetFileIds) ? doc.citedAssetFileIds : []).filter((id) => typeof id === "string");
  const lines = (Array.isArray(doc?.noteLinks) ? doc.noteLinks : []).filter((line) => typeof line?.targetNoteId === "string");
  // リンクの記録が無くても、だれを指すかが分かる名前（リンクの記録を持たなかったころの `@…`）
  const explained = new Set([...cited, ...lines.map((line) => line.targetNoteId)].map(labelOf));

  const gone = new Set<unknown>();
  /** 本文のどこかに、リンクの記録より多く見えている名前（記録のある分は linked で見る） */
  const shown = new Set<string>();
  const linked = new Set<string>();
  /** だれを指すか分からない `@…` が本文にあるか */
  let hasStray = false;

  for (const page of pages) {
    const live = liveBlocksOf(page.blocks);
    const links = outwardLinks(page);
    // ほかのノートの出力を使う線は、相手の題の控えを持つ。元のブロックが無ければ、画面のどこにも出ない
    for (const link of links) if (link.type !== "reference" && !live.has(link.sourceBlockId)) gone.add(link);

    // 表の行に紐付いた相手は、セルの文字を変えていても行から開ける
    const rowLinked = new Set(Object.values(page.tableMeta ?? {}).flatMap((meta) => Object.values(meta?.noteLinks ?? {})));
    const blocks = mentionsByBlock(page, links);
    /** そのブロックの記録では説明できない `@…` */
    const unexplainedIn = ({ labels, links: here, rowNames }: BlockMentions) => {
      const names = new Set(here.map((link) => labelOf(link.targetNoteId!)));
      return [...labels].filter((label) => !names.has(label) && !rowNames.has(normalizeOperationName(label)));
    };
    // 本文の中で運ばれて、記録と離れた `@…` も「残っている」に数える
    const moved = new Set(blocks.flatMap(unexplainedIn));

    for (const block of blocks) {
      const names = block.links.map((link) => labelOf(link.targetNoteId!));
      for (const label of block.labels) {
        // 同じ名前の相手がほかにもあるとき、残っている `@…` がだれを指すかは、記録で分かる
        const times = Math.max(1, block.text.split(`@${label}`).length - 1);
        if (times > names.filter((name) => name === label).length) shown.add(label);
      }
      // `@## 条件` は、このノートの見出しへの参照。相手の題でないと分かれば、余りに数えない
      const unexplained = unexplainedIn(block).filter((label) => !HEADING_LABEL_RE.test(label));
      const unseen = block.links.filter((link) => {
        const name = labelOf(link.targetNoteId!);
        return !rowLinked.has(link.targetNoteId!) && !(name && (block.labels.has(name) || moved.has(name)));
      });
      if (unexplained.length === 0) for (const link of unseen) gone.add(link);
      // 残した記録 1 つは、分からない `@…` 1 つの説明になりうる（名前を変えた相手・メモ）
      const strays = unexplained.filter((label) => !explained.has(label)).length;
      if (strays > unseen.length + block.unnamed) hasStray = true;
    }
    for (const link of links) if (!gone.has(link)) linked.add(assetIdOf(link.targetNoteId!));
  }

  // ノートどうしの線は、保存のときと同じ決まりで見る（前に保存したままのノートには残っている）
  if (known.noteId) {
    const rest = withoutGoneLinks(doc, { links: gone, citedAssetIds: new Set() });
    const { removed } = pruneDocConnections({ ...rest, noteLinks: lines }, {
      ownerNoteId: known.noteId,
      labelOfTarget: labelOf,
      targetInfo: noteLinkTargetInfoResolver(known.noteIndex),
    });
    for (const line of removed) gone.add(line);
  }

  const isShown = (label: string | null) => label !== null && shown.has(label);
  const isGone = (id: string) => !hasStray && !linked.has(assetIdOf(id)) && !isShown(labelOf(id));
  return { links: gone, citedAssetIds: new Set(cited.filter(isGone)) };
}

/** 見つけた記録を落としたノートを返す。落とすものが無ければ同じ参照。doc は書き換えない */
export function withoutGoneLinks(doc: GraphiumDocument, gone: GoneLinks): GraphiumDocument {
  let changed = false;
  /** 残すものだけの配列。落とすものが無ければ同じ参照 */
  const keep = <T>(list: T[], isGone: (item: T) => boolean): T[] => {
    if (!Array.isArray(list) || !list.some(isGone)) return list;
    changed = true;
    return list.filter((item) => !isGone(item));
  };
  const isGoneLink = (link: unknown) => gone.links.has(link);

  const next = { ...doc };
  if (Array.isArray(doc?.pages)) {
    next.pages = doc.pages.map((page) => {
      if (!page || typeof page !== "object") return page;
      const provLinks = keep(page.provLinks, isGoneLink);
      const knowledgeLinks = keep(page.knowledgeLinks, isGoneLink);
      const links = page.links && keep(page.links, isGoneLink);
      if (provLinks === page.provLinks && knowledgeLinks === page.knowledgeLinks && links === page.links) return page;
      return { ...page, provLinks, knowledgeLinks, ...(links ? { links } : {}) };
    });
  }
  // 空になった欄は、欄ごと無くす（はじめから無かったノートと同じ形にする）
  if (doc?.noteLinks) {
    next.noteLinks = keep(doc.noteLinks, isGoneLink);
    if (next.noteLinks.length === 0) delete next.noteLinks;
  }
  if (doc?.citedAssetFileIds) {
    next.citedAssetFileIds = keep(doc.citedAssetFileIds, (id) => gone.citedAssetIds.has(id));
    if (next.citedAssetFileIds.length === 0) delete next.citedAssetFileIds;
  }
  return changed ? next : doc;
}
