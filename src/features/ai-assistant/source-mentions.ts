// AI 回答をノート本文へ挿入する際、回答末尾の「Knowledge referenced」や本文中の
// `[Source: "title"]` を、クリックで出典（ナレッジ・ノート・素材）を開ける青い `@名前` mention に
// 変換するためのユーティリティ。
//
// note-app のグローバルクリックハンドラは「`@` 始まりの textColor: blue テキスト」を拾って
// SidePeek を開く。本文側も @ メニューで入れた参照と同じ形（青テキスト + reference リンク）に
// 揃える。行き先が 1 つに決まらない引用（同名・見つからない・hallucination）は変換せずそのまま残す。

import type { MediaIndexEntry } from "../asset-browser/media-index";
import { MENTIONABLE_ASSET_TYPES } from "../block-link/mention-menu";
import { mentionLabelsInBlock } from "../block-link/mention-paste";

/** 引用 1 件の行き先と、本文に入る名前 */
export type SourceMentionTarget = {
  /** reference リンクの行き先（ノート id / `pdf:<fileId>` など）。null はリンクを記録しない（このノート自身） */
  targetId: string | null;
  label: string;
  /** "knowledge" はナレッジのページ、"record" はノート・素材 */
  kind: "knowledge" | "record";
};

/** 1 ブロックに記録する行き先 */
export type SourceMentionRef = { targetId: string; kind: SourceMentionTarget["kind"] };

/**
 * 題 → 参照（uniqueTitleRefs の結果。1 つに決まる題だけ）を、本文に入れる形へ直す。
 * 共有・ノートの一覧に無いもの・@ で指せない種類の素材は入れない（引用は文字のまま残る）。
 */
export function buildSourceMentionTargets(
  titleToRef: ReadonlyMap<string, string>,
  notes: ReadonlyArray<{ noteId: string; title: string; wikiKind?: string; source?: string }>,
  media: ReadonlyArray<MediaIndexEntry>,
  currentNoteId: string | null | undefined,
): Map<string, SourceMentionTarget> {
  const noteById = new Map(notes.map((n) => [n.noteId, n]));
  const mediaById = new Map(media.map((m) => [m.fileId, m]));
  const map = new Map<string, SourceMentionTarget>();
  for (const [title, ref] of titleToRef) {
    if (ref.startsWith("shared:")) continue;
    if (ref.startsWith("asset:")) {
      const entry = mediaById.get(ref.slice("asset:".length));
      if (!entry || !MENTIONABLE_ASSET_TYPES.includes(entry.type)) continue;
      map.set(title, { targetId: `${entry.type}:${entry.fileId}`, label: entry.name, kind: "record" });
      continue;
    }
    const id = ref.startsWith("note:") ? ref.slice("note:".length) : ref;
    const note = noteById.get(id);
    if (!note) continue;
    map.set(title, {
      targetId: id === currentNoteId ? null : id,
      label: note.title || title,
      kind: note.wikiKind || note.source === "ai" ? "knowledge" : "record",
    });
  }
  return map;
}

/** AI 回答内の `[Source: "title"]` を検出する正規表現（チャット表示側 panel.tsx と揃える）。 */
export const SOURCE_MENTION_RE = /\[Source:\s*"([^"]+)"\]/g;

/**
 * 1 つのテキスト文字列内の `[Source: "title"]` を、クリックで開ける青い `@名前`
 * mention（textColor: blue）に分割する。記録する行き先を uniq で返す（reference リンク用）。
 * 解決できる Source が 1 つも無ければ元のテキストノードをそのまま返す。
 */
