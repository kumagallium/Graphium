// トピックの本文（wikiMeta.topicMarkdown）から、小窓に出す抜き出しを作る（純関数）。
import { WIKI_REF_RE } from "../wiki/topic-mention-links";

const EXCERPT_MAX_CHARS = 200;

export function excerptFromTopicMarkdown(md: string): string {
  const flat = md
    .replace(WIKI_REF_RE, "")
    .split("\n")
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
    .map((line) => line.replace(/^\s*(?:[-*+>]|\d+\.)\s+/, ""))
    .join(" ")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    // 印を抜いた跡に残る、句点の前の空白を詰める
    .replace(/ (?=[。、.,])/g, "")
    .trim();
  const chars = Array.from(flat);
  return chars.length > EXCERPT_MAX_CHARS ? `${chars.slice(0, EXCERPT_MAX_CHARS).join("")}…` : flat;
}
