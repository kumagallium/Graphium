// ナレッジの本文の正本（wikiMeta.topicMarkdown）を、共有するページに見えている文にそろえる（共有の写し用）
//
// 正本は、AI が次に書き直すときの「前の本文」。AI が書いたときのままで、ページを手で直しても変わらない。
// そのまま渡すと、手で消した文や直す前の文が共有フォルダのファイルに残り、写した相手が AI に
// 書き直させると本文にも戻る。そこで、ページに見えなくなった行だけを、いまのページの文に替える。
//
// - 見えている行は変えない（引用だけの行の一節は除く。下）。手を入れていないページの正本は、そのまま渡る。
//   `@題` がだれを指すかは題でしか引けず、同じ題の資料や名前の変わった資料では言い切れない。迷う引用は残す
// - 替えた行の引用も、正本の引用から写す。一節（資料の原文の写し）は画面に出ないので、受け持つ文が変わって
//   いない引用にだけ付ける。直す前の値や、消した文の中身が、一節に残らないように
// - 引用だけの行（句読点やかっこが付いただけの行も）は、どの文を受け持つのかが行からは分からない。ほかの行を
//   直したページでは、一節を付けない
// - 人が足しただけの文は入れない

import type { BlockLink } from "../../lib/block-link-types";
import type { GraphiumDocument, GraphiumPage } from "../../lib/document-types";
import { SOURCE_CITATION_RE, formatSourceCitation, parseSourceCitations } from "../../lib/source-citations";
import { inlineContentToText } from "../markdown-export/inline-text";
import { parseExternalSource } from "../network-graph/external-source";
import { LEGACY_WIKI_KINDS } from "../block-link/wiki-mention-label";
import { diffLines } from "../python-block/line-diff";
import { allBlocks } from "../wiki/repair-raw-citations";
import { targetLookup, type KnownTargets } from "./gone-links";
import {
  HIDDEN_MATH,
  hasWords,
  intactIn,
  lineUp,
  nameKey,
  plainReferenceOf,
  plainText,
  referenceTitleOf,
  scopesOf,
  shownPartsOf,
  topicLinesOf,
  type Citation,
  type Lined,
  type LinePiece,
  type Mention,
  type Scope,
  type TopicLine,
} from "./topic-lines";

/** ページの 1 ブロックに出ている文 */
type Shown = Lined<Mention> & { block: any; parts: (string | Mention)[] };

/** 正本と見比べるための、ページの中身 */
type PageView = {
  shown: Shown[];
  /** ブロックに付いた、`@題` の記録 */
  linksOf: (blockId: string) => readonly BlockLink[];
  /** 相手の、ページでの名前（nameKey の形。改名の前後などで 2 つ以上のことがある） */
  namesOf: (id: string) => ReadonlySet<string>;
  /** 参考文献の行がある（書いたときの題が分かる）資料か */
  isListed: (id: string) => boolean;
  /** ページを書くのに使った資料 */
  sourceIds: ReadonlySet<string>;
  /** ページや正本が指している相手 */
  ids: ReadonlySet<string>;
  /** 人が `@` で入れた相手の名前 */
  humanNames: ReadonlySet<string>;
  /** 書いたときの題が分からない資料の、題かもしれないもの（plainText の形） */
  looseTitles: ReadonlySet<string>;
};

/** 以前に入れた、AI が書いたページの名前に付く種類（block-link/wiki-mention-label.ts） */
const KIND_PREFIX = /^(?:Summary|Concept|Topic): /;

