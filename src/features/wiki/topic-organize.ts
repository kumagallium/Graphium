// 抜き出し（writeMode "extract"）で行を足したトピックページの整理。
// LLM は番号と見出しだけを返し、本文は元の行のままここで組み立てる（文は書き直さない）。
// LLM の呼び出しは引数の ask で受け取る（この中は段取りだけ）。
//
// 原則: 動かせる・落とせるのは、この実行で足した行だけ。前からページにあった行・見出し・節は
// 1 文字も変えず、順も変えない。

import { SOURCE_CITATION_RE, parseSourceCitations } from "../../lib/source-citations";

export type OrganizeStep = "small" | "outline" | "assign" | "order" | "keep" | "dependent";
export type OrganizePayload = { title: string; sentences: string[]; headings?: string[] };
/** step ごとの正規化済みの応答。失敗は null */
export type OrganizeAsk = (step: OrganizeStep, payload: OrganizePayload) => Promise<any | null>;

export type OrganizePage = {
  id: string;
  title: string;
  /** 足した行を含む本文 */
  body: string;
  isMain: boolean;
  /** この実行で足した行 */
  addedLines: string[];
};

export type OrganizeStats = {
  calls: number;
  failed: number;
  /** 重複として落とした単位 */
  dropped: number;
  /** 数値や出典を失うので落とさなかった数 */
  guarded: number;
  /** 主題のページから外した単位 */
  moved: number;
  /** 前の文につないだ行 */
  joined: number;
  /** 検査に通らず「足しただけ」の形に戻したページ */
  reverted: number;
};

const MIN_UNITS = 4; // これ未満のページは並べ替えない
const BIG_UNITS = 60; // これを超えるページは見出しを決めてから分けて並べる
/** 見出しへ振るときの 1 回の文の数。振れなかった文（読めなかった応答・抜けた番号）は、減らして聞き直す */
const ASSIGN_CHUNKS = [50, 25, 10];
/** 見出しをまたぐ重複の候補にする、文字の並びの重なり（短い方の文に対する割合） */
const SIMILAR_OVERLAP = 0.5;
const SIMILAR_CHUNK = 40;
/** 総当たりで比べるので、これより多いページでは候補を探さない */
const SIMILAR_MAX_UNITS = 1500;
const DEP_CHUNK = 80;
const HUB_UNITS = 30; // これ以上の主題のページだけ、ほかのページと同じ行を外す
const HUB_KEEP = 8; // 外しても、これより少なくはしない
const MAX_UNIT_LINES = 4;
const CONCURRENCY = 4;
/** サーバーが 1 回に受け取る数と長さ */
const MAX_SENTENCES = 120;
const MAX_SENTENCE_LENGTH = 4000;
const MAX_HEADINGS = 40;
const MAX_HEADING_LENGTH = 120;

/** 前の文に頼る書き出し（AI を待たずに分かるもの） */
const DEP_RE = /^(しかし|そのため|このため|また、|さらに|一方、|ただし|なお、|したがって|そこで|次いで|同年|同社|同地域|同製品|同電池|同グループ|これ|それ|前者|後者|彼ら|当時)/;

/** 「食い違い・未解決」の節の見出し（日英韓。改訂の指示が書かせる見出しと同じ） */
export const DISAGREEMENT_HEADING_RE = /^#{1,6}\s*(食い違い|disagreements|견해\s*차이)/i;
const RELATED_HEADING_RE = /^#{1,6}\s*(関連ページ|related pages|관련 페이지)\s*$/i;
const HEADING_RE = /^(#{1,6})\s/;

const RELATED_HEADING: Record<string, string> = { ja: "関連ページ", en: "Related pages", ko: "관련 페이지" };
const REST_HEADING: Record<string, string> = { ja: "その他", en: "Other", ko: "기타" };
const pick = (table: Record<string, string>, language: string) => table[language.split("-")[0]] ?? table.en;

const isBlank = (line: string) => line.trim() === "";

const MAX_LABEL_LENGTH = 200;

/**
 * 本文や題に使うトピックの名前を 1 行にする。見出し・引用・リンクの別名の記法を持ち込む名前は
 * 使わない（null）。`[[題]]` の形にしたとき出典と読まれる名前も使わない。
 * 題の改行から偽の節や出典が本文に入らないようにするため
 */
export function normalizeTopicLabel(raw: string): string | null {
  const label = raw.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH).trim();
  if (!label || label.startsWith("#") || label.includes("[[") || label.includes("]]") || label.includes("|")) return null;
  if (label.toLowerCase().startsWith("source:") || parseSourceCitations(`[[${label}]]`).length > 0) return null;
  return label;
}

