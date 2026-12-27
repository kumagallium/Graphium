// AI 回答をノート本文へ挿入する際、回答末尾の「Knowledge referenced」や本文中の
// `[Source: "title"]` を、クリックで出典（ナレッジ・ノート・素材）を開ける青い `@名前` mention に
// 変換するためのユーティリティ。
//
// note-app のグローバルクリックハンドラは「`@` 始まりの textColor: blue テキスト」を拾って
// SidePeek を開く。本文側も @ メニューで入れた参照と同じ形（青テキスト + reference リンク）に
// 揃える。行き先が 1 つに決まらない引用（同名・見つからない・hallucination）は変換せずそのまま残す。

import type { BlockLink } from "../../lib/block-link-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { MENTIONABLE_ASSET_TYPES } from "../block-link/mention-menu";
import { mentionLabelsInBlock } from "../block-link/mention-paste";
import { normalizeNfc } from "../../lib/normalize-text";

/** 引用 1 件の行き先と、本文に入る名前 */
export type SourceMentionTarget = {
  /** reference リンクの行き先（ノート id / `pdf:<fileId>` など）。null はリンクを記録しない（このノート自身） */
  targetId: string | null;
  label: string;
  /** "knowledge" はナレッジのページ、"record" はノート・素材 */
  kind: "knowledge" | "record";
};

/** 1 ブロックに記録する行き先。label は本文に入れた名前 */
export type SourceMentionRef = { targetId: string; label: string; kind: SourceMentionTarget["kind"] };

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
    if (target.targetId) {
      found.set(target.targetId, { targetId: target.targetId, label: target.label, kind: target.kind });
    }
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

/** この画面で回答を反映して足した記録（開いているあいだだけ持つ） */
export type AnswerSession = {
  /** 反映が張ったリンク（張ったときの形と、本文に入れた名前） */
  added: { link: BlockLink; label: string }[];
  /** 反映で引用素材に足した fileId */
  assetIds: Set<string>;
  /** 開いた時点で持っていたリンクの id（触らない） */
  openedLinkIds: ReadonlySet<string>;
};

export function createAnswerSession(openedLinks: ReadonlyArray<{ id: string }> = []): AnswerSession {
  return { added: [], assetIds: new Set(), openedLinkIds: new Set(openedLinks.map((l) => l.id)) };
}

/** 行き先の今の表示名（改名・知見の「🤖 …」の形）。分からなければ空でよい */
export type LabelsOfTarget = (targetNoteId: string) => ReadonlyArray<string | null | undefined>;

/**
 * 青い `@…` の並び（run は先頭の @ を除いた文字）に、labels のどれかを指す @ があるか。
 * 続けて打った文字も青くなるので前方一致で見る。同じ場所にもっと長い別の名前があるときは数えない
 */
function mentions(run: string, labels: ReadonlySet<string>, known: ReadonlyArray<string>): boolean {
  const text = `@${run}`;
  for (const label of labels) {
    const mention = `@${label}`;
    for (let at = text.indexOf(mention); at >= 0; at = text.indexOf(mention, at + 1)) {
      const longer = known.some(
        (k) => k.length > label.length && k.startsWith(label) && text.startsWith(`@${k}`, at),
      );
      if (!longer) return true;
    }
  }
  return false;
}

/**
 * 回答の反映で足した相手への参照を、今の本文に合わせる（保存する分・AI に送る分）。
 * - 相手を指す @ が本文のどこかに残っていれば残す。段落の分割・結合・移動で元のブロックから
 *   離れた分は、@ のあるブロックに付け直す（ブロックが消えて外された分も戻す）
 * - 相手を指す @ が本文から無くなれば外す（反映を「元に戻す」で消した後など。同じブロックに
 *   別の @ が残っていても外す）
 * 対象はこの画面で反映した相手の、反映の印が付いたリンクだけ。開いた時点で持っていたリンクは
 * 触らない（開いただけのノートを書き換えないため）。
 */