function readPage(doc: GraphiumDocument, page: GraphiumPage, lines: readonly TopicLine[], known: KnownTargets): PageView {
  const citations = lines.flatMap((line) => line.marks.map(({ item }) => item));
  const sourceIds = new Set([...(doc.wikiMeta?.derivedFromNotes ?? []), ...citations.flatMap(({ sourceId }) => sourceId ?? [])]);
  const ids = new Set(sourceIds);
  const byHuman = new Set<string>();
  const links = new Map<string, BlockLink[]>();
  for (const link of Array.isArray(page.knowledgeLinks) ? page.knowledgeLinks : []) {
    // 題の一致だけで張ったもの（via）は、はじめから本文に `@` が無い
    if (typeof link?.targetNoteId !== "string" || link.via === "title-mention") continue;
    ids.add(link.targetNoteId);
    if (link.createdBy === "human") byHuman.add(link.targetNoteId);
    const here = links.get(link.sourceBlockId);
    if (here) here.push(link);
    else links.set(link.sourceBlockId, [link]);
  }
  const linksOf = (blockId: string) => links.get(blockId) ?? [];

  // 参考文献は、書き直すたびに作り直す一覧で、正本には入らない。題と資料の組はここで分かる
  const rowTitles = new Map<string, string[]>();
  // 題だけの行は、どの資料のものか分からない。ページと同じ題の資料は、`@` の付かない題で出る
  const looseTitles = new Set([plainText(page.title || doc.title || "")]);
  /** 参考文献の、文字だけの行 */
  const plainRows = new Set<any>();
  const body: any[] = [];
  let isReferences = false;
  for (const block of Array.isArray(page.blocks) ? allBlocks(page.blocks) : []) {
    if (block.type === "heading") {
      isReferences = inlineContentToText(block.content).trim() === "References";
      if (isReferences) continue;
    }
    const title = isReferences ? referenceTitleOf(block) : null;
    const plain = isReferences ? plainReferenceOf(block) : null;
    const targets = new Set(linksOf(block.id).map((link) => link.targetNoteId!));
    if (title !== null) {
      for (const id of targets.size === 1 ? targets : []) rowTitles.set(id, [...(rowTitles.get(id) ?? []), title]);
      continue;
    }
    if (plain) {
      looseTitles.add(plain);
      plainRows.add(block);
    }
    body.push(block);
  }

  const { labelOf } = targetLookup(known);
  const names = new Map<string, ReadonlySet<string>>();
  const namesOf = (id: string) => {
    let found = names.get(id);
    if (!found) {
      const label = nameKey(labelOf(id) ?? "");
      const external = parseExternalSource(id);
      // 一覧に無い資料は `source:<id>` の文字で、題の無い URL は URL で出る
      const others = [label, ...LEGACY_WIKI_KINDS.map((kind) => (label ? `${kind}: ${label}` : "")), `source:${id}`, external?.kind === "url" ? external.key : ""];
      found = new Set([...(rowTitles.get(id) ?? []), ...others.filter(Boolean)]);
      names.set(id, found);
    }
    return found;
  };

  const titles = new Set([...[...ids].flatMap((id) => [...namesOf(id)]), ...citations.flatMap(({ title }) => title || [])]);
  const longestFirst = [...titles].sort((a, b) => b.length - a.length);
  const shown = body.map((block) => {
    const parts = shownPartsOf(block, longestFirst);
    return { block, parts, ...lineUp(parts) };
  });
  // 文字だけの行には、本文から動かしてきた行もある。正本の文のうち、本文に足りない分だけを、本文の行とみなす
  const owed = new Map<string, number>();
  const count = (text: string, by: 1 | -1) => {
    const left = (owed.get(text) ?? 0) + by;
    owed.set(text, left);
    return left;
  };
  for (const { pieces } of lines) for (const { text } of pieces) count(text, 1);
  for (const { block, text } of shown) if (!plainRows.has(block)) count(text, -1);
  const isBody = ({ block, text }: Shown) => !plainRows.has(block) || count(text, -1) >= 0;
  return {
    shown: shown.filter((row) => (row.text || row.marks.length > 0) && isBody(row)),
    linksOf,
    namesOf,
    isListed: (id) => rowTitles.has(id),
    sourceIds,
    ids,
    humanNames: new Set([...byHuman].flatMap((id) => [...namesOf(id)])),
    looseTitles,
  };
}