export function splitSourceMentions(
  text: string,
  styles: any,
  targets: ReadonlyMap<string, SourceMentionTarget>,
): { nodes: any[]; targets: SourceMentionRef[] } {
  const unchanged = { nodes: [{ type: "text", text, styles }], targets: [] };
  if (!text.includes("[Source:") || targets.size === 0) return unchanged;
  const nodes: any[] = [];
  const found = new Map<string, SourceMentionRef>();
  let lastIdx = 0;
  let replaced = false;
  let m: RegExpExecArray | null;
  SOURCE_MENTION_RE.lastIndex = 0;
  while ((m = SOURCE_MENTION_RE.exec(text)) !== null) {
    const target = targets.get(m[1]);
    if (!target) continue; // 未解決はそのまま（後でテキストとして残す）
    if (m.index > lastIdx) nodes.push({ type: "text", text: text.slice(lastIdx, m.index), styles });
    nodes.push({ type: "text", text: `@${target.label}`, styles: { textColor: "blue" } });
    if (target.targetId) found.set(target.targetId, { targetId: target.targetId, kind: target.kind });
    lastIdx = SOURCE_MENTION_RE.lastIndex;
    replaced = true;
  }
  if (!replaced) return unchanged;
  if (lastIdx < text.length) nodes.push({ type: "text", text: text.slice(lastIdx), styles });
  return { nodes, targets: [...found.values()] };
}

/**
 * パース済みブロック配列を走査し、テキストノード内の `[Source: "title"]` を青い `@名前`
 * mention に置換する（表のセルも。コードブロックは触らない）。ブロック数・children 数は変えない
 * （インライン content のみ分割する）ため、extractLabelMarkersFromBlocks が返す path が
 * そのまま有効に保たれる。各ブロックに張るべき reference の行き先を path 付きで refs に集める。
 */
export function linkifySourceMentions(
  blocks: any[],
  targets: ReadonlyMap<string, SourceMentionTarget>,
): { blocks: any[]; refs: { path: number[]; targets: SourceMentionRef[] }[] } {
  const refs: { path: number[]; targets: SourceMentionRef[] }[] = [];
  if (targets.size === 0) return { blocks, refs };

  const walk = (block: any, path: number[]): any => {
    const here = new Map<string, SourceMentionRef>();
    const convert = (inlines: any[]): any[] =>
      inlines.flatMap((node) => {
        if (node?.type !== "text" || typeof node.text !== "string") return [node];
        const res = splitSourceMentions(node.text, node.styles ?? {}, targets);
        for (const t of res.targets) here.set(t.targetId, t);
        return res.nodes;
      });
    let content = block.content;
    if (block.type !== "codeBlock") {
      if (Array.isArray(content)) {
        content = convert(content);
      } else if (content && typeof content === "object" && Array.isArray(content.rows)) {
        content = {
          ...content,
          rows: content.rows.map((row: any) => ({
            ...row,
            cells: (row?.cells ?? []).map((cell: any) => {
              if (Array.isArray(cell)) return convert(cell);
              if (cell && Array.isArray(cell.content)) return { ...cell, content: convert(cell.content) };
              return cell;
            }),
          })),
        };
      }
    }
    const children = Array.isArray(block.children)
      ? block.children.map((c: any, i: number) => walk(c, [...path, i]))
      : block.children;
    if (here.size > 0) refs.push({ path, targets: [...here.values()] });
    return { ...block, content, children };
  };

  return { blocks: blocks.map((b, i) => walk(b, [i])), refs };
}

/**
 * 回答の反映で張ったリンク（fromAnswer）のうち、元のブロックが無くなった・@ が 1 つも
 * 残っていないもの（反映を「元に戻す」で消した後）を、保存する分から外す。
 * 対象はこの画面で反映したブロック（insertedBlockIds）だけ — 保存済みのリンクは触らない
 * （開いただけのノートを書き換えないため）。
 */
export function pruneAnswerLinks<T extends { sourceBlockId: string; fromAnswer?: string }>(
  links: T[],
  blocks: ReadonlyArray<any>,
  insertedBlockIds: ReadonlySet<string>,
): T[] {
  if (insertedBlockIds.size === 0) return links;
  const mentioning = new Set<string>();
  const walk = (list: ReadonlyArray<any>) => {
    for (const b of list ?? []) {
      if (!b) continue;
      if (mentionLabelsInBlock(b).size > 0) mentioning.add(b.id);
      walk(b.children);
    }
  };
  walk(blocks);
  return links.filter(
    (l) => !l.fromAnswer || !insertedBlockIds.has(l.sourceBlockId) || mentioning.has(l.sourceBlockId),
  );
}
