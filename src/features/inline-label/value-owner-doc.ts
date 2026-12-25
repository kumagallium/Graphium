// 本文（ProseMirror の文書）の中で、値の付き先を決める・読む・書き換える。
// 言い回しの決まりそのものは value-owner.ts。
//
// 付き先は印を付けたときに `entityId@owner` として書く。書かれていない古い値は読み替えない
// （読み手の「いちばん近い物」のまま）ので、既存のノートの図は変わらない。

import type { Node as PMNode, ResolvedPos } from "prosemirror-model";
import { parseAttributeBinding, formatAttributeBinding, PARENT_ACTIVITY_MARKER } from "./attribute-binding";
import { STYLE_TO_LABEL, type InlineLabel } from "./style-label-map";
import { decideValueOwner, isOperationValue, type OwnerSegment } from "./value-owner";

const VALUE_STYLE = "inlineAttribute";

type DocSegment = OwnerSegment & {
  from: number;
  to: number;
  /** 値だけ: 書かれている付き先（無ければ null） */
  parent?: string | null;
  /** 値と物の印が同じ文字に重なっているときの、その物 */
  overlap?: string;
};

export type Thing = { entityId: string; text: string; label: InlineLabel };
export type ValueOwnerInfo = { owner: string; options: Thing[] };

/** 自動で決めた値（このエディタを開いているあいだだけ覚える）。人が選んだ値は入れない */
const autoDecided = new WeakMap<object, Set<string>>();
const autoOf = (editor: object) => {
  let set = autoDecided.get(editor);
  if (!set) autoDecided.set(editor, (set = new Set()));
  return set;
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
      last.overlap ??= binding ? thing?.entityId : undefined;
      return;
    }
    out.push({
      text,
      label,
      entityId,
      from: start + offset,
      to: start + offset + node.nodeSize,
      ...(binding ? { parent: binding.parentEntityId, overlap: thing?.entityId } : {}),
    });
  });
  return out;
}

const thingsIn = (segments: DocSegment[]): Thing[] => {
  const seen = new Map<string, Thing>();
  for (const s of segments) {
    if (s.label && s.label !== "attribute" && s.entityId && !seen.has(s.entityId))
      seen.set(s.entityId, { entityId: s.entityId, text: s.text.trim(), label: s.label });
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

function decide(doc: PMNode, segments: DocSegment[], index: number): string {
  const value = segments[index];
  if (value.overlap) return value.overlap;
  if (thingsIn(segments).length === 0) {
    const above = thingAbove(doc.resolve(value.from));
    if (!above || (above.label === "tool" && isOperationValue(value.text))) return PARENT_ACTIVITY_MARKER;
    return above.entityId;
  }
  return decideValueOwner(segments, index);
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

function writeOwner(tr: any, segment: DocSegment, owner: string) {
  const type = tr.doc.type.schema.marks[VALUE_STYLE];
  const stringValue = formatAttributeBinding({ entityId: segment.entityId!, parentEntityId: owner });
  tr.addMark(segment.from, segment.to, type.create({ stringValue }));
}

/**
 * 選択範囲の印を付け外しし、同じ段落の値の付き先を決める。取り消しは 1 回で両方が戻る。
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
      if (styleKey === VALUE_STYLE) auto.add(entityId);
    } else {
      tr.doc.nodesBetween(from, to, (node: PMNode) => {
        const { thing } = marksOf(node);
        if (thing) removed.add(thing.entityId);
      });
      tr.removeMark(from, to, type);
    }

    const $from = tr.doc.resolve(from);
    if (!$from.parent.isTextblock) return;
    const segments = segmentsOf($from.parent, $from.start());
    segments.forEach((segment, index) => {
      if (segment.label !== "attribute" || !segment.entityId) return;
      const lost = !!segment.parent && removed.has(segment.parent) && !findThing(tr.doc, segment.parent);
      if (!lost && !auto.has(segment.entityId)) return;
      const owner = decide(tr.doc, segments, index);
      if (owner !== segment.parent) writeOwner(tr, segment, owner);
    });
  });
}

/** 値の付き先を書き換える（人が選んだ、または自動に戻した） */
function rewriteOwner(editor: any, valueId: string, owner: string | "auto"): void {
  editor.transact((tr: any) => {
    const hits: { segment: DocSegment; owner: string }[] = [];
    tr.doc.descendants((node: PMNode, pos: number) => {
      if (!node.isTextblock) return true;
      const segments = segmentsOf(node, pos + 1);
      segments.forEach((segment, index) => {
        if (segment.label !== "attribute" || segment.entityId !== valueId) return;
        hits.push({ segment, owner: owner === "auto" ? decide(tr.doc, segments, index) : owner });
      });
      return false;
    });
    for (const hit of hits) writeOwner(tr, hit.segment, hit.owner);
  });
}

export function setValueOwner(editor: any, valueId: string, owner: string): void {
  autoOf(editor).delete(valueId);
  rewriteOwner(editor, valueId, owner);
}

export function resetValueOwner(editor: any, valueId: string): void {
  autoOf(editor).add(valueId);
  rewriteOwner(editor, valueId, "auto");
}

/**
 * いまの付き先と、同じ段落の候補を返す。
 * 付き先が書かれていない古い値は、図や欄の読み方（いちばん近い物 → 上の段の物 → 条件）に合わせる。
 */
export function readValueOwner(doc: PMNode, pos: number, valueId: string): ValueOwnerInfo | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  const segments = segmentsOf($pos.parent, $pos.start());
  const value = segments.find((s) => s.label === "attribute" && s.entityId === valueId);
  if (!value) return null;
  const options = thingsIn(segments);
  if (value.parent === PARENT_ACTIVITY_MARKER) return { owner: PARENT_ACTIVITY_MARKER, options };
  if (value.parent) {
    const written = options.find((o) => o.entityId === value.parent) ?? findThing(doc, value.parent);
    if (written) {
      return { owner: written.entityId, options: options.includes(written) ? options : [...options, written] };
    }
  }
  if (value.overlap) return { owner: value.overlap, options };
  if (options.length === 0) {
    const above = thingAbove($pos);
    return above ? { owner: above.entityId, options: [above] } : { owner: PARENT_ACTIVITY_MARKER, options };
  }
  let nearest = options[0].entityId;
  let best = Number.POSITIVE_INFINITY;
  for (const s of segments) {
    if (!s.label || s.label === "attribute" || !s.entityId) continue;
    const gap = Math.max(s.from - value.to, value.from - s.to);
    if (gap < best) {
      best = gap;
      nearest = s.entityId;
    }
  }
  return { owner: nearest, options };
}
