// 本文（ProseMirror の文書）の中で、値の付き先を決める・読む・書き換える。
// 言い回しの決まりそのものは value-owner.ts。
//
// 付き先は印を付けたときに `entityId@owner` として書く。書かれていない古い値は読み替えない
// （読み手の「いちばん近い物」のまま）ので、既存のノートの図は変わらない。

import type { Node as PMNode, ResolvedPos } from "prosemirror-model";
import { parseAttributeBinding, formatAttributeBinding, PARENT_ACTIVITY_MARKER } from "./attribute-binding";
import { makeEntityId } from "./styles";
import { STYLE_TO_LABEL, type InlineLabel } from "./style-label-map";
import { decideValueOwner, isOperationValue, type OwnerSegment } from "./value-owner";

const VALUE_STYLE = "inlineAttribute";

type DocSegment = OwnerSegment & {
  from: number;
  to: number;
  /** 値だけ: 書かれている付き先（無ければ null） */
  parent?: string | null;
  /** 値と物の印が同じ文字に重なっているときの、その物 */
  overlap?: { label: InlineLabel; entityId: string };
};

export type Thing = { entityId: string; text: string; label: InlineLabel };
export type ValueOwnerInfo = { owner: string; options: Thing[] };

/**
 * 自動で決めた値と、そのとき書いた付き先（このエディタを開いているあいだだけ覚える）。
 * いま書かれている付き先が覚えたものと違えば、取り消しなどで人の選択に戻った値なので、自動とは扱わない
 */
const autoDecided = new WeakMap<object, Map<string, string | null>>();
const autoOf = (editor: object) => {
  let map = autoDecided.get(editor);
  if (!map) autoDecided.set(editor, (map = new Map()));
  return map;
};

function marksOf(node: PMNode) {
  let value: string | undefined;
  let thing: { label: InlineLabel; entityId: string } | undefined;
  for (const mark of node.marks) {
    const label = STYLE_TO_LABEL[mark.type.name] as InlineLabel | undefined;
    const raw = mark.attrs.stringValue;
    if (!label || typeof raw !== "string" || !raw) continue;
    if (label === "attribute") value = raw;
    else thing ??= { label, entityId: raw };
  }
  return { value, thing };
}

/** 1 つの段落を、印ごとの区切りにする。同じ印が太字などで分かれていても 1 つにまとめる */
function segmentsOf(textblock: PMNode, start: number): DocSegment[] {
  const out: DocSegment[] = [];
  textblock.forEach((node, offset) => {
    const { value, thing } = marksOf(node);
    const binding = value ? parseAttributeBinding(value) : null;
    const text = node.isText ? node.text! : "\ufffc";
    const label = binding ? "attribute" : thing?.label;
    const entityId = binding?.entityId ?? thing?.entityId;
    const last = out[out.length - 1];
    if (last && last.label === label && last.entityId === entityId) {
      last.text += text;
      last.to = start + offset + node.nodeSize;
      if (binding) last.overlap ??= thing;
      return;
    }
    out.push({
      text,
      label,
      entityId,
      from: start + offset,
      to: start + offset + node.nodeSize,
      ...(binding ? { parent: binding.parentEntityId, overlap: thing } : {}),
    });
  });
  return out;
}

const thingsIn = (segments: DocSegment[]): Thing[] => {
  const seen = new Map<string, Thing>();
  for (const s of segments) {
    // 値と物の印が同じ文字に重なっていれば、その物も数える
    const thing = s.overlap ?? (s.label && s.label !== "attribute" && s.entityId ? { entityId: s.entityId, label: s.label } : null);
    if (thing && !seen.has(thing.entityId)) seen.set(thing.entityId, { ...thing, text: s.text.trim() });
  }
  return [...seen.values()];
};

/** 上の段（箇条書きの親など）を遡り、最初に見つかった物。ステップの外へは出ない */
function thingAbove($pos: ResolvedPos): Thing | undefined {
  let own = true;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    const content = node.firstChild;
    if (node.type.name !== "blockContainer" || !content) continue;
    if (own) {
      own = false;
      continue;
    }
    if (content.type.name === "step") return undefined;
    if (!content.isTextblock) continue;
    const things = thingsIn(segmentsOf(content, 0));
    if (things.length > 0) return things[0];
  }
  return undefined;
}

/** null は「書かない」。読み手の「上の段の物 → 条件」に任せる */
function decide(doc: PMNode, segments: DocSegment[], index: number): string | null {
  const value = segments[index];
  if (value.overlap) return value.overlap.entityId;
  if (thingsIn(segments).length > 0) return decideValueOwner(segments, index);
  const $pos = doc.resolve(value.from);
  const above = thingAbove($pos);
  if (above) return above.label === "tool" && isOperationValue(value.text) ? PARENT_ACTIVITY_MARKER : above.entityId;
  // 画像や表など、文字の印でない物の下にあるかもしれない段では決めつけない
  return isNested($pos) ? null : PARENT_ACTIVITY_MARKER;
}

