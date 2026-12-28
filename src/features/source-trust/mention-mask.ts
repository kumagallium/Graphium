// ナレッジのページの本文から、「参照しない」の資料を指す「@題」を落とす（純関数。アプリと MCP で共通）。
//
// 混在ページ（外した資料とそうでない資料の両方から作ったトピックなど）は AI に渡る。
// その References や文中の引用には「@試作7 …」のように資料の題がそのまま入っているので、
// 本文を渡す出口で題だけを落とす。保存してあるページは変えない（印を外せば元どおり渡る）。
//
// 人が書いたノートの本文には使わない。書いたのは利用者で、そのノート自体は外していないため。

import { LEGACY_WIKI_KINDS } from "../block-link/wiki-mention-label";
import type { ExcludedSets, TrustMediaEntry, TrustNoteEntry } from "./trust-resolve";

export type MentionTitles = {
  /** 外れた資料の題（長い順）。同じ題の、外れていない資料があるものは入れない */
  excluded: readonly string[];
  /** 外れていない資料の題のうち、外れた題で始まるもの（「試作7」と「試作7 改良版」を取り違えない） */
  longerVisible: readonly string[];
  /**
   * 記法の文字が入る題は、本文の組み立てで複数の節に分かれ、記法の文字も消える。
   * そのため記法の文字と空白を詰めた形（squeezeMarkup）でも照合する。該当する題が無ければ付かない
   */
  split?: { excluded: readonly string[]; longerVisible: readonly string[] };
};

export const NO_MENTION_TITLES: MentionTitles = { excluded: [], longerVisible: [] };

/** 引用に出る素材の題（拡張子を落とした形でも書かれる） */
function mediaTitles(entry: TrustMediaEntry): string[] {
  const name = entry.name?.trim();
  if (!name) return [];
  const bare = name.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim();
  return bare && bare !== name ? [name, bare] : [name];
}

export function collectMentionTitles(
  notes: readonly TrustNoteEntry[],
  media: readonly TrustMediaEntry[],
  sets: ExcludedSets,
): MentionTitles {
  if (sets.noteIds.size === 0 && sets.mediaIds.size === 0 && sets.sourceIds.size === 0) return NO_MENTION_TITLES;
  const excluded = new Set<string>();
  const visible = new Set<string>();
  for (const n of notes) {
    const title = n.title?.trim();
    if (title) (sets.noteIds.has(n.noteId) ? excluded : visible).add(title);
  }
  for (const m of media) {
    for (const title of mediaTitles(m)) (sets.mediaIds.has(m.fileId) ? excluded : visible).add(title);
  }
  for (const title of visible) excluded.delete(title);

  // 題が引けないまま保存された「@<ID>」も落とす。ID は一意なので「外れていない同じ題」の決まりは当てない
  for (const id of [...sets.noteIds, ...sets.sourceIds]) excluded.add(id);
  for (const id of sets.mediaIds) for (const prefix of MEDIA_ID_PREFIXES) excluded.add(`${prefix}:${id}`);
  const liveUrls = new Set<string>();
  for (const m of media) if (m.url && !sets.mediaIds.has(m.fileId)) liveUrls.add(m.url);
  for (const m of media) {
    if (!m.url || !sets.mediaIds.has(m.fileId) || liveUrls.has(m.url)) continue;
    excluded.add(`url:${m.url}`);
    // 名前の無い URL の資料は、URL そのものが題として保存される
    if (!m.name?.trim()) excluded.add(m.url);
  }
  // 生きた URL の ID が、外れた URL の ID で始まるときに取り違えない
  for (const url of liveUrls) visible.add(`url:${url}`);

  const list = byLength(excluded);
  // 外れた素材が多いと一覧が長くなるので、総当たりにせず長さごとの前方一致で調べる
  const longerThan = (values: Iterable<string>, base: ReadonlySet<string>, lengths: readonly number[]) =>
    [...values].filter((v) => lengths.some((n) => n <= v.length && base.has(v.slice(0, n))));
  const index = indexOf(list);
  const titles: MentionTitles = { excluded: list, longerVisible: longerThan(visible, index.set, index.lengths) };

  const split = byLength(new Set(list.filter((t) => MARKUP_TITLE_RE.test(t)).map(squeezeMarkup).filter(Boolean)));
  if (split.length === 0) return titles;
  const squeezed = indexOf(split);
  const longer = longerThan(new Set([...visible].map(squeezeMarkup)), squeezed.set, squeezed.lengths).filter(
    (v) => !squeezed.set.has(v),
  );
  return { ...titles, split: { excluded: split, longerVisible: longer } };
}

