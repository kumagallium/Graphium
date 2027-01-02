// ──────────────────────────────────────────────
// Graphium clipboard serializer
//
// BlockNote v0.47 は clipboardSerializer / clipboardParser を公式 API として
// 提供していないため、DOM レベルの copy / paste イベントに介入して
// カスタム MIME `application/x-graphium-clipboard` に
// { blockIds, labels, links } を JSON で載せる。
//
// ペースト時は BlockNote のネイティブパースを動作させたまま、
// paste 前後の document 差分から旧 ID → 新 ID を順序対応で紐付け、
// labels / links を新 ID 側に復元する。
//
// 設計判断: docs/internal/design-registry.md L-001（A 方式: 独立アノテーション層）
// Phase 3 の位置づけは docs/internal/external-source-note.md 参照。
// ──────────────────────────────────────────────

import type { BlockLink } from "../block-link/link-types";
import type { StepAttributes } from "../context-label/label-attributes";
import { bytesToBase64 } from "@/lib/base64";
import { ownGet, ownSet } from "../../lib/own-table";
import { readTrustedClip } from "../../lib/clipboard-trust";
import { repairDocumentShape } from "../../lib/document-shape";
import type { MediaInlineLabel, TableMeta } from "../../lib/document-types";

export const GRAPHIUM_CLIPBOARD_MIME = "application/x-graphium-clipboard";
export const GRAPHIUM_CLIPBOARD_VERSION = 1;

// Chrome は text/plain / text/html / image/* 以外のカスタム MIME を
// OS clipboard に書き出す際に捨てる。回避策として、コピー時に text/html の
// 先頭に HTML コメント（パーサが無視するノード）として base64 で埋め込み、
// paste 時に取り出す。
const HTML_PAYLOAD_PREFIX = "<!--graphium-clipboard:";
const HTML_PAYLOAD_SUFFIX = "-->";
const HTML_PAYLOAD_REGEX = /<!--graphium-clipboard:([A-Za-z0-9+/=]+)-->/;

/** UTF-8 を含む文字列を base64 にエンコード（btoa は ASCII しか扱えないため） */
function encodeBase64Utf8(str: string): string {
  // TextEncoder で UTF-8 バイト列に変換 → base64
  return bytesToBase64(new TextEncoder().encode(str));
}

/** base64 → UTF-8 文字列 */
function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** payload を text/html に埋め込む（既存 html がなければ単独で返す） */
export function embedPayloadInHtml(payload: GraphiumClipboardPayload, existingHtml: string): string {
  const encoded = encodeBase64Utf8(JSON.stringify(payload));
  return `${HTML_PAYLOAD_PREFIX}${encoded}${HTML_PAYLOAD_SUFFIX}${existingHtml}`;
}

/** text/html から graphium payload を抽出（無ければ null） */
export function extractPayloadFromHtml(html: string | null | undefined): GraphiumClipboardPayload | null {
  if (!html) return null;
  const m = html.match(HTML_PAYLOAD_REGEX);
  if (!m) return null;
  try {
    return parseClipboardPayload(decodeBase64Utf8(m[1]));
  } catch {
    return null;
  }
}

/**
 * 貼り付けの中身から、ラベル・リンクの束を読む。このアプリがコピーした中身（印が合う blocknote/html）と
 * 一緒に来たときだけ読む。
 *
 * 束の種類の名前も text/html のコメントも、外のページが置ける。印の無い貼り付けの束を読むと、外のページが
 * 貼ったブロックにラベル・連動属性・ブロック間リンク・@リンクを付けられる（記録の出どころを偽れる）。
 * 印の無い中身は、ブロックも外から来たものとして入るので、束も使わない。
 */
export function readClipboardPayload(data: DataTransfer | null | undefined): GraphiumClipboardPayload | null {
  if (!data) return null;
  const payload =
    parseClipboardPayload(data.getData(GRAPHIUM_CLIPBOARD_MIME)) ?? extractPayloadFromHtml(data.getData("text/html"));
  // 印の照合は中身の長さに比例して掛かるので、束があるときだけ行う
  return payload && readTrustedClip(data) ? payload : null;
}