/** ステップの直下でなく、ほかのブロックの下にあるか */
function isNested($pos: ResolvedPos): boolean {
  let own = true;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name !== "blockContainer") continue;
    if (!own) return node.firstChild?.type.name !== "step";
    own = false;
  }
  return false;
}

function findThing(doc: PMNode, entityId: string): Thing | undefined {
  let found: Thing | undefined;
  doc.descendants((node) => {
    if (found) return false;
    if (node.isTextblock) found = thingsIn(segmentsOf(node, 0)).find((t) => t.entityId === entityId);
    return !found;
  });
  return found;
}

function writeOwner(tr: any, segment: DocSegment, owner: string | null, id = segment.entityId!) {
  const type = tr.doc.type.schema.marks[VALUE_STYLE];
  const stringValue = formatAttributeBinding({ entityId: id, parentEntityId: owner });
  tr.addMark(segment.from, segment.to, type.create({ stringValue }));
}

/** 選択範囲の段落と、その下の段の段落の位置 */
function textblocksAround(doc: PMNode, from: number, to: number): Map<number, PMNode> {
  const out = new Map<number, PMNode>();
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    out.set(pos, node);
    const $pos = doc.resolve(pos);
    if ($pos.parent.type.name === "blockContainer") {
      const start = $pos.start();
      $pos.parent.descendants((child, offset) => {
        if (child.isTextblock) out.set(start + offset, child);
        return !child.isTextblock;
      });
    }
    return false;
  });
  return out;
}

/**
 * 選択範囲の印を付け外しし、同じ段落と下の段の値の付き先を決める。取り消しは 1 回で両方が戻る。
 * 決め直すのは、いま付けた値・自動で決めたままの値・付き先の物が無くなった値だけ。
 */
export function applyInlineLabel(editor: any, styleKey: string, entityId: string | null): void {
  const auto = autoOf(editor);
  editor.transact((tr: any) => {
    const { from, to } = tr.selection;
    const type = tr.doc.type.schema.marks[styleKey];
    const removed = new Set<string>();
    if (entityId) {
      tr.addMark(from, to, type.create({ stringValue: entityId }));
    } else {
      tr.doc.nodesBetween(from, to, (node: PMNode) => {
        const { thing } = marksOf(node);
        if (thing) removed.add(thing.entityId);
      });
      tr.removeMark(from, to, type);
    }
    for (const id of removed) if (findThing(tr.doc, id)) removed.delete(id);

    const doc: PMNode = tr.doc;
    const settle = (textblock: PMNode, pos: number, near: boolean) => {
      const segments = segmentsOf(textblock, pos + 1);
      segments.forEach((segment, index) => {
        const id = segment.entityId;
        if (segment.label !== "attribute" || !id) return;
        const parent = segment.parent ?? null;
        const fresh = styleKey === VALUE_STYLE && id === entityId;
        const stillAuto = near && auto.has(id) && auto.get(id) === parent;
        if (!fresh && !stillAuto && !(parent && removed.has(parent))) return;
        const owner = decide(doc, segments, index);
        auto.set(id, owner);
        if (owner !== parent) writeOwner(tr, segment, owner);
      });
    };
    const near = textblocksAround(doc, from, to);
    near.forEach((textblock, pos) => settle(textblock, pos, true));
    // 外した物に、別の段落から付いていた値
    if (removed.size > 0) {
      doc.descendants((node, pos) => {
        if (node.isTextblock && !near.has(pos)) settle(node, pos, false);
        return !node.isTextblock;
      });
    }
  });
}

/** その値の印すべてに付き先を書く */
function rewriteOwner(editor: any, valueId: string, ownerOf: (doc: PMNode, segments: DocSegment[], index: number) => string | null) {
  editor.transact((tr: any) => {
    const doc: PMNode = tr.doc;
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const segments = segmentsOf(node, pos + 1);
      segments.forEach((segment, index) => {
        if (segment.label === "attribute" && segment.entityId === valueId)
          writeOwner(tr, segment, ownerOf(doc, segments, index));
      });
      return false;
    });
  });
}

/** 人が選んだ付き先を書く。以後、自動では変えない */
export function setValueOwner(editor: any, valueId: string, owner: string): void {
  autoOf(editor).delete(valueId);
  rewriteOwner(editor, valueId, () => owner);
}

/** 言い回しで決める状態に戻す */
export function resetValueOwner(editor: any, valueId: string): void {
  rewriteOwner(editor, valueId, (doc, segments, index) => {
    const owner = decide(doc, segments, index);
    autoOf(editor).set(valueId, owner);
    return owner;
  });
}

/** 別の値と 1 つにまとめた値は、人が選んだものや古い値を含みうるので、自動で変える対象から外す */
export function keepValueOwner(editor: any, ...valueIds: string[]): void {
  for (const id of valueIds) autoOf(editor).delete(id);
}

type ValueSnapshot = Map<string, Set<string>>;

/** 段落のある場所の鍵。表のセルは id を持たないので、表の id に行と列の順番を足して見分ける */
function placeOf($pos: ResolvedPos): string {
  let inner = "";
  for (let depth = $pos.depth; depth > 0; depth--) {
    const id = $pos.node(depth).attrs.id;
    if (typeof id === "string" && id) return id + inner;
    inner = `/${$pos.index(depth - 1)}${inner}`;
  }
  return inner;
}