/** この引用のリンクの記録に入る一節（資料に見つからなかった一節は、記録に入らない） */
const quoteOf = ({ passage, unverified }: Pick<Citation, "passage" | "unverified">) => (unverified ? undefined : passage);

/** 人が `@` を入れたブロックか */
const hasHumanLink = (blockId: string, view: PageView) => view.linksOf(blockId).some((link) => link.createdBy === "human");

/** 引用と `@題` は同じものか。2 = 名前が合う、1 = 違うとは言い切れない、0 = 違う */
function fits(citation: Omit<Citation, "raw">, label: string, blockId: string, view: PageView): 0 | 1 | 2 {
  const { sourceId, title } = citation;
  if (label === title || (sourceId !== undefined && view.namesOf(sourceId).has(label))) return 2;
  // 参考文献の行がある資料なら、ページでの名前は分かっている
  const isKnown = sourceId === undefined || view.isListed(sourceId);
  // 人が、引用を別の相手に替えたのかもしれない（段落を貼り直すと、リンクの記録は前のブロックに残る）
  const isReplaced = hasHumanLink(blockId, view) || view.humanNames.has(label);
  return isKnown || isReplaced ? 0 : 1;
}

/** 行とブロックの合い方。missing は見えなくなった引用の数、fit は残った引用の名前の合い方（大きいほど確か） */
type Match = { missing: number; fit: number };

const isBetter = (a: Match, b: Match | undefined) => !b || a.missing < b.missing || (a.missing === b.missing && a.fit > b.fit);

const DATE = /\d{4}(?:-\d{2}){0,2}/y;

/**
 * 正本の行とブロックを、頭から照らし合わせる。文が違えば null。
 * 引用の所にあるのは、同じ資料の `@題` か、文字で出た題（ページの題と同じ資料・一覧に無い資料など）。
 * 食い違いの節では、その後ろに日付が付く。
 */
function matchLine({ text, marks, longest, isDated }: LinePiece, shown: Shown, view: PageView): Match | null {
  if (!shown.text.includes(longest)) return null;
  const last = text.slice(marks[marks.length - 1]?.at ?? 0);
  if (!shown.text.startsWith(text.slice(0, marks[0]?.at)) || !shown.text.endsWith(last)) return null;

  // at = ブロックの何文字目まで来たか、next = まだ使っていない最初の `@題`
  type Way = Match & { at: number; next: number };
  let ways: Way[] = [{ at: 0, next: 0, missing: 0, fit: 0 }];
  const quotes = new Set(view.linksOf(shown.block.id).map((link) => link.targetQuote));
  marks.forEach(({ at, item }, i) => {
    const piece = text.slice(marks[i - 1]?.at ?? 0, at);
    const { sourceId } = item;
    const names = new Map([...(sourceId ? view.namesOf(sourceId) : [item.title!])].map((name) => [plainText(name), 2]));
    if (sourceId && !view.isListed(sourceId)) for (const title of view.looseTitles) if (!names.has(title)) names.set(title, 1);
    const best = new Map<string, Way>();
    const keep = (way: Way) => {
      const key = `${way.at}:${way.next}`;
      if (isBetter(way, best.get(key))) best.set(key, way);
    };
    const add = (way: Way) => {
      keep(way);
      DATE.lastIndex = way.at;
      const date = isDated ? DATE.exec(shown.text)?.[0] : undefined;
      if (date) keep({ ...way, at: way.at + date.length });
    };
    const scores = new Map<string, number>();
    const scoreOf = ({ label, isRaw = false }: Mention): number => {
      const key = `${isRaw}:${label}`;
      let score = scores.get(key);
      if (score === undefined) {
        const fit = fits(item, label, shown.block.id, view);
        // 同じ題の資料が並ぶときは、リンクの記録にある一節で見分ける
        score = fit > 0 && !isRaw && quotes.has(quoteOf(item)) ? fit + 1 : fit;
        scores.set(key, score);
      }
      return score;
    };
    const arrived = new Map<number, Way[]>();
    for (const way of ways) {
      if (!shown.text.startsWith(piece, way.at)) continue;
      const here = way.at + piece.length;
      arrived.set(here, [...(arrived.get(here) ?? []), way]);
    }
    for (const [here, group] of arrived) {
      for (const way of group) {
        add({ ...way, at: here, missing: way.missing + 1 });
        for (const [name, fit] of names) {
          const length = name === "" ? 0 : [name, `@${name}`].find((form) => shown.text.startsWith(form, here))?.length;
          if (length) add({ ...way, at: here + length, fit: way.fit + fit });
        }
      }
      // 次に使う `@題` ごとに、そこまで来た道のうち、いちばんよいものだけを伸ばす
      group.sort((a, b) => a.next - b.next);
      let lead = group[0];
      let g = 0;
      for (let next = lead.next; next < shown.marks.length && shown.marks[next].at <= here; next++) {
        for (; g < group.length && group[g].next <= next; g++) if (isBetter(group[g], lead)) lead = group[g];
        const score = shown.marks[next].at === here ? scoreOf(shown.marks[next].item) : 0;
        if (score > 0) add({ ...lead, at: here, next: next + 1, fit: lead.fit + score });
      }
    }
    ways = [...best.values()];
  });
  let found: Way | undefined;
  for (const way of ways) if (shown.text.slice(way.at) === last && isBetter(way, found)) found = way;
  return found ?? null;
}