/**
 * @リンク（行き先がノート・素材の reference リンク）1 件分。行き先はブロックではないので
 * links（両端がコピー範囲の中にあるものだけ）とは別に運ぶ。
 */
export type MentionLinkRecord = {
  sourceBlockId: string;
  /** ノート ID、または外部ソース ID（"data:<fileId>" 等） */
  targetNoteId: string;
  /**
   * 表のセルの @リンクなら、その行の identity。貼った先の表で同じ identity の行
   * （振り直されたらその行）に紐づけ直す。番号で運ばないのは、行の一部だけをコピー
   * すると貼った表の行の並びが元とずれ、同名の素材が並ぶ表で別の行に付くため
   */
  sourceRowIdentity?: string;
  /** 回答の反映で入った参照の印（貼った先のリンクにも付ける） */
  fromAnswer?: BlockLink["fromAnswer"];
};

export type GraphiumClipboardPayload = {
  version: number;
  /** コピー対象のブロック ID（深さ優先順） */
  blockIds: string[];
  /** blockId → ラベル文字列（内部キー） */
  labels: Record<string, string>;
  /** blockId → 連動属性（procedure の StepAttributes 等） */
  attributes?: Record<string, StepAttributes>;
  /** コピー対象集合の内側で閉じたリンクのみ運ぶ */
  links: BlockLink[];
  /** コピーしたブロックの @リンク（旧いペイロードには無い） */
  mentionLinks?: MentionLinkRecord[];
  /**
   * ラベルもリンクも無いが、旧 id → 新 id の対応だけは要る（計算ブロックの書き戻し先が
   * 一緒にコピーした表を指しているとき）。貼る側はこれを見て id の対応を取る
   */
  carriesIds?: true;
  /** blockIds と同じ並びのブロックの種類。id の対応のずれを直すのに使う（旧いペイロードには無い） */
  blockTypes?: string[];
  /** 切り取りだけが持つ、移した先で付け直すもの（cut-move.ts） */
  move?: ClipboardMove;
};

export type ClipboardMove = {
  /** 切り取り 1 回の印。2 回目の貼り付けをコピーと同じ扱いにするのに使う */
  token: string;
  /** 切り取ったノート（分からなければ null） */
  noteId: string | null;
  /** 片端が切り取りの外にある線（ほかのノートのステップへの線も含む） */
  links: BlockLink[];
  tableMeta?: Record<string, TableMeta>;
  mediaLabels?: Record<string, MediaInlineLabel>;
};

// ── ペイロードの形を整える ──
// クリップボードの中身は、外のページやほかのアプリも書ける（text/html のコメントに同じ形を置ける）。
// ノートを読むときと同じく、型の合う項目だけを残す（文字でないラベルは描画で落ち、形の違うリンクは復元の途中で止まる）。

// 束の大きさの上限。貼ったあとの復元は、リンク 1 本ごとにリンクの置き場を写し直し、@リンク 1 本ごとに貼った先の
// ブロックを読み直すので、読む時点で切る。実際のノートは、リンクが多くて数百本・ブロックが数百個
export const MAX_PAYLOAD_LINKS = 5_000;
export const MAX_PAYLOAD_BLOCKS = 20_000;

const EXECUTORS: ReadonlySet<string> = new Set(["human", "machine", "ai"]);
const LINK_LAYERS: ReadonlySet<string> = new Set(["prov", "knowledge"]);
const STEP_STATUSES: ReadonlySet<string> = new Set(["planned", "in-progress", "done", "skipped"]);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isOptionalString = (v: unknown): boolean => v === undefined || typeof v === "string";

/** blockId → ラベル。文字の値だけを残す */
function shapeLabels(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, label] of Object.entries(raw)) {
    if (typeof label === "string" && !(id in Object.prototype)) out[id] = label;
  }
  return out;
}

