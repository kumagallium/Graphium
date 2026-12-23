// 抜き出し（writeMode "extract"）で行を足したトピックページの整理。
// LLM は番号と見出しだけを返し、本文は元の行のままここで組み立てる（文は書き直さない）。
// LLM の呼び出しは引数の ask で受け取る（この中は段取りだけ）。

import { SOURCE_CITATION_RE, parseSourceCitations } from "../../lib/source-citations";

export type OrganizeStep = "small" | "outline" | "assign" | "order" | "keep" | "dependent";
export type OrganizePayload = { title: string; sentences: string[]; headings?: string[] };
/** step ごとの正規化済みの応答。失敗は null */
export type OrganizeAsk = (step: OrganizeStep, payload: OrganizePayload) => Promise<any | null>;

export type OrganizePage = { id: string; title: string; body: string; isMain: boolean };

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
  /** 検査に通らず元の本文に戻したページ */
  reverted: number;
};

const MIN_UNITS = 4; // これ未満のページは並べ替えない
const BIG_UNITS = 60; // これを超えるページは見出しを決めてから分けて並べる
const ASSIGN_CHUNK = 50;
const DEP_CHUNK = 80;
const HUB_UNITS = 30; // これ以上の主題のページだけ、ほかのページと同じ行を外す
const HUB_KEEP = 8; // 外しても、これより少なくはしない
const MAX_UNIT_LINES = 4;
const CONCURRENCY = 4;
/** サーバーが 1 回に受け取る文の数と、1 文の長さ */
const MAX_SENTENCES = 120;
const MAX_SENTENCE_LENGTH = 4000;

/** 前の文に頼る書き出し（AI を待たずに分かるもの） */
const DEP_RE = /^(しかし|そのため|このため|また、|さらに|一方、|ただし|なお、|したがって|そこで|次いで|同年|同社|同地域|同製品|同電池|同グループ|これ|それ|前者|後者|彼ら|当時)/;

/** 「食い違い・未解決」の節の見出し（日英韓。改訂の指示が書かせる見出しと同じ） */
export const DISAGREEMENT_HEADING_RE = /^#{1,6}\s*(食い違い|disagreements|견해\s*차이)/i;
const RELATED_HEADING_RE = /^#{1,6}\s*(関連ページ|related pages|관련 페이지)\s*$/i;

const RELATED_HEADING: Record<string, string> = { ja: "関連ページ", en: "Related pages", ko: "관련 페이지" };
const REST_HEADING: Record<string, string> = { ja: "その他", en: "Other", ko: "기타" };
const pick = (table: Record<string, string>, language: string) => table[language.split("-")[0]] ?? table.en;

type ParsedBody = {
  /** 整理の対象（見出し・空行・単位の行を元の順で） */
  main: Array<{ line: string; unit: boolean }>;
  /** 特別な節（そのまま残す） */
  special: string[];
  /** 関連ページの節（見出しと題の行） */
  related: string[];
};

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

/** 出典の一節に改行があって割れた行は、記号が閉じるまでつなぐ（3 行まで） */
function repairLines(body: string): string[] {
  const out: string[] = [];
  let open = "";
  let parts: string[] = [];
  const flush = () => { out.push(...parts); open = ""; parts = []; };
  for (const raw of body.split("\n")) {
    if (/^#{1,6}\s/.test(raw) || (!open && !raw.trim())) {
      if (open) flush();
      out.push(raw);
      continue;
    }
    const current = open ? `${open} ${raw.trim()}` : raw;
    if (count(current, /\[\[/g) > count(current, /\]\]/g)) {
      parts.push(raw);
      if (parts.length >= 3) flush();
      else open = current;
      continue;
    }
    open = "";
    parts = [];
    out.push(current);
  }
  if (open) flush();
  return out;
}