/** 正本の行と同じ文のブロック（at は shown の番号）。missing が 0 なら、引用も残っている */
type Pair = { at: number; missing: number };

/**
 * 途中に数式のある行のうち、ブロックが続けて全部見えているものを、まとめてそこに組み直す。ブロックごとに組んだ
 * だけでは、同じ式や同じ言い回しが別の行にもあるとき、消した行のほうに組まれて、残した行が割れる。
 * どちらの行とも読めるときは、ブロックの多い行を採る。
 * isSame は、行の分とブロックが、文も引用も同じものか
 */
function keepTogether(
  topic: readonly TopicLine[],
  isSame: (piece: LinePiece, at: number) => boolean,
  pairs: Map<LinePiece, Pair>,
  ordered: Set<number>,
): void {
  const isWhole = ({ pieces }: TopicLine) => pieces.every((piece) => piece.silent || pairs.has(piece));
  const owners = new Map<number, { line: TopicLine; piece: LinePiece }>();
  for (const line of topic) {
    for (const piece of line.pieces) if (pairs.has(piece)) owners.set(pairs.get(piece)!.at, { line, piece });
  }
  for (const line of topic) {
    if (isWhole(line)) continue;
    const pieces = line.pieces.filter((piece) => !piece.silent);
    const isFree = (at: number) => {
      const owner = owners.get(at)?.line;
      return !owner || owner.pieces.length < line.pieces.length || !isWhole(owner);
    };
    const start = pieces
      .flatMap((piece, i) => (pairs.has(piece) ? [pairs.get(piece)!.at - i] : []))
      .find((from) => pieces.every((piece, i) => isSame(piece, from + i) && isFree(from + i)));
    if (start === undefined) continue;
    const release = (piece: LinePiece | undefined) => {
      const pair = piece && pairs.get(piece);
      if (!pair) return;
      pairs.delete(piece);
      owners.delete(pair.at);
      ordered.delete(pair.at);
    };
    pieces.forEach(release);
    pieces.forEach((piece, i) => {
      const at = start + i;
      release(owners.get(at)?.piece);
      pairs.set(piece, { at, missing: 0 });
      owners.set(at, { line, piece });
      ordered.add(at);
    });
  }
}

