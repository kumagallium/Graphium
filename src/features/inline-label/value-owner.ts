// 印を付けた値（量・時間など）を、文の言い回しから「どの物の値か」に決める。
//
// 決め手は文字の距離ではなく、物と値のあいだの言葉。
//   「A を 5 g」「A（5 g）」「5 g の A」 → A の値
//   「A を 900 ℃ で」「B で 30 分」       → 作業の条件
// はっきりしないときは近い物に寄せず、条件にする（推定より記録）。
//
// これから付ける印にだけ使う。付き先の書かれていない古い印の読み方（いちばん近い物）は変えない。

import { PARENT_ACTIVITY_MARKER } from "./attribute-binding";
import type { InlineLabel } from "./style-label-map";

export type OwnerSegment = {
  text: string;
  /** 印が無い地の文は undefined */
  label?: InlineLabel;
  entityId?: string;
};

/** 温度・時間・回転数・圧力など、物でなく作業に掛かる値 */
const OPERATION_VALUE = new RegExp(
  [
    "℃|°C|°F|時間|分間|\\d\\s*(?:分|秒|日)(?!の)|rpm|\\d\\s*[kKMGhm]?Pa\\b|\\d\\s*(?:atm|bar|torr)\\b",
    "\\d\\s*(?:K|h|hr|hrs|hours?|min|mins|minutes?|s|sec|seconds?|days?|V|W|kV|kW|mA|Hz|kHz|MHz)\\b",
    "一晩|室温|overnight|room temperature|시간|\\d\\s*(?:분|초|일)(?!의)",
  ].join("|"),
  "i",
);

/** 物 → 値。「A を 5 g」「A 5 g」「A: 5 g」 */
const FROM_THING = /^\s*(?:[、,]|を|は|が|の|[:：=]|을|를|은|는|이|가|의)?\s*(?:約|およそ|about|approx\.?|ca\.?|약)?\s*$/i;
/** 値 → 物。「5 g の A」「5 g of A」 */
const TO_THING = /^\s*(?:の|of(?:\s+the)?|의)\s*$/i;
/** 「A と B を 5 g ずつ」のように、値が複数の物に掛かる言い方 */
const SHARED = /^\s*(?:ずつ|each\b|씩)/i;
/** 混合比（98:2）は、どれか 1 つの物の値ではない */
const RATIO = /^\s*\d+(?:\.\d+)?\s*[:：]\s*\d/;
/** 値の直前の「収率」「膜厚」など、物の性質の名前。前にある物の値だと分かる */
const PROPERTY = new RegExp(
  "(?:直径|径|厚さ|厚み|膜厚|長さ|光路長|幅|高さ|寸法|重さ|重量|質量|単離量|収量|収率|純度|密度|濃度|粒径|粒度|容量|体積|水分|含水率|" +
    "融点|Rf|pH|\\bdia(?:meter|\\.)?|thick(?:ness)?|length|width|height|mass|weigh(?:s|ed|ing)?|yield|purity|density|diameter)" +
    "\\s*(?:は|が|の|[:：=]|of|to|was|is)?\\s*(?:約|およそ|about|approx\\.?|ca\\.?|~)?\\s*$",
  "i",
);
/** できた物の直後の「得た。」など。「焼成体を得た。1.83 g」 */
const OBTAINED = /^[^。.]{0,8}(?:得た|得られた|回収|obtained)[^。.]{0,4}[。.、,]?\s*$/i;
/** 値と値のつなぎ。「5 g、純度 99%」 */
const BETWEEN_VALUES = /^\s*[、,，/／・]?\s*$/;

/** 付き先を探すのは、値の前後のこの数の区切りまで（1 つの段落に印がいくつあっても、決める手間が増えないように） */
const REACH = 100;

export const isOperationValue = (text: string) => OPERATION_VALUE.test(text);

const isThing = (segment: OwnerSegment | undefined) => !!segment?.label && segment.label !== "attribute";

