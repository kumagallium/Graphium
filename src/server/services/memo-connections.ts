// 「つながるかもしれないメモ」の選び直しのサービス
// 本人が書いたメモ同士の組から、話題は離れているのに関係の形が同じものだけを選び、似ている点を 1 文で添える。
// LLM 呼び出しはルート（routes/memo-connections.ts）側が担当する。ここはプロンプトの組み立てと出力のパース。

import { jsonrepair } from "jsonrepair";
import { generationLanguageName, type GenerationLanguage } from "../../lib/language.js";

export type MemoPickItem = {
  id: string;
  text: string;
  candidates: { id: string; text: string }[];
};

export type MemoPick = { own: string; candidate: string; reason: string };

export const MEMO_PICK_MAX_ITEMS = 12;
export const MEMO_PICK_MAX_CANDIDATES = 8;
export const MEMO_PICK_MAX_TEXT = 800;
export const MEMO_PICK_MAX_ID = 200;
export const MEMO_PICK_MAX_REASON = 200;

function validId(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= MEMO_PICK_MAX_ID;
}
function validText(v: unknown): v is string {
  return typeof v === "string" && v.length >= 1 && v.length <= MEMO_PICK_MAX_TEXT;
}

/** 入力の検証。外れたら null */
export function sanitizeMemoPickItems(raw: unknown): MemoPickItem[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MEMO_PICK_MAX_ITEMS) return null;
  const items: MemoPickItem[] = [];
  const itemIds = new Set<string>();
  for (const it of raw) {
    if (typeof it !== "object" || it === null) return null;
    const { id, text, candidates } = it as { id?: unknown; text?: unknown; candidates?: unknown };
    if (!validId(id) || !validText(text)) return null;
    // 同じ id の item が 2 つあると、出力の照合（allowed）が後勝ちになるので弾く
    if (itemIds.has(id)) return null;
    itemIds.add(id);
    if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > MEMO_PICK_MAX_CANDIDATES) return null;
    const cs: { id: string; text: string }[] = [];
    for (const c of candidates) {
      if (typeof c !== "object" || c === null) return null;
      const { id: cid, text: ctext } = c as { id?: unknown; text?: unknown };
      if (!validId(cid) || !validText(ctext)) return null;
      // 自分自身との組は候補にしない
      if (cid === id) return null;
      cs.push({ id: cid, text: ctext });
    }
    items.push({ id, text, candidates: cs });
  }
  return items;
}

export function buildMemoConnectionsSystemPrompt(language: GenerationLanguage, items: readonly MemoPickItem[]): string {
  const blocks = items
    .map((it) => {
      const cands = it.candidates.map((c) => `  - candidate ${JSON.stringify(c.id)}: ${JSON.stringify(c.text)}`).join("\n");
      return `item ${JSON.stringify(it.id)}: ${JSON.stringify(it.text)}\n${cands}`;
    })
    .join("\n\n");
  return [
    "You help a person notice connections between their own short memos.",
    "Each item below is one memo the person wrote, followed by candidate memos they also wrote.",
    "",
    "Pick only the pairs whose TOPICS are far apart but whose underlying relationship or way of thinking is the same.",
    "- For each item, pick 0 to 2 candidates. Picking none is fine; do not force a pick.",
    "- Do not pick pairs that merely share a topic, or only share the same words.",
    "- For each picked pair, write ONE sentence (about 60 characters at most) saying what is alike.",
    "  Use words that appear in the memos, and do not overstate (avoid asserting too strongly).",
    `- Output the sentence in ${generationLanguageName(language)}.`,
    "",
    'Reply with JSON only, in this shape: {"picks":[{"own":"<item id>","candidate":"<candidate id>","reason":"..."}]}',
    "Use the ids exactly as given. No explanations outside the JSON.",
    "",
    blocks,
  ].join("\n");
}

/** 出力のパース。渡した id の組だけ通し、reason が空のものを捨てる。読めなければ null */
export function parseMemoConnectionsOutput(message: string, items: readonly MemoPickItem[]): MemoPick[] | null {
  const start = message.indexOf("{");
  const end = message.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonrepair(message.slice(start, end + 1)));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const picks = (parsed as { picks?: unknown }).picks;
  if (!Array.isArray(picks)) return null;
  const allowed = new Map(items.map((it) => [it.id, new Set(it.candidates.map((c) => c.id))] as const));
  const out: MemoPick[] = [];
  const seen = new Set<string>();
  for (const p of picks) {
    if (typeof p !== "object" || p === null) continue;
    const { own, candidate, reason } = p as { own?: unknown; candidate?: unknown; reason?: unknown };
    if (typeof own !== "string" || typeof candidate !== "string" || typeof reason !== "string") continue;
    if (!allowed.get(own)?.has(candidate)) continue;
    const r = reason.trim().slice(0, MEMO_PICK_MAX_REASON);
    if (!r) continue;
    const key = `${own}\u0000${candidate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ own, candidate, reason: r });
  }
  return out;
}
