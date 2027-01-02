// ステップの図の線から、間に入れる・移す・外す。
//
// - つながりの計算（planStepBetween）: A → B の間に X を入れたとき、どの informed_by を外して張るか
// - 本文の操作（moveStepAfter など）: ステップを中身ごと動かす。取り消しは 1 回で戻る
// - 取り消しとの同期（syncLinksWithHistory）: つながりは本文の外に保存しているので、⌘Z で本文が
//   戻ったときに、つながりも一緒に戻す
//
// 材料の名前が書いてある受け渡し（A が作った「混合粉」を B が使う）は、間に入れても残す。
// 順番だけの操作で、書いてある事実を消さないため。

import type { Node } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import type { BlockLink } from "../block-link/link-types";
import { removeInlineEntity } from "../inline-label/entity-edit";
import type { FlowGraphData } from "./activity-graph-adapter";
import { mergeLabelKey } from "./entity-merge";
import { readTable, removeTableRowAt } from "./table-row-edit";

/** 渡す側 → 受け取る側の組（informed_by は source = 受け取る側、target = 渡す側） */
export type StepLinkPair = { source: string; target: string };

export type StepLinkPlan = {
  /** 外すリンクの id */
  removeIds: string[];
  /** 新しく張る informed_by */
  add: StepLinkPair[];
};

type StepLink = Pick<BlockLink, "id" | "sourceBlockId" | "targetBlockId" | "type" | "targetNoteId">;

/** このノートの中の「前のステップ」だけ（ほかのノートへのつながりは動かさない） */
function ownStepLinks<L extends StepLink>(links: readonly L[]): L[] {
  return links.filter((l) => l.type === "informed_by" && !l.targetNoteId);
}

/** from から「前のステップ」をさかのぼって to に着くか */
function reaches(pairs: readonly StepLinkPair[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const p of pairs) if (p.source === id) stack.push(p.target);
  }
  return false;
}

/**
 * from → to の間に step を入れるときの、つながりの付け替え。
 *
 * - from → step → to にし、from → to の直接のつながりは外す
 * - step が別の場所にあったときは、元の場所の前後をつなぎ直す
 * - すでに from の後ろ、または to の前にあり、輪にならないときは、足りない側だけつなぐ
 *   （ほかへ分かれている枝はそのまま残す）
 * - from が to より後ろにあるときは null（間が無い）
 * - isNamed（受け取る側に材料の名前が書いてある）つながりは、輪にならない限り残す
 */
export function planStepBetween(input: {
  links: readonly StepLink[];
  from: string;
  to: string;
  step: string;
  isNamed?: (pair: StepLinkPair) => boolean;
}): StepLinkPlan | null {
  const { from, to, step } = input;
  const own = ownStepLinks(input.links);
  const pairOf = (l: StepLink): StepLinkPair => ({ source: l.sourceBlockId, target: l.targetBlockId });
  const pairs = own.map(pairOf);
  if (reaches(pairs, from, to)) return null;
  const has = (list: readonly StepLinkPair[], source: string, target: string) =>
    list.some((p) => p.source === source && p.target === target);

  const direct = own.filter((l) => l.sourceBlockId === to && l.targetBlockId === from);
  const touching = own.filter((l) => l.sourceBlockId === step || l.targetBlockId === step);
  // 足りない側だけつなげば済むか（輪にならないことが条件）
  const halfInPlace =
    (has(pairs, step, from) && !reaches(pairs, step, to)) || (has(pairs, to, step) && !reaches(pairs, from, step));

  const removed = halfInPlace ? direct : [...new Set([...direct, ...touching])];
  const removedSet = new Set(removed);
  const kept = own.filter((l) => !removedSet.has(l)).map(pairOf);
  const add: StepLinkPair[] = [];
  const connect = (source: string, target: string) => {
    if (source === target || has(kept, source, target) || has(add, source, target)) return;
    add.push({ source, target });
  };
  if (!halfInPlace) {
    // 元の場所の前後をつなぐ
    const before = touching.filter((l) => l.sourceBlockId === step).map((l) => l.targetBlockId);
    const after = touching.filter((l) => l.targetBlockId === step).map((l) => l.sourceBlockId);
    for (const s of after) for (const p of before) if (!(s === to && p === from)) connect(s, p);
  }
  connect(step, from);
  connect(to, step);

  // 名前の書いてある受け渡しは残す
  const removeIds: string[] = [];
  const result = [...kept, ...add];
  for (const l of removed) {
    const pair = pairOf(l);
    const again = add.findIndex((p) => p.source === pair.source && p.target === pair.target);
    if (again >= 0) {
      // 外して同じものを張り直すなら、元のリンクをそのまま使う
      add.splice(again, 1);
      continue;
    }
    if (input.isNamed?.(pair) && !reaches(result, pair.target, pair.source)) {
      result.push(pair);
      continue;
    }
    removeIds.push(l.id);
  }
  return { removeIds, add };
}