/** 決まりは空白の長さを区別しない。続いた空白は 1 つにしてから照らす */
const squeeze = (gap: string) => gap.replace(/\s+/g, " ");

/** 次の印と、そこまでの地の文 */
function next(segments: OwnerSegment[], index: number) {
  let gap = "";
  for (let i = index + 1; i < segments.length; i++) {
    if (segments[i].label) return { segment: segments[i], gap: squeeze(gap) };
    gap += segments[i].text;
  }
  return { segment: undefined, gap: squeeze(gap) };
}

/** 値が括弧の中にあれば、開き括弧の直前の印（物か、物に付く値）の位置。無ければ -1 */
function markBeforeBracket(segments: OwnerSegment[], index: number): number {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const { text, label } = segments[i];
    if (label) continue;
    for (let c = text.length - 1; c >= 0; c--) {
      if (/[)）]/.test(text[c])) depth++;
      else if (/[(（]/.test(text[c])) {
        if (depth > 0) depth--;
        else return text.slice(0, c).trim() === "" && segments[i - 1]?.label ? i - 1 : -1;
      }
    }
  }
  return -1;
}

/** 括弧書きを中の印ごと飛ばして、手前の印を探す（「A（10 wt%）50 mg」の 50 mg から A） */
function before(segments: OwnerSegment[], index: number) {
  let gap = "";
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    const { text, label } = segments[i];
    if (label) {
      if (depth === 0) return { index: i, segment: segments[i], gap: squeeze(gap) };
      continue;
    }
    for (let c = text.length - 1; c >= 0; c--) {
      if (/[)）]/.test(text[c])) depth++;
      else if (/[(（]/.test(text[c]) && depth > 0) depth--;
      else if (depth === 0) gap = text[c] + gap;
    }
  }
  return { index: -1, segment: undefined, gap: squeeze(gap) };
}

/**
 * 同じブロックの中身から、index 番目の値の付き先を決める。
 * 返すのは物の entityId か、条件を表す "activity"。
 */
export function decideValueOwner(segments: OwnerSegment[], index: number): string {
  const from = Math.max(0, index - REACH);
  return ownerWithin(segments.slice(from, index + REACH + 1), index - from);
}

function ownerWithin(segments: OwnerSegment[], index: number): string {
  const value = segments[index];
  if (!value || value.label !== "attribute") return PARENT_ACTIVITY_MARKER;
  const operation = isOperationValue(value.text);

  const bracketed = markBeforeBracket(segments, index);
  const outer = segments[bracketed];
  if (outer) {
    // 「A 1.22 g（10 mmol）」は、括弧の前の値と同じ物
    if (outer.label === "attribute") return ownerWithin(segments, bracketed);
    // 装置の括弧書きの温度・時間（電気炉（900 ℃））は作業の条件
    if (outer.entityId && !(operation && outer.label === "tool")) return outer.entityId;
  }

  const after = next(segments, index);
  if (after.segment?.entityId && isThing(after.segment) && TO_THING.test(after.gap)) return after.segment.entityId;
  if (operation || RATIO.test(value.text) || SHARED.test(after.gap)) return PARENT_ACTIVITY_MARKER;

  const prev = before(segments, index);
  if (prev.segment?.entityId && isThing(prev.segment)) {
    if (FROM_THING.test(prev.gap) || PROPERTY.test(prev.gap)) return prev.segment.entityId;
    if (prev.segment.label === "output" && OBTAINED.test(prev.gap)) return prev.segment.entityId;
  }
  // 「A を 5 g、純度 99%」: 前の値と同じ物に付く
  if (prev.segment?.label === "attribute" && (BETWEEN_VALUES.test(prev.gap) || PROPERTY.test(prev.gap))) {
    const owner = ownerWithin(segments, prev.index);
    if (owner !== PARENT_ACTIVITY_MARKER) return owner;
  }
  // 「5 g TiO2」
  if (after.segment?.entityId && isThing(after.segment) && /^\s*$/.test(after.gap)) return after.segment.entityId;
  return PARENT_ACTIVITY_MARKER;
}