/** 関連ページの節に足してよい行の形（`- [[題]]` の 1 行だけ） */
function isRelatedItem(line: string): boolean {
  if (!line.startsWith("- [[") || !line.endsWith("]]") || /[\r\n]/.test(line)) return false;
  const title = line.slice(4, -2);
  return !!title && !title.includes("[[") && !title.includes("]]") && parseSourceCitations(line).length === 0;
}

/** 中身の末尾の位置（end の手前の空行は飛ばす） */
function contentEnd(lines: string[], end: number, floor: number): number {
  let at = end;
  while (at > floor && isBlank(lines[at - 1])) at--;
  return at;
}

/**
 * 抜き出した行を本文に足す。特別な節・関連ページの節があれば、その手前に入れる
 * （後ろに足すと節の中の行になってしまう）。元の行は 1 つも変えない
 */
export function appendTopicLines(body: string, lines: string): string {
  if (!body) return lines;
  const all = body.split("\n");
  const found = all.findIndex((l) => DISAGREEMENT_HEADING_RE.test(l) || RELATED_HEADING_RE.test(l));
  const at = found < 0 ? all.length : contentEnd(all, found, 0);
  all.splice(at, 0, ...lines.split("\n"));
  return all.join("\n");
}

type Heading = { at: number; text: string; special: boolean; related: boolean };

/** 見出しの一覧。特別な節の中の小見出しも special */
function headingsOf(lines: string[]): Heading[] {
  const out: Heading[] = [];
  let specialLevel = 0;
  lines.forEach((line, at) => {
    const m = HEADING_RE.exec(line);
    if (!m) return;
    if (specialLevel && m[1].length <= specialLevel) specialLevel = 0;
    if (!specialLevel && DISAGREEMENT_HEADING_RE.test(line)) specialLevel = m[1].length;
    out.push({ at, text: line.slice(m[1].length).trim(), special: specialLevel > 0, related: RELATED_HEADING_RE.test(line) });
  });
  return out;
}

/** 見出し heading の節の末尾（次の見出しの手前） */
function sectionEnd(lines: string[], headings: Heading[], heading: Heading): number {
  const next = headings.find((h) => h.at > heading.at);
  return contentEnd(lines, next ? next.at : lines.length, heading.at + 1);
}

/** 並べ替えの単位。前の文に頼る行は、頼られる行と 1 つにまとめる */
type Unit = { lines: string[]; claim: string };

const claimOf = (line: string) => line.replace(SOURCE_CITATION_RE, "").trim();
const sentenceOf = (u: Unit) => (u.claim || u.lines.join(" ")).slice(0, MAX_SENTENCE_LENGTH);
const numbersOf = (s: string): string[] => s.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? [];
const citationsOf = (u: Unit) => u.lines.flatMap((l) => parseSourceCitations(l));
const linesOfUnits = (units: Unit[]) => units.flatMap((u) => u.lines);

/** AI が無い番号・同じ番号の繰り返しを返した（そのページは整理しない） */
class InvalidAnswer extends Error {}

function checked(value: unknown, max: number): number[] {
  if (!Array.isArray(value)) throw new InvalidAnswer("番号の一覧が無い");
  const seen = new Set<number>();
  for (const x of value) {
    if (!Number.isInteger(x) || x < 1 || x > max) throw new InvalidAnswer(`範囲外の番号: ${x}`);
    if (seen.has(x)) throw new InvalidAnswer(`番号の重複: ${x}`);
    seen.add(x);
  }
  return value as number[];
}