/** 正本の行（ブロックごとの分）に、同じ文のブロックを決める。ordered は、並び順も同じ組のブロックの番号 */
function pairLines(topic: readonly TopicLine[], view: PageView): { pairs: Map<LinePiece, Pair>; ordered: ReadonlySet<number> } {
  const { shown } = view;
  const lines = topic.flatMap((line) => line.pieces);
  const visible = lines.flatMap((line, i) => (line.silent ? [] : [i]));
  // 文も引用も同じ行は、同じものとして並びを比べる
  const firsts = new Map<string, number>();
  const firstOf = (line: LinePiece) => JSON.stringify([line.text, line.marks.map(({ at, item }) => [at, item.raw])]);
  for (const i of visible) if (!firsts.has(firstOf(lines[i]))) firsts.set(firstOf(lines[i]), i);
  const sameText = new Map<string, number[]>();
  for (const i of firsts.values()) sameText.set(lines[i].text, [...(sameText.get(lines[i].text) ?? []), i]);
  const cited = [...firsts.values()].filter((i) => lines[i].marks.length > 0);
  const lineFor = (block: Shown): number | undefined => {
    let best: (Match & { line: number }) | undefined;
    for (const line of sameText.get(block.text) ?? cited) {
      const match = matchLine(lines[line], block, view);
      if (match?.missing === 0 && isBetter(match, best)) best = { ...match, line };
    }
    return best?.line;
  };

  const pairs = new Map<LinePiece, Pair>();
  const ordered = new Set<number>();
  const kindOf = new Map(visible.map((i) => [lines[i], firsts.get(firstOf(lines[i]))]));
  const found = shown.map(lineFor);
  const before = visible.map((i) => `=${kindOf.get(lines[i])}`);
  const after = found.map((kind, at) => `=${kind ?? `new ${at}`}`);
  let v = 0;
  let at = 0;
  for (const { kind } of diffLines(before.join("\n"), after.join("\n"))) {
    if (kind === "same") {
      pairs.set(lines[visible[v]], { at, missing: 0 });
      ordered.add(at);
    }
    if (kind !== "add") v += 1;
    if (kind !== "del") at += 1;
  }

  keepTogether(topic, (piece, at) => found[at] !== undefined && kindOf.get(piece) === found[at], pairs, ordered);

  // 残りは、動かした行と、引用だけを消した行。引用のいちばんよく合うブロックを選ぶ
  const free = new Set(shown.map((_, k) => k).filter((k) => !ordered.has(k)));
  for (const line of visible.map((i) => lines[i])) {
    if (pairs.has(line)) continue;
    let best: (Match & Pair) | undefined;
    for (const at of free) {
      const match = matchLine(line, shown[at], view);
      if (match && isBetter(match, best)) best = { ...match, at };
    }
    if (!best) continue;
    free.delete(best.at);
    pairs.set(line, best);
  }
  return { pairs, ordered };
}

/** 見えなくなった行の引用と、それが受け持つ文 */
type Lost = { no: number; item: Citation; scope: Scope };

const lostIn = (lines: readonly TopicLine[]): Lost[] =>
  lines
    .flatMap((line) => {
      const scopes = scopesOf(line);
      return line.marks.map(({ item }, k) => ({ item, scope: scopes[k] }));
    })
    .map((citation, no) => ({ no, ...citation }));

/** 1 種類だけなら、それ */
const only = (list: Iterable<string>): string | undefined => {
  const [first, ...others] = new Set(list);
  return others.length > 0 ? undefined : first;
};

