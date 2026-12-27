// テンプレートの中身（PageTemplate）を型どおりに整える。
// 共有テンプレートの本文は他人が書けるので、読む所（deserializeTemplate）で必ず通す。
// ファイル（.graphium-template）の読み込みは、壊れた組を断ったうえで同じ整えを通す。
//
// 正しい中身は変えない。型に無い欄は残す（新しい版が書いた欄を消さないため）

import { repairDocumentShape } from "../../lib/document-shape";
import type { MediaInlineLabel } from "../../lib/document-types";
import { isPlainObject } from "../../lib/shape";
import type { PageTemplate } from "./types";

const MEDIA_LABELS: Record<MediaInlineLabel["label"], true> = {
  material: true,
  tool: true,
  attribute: true,
  output: true,
};

/** 画像などのラベル 1 件が型どおりか */
export function isMediaInlineLabel(v: unknown): v is MediaInlineLabel {
  return (
    isPlainObject(v) &&
    typeof v.label === "string" &&
    Object.prototype.hasOwnProperty.call(MEDIA_LABELS, v.label) &&
    typeof v.entityId === "string"
  );
}

/** [blockId, 値] の組のうち、値が条件に合うものだけを残す */
function pairsOnly<T>(v: unknown, isValue: (value: unknown) => value is T): [string, T][] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (p): p is [string, T] => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && isValue(p[1]),
  );
}

/** 連動属性の欄のうち、型の違うものを落とす */
function shapeAttributes(pairs: [string, Record<string, unknown>][]): PageTemplate["attributes"] {
  return pairs.map(([id, attrs]) => {
    const out = { ...attrs };
    if ("checked" in out && typeof out.checked !== "boolean") delete out.checked;
    if ("executor" in out && typeof out.executor !== "string") delete out.executor;
    if ("status" in out && typeof out.status !== "string") delete out.status;
    return [id, out as PageTemplate["attributes"][number][1]];
  });
}

/**
 * テンプレートの形を確かめる。本文（blocks）が配列でなければ読めないものとして投げる。
 * ほかの欄は、型の合わないものを落とす（題は空にする。呼び手が封筒の題などで補う）
 */
export function normalizeSharedTemplate(template: unknown): PageTemplate {
  if (!isPlainObject(template) || !Array.isArray(template.blocks)) {
    throw new Error("Not a valid template");
  }
  // 本文と表・画像の注釈は、ノートの読み込みと同じ整えを通す
  const page: Record<string, unknown> = { blocks: template.blocks };
  if (isPlainObject(template.tableMeta)) page.tableMeta = template.tableMeta;
  if (isPlainObject(template.mediaInlineLabels)) {
    page.mediaInlineLabels = Object.fromEntries(
      Object.entries(template.mediaInlineLabels).filter(([, v]) => isMediaInlineLabel(v)),
    );
  }
  repairDocumentShape({ pages: [page] });

  const out: Record<string, unknown> = {
    ...template,
    name: typeof template.name === "string" ? template.name : "",
    pageTitle: typeof template.pageTitle === "string" ? template.pageTitle : "",
    blocks: page.blocks,
    labels: pairsOnly(template.labels, (v): v is string => typeof v === "string"),
    attributes: shapeAttributes(pairsOnly(template.attributes, isPlainObject)),
  };
  if ("savedAt" in out && typeof out.savedAt !== "string") out.savedAt = "";
  for (const key of ["tableMeta", "mediaInlineLabels"] as const) {
    if (key in out) out[key] = page[key];
    if (out[key] === undefined) delete out[key];
  }
  return out as PageTemplate;
}
