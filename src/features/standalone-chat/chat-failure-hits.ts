// チャットが失敗したとき、同じ言葉で AI なしに見つかる記録を引く。
// ⌘K の Composer が使っているのと同じ検索（searchNotes + collectLexicalHits）を、
// 自分のノート → ナレッジの順に最大 limit 件まで。使わない設定の種別は Composer と同じく除く。

import { searchNotes } from "../composer/search";
import { SEARCH_FETCH_LIMIT } from "../composer/sections";
import { collectLexicalHits } from "../composer/lexical-hits";
import type { NoteIndexEntry } from "../navigation/index-file";
import type { ChatFailureHit } from "./ChatFailureNotice";

export function findChatFailureHits(
  query: string,
  notes: readonly NoteIndexEntry[],
  hiddenKinds: ReadonlySet<string>,
  limit = 3,
): ChatFailureHit[] {
  const q = query.trim();
  if (!q) return [];
  const noteHits = searchNotes(q, notes as NoteIndexEntry[], {
    limit: SEARCH_FETCH_LIMIT,
    bodyHits: collectLexicalHits(q, ["note"], { limit: SEARCH_FETCH_LIMIT }),
    includeSources: ["human"],
  });
  const pages = notes.filter((n) => !n.wikiKind || !hiddenKinds.has(n.wikiKind));
  const knowledgeHits = searchNotes(q, pages, {
    limit: SEARCH_FETCH_LIMIT,
    bodyHits: collectLexicalHits(q, ["wiki"], { limit: SEARCH_FETCH_LIMIT }),
    includeSources: ["ai"],
  });
  return [...noteHits, ...knowledgeHits].slice(0, limit).map((h) => ({
    // ナレッジ（AI のページ）は、一覧のピークの決まりに合わせて wiki: 付きの id で渡す。
    // 素の id のままだとピークがノートとして読みに行き、開けない
    id: h.entry.source === "ai" || h.entry.wikiKind ? `wiki:${h.entry.noteId}` : h.entry.noteId,
    title: h.entry.title,
    ...(h.bodySnippet ? { snippet: h.bodySnippet.text } : {}),
  }));
}