/** 重複の組から、落とす単位を決める（落とす行にしか無い数値・一節・資料があれば落とさない） */
function dropsFrom(groups: unknown, units: Unit[], stats: OrganizeStats): Set<number> {
  const drop = new Set<number>();
  const kept = new Set<number>();
  for (const g of Array.isArray(groups) ? groups : []) {
    const ids = checked(g, units.length);
    const keep = ids[0];
    if (keep === undefined || drop.has(keep)) continue;
    const citations = citationsOf(units[keep - 1]);
    const numbers = new Set(numbersOf(units[keep - 1].claim));
    const passages = new Set(citations.map((c) => c.passage));
    const sources = new Set(citations.map((c) => c.sourceId));
    for (const d of ids.slice(1)) {
      // 一度残すと決めた文は落とさない（組どうしで打ち消し合うと内容が消える）
      if (kept.has(d) || drop.has(d)) continue;
      const lost = numbersOf(units[d - 1].claim).some((x) => !numbers.has(x))
        || citationsOf(units[d - 1]).some((c) => !sources.has(c.sourceId) || (c.passage !== undefined && !passages.has(c.passage)));
      if (lost) {
        stats.guarded++;
        continue;
      }
      drop.add(d);
      kept.add(keep);
    }
  }
  return drop;
}

type Section = { heading: string; units: Unit[] };

const render = (sections: Section[]): string =>
  sections
    .filter((s) => s.units.length)
    .map((s) => `## ${s.heading}\n${linesOfUnits(s.units).join("\n")}`)
    .join("\n\n");

type Ctx = { language: string; ask: OrganizeAsk; stats: OrganizeStats; log: (...args: unknown[]) => void };

/** 並べた結果。null は整理できなかった（元の順のまま使う） */
type Arranged = { body: string; dropped: Unit[] } | null;

/** AI の見出しが特別な節・関連ページの節に見えるときは「その他」にする（次の回に節として扱われる） */
function safeHeading(heading: unknown, language: string): string {
  const line = `## ${String(heading)}`;
  return DISAGREEMENT_HEADING_RE.test(line) || RELATED_HEADING_RE.test(line)
    ? pick(REST_HEADING, language)
    : String(heading);
}

async function arrangeSmall(title: string, units: Unit[], ctx: Ctx): Promise<Arranged> {
  const answer = await ctx.ask("small", { title, sentences: units.map(sentenceOf) });
  if (!answer || !Array.isArray(answer.sections)) return null;
  const drop = dropsFrom(answer.duplicates, units, ctx.stats);
  // 同じ番号が 2 つの節に出るのも重複として扱う
  checked(answer.sections.flatMap((s: any) => s?.ids ?? []), units.length);
  const used = new Set<number>();
  const sections: Section[] = answer.sections.map((s: any) => {
    const ids = (s.ids as number[]).filter((x) => !drop.has(x));
    ids.forEach((x) => used.add(x));
    return { heading: safeHeading(s.heading, ctx.language), units: ids.map((x) => units[x - 1]) };
  });
  const rest = units.filter((_, i) => !used.has(i + 1) && !drop.has(i + 1));
  if (rest.length) sections.push({ heading: pick(REST_HEADING, ctx.language), units: rest });
  return { body: render(sections), dropped: [...drop].map((x) => units[x - 1]) };
}

const chunksOf = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** 単位を見出しへ振る。戻りは単位ごとの見出しの番号（0 は置き場なし）。全部失敗なら null */
async function assignUnits(title: string, units: Unit[], headings: string[], ctx: Ctx): Promise<number[] | null> {
  const assigned = units.map(() => 0);
  let answered = false;
  for (const size of ASSIGN_CHUNKS) {
    const pending = units.map((_, i) => i).filter((i) => assigned[i] === 0);
    if (pending.length === 0) break;
    await Promise.all(chunksOf(pending, size).map(async (chunk) => {
      const answer = await ctx.ask("assign", { title, sentences: chunk.map((i) => sentenceOf(units[i])), headings });
      const assign = answer?.assign;
      if (assign === undefined) return;
      if (!Array.isArray(assign) || assign.length > chunk.length
        || assign.some((h: unknown) => !Number.isInteger(h) || (h as number) < 0 || (h as number) > headings.length)) {
        throw new InvalidAnswer("見出しの番号が範囲外");
      }
      answered = true;
      chunk.forEach((i, k) => { assigned[i] = (assign[k] as number | undefined) ?? 0; });
    }));
  }
  return answered ? assigned : null;
}

