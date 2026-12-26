// 本文に生のまま残った引用 `[[題]]` を、@リンクへ戻す（読み込みのたびに冪等に直す）。
//
// 題に `[` `]` を含む資料（「[第三部] …」など）の引用は、v0.173.8 までの読み取り
// （wiki-service.ts の parseInlineCitations）が拾えず、`[[[第三部] …]]` の文字のまま
// ページに保存されていた。読み取りは直したが、すでに作られたページは作り直すまで
// 生の文字が残る。そこで読み込み時（document-migration.ts の migrateToLatest）に直す。
//
// - 手がかりは同じページの References。References の各行は「@題」の青文字と、その行から
//   資料へのリンク記録（knowledgeLinks）を持つので、題 → 資料 id が分かる
//   （ノート一覧が無くても直せる。References に無い資料の引用は直さず、文字のまま残す）
// - 直した引用には、作り直したときと同じ形のリンク記録（type: reference / layer: knowledge）
//   を足す。ファイルは書き換えない。次に保存されたときに、直した形で書き込まれる
// - 知見の作成は、素材・会話・メモを引用の解決先に持っていなかった（v0.177.1 まで）。解決できない
//   引用は「題だけの独立した文字の要素」として保存されているので、それも同じ手がかりで戻す。
//   文の途中に同じ文字が出てくるだけのもの（地の文）は引用と言い切れないので触らない
// - 足したリンク記録には直す前の文字（repaired）を残す。出典照合の指紋はその文字で計算する
// - ナレッジページ（wikiMeta を持つ文書）だけが対象。普通のノートの `[[…]]` には触らない

import { bracketRefStarts, linearRegExp } from "../../lib/linear-scan";
import { normalizeNfc } from "../../lib/normalize-text";
import type { GraphiumDocument } from "../../lib/document-types";

/** 引用 1 つ。題の途中の `]` と、`]` で終わる題を許す（parseInlineCitations と同じ規則） */
export const RAW_CITATION_RE = linearRegExp(/\[\[((?:[^\]]|\](?!\])|\](?=\]\](?!\])))+?)\]\](?!\])/g, (text) =>
  bracketRefStarts(text),
);

/** 書いた AI に写させた一節の目印（wiki-service.ts の PASSAGE_MARK_RE と同じ形）。生の文字に残っていたら外す */
export const PASSAGE_MARK_RE = /⟦P:\d+⟧/g;

/** 作り直したときと同じ「@題」の見た目 */
const MENTION_STYLES = { textColor: "blue" } as const;

type Target = { label: string; targetNoteId: string };

function isBlue(item: any): boolean {
  return item?.type === "text" && item.styles?.textColor === "blue";
}