function byLength(values: Iterable<string>): string[] {
  return [...values].sort((a, b) => b.length - a.length);
}

/** 一覧ごとに 1 回だけ作る、照合用の集合と長さの種類（長い順） */
type TitleIndex = { set: ReadonlySet<string>; lengths: readonly number[] };
const indexCache = new WeakMap<readonly string[], TitleIndex>();

function indexOf(list: readonly string[]): TitleIndex {
  let index = indexCache.get(list);
  if (!index) {
    const set = new Set(list);
    index = { set, lengths: [...new Set([...set].map((t) => t.length))].sort((a, b) => b - a) };
    indexCache.set(list, index);
  }
  return index;
}

/** 本文の組み立てで節が分かれる記法の文字を持つ題 */
const MARKUP_TITLE_RE = /[*`\[\]()$\\|]|<su[bp]/i;
/** 詰めるときに消すもの（上付き・下付きのタグ、記法の文字、空白） */
const SQUEEZED_RE = /<\/?su[bp](?:\s[^<>]*)?>|[*`\[\]()$\\|\s]/gi;

/** 記法の文字と空白を詰めた形 */
export function squeezeMarkup(text: string): string {
  return text.replace(SQUEEZED_RE, "");
}

/** 詰めた形と、その i 文字目が元の文字列の何文字目か */
export function squeezeWithMap(text: string): { squeezed: string; map: number[] } {
  let squeezed = "";
  const map: number[] = [];
  let pos = 0;
  const take = (end: number) => {
    squeezed += text.slice(pos, end);
    for (let i = pos; i < end; i++) map.push(i);
  };
  for (const m of text.matchAll(SQUEEZED_RE)) {
    take(m.index);
    pos = m.index + m[0].length;
  }
  take(text.length);
  return { squeezed, map };
}

/** 素材を指す派生元の ID の接頭辞 */
const MEDIA_ID_PREFIXES = ["pdf", "document", "data", "image", "conversation", "audio", "video"] as const;

/** 1 つの引用の中身の上限（文字数） */
const MAX_CITATION_CHARS = 2000;

/**
 * 本文に生で残った `[[X]]`・`[[X⟦P:n⟧]]` のうち、外れた資料を指すものを落とす。
 * 見出しやコードの印の中の引用と、古い形の `[[題]]` は、引用の置き換えを通らずに残る。
 * 中身の読み方は wiki-service の TOKEN_RE の 1 つめの枝と同じ（角括弧を含む題も読む）。
 * 閉じの `]]` を先に探すので、入力の長さに比例する時間で終わる。
 */
export function maskRawCitations(text: string, titles: MentionTitles, isHidden: (id: string) => boolean): string {
  if (!text.includes("[[") || !text.includes("]]")) return text;
  const excluded = indexOf(titles.excluded).set;
  const hides = (inner: string): boolean => {
    const x = inner.trim().replace(/\u27E6P:\d+\u27E7$/, "").trim();
    if (!x) return false;
    if (excluded.has(x) || isHidden(x)) return true;
    const ref = /^(?:source|claim):(.*)$/.exec(x);
    if (!ref) return false;
    // source: は「ID|一節」の形もある
    const id = ref[1].split("|")[0].trim();
    return !!id && isHidden(id);
  };

  let out = "";
  let copied = 0;
  // 直前の閉じ（または改行）より後ろで見た、最初と最後の「[[」
  let first = -1;
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") {
      first = last = -1;
    } else if (c === "[" && text[i + 1] === "[") {
      if (first < 0 || i - first - 2 > MAX_CITATION_CHARS) first = i;
      last = i;
    } else if (c === "]" && text[i + 1] === "]") {
      let end = i + 2;
      while (text[end] === "]") end++;
      // 2〜3 個の並びは最後の 2 個が閉じ。4 個以上は引用にならない
      if (first >= 0 && end - i <= 3) {
        for (const start of first === last ? [first] : [first, last]) {
          const length = end - 2 - (start + 2);
          if (length <= 0 || length > MAX_CITATION_CHARS || !hides(text.slice(start + 2, end - 2))) continue;
          out += text.slice(copied, start);
          copied = end;
          break;
        }
      }
      first = last = -1;
      i = end - 1;
    }
  }
  return copied === 0 ? text : out + text.slice(copied);
}