// ── 本文を読む ──

function findSiblings(blocks: any[], id: string): any[] | null {
  for (const b of blocks ?? []) {
    if (b?.id === id) return blocks;
    const hit = Array.isArray(b?.children) ? findSiblings(b.children, id) : null;
    if (hit) return hit;
  }
  return null;
}

function findBlock(blocks: any[], id: string): any | null {
  return findSiblings(blocks, id)?.find((b) => b.id === id) ?? null;
}

/** ステップ自身の中のブロック（中のステップには入らない） */
function ownBlocksOf(step: any): any[] {
  const out: any[] = [];
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || b.type === "step") continue;
      out.push(b);
      walk(b.children);
    }
  };
  walk(step?.children);
  return out;
}

/**
 * from → to の間へ移せるステップ（本文の順）。
 * from と同じ並びにあるものだけ（段組みやほかのブロックの中のステップは、動かすと元の入れ物が崩れる）。
 * すでに間に入っているものは除く
 */
export function stepsMovableBetween(input: {
  doc: any[];
  links: readonly StepLink[];
  from: string;
  to: string;
}): { id: string; title: string }[] {
  const own = ownStepLinks(input.links);
  const linked = (source: string, target: string) =>
    own.some((l) => l.sourceBlockId === source && l.targetBlockId === target);
  return (findSiblings(input.doc, input.from) ?? [])
    .filter((b) => b.type === "step" && b.id !== input.from && b.id !== input.to)
    .filter((b) => !(linked(b.id, input.from) && linked(input.to, b.id)))
    .map((b) => ({ id: b.id, title: blockTitle(b) }));
}

function inlineText(content: any): string {
  if (!Array.isArray(content)) return "";
  return content.map((c: any) => (typeof c?.text === "string" ? c.text : inlineText(c?.content))).join("");
}

const INPUT_STYLES = ["inlineMaterial", "inlineTool"] as const;
const isInputLabel = (label: string | undefined) => label === "material" || label === "tool";

type StepInputs = {
  /** 本文の印: 名前の鍵 → entityId */
  marks: Map<string, Set<string>>;
  /** 表の行: 名前の鍵 → 表と行 */
  rows: Map<string, { tableId: string; rowIndex: number }[]>;
};