/** 文字の 3 つ組（空白・記号は除く）。文がどれだけ似ているかを AI を使わずに見る */
function trigramsOf(claim: string): Set<string> {
  const chars = [...claim.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")];
  return new Set(chars.slice(2).map((_, i) => chars.slice(i, i + 3).join("")));
}

/** 文字の並びが似ている単位の組（位置の一覧）。どれとも似ていない単位は入らない */
export function similarGroups(claims: string[]): number[][] {
  if (claims.length > SIMILAR_MAX_UNITS) return [];
  const grams = claims.map(trigramsOf);
  const root = claims.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < grams.length; i++) {
    for (let j = i + 1; j < grams.length; j++) {
      const [small, large] = grams[i].size <= grams[j].size ? [grams[i], grams[j]] : [grams[j], grams[i]];
      if (small.size < 5) continue;
      let shared = 0;
      for (const g of small) if (large.has(g)) shared++;
      if (shared / small.size >= SIMILAR_OVERLAP) root[find(j)] = find(i);
    }
  }
  const groups = new Map<number, number[]>();
  claims.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  return [...groups.values()].filter((g) => g.length > 1);
}

/**
 * 見出しへ振る前に、ページ全体から似た文を集めて重複を落とす。見出しごとの確認だけでは、
 * 別の見出しに振られた同じ内容の文が両方残る。落とすかどうかは AI が決め、dropsFrom の守りも通す
 */
async function dropSimilar(title: string, units: Unit[], ctx: Ctx): Promise<Set<Unit>> {
  const dropped = new Set<Unit>();
  // 組を途中で切らずに詰める
  const parts: number[][] = [];
  for (const group of similarGroups(units.map(sentenceOf))) {
    const last = parts[parts.length - 1];
    if (last && last.length + group.length <= SIMILAR_CHUNK) last.push(...group);
    else parts.push(...chunksOf(group, MAX_SENTENCES));
  }
  await Promise.all(parts.map(async (part) => {
    if (part.length < 2) return;
    const members = part.map((i) => units[i]);
    const answer = await ctx.ask("order", { title, sentences: members.map(sentenceOf) });
    if (!answer) return;
    for (const x of dropsFrom(answer.duplicates, members, ctx.stats)) dropped.add(members[x - 1]);
  }));
  return dropped;
}

async function arrangeBig(title: string, all: Unit[], ctx: Ctx): Promise<Arranged> {
  const similar = await dropSimilar(title, all, ctx);
  const units = all.filter((u) => !similar.has(u));
  // 見出しを決めるだけなので、多すぎるときは全体から均等に抜いて見せる
  const sample = units.length <= MAX_SENTENCES
    ? units
    : Array.from({ length: MAX_SENTENCES }, (_, i) => units[Math.floor((i * units.length) / MAX_SENTENCES)]);
  const outline = await ctx.ask("outline", { title, sentences: sample.map(sentenceOf) });
  if (!outline || !Array.isArray(outline.headings) || outline.headings.length === 0) return null;
  const headings: string[] = outline.headings.map((h: unknown) => safeHeading(h, ctx.language));
  const assigned = await assignUnits(title, units, headings, ctx);
  if (!assigned || assigned.every((h) => h === 0)) return null;
  const dropped: Unit[] = [...similar];
  // 振れなかった文も、最後の「その他」で同じように並べて重複を落とす
  const buckets = [...headings, pick(REST_HEADING, ctx.language)].map((heading, h) => ({
    heading,
    bucket: units.filter((_, i) => assigned[i] === (h < headings.length ? h + 1 : 0)),
  }));
  const sections: Section[] = await Promise.all(buckets.map(async ({ heading, bucket }) => {
    const parts = await Promise.all(chunksOf(bucket, MAX_SENTENCES).map(async (part) => {
      if (part.length < 3) return part;
      const answer = await ctx.ask("order", { title, sentences: part.map(sentenceOf), headings: [heading] });
      if (!answer) return part;
      const drop = dropsFrom(answer.duplicates, part, ctx.stats);
      const order = checked(answer.ids, part.length).filter((x) => !drop.has(x));
      const used = new Set(order);
      dropped.push(...[...drop].map((x) => part[x - 1]));
      // 出てこなかった番号は元の順のまま末尾に足す（文を失わない）
      return [...order.map((x) => part[x - 1]), ...part.filter((_, i) => !used.has(i + 1) && !drop.has(i + 1))];
    }));
    return { heading, units: parts.flat() };
  }));
  return { body: render(sections), dropped };
}