function eachValueBlock(doc: PMNode | undefined, visit: (place: string, segments: DocSegment[]) => void) {
  doc?.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    visit(placeOf(doc.resolve(pos)), segmentsOf(node, pos + 1));
    return false;
  });
}

/** 貼り付けの前に、どのブロック（表ではどのセル）にどの値があるかを控える */
export function snapshotValues(editor: any): ValueSnapshot {
  const out: ValueSnapshot = new Map();
  eachValueBlock(editor.prosemirrorState?.doc, (place, segments) => {
    out.set(place, new Set(segments.flatMap((s) => (s.label === "attribute" && s.entityId ? [s.entityId] : []))));
  });
  return out;
}

/**
 * すでにある文の中へ値だけを貼ったとき、元の文の物に付いたままにせず、貼った先の文で決め直す。
 * 元の値も残っていれば、別の値として新しい ID にする。新しくできたブロックは regen-on-paste が扱う
 */
export function settlePastedValues(editor: any, before: ValueSnapshot): void {
  const auto = autoOf(editor);
  const arrived: { segments: DocSegment[]; index: number; id: string }[] = [];
  const count = new Map<string, number>();
  const doc: PMNode | undefined = editor.prosemirrorState?.doc;
  eachValueBlock(doc, (place, segments) => {
    const known = before.get(place);
    for (const id of new Set(segments.map((s) => (s.label === "attribute" ? s.entityId : undefined))))
      if (id) count.set(id, (count.get(id) ?? 0) + 1);
    if (!known) return;
    const here = new Set(thingsIn(segments).map((t) => t.entityId));
    segments.forEach(({ label, entityId, parent }, index) => {
      if (label !== "attribute" || !entityId || known.has(entityId)) return;
      if (!parent || parent === PARENT_ACTIVITY_MARKER || here.has(parent)) return;
      arrived.push({ segments, index, id: entityId });
    });
  });
  if (!doc || arrived.length === 0) return;
  editor.transact((tr: any) => {
    // 直前の貼り付けの続きとして履歴に入れ、取り消し 1 回で貼り付けごと戻す
    tr.setMeta("appendedTransaction", tr);
    for (const { segments, index, id } of arrived) {
      const owner = decide(doc, segments, index);
      const next = count.get(id)! > 1 ? makeEntityId("attribute") : id;
      auto.set(next, owner);
      writeOwner(tr, segments[index], owner, next);
    }
  });
}

/** 段落の印を、図や欄と同じまとめ方（種類と ID ごとに 1 区間・文字以外は長さ 0）で並べる */
function spansOf(textblock: PMNode) {
  type Span = { label: InlineLabel; entityId: string; start: number; end: number; parent: string | null };
  const out = new Map<string, Span>();
  let offset = 0;
  textblock.forEach((node) => {
    const end = offset + (node.isText ? node.text!.length : 0);
    const { value, thing } = marksOf(node);
    const binding = value ? parseAttributeBinding(value) : null;
    const add = (label: InlineLabel, entityId: string, parent: string | null) => {
      const span = out.get(`${label}:${entityId}`);
      if (!span) return out.set(`${label}:${entityId}`, { label, entityId, start: offset, end, parent });
      span.end = end;
      span.parent = parent ?? span.parent;
    };
    if (thing && node.isText) add(thing.label, thing.entityId, null);
    if (binding?.entityId && node.isText) add("attribute", binding.entityId, binding.parentEntityId);
    offset = end;
  });
  return [...out.values()];
}

/**
 * いまの付き先と、同じ段落の候補を返す。
 * 付き先が書かれていない古い値は、図や欄の読み方（いちばん近い物 → 上の段の物 → 条件）に合わせる。
 */
export function readValueOwner(doc: PMNode, pos: number, valueId: string): ValueOwnerInfo | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  const spans = spansOf($pos.parent);
  const value = spans.find((s) => s.label === "attribute" && s.entityId === valueId);
  if (!value) return null;
  const options = thingsIn(segmentsOf($pos.parent, $pos.start()));
  if (value.parent === PARENT_ACTIVITY_MARKER) return { owner: PARENT_ACTIVITY_MARKER, options };
  if (value.parent) {
    const written = options.find((o) => o.entityId === value.parent) ?? findThing(doc, value.parent);
    if (written) {
      return { owner: written.entityId, options: options.includes(written) ? options : [...options, written] };
    }
  }
  let nearest: string | undefined;
  let best = Number.POSITIVE_INFINITY;
  for (const span of spans) {
    if (span.label === "attribute") continue;
    const gap = Math.max(0, span.start - value.end, value.start - span.end);
    if (gap < best) {
      best = gap;
      nearest = span.entityId;
    }
  }
  if (nearest) return { owner: nearest, options };
  const above = thingAbove($pos);
  return above ? { owner: above.entityId, options: [above] } : { owner: PARENT_ACTIVITY_MARKER, options };
}