/** ステップに書いてある材料・道具（本文の印と、欄や表の行） */
function readStepInputs(editor: any, stepId: string, labels: ReadonlyMap<string, string>): StepInputs {
  const marks: StepInputs["marks"] = new Map();
  const rows: StepInputs["rows"] = new Map();
  for (const block of ownBlocksOf(findBlock(editor.document ?? [], stepId))) {
    // 印は太字などで分かれることがあるので、entityId ごとに文字をつなぐ
    const texts = new Map<string, string>();
    const walk = (content: any) => {
      if (!Array.isArray(content)) return;
      for (const c of content) {
        for (const key of INPUT_STYLES) {
          const id = c?.styles?.[key];
          if (typeof id === "string" && id) texts.set(id, (texts.get(id) ?? "") + (c.text ?? ""));
        }
        walk(c?.content);
      }
    };
    walk(block.content);
    for (const [id, text] of texts) {
      const key = mergeLabelKey(text);
      marks.set(key, (marks.get(key) ?? new Set()).add(id));
    }
    if (block.type === "table" && isInputLabel(labels.get(block.id))) {
      readTable(editor, block.id)?.rows.forEach((row, rowIndex) => {
        const key = mergeLabelKey(row[0] ?? "");
        if (!key) return;
        const list = rows.get(key) ?? [];
        list.push({ tableId: block.id, rowIndex });
        rows.set(key, list);
      });
    }
  }
  return { marks, rows };
}

/** 渡す側が作った物の名前が、受け取る側の材料・道具に書いてあるか */
export function isNamedHandoff(
  editor: any,
  graph: Pick<FlowGraphData, "edges" | "entities">,
  labels: ReadonlyMap<string, string>,
  pair: StepLinkPair,
): boolean {
  const made = graph.edges.filter((e) => e.kind === "generates" && e.source === pair.target).map((e) => e.target);
  if (made.length === 0) return false;
  const inputs = readStepInputs(editor, pair.source, labels);
  return graph.entities.some(
    (e) => made.includes(e.id) && (inputs.marks.has(mergeLabelKey(e.label)) || inputs.rows.has(mergeLabelKey(e.label))),
  );
}

// ── 本文を書き換える ──

/** ブロックの題（文字だけ） */
export function blockTitle(block: any): string {
  return inlineText(block?.content).trim();
}

function transact(editor: any, run: (tr: Transaction) => void): void {
  editor.transact(run);
}

function locate(doc: Node, id: string): { pos: number; node: Node } | null {
  let hit: { pos: number; node: Node } | null = null;
  doc.descendants((node, pos) => {
    if (hit) return false;
    if (node.attrs?.id === id) hit = { pos, node };
    return !hit;
  });
  return hit;
}

/** 同じ並びで、すぐ前にあるブロックの id（先頭なら null） */
export function previousSiblingId(doc: any[], id: string): string | null {
  const siblings = findSiblings(doc, id) ?? [];
  return siblings[siblings.findIndex((b) => b.id === id) - 1]?.id ?? null;
}

/** 同じ並びで、すぐ後ろにあるブロックの id（末尾なら null） */
export function nextSiblingId(doc: any[], id: string): string | null {
  const siblings = findSiblings(doc, id) ?? [];
  return siblings[siblings.findIndex((b) => b.id === id) + 1]?.id ?? null;
}

/** ブロックを中身ごと、anchor の直後（side = "before" なら直前）へ移す。1 回の取り消しで戻る */
export function moveBlockNextTo(editor: any, id: string, anchorId: string, side: "after" | "before"): boolean {
  if (id === anchorId) return false;
  let moved = false;
  transact(editor, (tr) => {
    const from = locate(tr.doc, id);
    const anchor = locate(tr.doc, anchorId);
    if (!from || !anchor) return;
    const end = from.pos + from.node.nodeSize;
    // 自分の中へは移せない
    if (anchor.pos > from.pos && anchor.pos < end) return;
    const at = side === "after" ? anchor.pos + anchor.node.nodeSize : anchor.pos;
    if (at === from.pos || at === end) return;
    if (at > from.pos) {
      tr.insert(at, from.node);
      tr.delete(from.pos, end);
    } else {
      tr.delete(from.pos, end);
      tr.insert(at, from.node);
    }
    moved = true;
  });
  return moved;
}

/** 線の先のステップで、その材料をどう書いているか。書いてある場所が無ければ null（図からは外せない） */
export function describeStepInput(
  editor: any,
  labels: ReadonlyMap<string, string>,
  stepId: string,
  name: string,
): { inTable: boolean } | null {
  const inputs = readStepInputs(editor, stepId, labels);
  const key = mergeLabelKey(name);
  if (inputs.rows.has(key)) return { inTable: true };
  return inputs.marks.has(key) ? { inTable: false } : null;
}

