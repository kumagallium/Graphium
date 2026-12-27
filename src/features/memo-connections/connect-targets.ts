// メモの「@」でつなげる相手（過去のメモ・ノート・AI ナレッジ）を探す。画面を持たない純関数。

import type { CaptureEntry } from "../mobile-capture";
import { splitMemoBody } from "../asset-browser/memo-body";
import { memoSourceLabel } from "./candidates";
import { getNoteSuggestions } from "../block-link/mention-menu";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import { formatDate } from "../../lib/format-datetime";
import type { MemoConnectSources } from "./connect-sources";
import { noteConnectionId } from "./memo-connection-store";
import { normalizeNfkc } from "../../lib/normalize-text";

export type MemoConnectTarget = {
  /** 組の片方として記録する id（メモの id、または note:<ノートの id>） */
  id: string;
  kind: "memo" | "note" | "knowledge";
  label: string;
  /** 見分けるための 2 行目（書いた場所・日付など） */
  sub?: string;
};

const MEMO_LIMIT = 6;
const NOTE_LIMIT = 6;
const KNOWLEDGE_LIMIT = 4;

function fold(s: string): string {
  return normalizeNfkc(s).toLowerCase();
}

/** 先頭の 1 行（空行は飛ばす） */
export function firstLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
}

/**
 * カーソルの直前で打ちかけの「@」を見つける。全角の ＠ も受ける。
 * メールアドレスの途中（英数字のすぐ後ろ）は対象にしない。空白を打ったら終わり
 */
export function findMemoMention(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /[@＠]([^\s@＠]*)$/.exec(before);
  if (!m) return null;
  const prev = before[m.index - 1];
  if (prev !== undefined && /[A-Za-z0-9._%+-]/.test(prev)) return null;
  return { start: m.index, query: m[1] };
}

function searchMemos(
  captures: readonly CaptureEntry[],
  query: string,
  exclude: ReadonlySet<string>,
  assetNameOf: MemoConnectSources["assetNameOf"],
): MemoConnectTarget[] {
  const q = fold(query);
  return captures
    .filter((c) => !c.deletedAt && !c.archivedAt && !exclude.has(c.id))
    .filter((c) => !q || fold(`${c.text}\n${memoSourceLabel(c, assetNameOf) ?? ""}`).includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, MEMO_LIMIT)
    .map((c) => ({
      id: c.id,
      kind: "memo" as const,
      label: firstLine(splitMemoBody(c.text).body),
      sub: [memoSourceLabel(c, assetNameOf), formatDate(c.createdAt)].filter(Boolean).join(" · "),
    }));
}

/** 相手の候補。メモ → ノート → AI ナレッジの順。exclude は組の id（自分自身・選び済み） */
export function searchMemoConnectTargets(
  query: string,
  sources: Pick<MemoConnectSources, "captureIndex" | "noteIndex" | "assetNameOf">,
  exclude: ReadonlySet<string> = new Set(),
): MemoConnectTarget[] {
  const memos = searchMemos(sources.captureIndex?.captures ?? [], query, exclude, sources.assetNameOf);
  if (!sources.noteIndex) return memos;
  // ノートの探し方は本文の @ と同じ（題名 → 見出し・フォルダ → 本文）
  const byId = new Map(sources.noteIndex.notes.map((n) => [n.noteId, n] as const));
  const notes: MemoConnectTarget[] = [];
  const knowledge: MemoConnectTarget[] = [];
  for (const s of getNoteSuggestions([], undefined, sources.noteIndex, query)) {
    const entry = byId.get(s.id);
    const id = noteConnectionId(s.id);
    if (!entry || entry.deletedAt || entry.archivedAt || exclude.has(id)) continue;
    const isKnowledge = entry.source === "ai";
    const list = isKnowledge ? knowledge : notes;
    if (list.length >= (isKnowledge ? KNOWLEDGE_LIMIT : NOTE_LIMIT)) continue;
    list.push({ id, kind: isKnowledge ? "knowledge" : "note", label: entry.title, sub: s.subtext ?? formatDate(entry.modifiedAt) });
  }
  return [...memos, ...notes, ...knowledge];
}

/** 組の相手のノートを索引から引く。消した・見つからないノートは null */
export function findConnectedNote(index: GraphiumIndex | null | undefined, noteId: string): NoteIndexEntry | null {
  const n = index?.notes.find((x) => x.noteId === noteId);
  return n && !n.deletedAt ? n : null;
}