/** 足した行のうち前の文に頼る行を、直前の単位につなぐ */
async function buildUnits(title: string, lines: string[], ctx: Ctx): Promise<Unit[]> {
  const claims = lines.map(claimOf);
  const dependent = new Set<number>();
  claims.forEach((c, i) => { if (i > 0 && DEP_RE.test(c)) dependent.add(i); });
  if (lines.length >= MIN_UNITS) {
    for (let start = 0; start < lines.length; start += DEP_CHUNK) {
      const sentences = lines.slice(start, start + DEP_CHUNK)
        .map((l, i) => (claims[start + i] || l).slice(0, MAX_SENTENCE_LENGTH));
      const answer = await ctx.ask("dependent", { title, sentences });
      if (!answer) continue;
      for (const x of checked(answer.dependent, sentences.length)) if (x >= 2) dependent.add(start + x - 1);
    }
  }
  const units: Unit[] = [];
  lines.forEach((line, i) => {
    const last = units[units.length - 1];
    if (last && dependent.has(i) && last.lines.length < MAX_UNIT_LINES) {
      last.lines.push(line);
      last.claim = `${last.claim} ${claims[i]}`.trim();
      ctx.stats.joined++;
    } else units.push({ lines: [line], claim: claims[i] });
  });
  return units;
}

/**
 * 主題のページから、まったく同じ行がほかのページ（整理後）にある単位を外す。戻りは外した単位。
 * total はページ全体の文の数
 */
async function moveFromMain(title: string, units: Unit[], total: number, elsewhere: Set<string>, ctx: Ctx): Promise<Unit[]> {
  if (total < HUB_UNITS) return [];
  const movable = units.filter((u) => u.lines.every((l) => elsewhere.has(l)));
  const keep = new Set<Unit>();
  for (const part of chunksOf(movable, DEP_CHUNK)) {
    const answer = await ctx.ask("keep", { title, sentences: part.map(sentenceOf) });
    // 選べなかったら外さない
    if (!answer) { part.forEach((u) => keep.add(u)); continue; }
    for (const x of checked(answer.keep, part.length)) keep.add(part[x - 1]);
  }
  const candidates = movable.filter((u) => !keep.has(u));
  const canMove = Math.max(0, Math.min(candidates.length, total - HUB_KEEP));
  return candidates.slice(candidates.length - canMove);
}

/** 表・コード・複数行の数式は行を並べ替えたり差し込んだりすると壊れる */
const hasMultilineBlock = (lines: string[]) =>
  lines.some((line) => {
    const t = line.trim();
    return t.startsWith("```") || t.startsWith("~~~") || t.startsWith("|") || t === "$$";
  });

/** 行の列から、counts にある行を数のぶんだけ取り除く */
function without(lines: string[], remove: string[]): string[] {
  const counts = new Map<string, number>();
  for (const l of remove) counts.set(l, (counts.get(l) ?? 0) + 1);
  return lines.filter((l) => {
    const n = counts.get(l) ?? 0;
    if (n > 0) counts.set(l, n - 1);
    return n === 0;
  });
}