/**
 * このステップから材料・道具を外す。本文は印だけを外して文字を残し、表は行を消す。
 * ほかのステップに書いてある同じ名前には触らない。
 * 戻り値は元に戻す関数（その後に書き換えられたブロックは戻さない）。外すものが無ければ null
 */
export function removeStepInput(
  editor: any,
  labels: ReadonlyMap<string, string>,
  stepId: string,
  name: string,
): (() => void) | null {
  const inputs = readStepInputs(editor, stepId, labels);
  const key = mergeLabelKey(name);
  const ids = [...(inputs.marks.get(key) ?? [])];
  const rows = [...(inputs.rows.get(key) ?? [])].sort((a, b) => b.rowIndex - a.rowIndex);
  if (ids.length === 0 && rows.length === 0) return null;
  const read = () => new Map(ownBlocksOf(findBlock(editor.document ?? [], stepId)).map((b) => [b.id, b.content]));
  const before = read();
  transact(editor, () => {
    for (const id of ids) removeInlineEntity(editor, id, { keepText: true, withinStepId: stepId });
    // 下の行から消す（上から消すと、残りの番号がずれる）
    for (const row of rows) removeTableRowAt(editor, row.tableId, row.rowIndex);
  });
  const after = read();
  return () => {
    const now = read();
    transact(editor, () => {
      for (const [id, content] of before) {
        const written = JSON.stringify(after.get(id));
        if (JSON.stringify(content) === written || JSON.stringify(now.get(id)) !== written) continue;
        editor.updateBlock(id, { content });
      }
    });
  };
}

// ── 取り消しとの同期 ──

/** 本文の形から、操作の前と後のどちらかを読む（どちらでもなければ null） */
export type LinkSyncWhere = (doc: Node) => "before" | "after" | null;
type LinkSync = { where: LinkSyncWhere; apply: (state: "before" | "after") => void };

/** 覚えておく操作の数。本文の取り消しの履歴（100 手）より前へは戻れない */
const MAX_SYNCS = 100;
const syncs = new WeakMap<object, LinkSync[]>();

/**
 * 本文の取り消し・やり直しに合わせて、つながりを戻す・やり直す。
 * 動くのは、その取り消しで where の答えが切り替わったときだけ。関係のない取り消しでは、
 * あとから手で直したつながりに触らない
 */
export function syncLinksWithHistory(editor: any, where: LinkSyncWhere, apply: LinkSync["apply"]): void {
  const tiptap = editor._tiptapEditor;
  if (!tiptap?.on) return;
  const known = syncs.get(editor);
  if (known) {
    known.push({ where, apply });
    if (known.length > MAX_SYNCS) known.shift();
    return;
  }
  const list: LinkSync[] = [{ where, apply }];
  syncs.set(editor, list);
  tiptap.on("transaction", ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged || !transaction.getMeta("history$")) return;
    const flipped = list.flatMap((sync) => {
      const state = sync.where(transaction.doc);
      return state && state !== sync.where(transaction.before) ? [{ sync, state }] : [];
    });
    // いくつかの操作がまとめて戻るときは、新しい操作から順に戻す
    for (const { sync, state } of [...flipped].reverse()) if (state === "before") sync.apply(state);
    for (const { sync, state } of flipped) if (state === "after") sync.apply(state);
  });
}

/** 本文の中のブロック（無ければ null）。previousId は同じ並びのすぐ前のブロック */
export function blockInDoc(doc: Node, id: string): { node: Node; previousId: string | null } | null {
  let found: { node: Node; previousId: string | null } | null = null;
  doc.descendants((node, _pos, parent, index) => {
    if (found) return false;
    if (node.attrs.id !== id) return true;
    found = { node, previousId: (index > 0 && parent?.child(index - 1).attrs.id) || null };
    return false;
  });
  return found;
}