export function pruneAnswerLinks(
  links: BlockLink[],
  blocks: ReadonlyArray<any>,
  session: Pick<AnswerSession, "added" | "openedLinkIds">,
  labelsOf: LabelsOfTarget = () => [],
): BlockLink[] {
  if (session.added.length === 0) return links;
  const clean = (label: string | null | undefined) => (label ? normalizeNfc(label).trim() : "");
  const labelSets = new Map<string, Set<string>>();
  const labelsFor = (target: string): Set<string> => {
    let set = labelSets.get(target);
    if (!set) labelSets.set(target, (set = new Set(labelsOf(target).map(clean).filter(Boolean))));
    return set;
  };
  const targets = new Set<string>();
  for (const { link, label } of session.added) {
    if (!link.targetNoteId) continue;
    targets.add(link.targetNoteId);
    labelsFor(link.targetNoteId).add(clean(label));
  }
  for (const l of links) if (l.targetNoteId) labelsFor(l.targetNoteId);
  const known = [...labelSets.values()].flatMap((set) => [...set]);

  const blockRuns: { id: string; runs: string[] }[] = [];
  const walk = (list: ReadonlyArray<any>) => {
    for (const b of list ?? []) {
      if (!b) continue;
      const runs = [...mentionLabelsInBlock(b)];
      if (runs.length > 0) blockRuns.push({ id: b.id, runs });
      walk(b.children);
    }
  };
  walk(blocks);

  const isSubject = (l: BlockLink) =>
    !!l.fromAnswer && !!l.targetNoteId && targets.has(l.targetNoteId) && !session.openedLinkIds.has(l.id);
  const present = new Set(links.map((l) => l.id));
  const others = links.filter((l) => !isSubject(l));
  /** 付け直した形。null は外す */
  const changed = new Map<string, BlockLink | null>();
  const revived: BlockLink[] = [];

  for (const target of targets) {
    const labels = labelsFor(target);
    const here = blockRuns.filter((b) => b.runs.some((r) => mentions(r, labels, known))).map((b) => b.id);
    const hereSet = new Set(here);
    const covered = new Set(others.filter((l) => l.targetNoteId === target).map((l) => l.sourceBlockId));
    const orphans: BlockLink[] = [];
    for (const l of links) {
      if (!isSubject(l) || l.targetNoteId !== target) continue;
      if (!hereSet.has(l.sourceBlockId)) orphans.push(l);
      else if (covered.has(l.sourceBlockId)) changed.set(l.id, null);
      else covered.add(l.sourceBlockId);
    }
    // ブロックが消えたときに linkStore から外れた分
    orphans.push(...session.added.map((a) => a.link).filter((l) => l.targetNoteId === target && !present.has(l.id)));
    // 付け直し先。同じ名前の別の相手を指しているブロックには付けない
    const free = here.filter(
      (id) =>
        !covered.has(id) &&
        !others.some(
          (l) =>
            l.sourceBlockId === id &&
            !!l.targetNoteId &&
            l.targetNoteId !== target &&
            [...labelsFor(l.targetNoteId)].some((label) => labels.has(label)),
        ),
    );
    orphans.forEach((l, i) => {
      const dest = free[i];
      if (present.has(l.id)) changed.set(l.id, dest ? { ...l, sourceBlockId: dest } : null);
      else if (dest) revived.push({ ...l, sourceBlockId: dest });
    });
  }

  if (changed.size === 0 && revived.length === 0) return links;
  const next = links.flatMap((l) => {
    if (!changed.has(l.id)) return [l];
    const moved = changed.get(l.id);
    return moved ? [moved] : [];
  });
  return [...next, ...revived];
}

/**
 * 反映の記録を今の本文に合わせた参照と引用素材。保存と AI への送信で同じものを使う
 * （元に戻した反映の素材を、同じ画面のチャットに渡さないため）。
 */
export function applyAnswerSession(
  session: AnswerSession,
  links: BlockLink[],
  blocks: ReadonlyArray<any>,
  citedAssetFileIds: string[],
  labelsOf?: LabelsOfTarget,
): { links: BlockLink[]; citedAssetFileIds: string[] } {
  const kept = pruneAnswerLinks(links, blocks, session, labelsOf);
  return {
    links: kept,
    citedAssetFileIds: citedAssetFileIds.filter(
      (id) => !session.assetIds.has(id) || kept.some((l) => l.targetNoteId?.endsWith(`:${id}`)),
    ),
  };
}

/**
 * ノートが引用している相手（チャットの「引用を AI に問う」の件数と送る中身）。
 * 同じ相手は 1 件。回答の反映で入ったノート・素材への参照は、引用には数えない。
 * knowledgeOnlyMentions（普通のノートのボタン）では、AI が張ったものでない参照は
 * ナレッジのページを指すときだけ数える（別のノートに @ でふれただけでは引用にしない）
 */
export function citedNotesFromLinks(
  links: ReadonlyArray<BlockLink>,
  notes: ReadonlyArray<{ noteId: string; title: string; source?: string }>,
  options: { knowledgeOnlyMentions?: boolean } = {},
): { id: string; title: string; isWiki: boolean }[] {
  const seen = new Set<string>();
  const result: { id: string; title: string; isWiki: boolean }[] = [];
  for (const link of links) {
    const id = link.targetNoteId;
    if (link.layer !== "knowledge" || link.type !== "reference" || !id || link.fromAnswer === "record") continue;
    if (seen.has(id)) continue;
    const entry = notes.find((n) => n.noteId === id);
    if (options.knowledgeOnlyMentions && link.createdBy !== "ai" && entry?.source !== "ai") continue;
    seen.add(id);
    // 知見・洞察ノートは AI 生成（source === "ai"）。loadWikiFile 経路に乗せる
    result.push({ id, title: entry?.title ?? id, isWiki: entry?.source === "ai" });
  }
  return result;
}