/** 前からある本文はそのままに、足した単位だけを節の末尾に入れる */
async function placeIntoExisting(title: string, original: string[], units: Unit[], ctx: Ctx): Promise<{ lines: string[]; inserted: string[]; dropped: Unit[] } | null> {
  // 足した行どうしの重複だけを落とす（前からある行とは比べない）
  const dropped: Unit[] = [];
  for (const part of chunksOf(units, MAX_SENTENCES)) {
    if (part.length < 2) continue;
    const answer = await ctx.ask("order", { title, sentences: part.map(sentenceOf) });
    if (!answer) continue;
    dropped.push(...[...dropsFrom(answer.duplicates, part, ctx.stats)].map((x) => part[x - 1]));
  }
  const droppedSet = new Set(dropped);
  const rest = units.filter((u) => !droppedSet.has(u));

  const headings = headingsOf(original);
  const targets = headings.filter((h) => !h.special && !h.related && h.text).slice(0, MAX_HEADINGS);
  let assigned: number[] = rest.map(() => 0);
  if (targets.length && rest.length) {
    const answer = await assignUnits(title, rest, targets.map((h) => h.text.slice(0, MAX_HEADING_LENGTH)), ctx);
    if (!answer) return null;
    assigned = answer;
  }

  const inserts = new Map<number, string[]>();
  const inserted: string[] = [];
  const insert = (at: number, lines: string[]) => inserts.set(at, [...(inserts.get(at) ?? []), ...lines]);
  targets.forEach((h, i) => {
    const lines = linesOfUnits(rest.filter((_, k) => assigned[k] === i + 1));
    if (lines.length) insert(sectionEnd(original, headings, h), lines);
  });
  const stray = linesOfUnits(rest.filter((_, k) => assigned[k] === 0));
  if (stray.length) {
    const label = pick(REST_HEADING, ctx.language);
    const existing = targets.find((h) => h.text === label);
    if (existing) insert(sectionEnd(original, headings, existing), stray);
    else {
      const tail = headings.find((h) => h.special || h.related);
      inserted.push(`## ${label}`);
      insert(tail ? contentEnd(original, tail.at, 0) : contentEnd(original, original.length, 0), [`## ${label}`, ...stray]);
    }
  }
  const lines: string[] = [];
  for (let i = 0; i <= original.length; i++) {
    lines.push(...(inserts.get(i) ?? []));
    if (i < original.length) lines.push(original[i]);
  }
  return { lines, inserted, dropped };
}

/** 関連ページの節に、まだ無い題を足す（前からある行は残す）。節が無ければ末尾に作る */
function addRelated(lines: string[], titles: string[], language: string): { lines: string[]; inserted: string[] } {
  if (titles.length === 0) return { lines, inserted: [] };
  const headings = headingsOf(lines);
  const heading = headings.find((h) => h.related && !h.special);
  const present = new Set(
    heading ? lines.slice(heading.at + 1, sectionEnd(lines, headings, heading)).map((l) => l.trim()) : [],
  );
  const items = titles
    .filter((t) => !present.has(`- [[${t}]]`) && !present.has(`- ${t}`))
    .map((t) => `- [[${t}]]`);
  if (items.length === 0) return { lines, inserted: [] };
  // 組み立てた行の形を確かめる（崩れた行は本文に入れない）
  if (!items.every(isRelatedItem)) throw new InvalidAnswer("関連ページの行の形が崩れている");
  const inserted = heading ? items : [`## ${pick(RELATED_HEADING, language)}`, ...items];
  const next = [...lines];
  next.splice(heading ? sectionEnd(lines, headings, heading) : contentEnd(lines, lines.length, 0), 0, ...inserted);
  return { lines: next, inserted };
}

/** others は主題でないページの整理後の本文（主題のページを整理するときだけ使う） */
async function organizePage(
  page: OrganizePage,
  others: { titles: string[]; lines: Set<string> },
  ctx: Ctx,
): Promise<string> {
  const all = page.body.split("\n");
  const added = page.addedLines;
  const original = without(all, added);
  const isNew = original.every(isBlank);
  const titles = page.isMain
    ? [...new Set(others.titles.flatMap((t) => {
        const label = normalizeTopicLabel(t);
        if (label === null) ctx.log("関連ページに載せない題:", t);
        return label === null ? [] : [label];
      }))]
    : [];
  // 表・コード・数式のあるページは、足した行を節の手前に置いたまま
  if (hasMultilineBlock(all)) {
    const related = addRelated(all, titles, ctx.language);
    return related.lines.join("\n");
  }

  let units = await buildUnits(page.title, added, ctx);
  const total = units.length + (isNew ? 0 : original.filter((l) => !isBlank(l) && !HEADING_RE.test(l)).length);
  const moved = page.isMain ? await moveFromMain(page.title, units, total, others.lines, ctx) : [];
  const movedSet = new Set(moved);
  units = units.filter((u) => !movedSet.has(u));

  let lines: string[];
  const newLines: string[] = [];
  let dropped: Unit[] = [];
  let arranged = false;
  if (isNew) {
    let result: Arranged = null;
    if (units.length > BIG_UNITS) result = await arrangeBig(page.title, units, ctx);
    else if (units.length >= MIN_UNITS) result = await arrangeSmall(page.title, units, ctx);
    if (result) {
      arranged = true;
      dropped = result.dropped;
      lines = result.body.split("\n");
    } else {
      lines = without(all, linesOfUnits(moved));
    }
  } else {
    const placed = units.length ? await placeIntoExisting(page.title, original, units, ctx) : null;
    if (placed) {
      lines = placed.lines;
      newLines.push(...placed.inserted);
      dropped = placed.dropped;
    } else {
      lines = without(all, linesOfUnits(moved));
    }
  }
  const related = addRelated(lines, titles, ctx.language);
  lines = related.lines;
  newLines.push(...related.inserted);

  // 検査: 足した行は「残った・重複で落とした・外した」にちょうど 1 回ずつ。
  // 前からあるページは、足した行と新しく作った行を除くと元の本文と同じ
  const gone = linesOfUnits([...moved, ...dropped]);
  const expected = without(added, gone);
  const addedSet = new Set(added);
  const remaining = lines.filter((l) => addedSet.has(l));
  const once = remaining.length === expected.length && without(remaining, expected).length === 0;
  const untouched = isNew
    ? arranged || without(lines, [...remaining, ...newLines]).every(isBlank)
    : without(lines, [...remaining, ...newLines]).join("\n") === original.join("\n");
  if (!once || !untouched) throw new InvalidAnswer("整理後の本文が検査に通らない");
  ctx.stats.moved += moved.length;
  ctx.stats.dropped += dropped.length;
  return lines.join("\n");
}