/** blockId → 連動属性。知っている欄の、決まった値だけを残す */
function shapeAttributes(raw: unknown): Record<string, StepAttributes> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, StepAttributes> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!isRecord(value) || id in Object.prototype) continue;
    const attrs: Partial<StepAttributes> = {};
    if (typeof value.checked === "boolean") attrs.checked = value.checked;
    if (typeof value.executor === "string" && EXECUTORS.has(value.executor)) {
      attrs.executor = value.executor as StepAttributes["executor"];
    }
    if (typeof value.status === "string" && STEP_STATUSES.has(value.status)) {
      attrs.status = value.status as StepAttributes["status"];
    }
    // 受け取る側（labelStore.setAttributes）は、ある欄だけを上書きする
    if (Object.keys(attrs).length > 0) out[id] = attrs as StepAttributes;
  }
  return out;
}

/**
 * 復元に使う欄（両端・種類・作り手・行き先・層）の型が合うリンクだけを残す。
 * 種類と作り手は、ノートを読むときと同じく文字であることだけを見る（知らない値も残す）。
 * 層は決まった 2 つだけ。ほかの値のリンクは保存のときにどちらの欄にも入らず消えるので、
 * 層の欄を外して、受け取る側（addLink）に種類から決めさせる
 */
function shapeLinks(raw: readonly unknown[]): BlockLink[] {
  const out: BlockLink[] = [];
  for (const link of raw) {
    if (
      !isRecord(link) ||
      typeof link.sourceBlockId !== "string" ||
      typeof link.targetBlockId !== "string" ||
      typeof link.type !== "string" ||
      !isOptionalString(link.createdBy) ||
      !isOptionalString(link.targetPageId) ||
      !isOptionalString(link.targetNoteId) ||
      !isOptionalString(link.layer)
    ) {
      continue;
    }
    if (link.layer !== undefined && !LINK_LAYERS.has(link.layer as string)) {
      const { layer: _layer, ...rest } = link;
      out.push(rest as unknown as BlockLink);
    } else {
      out.push(link as unknown as BlockLink);
    }
  }
  return out;
}

/**
 * BlockNote の document ツリーを深さ優先で平坦化してブロック ID 配列を返す。
 * children 属性があるブロックは親 → 子の順で列挙する。
 */
export function flattenBlockIds(blocks: readonly any[]): string[] {
  const result: string[] = [];
  const walk = (list: readonly any[]) => {
    for (const block of list) {
      if (block?.id) result.push(block.id);
      if (Array.isArray(block?.children) && block.children.length > 0) {
        walk(block.children);
      }
    }
  };
  walk(blocks);
  return result;
}

/**
 * ブロックのラベル・ブロック間リンクを運ぶペイロードか（@リンクだけなら false）。
 * 空のリスト項目への貼り付けの救済は、構造を運ぶペイロードのときだけ見送る —
 * @リンクだけのもの（段落の文字のコピー）は、前と同じく文字として差し込む
 */
export function carriesBlockStructure(payload: GraphiumClipboardPayload): boolean {
  const move = payload.move;
  return (
    Object.keys(payload.labels).length > 0 ||
    payload.links.length > 0 ||
    payload.carriesIds === true ||
    // 切り取りの分は、複数ブロックのときだけ数える。文の一部の切り取りでも 1 ブロック分の
    // 注釈が付くので、数えると空のリスト項目への文字の貼り付けが崩れる
    (payload.blockIds.length > 1 && !!move && (move.links.length > 0 || !!move.tableMeta || !!move.mediaLabels))
  );
}

/**
 * 新しく追加されたブロック ID を、コピー元の順序と対応付けて map にする。
 * 長さが一致しない場合（BlockNote のマージ等でブロック数が減る）は短い方に合わせる。
 *
 * 空の段落へ貼ると先頭の段落がその段落に溶け込み、新しいブロックが 1 つ少なくなる。前から順に
 * 当てると 1 つずつずれるので、種類（types）が分かるときは、種類の並びが合う位置までずらす。
 * ずらさなくても合うとき・どこでも合わないときは、前から当てる。
 */
