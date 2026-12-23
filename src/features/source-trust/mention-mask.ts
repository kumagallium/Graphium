// ナレッジのページの本文から、「参照しない」の資料を指す「@題」を落とす（純関数。アプリと MCP で共通）。
//
// 混在ページ（外した資料とそうでない資料の両方から作ったトピックなど）は AI に渡る。
// その References や文中の引用には「@試作7 …」のように資料の題がそのまま入っているので、
// 本文を渡す出口で題だけを落とす。保存してあるページは変えない（印を外せば元どおり渡る）。
//
// 人が書いたノートの本文には使わない。書いたのは利用者で、そのノート自体は外していないため。

import type { ExcludedSets, TrustMediaEntry, TrustNoteEntry } from "./trust-resolve";

export type MentionTitles = {
  /** 外れた資料の題（長い順）。同じ題の、外れていない資料があるものは入れない */
  excluded: readonly string[];
  /** 外れていない資料の題のうち、外れた題で始まるもの（「試作7」と「試作7 改良版」を取り違えない） */
  longerVisible: readonly string[];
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
  if (sets.noteIds.size === 0 && sets.mediaIds.size === 0) return NO_MENTION_TITLES;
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
  const list = [...excluded].sort((a, b) => b.length - a.length);
  return { excluded: list, longerVisible: [...visible].filter((v) => list.some((e) => v.startsWith(e))) };
}

/** 半角の英数字で終わる題は、続きも英数字なら別の語とみなす（「Run1」と「Run10」） */
function endsAtWord(text: string, end: number): boolean {
  return !(/[A-Za-z0-9]/.test(text[end - 1] ?? "") && /[A-Za-z0-9]/.test(text[end] ?? ""));
}

/** 「@題」「@🤖 題」のうち、外れた資料を指すものを落とす */
export function maskExcludedMentions(text: string, titles: MentionTitles): string {
  if (titles.excluded.length === 0 || !text.includes("@")) return text;
  let out = "";
  let pos = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at < pos) continue;
    const start = text.startsWith("🤖 ", at + 1) ? at + 1 + "🤖 ".length : at + 1;
    const hit = titles.excluded.find((t) => text.startsWith(t, start) && endsAtWord(text, start + t.length));
    if (!hit) continue;
    if (titles.longerVisible.some((v) => v.length > hit.length && text.startsWith(v, start) && endsAtWord(text, start + v.length))) continue;
    out += text.slice(pos, at);
    pos = start + hit.length;
  }
  return pos === 0 ? text : out + text.slice(pos);
}