/**
 * ページを整理する。戻りの bodies は全ページ分（整理しなかった・できなかったページは入力の本文）
 */
export async function organizeExtractedPages(
  pages: OrganizePage[],
  opts: {
    language: string;
    ask: OrganizeAsk;
    signal?: AbortSignal;
    /** AI を呼ぶ前に毎回聞く。true になったら残りを飛ばし、どのページも変えない */
    shouldStop?: () => boolean | Promise<boolean>;
    log?: (...args: unknown[]) => void;
  },
): Promise<{ bodies: Map<string, string>; stats: OrganizeStats }> {
  const stats: OrganizeStats = { calls: 0, failed: 0, dropped: 0, guarded: 0, moved: 0, joined: 0, reverted: 0 };
  const log = opts.log ?? (() => {});
  const originals = new Map(pages.map((p) => [p.id, p.body]));
  let stopped = false;
  const stop = async () => {
    stopped ||= !!opts.signal?.aborted || !!(await opts.shouldStop?.());
    return stopped;
  };

  // 同時に走らせる呼び出しは CONCURRENCY 本まで
  let running = 0;
  const waiting: Array<() => void> = [];
  const ask: OrganizeAsk = async (step, payload) => {
    while (running >= CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      if (await stop()) return null;
      stats.calls++;
      const answer = await opts.ask(step, payload);
      if (!answer) stats.failed++;
      return answer;
    } catch (err) {
      stats.failed++;
      log("トピックの整理の呼び出しに失敗:", step, payload.title, err);
      return null;
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  const ctx: Ctx = { language: opts.language, ask, stats, log };

  const bodies = new Map<string, string>();
  const organize = async (page: OrganizePage, others: { titles: string[]; lines: Set<string> }) => {
    try {
      bodies.set(page.id, await organizePage(page, others, ctx));
    } catch (err) {
      stats.reverted++;
      log("トピックの整理を取りやめた（足しただけの本文のまま）:", page.title, err);
      bodies.set(page.id, page.body);
    }
  };
  // 主題のページは最後に整理する（外した行が、ほかのページの整理後にも残っていることを確かめるため）
  const subPages = pages.filter((p) => !p.isMain);
  await Promise.all(subPages.map((p) => organize(p, { titles: [], lines: new Set() })));
  const elsewhere = new Set(subPages.flatMap((p) => (bodies.get(p.id) ?? p.body).split("\n")));
  for (const page of pages.filter((p) => p.isMain)) {
    await organize(page, {
      titles: pages.filter((p) => p.id !== page.id).map((p) => p.title),
      lines: elsewhere,
    });
  }
  // 途中で止められたら、どのページも変えない
  await stop();
  return { bodies: stopped ? originals : bodies, stats };
}
