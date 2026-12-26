// ──────────────────────────────────────────────
// テンプレート保存
//
// 現在のページ構造（ブロック + ラベル + 属性）をJSONとして保存する
// ──────────────────────────────────────────────

import type { StepAttributes } from "../context-label/label-attributes";
import type { MediaInlineLabel, TableMeta } from "../../lib/document-types";
import { withoutHiddenSettings } from "../block-lifecycle/hidden-settings";
import { liveBlocksOf } from "../block-lifecycle/live-blocks";
import { keepLiveBlocks, keepLiveTableMeta } from "../block-lifecycle/orphan-annotations";
import { normalizeSharedTemplate } from "./page-template-shape";
import type { PageTemplate } from "./types";

/**
 * 本文に無いブロックの分（消した表の名前など）を外したテンプレートを返す（元は変えない）。
 * テンプレートは人に渡すものなので、作るときと、ファイルに書き出すときに通す。
 *
 * 空になった欄はフィールドごと落とす。なぜ: 旧テンプレート JSON と同じ形を保ち、
 * 「注釈が無い」ことを {} と undefined の 2 通りで表現しないため。
 */
export function withoutOrphansInTemplate(template: PageTemplate): PageTemplate {
  const live = liveBlocksOf(template.blocks);
  const { tableMeta, mediaInlineLabels, ...rest } = template;
  const isEmpty = (table: object | undefined) => !table || Object.keys(table).length === 0;
  const liveTableMeta = tableMeta && keepLiveTableMeta(tableMeta, template.blocks);
  const liveMediaLabels = mediaInlineLabels && keepLiveBlocks(mediaInlineLabels, live);
  return {
    ...rest,
    blocks: withoutHiddenSettings(template.blocks, live, tableMeta),
    labels: (template.labels ?? []).filter(([blockId]) => live.has(blockId)),
    attributes: (template.attributes ?? []).filter(([blockId]) => live.has(blockId)),
    ...(isEmpty(liveTableMeta) ? {} : { tableMeta: liveTableMeta }),
    ...(isEmpty(liveMediaLabels) ? {} : { mediaInlineLabels: liveMediaLabels }),
  };
}

/**
 * エディタの現在状態からテンプレートを生成する
 */
export function createTemplate(params: {
  name: string;
  pageTitle: string;
  blocks: any[];
  labels: [string, string][];
  attributes: [string, StepAttributes][];
  /** 表のふるまい（省略可）。空なら書き出さない */
  tableMeta?: Record<string, TableMeta>;
  /** メディアブロックのラベル（省略可）。空なら書き出さない */
  mediaInlineLabels?: Record<string, MediaInlineLabel>;
}): PageTemplate {
  return structuredClone(
    withoutOrphansInTemplate({
      name: params.name,
      savedAt: new Date().toISOString(),
      pageTitle: params.pageTitle,
      blocks: params.blocks,
      labels: params.labels,
      attributes: params.attributes,
      tableMeta: params.tableMeta,
      mediaInlineLabels: params.mediaInlineLabels,
    }),
  );
}

/**
 * 表の行からノートへの紐付け（noteLinks）を外した、表のふるまいを返す。人に渡すテンプレートで使う。
 * 紐付けは渡す側の手元のノートを指すので、相手の環境では開けない（受け取る側でも外している）
 */
export function withoutRowNoteLinks(tableMeta: Record<string, TableMeta>): Record<string, TableMeta> {
  return Object.fromEntries(
    Object.entries(tableMeta).map(([blockId, meta]) => {
      const { noteLinks: _dropped, ...rest } = meta;
      return [blockId, rest];
    }),
  );
}

/**
 * テンプレートをJSON文字列にシリアライズ
 */
export function serializeTemplate(template: PageTemplate): string {
  return JSON.stringify(template, null, 2);
}

/**
 * JSON文字列からテンプレートをデシリアライズ。型の合わない欄は落とし、
 * 本文（blocks）が無ければ投げる
 */
export function deserializeTemplate(json: string): PageTemplate {
  return normalizeSharedTemplate(JSON.parse(json));
}