function parseBody(body: string): ParsedBody {
  const parsed: ParsedBody = { main: [], special: [], related: [] };
  let specialLevel = 0;
  let inRelated = false;
  for (const line of repairLines(body)) {
    const heading = /^(#{1,6})\s/.exec(line);
    if (heading) {
      inRelated = false;
      if (specialLevel && heading[1].length <= specialLevel) specialLevel = 0;
      if (!specialLevel && DISAGREEMENT_HEADING_RE.test(line)) specialLevel = heading[1].length;
      else if (!specialLevel && RELATED_HEADING_RE.test(line)) {
        inRelated = true;
        parsed.related.push(line);
        continue;
      }
    }
    if (specialLevel) parsed.special.push(line);
    // 関連ページの節のあとに足された行は出典を持つので、本文の行として扱う
    else if (inRelated && !line.includes("[[source:")) {
      if (line.trim()) parsed.related.push(line);
    } else parsed.main.push({ line, unit: !heading && !!line.trim() });
  }
  return parsed;
}

/**
 * 抜き出した行を本文に足す。末尾が特別な節・関連ページの節なら、その手前に入れる
 * （後ろに足すと節の中の行になってしまう）
 */
export function appendTopicLines(body: string, lines: string): string {
  if (!body) return lines;
  const all = body.split("\n");
  const at = all.findIndex((l) => DISAGREEMENT_HEADING_RE.test(l) || RELATED_HEADING_RE.test(l));
  if (at < 0) return `${body}\n${lines}`;
  const head = all.slice(0, at).join("\n").replace(/\n+$/, "");
  return `${head ? `${head}\n` : ""}${lines}\n\n${all.slice(at).join("\n")}`;
}

/** 並べ替えの単位。前の文に頼る行は、頼られる行と 1 つにまとめる */
type Unit = { lines: string[]; claim: string };

const claimOf = (line: string) => line.replace(SOURCE_CITATION_RE, "").trim();
const sentenceOf = (u: Unit) => (u.claim || u.lines.join(" ")).slice(0, MAX_SENTENCE_LENGTH);
const numbersOf = (s: string): string[] => s.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? [];
const sourcesOf = (u: Unit) => u.lines.flatMap((l) => parseSourceCitations(l).map((c) => c.sourceId));

/** AI が無い番号・同じ番号の繰り返しを返した（そのページは整理しない） */
class InvalidAnswer extends Error {}

function checked(value: unknown, max: number, min = 1): number[] {
  if (!Array.isArray(value)) throw new InvalidAnswer("番号の一覧が無い");
  const seen = new Set<number>();
  for (const x of value) {
    if (!Number.isInteger(x) || x < min || x > max) throw new InvalidAnswer(`範囲外の番号: ${x}`);
    // 0（置き場なし）は何度出てもよい
    if (x !== 0 && seen.has(x)) throw new InvalidAnswer(`番号の重複: ${x}`);
    seen.add(x);
  }
  return value as number[];
}

/** 重複の組から、落とす単位を決める（落とす文にだけある数値・出典があれば落とさない） */
function dropsFrom(groups: unknown, units: Unit[], stats: OrganizeStats): Set<number> {
  const drop = new Set<number>();
  const kept = new Set<number>();
  for (const g of Array.isArray(groups) ? groups : []) {
    const ids = checked(g, units.length);
    const keep = ids[0];
    if (keep === undefined || drop.has(keep)) continue;
    const numbers = new Set(numbersOf(units[keep - 1].claim));
    const sources = new Set(sourcesOf(units[keep - 1]));
    for (const d of ids.slice(1)) {
      // 一度残すと決めた文は落とさない（組どうしで打ち消し合うと内容が消える）
      if (kept.has(d) || drop.has(d)) continue;
      if (numbersOf(units[d - 1].claim).some((x) => !numbers.has(x)) || sourcesOf(units[d - 1]).some((s) => !sources.has(s))) {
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
    .map((s) => `## ${s.heading}\n${s.units.flatMap((u) => u.lines).join("\n")}`)
    .join("\n\n");

type Ctx = { language: string; ask: OrganizeAsk; stats: OrganizeStats };

/** 並べた結果。null は整理できなかった（元の順のまま使う） */
type Arranged = { body: string; dropped: Unit[] } | null;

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
    return { heading: String(s.heading), units: ids.map((x) => units[x - 1]) };
  });
  const rest = units.filter((_, i) => !used.has(i + 1) && !drop.has(i + 1));
  if (rest.length) sections.push({ heading: pick(REST_HEADING, ctx.language), units: rest });
  return { body: render(sections), dropped: [...drop].map((x) => units[x - 1]) };
}

const chunksOf = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

async function arrangeBig(title: string, units: Unit[], ctx: Ctx): Promise<Arranged> {
  // 見出しを決めるだけなので、多すぎるときは全体から均等に抜いて見せる
  const sample = units.length <= MAX_SENTENCES
    ? units
    : Array.from({ length: MAX_SENTENCES }, (_, i) => units[Math.floor((i * units.length) / MAX_SENTENCES)]);
  const outline = await ctx.ask("outline", { title, sentences: sample.map(sentenceOf) });
  if (!outline || !Array.isArray(outline.headings) || outline.headings.length === 0) return null;
  const headings: string[] = outline.headings.map(String);
  const chunks = chunksOf(units, ASSIGN_CHUNK);
  const answers = await Promise.all(
    chunks.map((chunk) => ctx.ask("assign", { title, sentences: chunk.map(sentenceOf), headings })),
  );
  const buckets: Unit[][] = headings.map(() => []);
  const stray: Unit[] = [];
  chunks.forEach((chunk, c) => {
    const assign = answers[c]?.assign;
    if (assign !== undefined) {
      if (!Array.isArray(assign) || assign.length > chunk.length
        || assign.some((h: unknown) => !Number.isInteger(h) || (h as number) < 0 || (h as number) > headings.length)) {
        throw new InvalidAnswer("見出しの番号が範囲外");
      }
    }
    chunk.forEach((u, i) => {
      const h = assign?.[i] ?? 0;
      if (h > 0) buckets[h - 1].push(u);
      else stray.push(u);
    });
  });
  if (stray.length === units.length) return null;
  const dropped: Unit[] = [];
  const sections: Section[] = await Promise.all(headings.map(async (heading, h) => {
    const parts = await Promise.all(chunksOf(buckets[h], MAX_SENTENCES).map(async (part) => {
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
  if (stray.length) sections.push({ heading: pick(REST_HEADING, ctx.language), units: stray });
  return { body: render(sections), dropped };
}

/** 前の文に頼る行を、直前の単位につなぐ */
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

/** 主題のページから、まったく同じ行がほかのページにある単位を外す。戻りは外した単位 */
async function moveFromMain(title: string, units: Unit[], elsewhere: Set<string>, ctx: Ctx): Promise<Unit[]> {
  if (units.length < HUB_UNITS) return [];
  const movable = units.filter((u) => u.lines.every((l) => elsewhere.has(l)));
  const keep = new Set<Unit>();
  for (const part of chunksOf(movable, DEP_CHUNK)) {
    const answer = await ctx.ask("keep", { title, sentences: part.map(sentenceOf) });
    // 選べなかったら外さない
    if (!answer) { part.forEach((u) => keep.add(u)); continue; }
    for (const x of checked(answer.keep, part.length)) keep.add(part[x - 1]);
  }
  const candidates = movable.filter((u) => !keep.has(u));
  const canMove = Math.max(0, Math.min(candidates.length, units.length - HUB_KEEP));
  return candidates.slice(candidates.length - canMove);
}

/** 表・コード・複数行の数式は行を並べ替えると壊れるので、整理しない */
const HAS_MULTILINE_BLOCK_RE = /^\s*(```|\||\$\$\s*$)/m;

/** 本文の単位の行が、入力から「落とした分」を除いたものと一致するか */
function sameLines(body: string, expected: string[]): boolean {
  const actual = parseBody(body).main.filter((x) => x.unit).map((x) => x.line);
  if (actual.length !== expected.length) return false;
  const a = [...actual].sort();
  const b = [...expected].sort();
  return a.every((line, i) => line === b[i]);
}

async function organizePage(
  page: OrganizePage,
  parsed: ParsedBody,
  others: Array<{ title: string; lines: string[] }>,
  ctx: Ctx,
): Promise<string> {
  if (HAS_MULTILINE_BLOCK_RE.test(page.body)) return page.body;
  const lines = parsed.main.filter((x) => x.unit).map((x) => x.line);
  let units = await buildUnits(page.title, lines, ctx);
  const elsewhere = new Set(others.flatMap((o) => o.lines));
  const moved = page.isMain ? await moveFromMain(page.title, units, elsewhere, ctx) : [];
  const movedSet = new Set(moved);
  units = units.filter((u) => !movedSet.has(u));

  let arranged: Arranged = null;
  if (units.length > BIG_UNITS) arranged = await arrangeBig(page.title, units, ctx);
  else if (units.length >= MIN_UNITS) arranged = await arrangeSmall(page.title, units, ctx);

  let main: string;
  if (arranged) {
    main = arranged.body;
  } else {
    // 並べられなかった: 元の順と見出しのまま、外した行だけを除く
    const removed = moved.flatMap((u) => u.lines);
    main = parsed.main
      .filter((x) => {
        const at = x.unit ? removed.indexOf(x.line) : -1;
        if (at >= 0) removed.splice(at, 1);
        return at < 0;
      })
      .map((x) => x.line)
      .join("\n")
      .trim();
  }

  const titles = page.isMain ? [...new Set(others.map((o) => o.title))] : [];
  const related = titles.length
    ? [
        `## ${pick(RELATED_HEADING, ctx.language)}`,
        ...titles.map((t) => (/\[\[|\]\]/.test(t) ? `- ${t}` : `- [[${t}]]`)),
      ]
    : parsed.related;
  const blocks = [main, parsed.special.join("\n").trim(), related.join("\n").trim()].filter(Boolean);
  // 何も変えていないページは、空行の違いだけで書き直さない
  if (!arranged && moved.length === 0 && titles.length === 0) return page.body;
  const body = blocks.join("\n\n");

  // 検査: 入力の行 −（重複）−（外した行）と一致しなければ、元の本文に戻す
  const expected = [...lines];
  for (const line of [...moved, ...(arranged?.dropped ?? [])].flatMap((u) => u.lines)) {
    const at = expected.indexOf(line);
    if (at >= 0) expected.splice(at, 1);
  }
  if (!sameLines(body, expected)) throw new InvalidAnswer("整理後の行が入力と一致しない");
  ctx.stats.moved += moved.length;
  ctx.stats.dropped += arranged?.dropped.length ?? 0;
  return body;
}

/**
 * ページを整理する。戻りの bodies は全ページ分（整理しなかった・できなかったページは元の本文）
 */
export async function organizeExtractedPages(
  pages: OrganizePage[],
  opts: { language: string; ask: OrganizeAsk; signal?: AbortSignal; log?: (...args: unknown[]) => void },
): Promise<{ bodies: Map<string, string>; stats: OrganizeStats }> {
  const stats: OrganizeStats = { calls: 0, failed: 0, dropped: 0, guarded: 0, moved: 0, joined: 0, reverted: 0 };
  const log = opts.log ?? (() => {});
  const originals = new Map(pages.map((p) => [p.id, p.body]));

  // 同時に走らせる呼び出しは CONCURRENCY 本まで
  let running = 0;
  const waiting: Array<() => void> = [];
  const ask: OrganizeAsk = async (step, payload) => {
    while (running >= CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      if (opts.signal?.aborted) return null;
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
  const ctx: Ctx = { language: opts.language, ask, stats };

  const parsed = pages.map((p) => parseBody(p.body));
  const linesList = parsed.map((b) => b.main.filter((x) => x.unit).map((x) => x.line));
  const bodies = new Map<string, string>();
  await Promise.all(pages.map(async (page, i) => {
    const others = pages
      .map((p, k) => ({ title: p.title, lines: p.isMain ? [] : linesList[k], k }))
      .filter((o) => o.k !== i);
    try {
      bodies.set(page.id, await organizePage(page, parsed[i], others, ctx));
    } catch (err) {
      stats.reverted++;
      log("トピックの整理を取りやめた（元の本文のまま）:", page.title, err);
      bodies.set(page.id, page.body);
    }
  }));
  // 途中で止められたら、どのページも変えない
  return { bodies: opts.signal?.aborted ? originals : bodies, stats };
}