/** 半角の英数字で終わる題は、続きも英数字なら別の語とみなす（「Run1」と「Run10」） */
function endsAtWord(text: string, end: number): boolean {
  return !(/[A-Za-z0-9]/.test(text[end - 1] ?? "") && /[A-Za-z0-9]/.test(text[end] ?? ""));
}

/** start から始まる、一覧の中で最も長い一致の長さ（無ければ 0） */
function matchLength(text: string, start: number, index: TitleIndex, ends: (end: number) => boolean): number {
  for (const n of index.lengths) {
    if (start + n <= text.length && index.set.has(text.slice(start, start + n)) && ends(start + n)) return n;
  }
  return 0;
}

/** 以前の形（「@🤖 Topic: 題」）の種類の英語。詰めた形では後ろの空白が無い */
const KIND_HEAD_RE = new RegExp(`(?:${LEGACY_WIKI_KINDS.join("|")}): ?`, "y");

/** @ の後ろで、題が始まりうる位置（🤖 の後ろ。以前の形なら、種類の英語の後ろも） */
function titleStarts(text: string, at: number, robot: string): number[] {
  if (!text.startsWith(robot, at + 1)) return [at + 1];
  const start = at + 1 + robot.length;
  KIND_HEAD_RE.lastIndex = start;
  const kind = KIND_HEAD_RE.exec(text);
  return kind ? [start, start + kind[0].length] : [start];
}

/**
 * 「@題」「@🤖 題」「@🤖 Topic: 題」のうち、外れた資料を指す範囲（元の文字列の位置。位置の順で、重ならない）。
 * breaks は「ここで入れ物が終わる」位置で、そこで終わる一致は続きが英数字でも語の切れ目とみなす
 */
export function mentionRanges(
  text: string,
  titles: MentionTitles,
  breaks?: ReadonlySet<number>,
): Array<[at: number, end: number]> {
  const strict: Array<[number, number]> = [];
  if (titles.excluded.length === 0 || !text.includes("@")) return strict;

  const excluded = indexOf(titles.excluded);
  const longer = indexOf(titles.longerVisible);
  let pos = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at < pos) continue;
    const ends = (end: number) => !!breaks?.has(end) || endsAtWord(text, end);
    for (const start of titleStarts(text, at, "🤖 ")) {
      const hit = matchLength(text, start, excluded, ends);
      if (!hit || matchLength(text, start, longer, ends) > hit) continue;
      pos = start + hit;
      strict.push([at, pos]);
      break;
    }
  }
  if (!titles.split) return strict;
  // 頭が同じ短い題で厳密に一致した「@」もあるので、詰めた照合はすべての「@」にかける

  const { squeezed, map } = squeezeWithMap(text);
  const split = indexOf(titles.split.excluded);
  const splitLonger = indexOf(titles.split.longerVisible);
  // 詰めると後ろの語とつながるので、元の文字列で語が切れていても一致とみなす
  const ends = (end: number) =>
    endsAtWord(squeezed, end) || !!breaks?.has(map[end - 1] + 1) || endsAtWord(text, map[end - 1] + 1);
  const ranges = [...strict];
  for (let i = squeezed.indexOf("@"); i >= 0; i = squeezed.indexOf("@", i + 1)) {
    for (const start of titleStarts(squeezed, i, "🤖")) {
      const hit = matchLength(squeezed, start, split, ends);
      if (!hit || matchLength(squeezed, start, splitLonger, ends) > hit) continue;
      ranges.push([map[i], map[start + hit - 1] + 1]);
      break;
    }
  }
  if (ranges.length === strict.length) return strict;

  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [at, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && at < prev[1]) prev[1] = Math.max(prev[1], end);
    else merged.push([at, end]);
  }
  return merged;
}

/**
 * 「@題」「@🤖 題」のうち、外れた資料を指すものを落とす。
 * replace を渡すと、落とす代わりにその戻り値を置く（hit = 落とす文字、at = 元の文字列の中の位置）。
 */
export function maskExcludedMentions(
  text: string,
  titles: MentionTitles,
  replace?: (hit: string, at: number) => string,
): string {
  const ranges = mentionRanges(text, titles);
  if (ranges.length === 0) return text;
  let out = "";
  let pos = 0;
  for (const [at, end] of ranges) {
    out += text.slice(pos, at);
    if (replace) out += replace(text.slice(at, end), at);
    pos = end;
  }
  return out + text.slice(pos);
}