/** k 番目のブロックの `@題` を、順に正本の引用（`[[source:<id>|<一節>]]`）にする関数を作る。だれか分からないものは空にする */
function citer(lost: readonly Lost[], shown: readonly Shown[], view: PageView, isHidden: (id: string) => boolean): (k: number) => string[] {
  const { linksOf, namesOf, sourceIds, ids } = view;
  const intactAt = intactIn(shown, lost);
  const lostIds = [...new Set(lost.flatMap(({ item }) => item.sourceId ?? []))];
  const lostTitles = new Set(lost.map(({ item }) => item.title));
  const labels = new Set(shown.flatMap(({ marks }) => marks.map(({ item }) => item.label)));
  const isSeen = (id: string) => [...namesOf(id)].some((name) => labels.has(name));
  const named = (list: Iterable<string>, label: string) => [...list].filter((id) => namesOf(id).has(label));

  /** 見えなくなった行の資料のうち、この `@題` で出ていたかもしれないもの */
  const candidates = new Map<string, ReadonlySet<string>>();
  const lostAs = (label: string, blockId: string): ReadonlySet<string> => {
    const key = JSON.stringify([label, hasHumanLink(blockId, view)]);
    let found = candidates.get(key);
    if (!found) {
      const isTaken = lostTitles.has(label) || named(ids, label).length > 0;
      found = new Set(
        lostIds.filter((id) => {
          const fit = fits({ sourceId: id }, label, blockId, view);
          // 1 は、名前が変わったのかもしれない資料。`@` の名前がほかの相手のものか、いまの名前でページに出ていれば、違う
          return fit === 2 || (fit === 1 && !isTaken && !isSeen(id));
        }),
      );
      candidates.set(key, found);
    }
    return found;
  };

  /** 受け持つ文が変わった引用の相手。言い切れなければ undefined */
  const targetOf = ({ label, isRaw }: Mention, blockId: string): string | undefined => {
    const cited = lostAs(label, blockId);
    if (cited.size > 0) return only(cited);
    const sources = named(sourceIds, label);
    const others = sources.length > 0 ? sources : named(ids, label);
    if (others.length > 0 || isRaw) return only(others);
    // 名前の変わった相手は、題では引けない。ほかの `@題` のものでないリンクの記録が 1 つだけなら、それ
    return only(linksOf(blockId).flatMap(({ targetNoteId: id }) => (id && !sourceIds.has(id) && !isSeen(id) ? [id] : [])));
  };

  const sizeOf = ({ scope }: Lost) => scope.before.length + scope.after.length;
  return (k) => {
    const { block, marks } = shown[k];
    // 受け持つ文が変わっていない引用。同じ文が 2 回あれば、となりの文まで同じものを選ぶ
    const intact = marks.map(({ at, item }) => {
      const cited = lostAs(item.label, block.id);
      const found = intactAt(k, at).filter((citation) => cited.has(citation.item.sourceId ?? ""));
      const longest = found.reduce((size, citation) => Math.max(size, sizeOf(citation)), 0);
      return found.filter((citation) => sizeOf(citation) === longest);
    });
    const keys = intact.map((found) => found.map(({ no }) => no).join());
    return marks.map(({ item }, i) => {
      // 同じ文に続けて書いた引用は、`@題` も同じ数だけ残っていれば、書いた順に当てる
      const peers = keys.flatMap((key, j) => (key === keys[i] ? [j] : []));
      const raws = intact[i].map((citation) => citation.item.raw);
      const raw = only(raws) ?? (peers.length === raws.length ? raws[peers.indexOf(i)] : undefined);
      if (raw) return raw;
      const id = targetOf(item, block.id);
      if (id === undefined) return "";
      if (sourceIds.has(id)) return formatSourceCitation(id);
      return isHidden(id) ? "" : `[[${item.label.replace(KIND_PREFIX, "")}]]`;
    });
  };
}

/** 食い違いの節で、引用の後ろに付いた日付 */
const DATE_NOTE = /^ \(\d{4}(?:-\d{2}){0,2}\) ?/;

function withoutDates(shown: Shown): Shown {
  const parts = shown.parts.map((part) => (typeof part === "string" ? part.replace(DATE_NOTE, "") : part));
  return { ...shown, parts, ...lineUp(parts) };
}

function linePrefix(block: any): string {
  if (block.type === "heading") return `${"#".repeat(Math.min(Math.max(Number(block.props?.level) || 2, 1), 6))} `;
  if (block.type === "bulletListItem" || block.type === "checkListItem") return "- ";
  return block.type === "numberedListItem" ? "1. " : "";
}

/** ブロックを、正本と同じ書き方の 1 行にする。citations は、ブロックの `@題` の引用 */
function lineOf({ block, parts }: Shown, citations: readonly string[]): string {
  const rest = [...citations];
  const line = parts.map((part) => (typeof part === "string" ? part : (rest.shift() ?? ""))).join("");
  return line.trim() ? linePrefix(block) + line.trimEnd() : "";
}