export function computeIdMap(
  oldIds: readonly string[],
  newIds: readonly string[],
  types?: { old?: readonly string[]; new: readonly (string | undefined)[] },
): Map<string, string> {
  const map = new Map<string, string>();
  const n = Math.min(oldIds.length, newIds.length);
  const oldTypes = types?.old;
  let offset = 0;
  if (types && oldTypes && oldTypes.length === oldIds.length) {
    for (let d = 0; d <= oldIds.length - newIds.length; d++) {
      if (types.new.every((t, i) => t === oldTypes[i + d])) {
        offset = d;
        break;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const from = oldIds[i + offset];
    const to = newIds[i];
    if (from && to && from !== to) {
      map.set(from, to);
    }
  }
  return map;
}

export type SerializeInput = {
  /** コピー対象ブロックの document 順序でのリスト */
  blockIds: readonly string[];
  /** blockId → ラベル */
  getLabel: (blockId: string) => string | undefined;
  /** blockId → 連動属性 */
  getAttributes: (blockId: string) => StepAttributes | undefined;
  /** ドキュメント内の全リンク */
  allLinks: readonly BlockLink[];
  /**
   * 選択が表の 1 行の中だけなら、その表とその行の identity（identity の無い行は null）。
   * ほかの行に紐づく @リンクを運ばないのに使う
   */
  copiedRow?: { blockId: string; rowIdentity: string | null } | null;
  /**
   * その行き先の `@ラベル` がコピーした中身に入っているか。入っていない @リンクは運ばない
   * （URL だけを選んでコピーしたのにペイロードが付き、貼り付けの URL メニュー等が
   * 出なくなるのを防ぐ）。無ければ全部運ぶ
   */
  carriesMention?: (targetNoteId: string) => boolean;
  /**
   * 運ぶものが無くても、ブロック id の対応のためにペイロードを作る
   * （計算ブロックと、その書き戻し先の表を一緒にコピーしたとき）
   */
  carriesBlockIds?: boolean;
  /** blockId → ブロックの種類 */
  getType?: (blockId: string) => string | undefined;
  /** 切り取りのときだけ渡す。移した先で付け直すものを payload.move に載せる */
  move?: {
    noteId: string | null;
    getTableMeta: (blockId: string) => TableMeta | undefined;
    getMediaLabel: (blockId: string) => MediaInlineLabel | undefined;
  };
};

/**
 * クリップボードに載せる JSON ペイロードを組み立てる。
 * 何も運ぶものがない（labels も links も空）場合は null を返す。
 */
export function buildClipboardPayload(input: SerializeInput): GraphiumClipboardPayload | null {
  const blockIdSet = new Set(input.blockIds);
  const labels: Record<string, string> = {};
  const attributes: Record<string, StepAttributes> = {};

  for (const id of input.blockIds) {
    const label = input.getLabel(id);
    if (label) ownSet(labels, id, label);
    const attrs = input.getAttributes(id);
    if (attrs) ownSet(attributes, id, attrs);
  }

  // 両端が選択範囲に含まれるリンクだけ運ぶ（意味論が曖昧な片端リンクは捨てる）
  const links = input.allLinks.filter(
    (l) => blockIdSet.has(l.sourceBlockId) && blockIdSet.has(l.targetBlockId),
  );

  // @リンクは行き先がブロックの外（ノート・素材）なので、出どころがコピー範囲にあれば運ぶ。
  // 本文の `@ラベル` だけが貼られてリンクが残らないと、貼った先のクリックは名前の
  // 逆引きになり、同名の素材があると取り違える。貼った先に実際にどのメンションが
  // 入ったかは貼る側が見て絞る（mention-paste.ts）
  const mentionLinks: MentionLinkRecord[] = [];
  const copiedRow = input.copiedRow ?? null;
  for (const l of input.allLinks) {
    if (!blockIdSet.has(l.sourceBlockId)) continue;
    if (l.type !== "reference" || !l.targetNoteId || l.targetBlockId) continue;
    if (input.carriesMention && !input.carriesMention(l.targetNoteId)) continue;
    // 表の 1 行の中だけをコピーしたときは、ほかの行に紐づくリンクを運ばない
    // （行の記録が無い旧いリンクは、どの行のものか分からないので残す）
    if (
      copiedRow &&
      l.sourceBlockId === copiedRow.blockId &&
      l.sourceRowIdentity &&
      l.sourceRowIdentity !== copiedRow.rowIdentity
    ) {
      continue;
    }
    mentionLinks.push({
      sourceBlockId: l.sourceBlockId,
      targetNoteId: l.targetNoteId,
      ...(l.sourceRowIdentity ? { sourceRowIdentity: l.sourceRowIdentity } : {}),
      ...(l.fromAnswer ? { fromAnswer: l.fromAnswer } : {}),
    });
  }

  const move = input.move && buildMove(input, input.move, blockIdSet);

  if (
    Object.keys(labels).length === 0 &&
    links.length === 0 &&
    mentionLinks.length === 0 &&
    !input.carriesBlockIds &&
    !move
  ) {
    return null;
  }

  const payload: GraphiumClipboardPayload = {
    version: GRAPHIUM_CLIPBOARD_VERSION,
    blockIds: [...input.blockIds],
    labels,
    links,
  };
  if (Object.keys(attributes).length > 0) {
    payload.attributes = attributes;
  }
  if (mentionLinks.length > 0) payload.mentionLinks = mentionLinks;
  if (input.carriesBlockIds) payload.carriesIds = true;
  if (input.getType) payload.blockTypes = input.blockIds.map((id) => input.getType?.(id) ?? "");
  if (move) payload.move = move;
  return payload;
}

/** 切り取りで運ぶもの。何も無ければ undefined */
function buildMove(
  input: SerializeInput,
  from: NonNullable<SerializeInput["move"]>,
  blockIdSet: ReadonlySet<string>,
): ClipboardMove | undefined {
  // 出る側・入る側の片方だけが切り取りの中にある線。ほかのノートを指す線は、出どころが中にあるもの
  // （@リンクは mentionLinks が運ぶので含めない）
  const links = input.allLinks.filter((l) => {
    if (!l.targetBlockId) return false;
    const source = blockIdSet.has(l.sourceBlockId);
    return l.targetNoteId ? source : source !== blockIdSet.has(l.targetBlockId);
  });
  const tableMeta: Record<string, TableMeta> = {};
  const mediaLabels: Record<string, MediaInlineLabel> = {};
  for (const id of input.blockIds) {
    const meta = from.getTableMeta(id);
    if (meta) ownSet(tableMeta, id, meta);
    const media = from.getMediaLabel(id);
    if (media) ownSet(mediaLabels, id, media);
  }
  const hasMeta = Object.keys(tableMeta).length > 0;
  const hasMedia = Object.keys(mediaLabels).length > 0;
  if (links.length === 0 && !hasMeta && !hasMedia) return undefined;
  return {
    token: Math.random().toString(36).slice(2),
    noteId: from.noteId,
    links,
    ...(hasMeta ? { tableMeta } : {}),
    ...(hasMedia ? { mediaLabels } : {}),
  };
}

/** 切り取りの欄を型どおりに整える。崩れていれば使わない */
function shapeMove(raw: unknown): ClipboardMove | undefined {
  if (!isRecord(raw) || typeof raw.token !== "string" || !Array.isArray(raw.links)) return undefined;
  // 表の注釈は、ノートの読み込みと同じ整えを通す
  const page: Record<string, unknown> = { blocks: [] };
  if (isRecord(raw.tableMeta)) page.tableMeta = raw.tableMeta;
  repairDocumentShape({ pages: [page] });
  const mediaLabels: Record<string, MediaInlineLabel> = {};
  for (const [id, entry] of Object.entries(isRecord(raw.mediaLabels) ? raw.mediaLabels : {})) {
    if (
      isRecord(entry) &&
      typeof entry.entityId === "string" &&
      ["material", "tool", "attribute", "output"].includes(entry.label as string)
    ) {
      ownSet(mediaLabels, id, entry as MediaInlineLabel);
    }
  }
  return {
    token: raw.token,
    noteId: typeof raw.noteId === "string" ? raw.noteId : null,
    links: shapeLinks(raw.links.slice(0, MAX_PAYLOAD_LINKS)),
    ...(isRecord(page.tableMeta) ? { tableMeta: page.tableMeta as Record<string, TableMeta> } : {}),
    ...(Object.keys(mediaLabels).length > 0 ? { mediaLabels } : {}),
  };
}

/**
 * クリップボードから取り出した生 JSON を型付きペイロードに復元。
 * 不正な JSON / version 不一致 / 必須フィールド欠落はすべて null で返す。
 */
export function parseClipboardPayload(raw: string | null | undefined): GraphiumClipboardPayload | null {
  if (!raw) return null;
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  if (parsed.version !== GRAPHIUM_CLIPBOARD_VERSION) return null;
  if (!Array.isArray(parsed.blockIds)) return null;
  // ブロックの並びは位置で対応を取るので、途中で切らずに束ごと使わない
  if (parsed.blockIds.length > MAX_PAYLOAD_BLOCKS) return null;
  if (!isRecord(parsed.labels)) return null;
  if (!Array.isArray(parsed.links)) return null;
  // @リンクは後から足した欄。無い（旧いペイロード）・形が崩れているものは落とす
  const mentionLinks = Array.isArray(parsed.mentionLinks)
    ? parsed.mentionLinks.slice(0, MAX_PAYLOAD_LINKS).filter(
        (m: any): m is MentionLinkRecord =>
          !!m &&
          typeof m.sourceBlockId === "string" &&
          typeof m.targetNoteId === "string" &&
          (m.sourceRowIdentity === undefined || typeof m.sourceRowIdentity === "string") &&
          (m.fromAnswer === undefined || m.fromAnswer === "knowledge" || m.fromAnswer === "record"),
      )
    : undefined;
  const move = shapeMove(parsed.move);
  return {
    version: parsed.version,
    blockIds: parsed.blockIds.filter((id: unknown): id is string => typeof id === "string"),
    labels: shapeLabels(parsed.labels),
    attributes: shapeAttributes(parsed.attributes),
    links: shapeLinks(parsed.links.slice(0, MAX_PAYLOAD_LINKS)),
    ...(mentionLinks && mentionLinks.length > 0 ? { mentionLinks } : {}),
    ...(parsed.carriesIds === true ? { carriesIds: true as const } : {}),
    ...(move ? { move } : {}),
    ...(Array.isArray(parsed.blockTypes) && parsed.blockTypes.every((t: unknown) => typeof t === "string")
      ? { blockTypes: parsed.blockTypes as string[] }
      : {}),
  };
}

export type ApplyPasteTarget = {
  setLabel: (blockId: string, label: string | null) => void;
  setAttributes: (blockId: string, attrs: Partial<StepAttributes>) => void;
  addLink: (params: {
    sourceBlockId: string;
    targetBlockId: string;
    type: BlockLink["type"];
    createdBy: BlockLink["createdBy"];
    targetPageId?: string;
    targetNoteId?: string;
    layer?: BlockLink["layer"];
  }) => unknown;
};

/**
 * idMap に従って payload の labels / attributes / links を新 ID 側に復元する。
 * idMap にない旧 ID はスキップ（paste 範囲外なので運ばない）。
 */
export function applyClipboardPayload(
  idMap: ReadonlyMap<string, string>,
  payload: GraphiumClipboardPayload,
  target: ApplyPasteTarget,
): void {
  for (const [oldId, label] of Object.entries(payload.labels)) {
    const newId = idMap.get(oldId);
    if (!newId) continue;
    target.setLabel(newId, label);
    const attrs = payload.attributes ? ownGet(payload.attributes, oldId) : undefined;
    if (attrs) target.setAttributes(newId, attrs);
  }
  for (const link of payload.links) {
    const newSource = idMap.get(link.sourceBlockId);
    const newTarget = idMap.get(link.targetBlockId);
    if (!newSource || !newTarget) continue;
    target.addLink({
      sourceBlockId: newSource,
      targetBlockId: newTarget,
      type: link.type,
      createdBy: link.createdBy,
      targetPageId: link.targetPageId,
      targetNoteId: link.targetNoteId,
      layer: link.layer,
    });
  }
}
