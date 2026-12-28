// Knowledge のページを @ で入れたときの、本文の文字（`@` の後ろ）。
//
// 今の形は「🤖 題」。以前は「🤖 Topic: 題」のように、種類の英語も文字として保存していた。
// 保存済みのノートは書き換えないので、名前を比べるところは両方の形を同じ相手とみなす
// （canonicalMentionLabel を、比べる両側に通す）。画面では種類の英語だけを隠す
// （mention-kind-plugin.ts）。

/** 以前の形で題の前に付いていた種類の英語 */
export const LEGACY_WIKI_KINDS = ["Summary", "Concept", "Topic"] as const;

const KIND = `(?:${LEGACY_WIKI_KINDS.join("|")}): `;
const LEGACY_LABEL_RE = new RegExp(`🤖 (?:${KIND})+`, "gu");

/** `@🤖 Topic: 題` の、題の手前まで（後ろに題があるときだけ）。1 つめの組が種類の英語 */
export const LEGACY_MENTION_HEAD = new RegExp(`@🤖 (${KIND})(?=\\S)`, "gu");

/** 本文に入れる名前（`@` は含まない） */
export function formatWikiMentionLabel(title: string): string {
  return `🤖 ${title}`;
}

/** 以前の形の名前。改名のときに、保存済みのノートの文字を探すのに使う */
export function legacyWikiMentionLabels(title: string): string[] {
  return LEGACY_WIKI_KINDS.map((kind) => `🤖 ${kind}: ${title}`);
}

/**
 * 比べるための形（種類の英語を落とす）。表示や保存には使わない。
 * 題そのものが「Concept: …」で始まるページもあるので、必ず両側に通して比べる
 */
export function canonicalMentionLabel(label: string): string {
  return label.includes("🤖") ? label.replace(LEGACY_LABEL_RE, "🤖 ") : label;
}

/** 本文の名前（`@` は含まない）が、この題の Knowledge のページを指すか */
export function isWikiMentionOf(label: string, title: string): boolean {
  return label.startsWith("🤖") && canonicalMentionLabel(label) === canonicalMentionLabel(formatWikiMentionLabel(title));
}