const passagesIn = (markdown: string) => new Set(parseSourceCitations(markdown).map(({ passage }) => passage));

/** 残す行。引用だけの行は、一節を外す */
const keptLine = ({ text, marks, raw }: TopicLine) =>
  marks.length > 0 && !hasWords(text) ? raw.replace(SOURCE_CITATION_RE, (_raw, id: string) => formatSourceCitation(id.trim())) : raw;

/**
 * 正本の、ページに見えなくなった行を、いまのページの文に替えたノートを返す。替える行が無ければ同じ参照。
 * doc は書き換えない。
 * メモと、外して共有する資料（isHidden）を外す前のノートで呼ぶ（外すと、`@題` が固定の語に替わる）。
 * その相手の引用は id で残すので、あとで外す。題は書かない。
 */
export function withVisibleTopicMarkdown(
  doc: GraphiumDocument,
  known: KnownTargets = {},
  isHidden: (id: string) => boolean = () => false,
): GraphiumDocument {
  const markdown = doc?.wikiMeta?.topicMarkdown;
  const page = doc?.pages?.[0];
  if (typeof markdown !== "string" || !page) return doc;

  const lines = topicLinesOf(markdown);
  const pieces = lines.flatMap((line) => line.pieces);
  const view = readPage(doc, page, lines, known);
  const { pairs, ordered } = pairLines(lines, view);
  const isSeen = (piece: LinePiece) => piece.silent || pairs.get(piece)?.missing === 0;
  const kept = new Set(lines.filter((line) => line.pieces.every(isSeen)));
  if (kept.size === lines.length) return doc;
  // 隠れた式だけが違う文は、ページでは見分けられない。その 1 つが消えていれば、残った行もページの文に替える
  const gone = new Set(pieces.flatMap((piece) => (isSeen(piece) ? [] : piece.text)));
  for (const line of kept) if (line.pieces.some(({ text }) => text.includes(HIDDEN_MATH) && gone.has(text))) kept.delete(line);

  const shown = pieces.some((piece) => piece.isDated) ? view.shown.map(withoutDates) : view.shown;
  const citationsOf = citer(lostIn(lines.filter((line) => !kept.has(line))), shown, view, isHidden);
  const done = new Set([...pairs.values()].map(({ at }) => at));
  const out: string[] = [];
  const rewrite = (at: number) => {
    const line = lineOf(shown[at], citationsOf(at));
    if (line) out.push(line);
    done.add(at);
  };
  /** 直前の、並び順も同じ組のブロック */
  let last = -1;
  for (const line of lines) {
    const isKept = kept.has(line);
    if (isKept) out.push(keptLine(line));
    for (const piece of line.pieces) {
      const pair = pairs.get(piece);
      if (!isKept && pair) rewrite(pair.at);
      // 見えなくなった行。同じ所にある、正本に無いブロックが、直したあとの文
      else if (!isSeen(piece)) for (let at = last + 1; at < shown.length && !ordered.has(at); at++) if (!done.has(at)) rewrite(at);
      if (pair && ordered.has(pair.at)) last = pair.at;
    }
  }
  const topicMarkdown = out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");

  // 正本から無くなった一節は、リンクの記録にも残さない
  const before = passagesIn(markdown);
  const after = passagesIn(topicMarkdown);
  const links = Array.isArray(page.knowledgeLinks) ? page.knowledgeLinks : [];
  const knowledgeLinks = links.map((link) => {
    const passage = link?.targetQuote;
    if (!passage || !before.has(passage) || after.has(passage)) return link;
    const { targetQuote: _targetQuote, ...rest } = link;
    return rest;
  });
  return {
    ...doc,
    pages: doc.pages.map((other, i) => (i === 0 ? { ...page, knowledgeLinks } : other)),
    wikiMeta: { ...doc.wikiMeta!, topicMarkdown },
  };
}