/** 文書順にすべてのブロックを返す（段組みなどの子も含む） */
export function allBlocks(blocks: any[]): any[] {
  const out: any[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      out.push(b);
      if (Array.isArray(b.children)) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

function headingText(block: any): string {
  if (!Array.isArray(block.content)) return "";
  return block.content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("").trim();
}

/** References の各行から、題 → 資料（表示ラベルとリンク先）を集める */
export function collectReferenceTargets(blocks: any[], links: any[]): Map<string, Target> {
  const targets = new Map<string, Target>();
  const flat = allBlocks(blocks);
  const start = referencesStart(flat);
  if (start < 0) return targets;
  const level = Number(flat[start].props?.level) || 1;
  // 行ごとにリンクを全部読み直さない（資料が数万件のページで、行の数 × リンクの数だけかかっていた）
  const idsOfBlock = new Map<unknown, Set<string>>();
  for (const l of links) {
    if (typeof l?.targetNoteId !== "string" || !l.targetNoteId) continue;
    const ids = idsOfBlock.get(l.sourceBlockId);
    if (ids) ids.add(l.targetNoteId);
    else idsOfBlock.set(l.sourceBlockId, new Set([l.targetNoteId]));
  }
  for (let i = start + 1; i < flat.length; i++) {
    const b = flat[i];
    if (b.type === "heading" && (Number(b.props?.level) || 1) <= level) break;
    if (!Array.isArray(b.content)) continue;
    const mentions = b.content.filter(isBlue).map((c: any) => String(c.text).trim()).filter((t: string) => t.startsWith("@"));
    const linkTargets = idsOfBlock.get(b.id);
    // 1 行に @題 が 1 つ・リンク先が 1 つのときだけ対応が決まる
    if (mentions.length !== 1 || linkTargets?.size !== 1) continue;
    const label = mentions[0];
    const targetNoteId = [...linkTargets][0];
    // ナレッジページの引用は「@🤖 題」で出るが、本文の生の引用は題だけ
    const title = titleKey(label.slice(1).replace(/^🤖\s*/u, ""));
    if (title && !targets.has(title)) targets.set(title, { label, targetNoteId });
  }
  return targets;
}

/** 題の照合に使う形。macOS のファイル名は濁点が分かれた形（NFD）で入ることがある */
function titleKey(title: string): string {
  return normalizeNfc(title).trim();
}

type Split = { parts: any[]; added: { targetNoteId: string; before: string; after: string }[] };

/**
 * 角括弧で囲まれた引用 1 つ。`[題]` `【題】`（AI が括弧を変えて書いたもの）と、題の頭に [ ] がある
 * 資料で括弧が 1 つ欠けた `[[第三部] …]`。Markdown のリンク `[文字](URL)` は含めない
 */
const BRACKETED_RE = /(?<!\[)\[((?:\[[^[\]]+\])?[^[\]]+)\](?![\](])|【([^【】]+)】/g;

type Match = { at: number; length: number; target: Target };

function matchCitations(text: string, targets: Map<string, Target>): Match[] {
  // taken（先に取った引用）も text の一致も前から順に並ぶので、戻らずに見比べる。
  // 全部と比べると、引用が数万個並んだ段落で、その数の 2 乗だけかかる
  const collect = (re: RegExp, titleOf: (m: RegExpMatchArray) => string, taken: Match[]): Match[] => {
    const found: Match[] = [];
    let next = 0;
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      while (next < taken.length && taken[next].at + taken[next].length <= at) next++;
      if (next < taken.length && taken[next].at < at + m[0].length) continue;
      const target = targets.get(titleKey(titleOf(m)));
      if (target) found.push({ at, length: m[0].length, target });
    }
    return found;
  };
  const wrapped = text.includes("[[") ? collect(RAW_CITATION_RE, (m) => m[1].replace(PASSAGE_MARK_RE, ""), []) : [];
  const bracketed = collect(BRACKETED_RE, (m) => m[1] ?? m[2], wrapped);
  return [...wrapped, ...bracketed].sort((a, b) => a.at - b.at);
}

/**
 * 1 つの text 要素を、直せる引用ごとに分けた要素列と、足すリンク先の一覧にする。
 * 題だけの独立した要素（bare）は、解決できなかった引用を pushCitation（wiki-service.ts）が
 * 置いた跡なので、要素まるごとを引用とみなす。文の中に出てくるだけの同じ文字は直さない。
 */
function splitRawCitations(item: any, targets: Map<string, Target>, bare: boolean): Split | null {
  const text: string = item.text;
  const whole = bare ? targets.get(titleKey(text)) : undefined;
  const found = whole ? [{ at: 0, length: text.length, target: whole }] : matchCitations(text, targets);
  if (found.length === 0) return null;
  const parts: any[] = [];
  const added: Split["added"] = [];
  let last = 0;
  for (const { at, length, target } of found) {
    if (at > last) parts.push({ ...item, text: text.slice(last, at) });
    parts.push({ type: "text", text: target.label, styles: { ...MENTION_STYLES } });
    added.push({ targetNoteId: target.targetNoteId, before: text.slice(at, at + length), after: target.label });
    last = at + length;
  }
  if (last < text.length) parts.push({ ...item, text: text.slice(last) });
  return { parts, added };
}

/** 文字だけ（リンク・書式なし）の要素か */
function isPlainText(item: any): boolean {
  return (
    item?.type === "text" &&
    typeof item.text === "string" &&
    !Object.values(item.styles ?? {}).some((v) => v && v !== "default")
  );
}

/**
 * References の題がサイト名のまま（例: @note.com）の URL の資料に、本文の引用から題を付け直す。
 * 題に [ ] がある記事で、本文の引用が `[[第三部] …]` と壊れて残ったページが対象。
 * 資料が 1 つだけで、本文に出てくる壊れた引用の題が 1 種類のときだけ直す（取り違えない）。
 */
function renameHostOnlyReference(flat: any[], refStart: number, links: any[], targets: Map<string, Target>): void {
  const entries = [...targets.entries()];
  if (entries.length !== 1) return;
  const [host, target] = entries[0];
  if (!target.targetNoteId.startsWith("url:")) return;
  try {
    if (new URL(target.targetNoteId.slice("url:".length)).hostname !== host) return;
  } catch {
    return;
  }
  const titles = new Set<string>();
  for (const b of flat.slice(0, refStart)) {
    if (!Array.isArray(b.content)) continue;
    for (const c of b.content) {
      if (!isPlainText(c)) continue;
      for (const m of c.text.matchAll(/(?<!\[)\[(\[[^[\]]+\][^[\]]+)\](?![\](])/g)) titles.add(m[1].trim());
    }
  }
  if (titles.size !== 1) return;
  const title = [...titles][0];
  const before = target.label;
  const after = `@${title}`;
  const linkOfBlock = new Map<unknown, any>();
  for (const l of links) {
    if (l?.targetNoteId === target.targetNoteId && !linkOfBlock.has(l.sourceBlockId)) linkOfBlock.set(l.sourceBlockId, l);
  }
  for (const b of flat.slice(refStart + 1)) {
    const link = linkOfBlock.get(b.id);
    if (!link || !Array.isArray(b.content)) continue;
    b.content = b.content.map((c: any) => (isBlue(c) && String(c.text).trim() === before ? { ...c, text: after } : c));
    link.repaired = { before, after };
  }
  targets.delete(host);
  targets.set(titleKey(title), { label: after, targetNoteId: target.targetNoteId });
}

function newLinkId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** References の見出しの位置（無ければ -1） */
function referencesStart(flat: any[]): number {
  return flat.findIndex((b) => b.type === "heading" && headingText(b) === "References");
}

/** ファイル名の拡張子を外した題。AI には拡張子なしの題を渡しているので、本文の引用はこの形で残る */
function withoutExtension(title: string): string {
  return title.replace(/\.(pdf|docx?|md|txt)$/i, "");
}

/**
 * ナレッジページの本文に文字のまま残った引用を、References で分かる資料への @リンクに戻す
 * （破壊的に変更する。直すものが無ければ何もしない）
 */
export function repairRawTitleCitations(doc: GraphiumDocument): void {
  if (!doc?.wikiMeta) return;
  for (const page of doc.pages ?? []) {
    const blocks = page?.blocks;
    if (!Array.isArray(blocks)) continue;
    const links: any[] = Array.isArray(page.knowledgeLinks) ? page.knowledgeLinks : [];
    const targets = collectReferenceTargets(blocks, links);
    if (targets.size === 0) continue;
    const flat = allBlocks(blocks);
    const refStart = referencesStart(flat);
    renameHostOnlyReference(flat, refStart, links, targets);
    for (const [title, target] of [...targets]) {
      const short = withoutExtension(title);
      if (short && !targets.has(short)) targets.set(short, target);
    }
    // ページ自身の題は引用ではない（自己引用は文字のまま置いている）
    if (typeof doc.title === "string") targets.delete(titleKey(doc.title));
    const newLinks: any[] = [];
    flat.slice(0, refStart).forEach((block) => {
      if (block.type === "heading" || !Array.isArray(block.content)) return;
      let changed = false;
      const next: any[] = [];
      for (const item of block.content) {
        const split = isPlainText(item) ? splitRawCitations(item, targets, block.content.length > 1) : null;
        if (!split) {
          next.push(item);
          continue;
        }
        changed = true;
        // 引数に展開しない（要素が 10 万個を超えると RangeError で、ページごと読めなくなる）
        for (const part of split.parts) next.push(part);
        for (const { targetNoteId, before, after } of split.added) {
          newLinks.push({
            id: newLinkId(),
            sourceBlockId: block.id,
            targetBlockId: "",
            targetNoteId,
            type: "reference",
            layer: "knowledge",
            createdBy: "ai",
            repaired: { before, after },
          });
        }
      }
      if (changed) block.content = next;
    });
    if (newLinks.length > 0) page.knowledgeLinks = [...links, ...newLinks];
  }
}
