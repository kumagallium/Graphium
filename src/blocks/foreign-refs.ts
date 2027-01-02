// 他人が中身を決めたノート・テンプレートに入っている、素材やノートを id で指す欄の関所。
//
// 画像の url・データ表の元ファイル・録音・表の行につないだノートなどは、どれも id で持つ。id は端末ごとに
// 違うので、受け取った中身の id がこの端末のものを指すのは、利用者が自分で共有したものを自分で写した
// ときくらいしかない。それ以外で当たったものは、利用者が載せた覚えのない素材・ノートなので、
// いまの「見つからない素材」と同じ見え方になる形に替えるか、つながりごと外す。
//
// - この端末に無い id は触らない（ふつうに受け取った中身の id はすべてこれ）。相手へ送り返す提案や
//   「共有に反映」で、相手の参照を失わせないため
// - 利用者自身のノート（元のノート・前の複製）にも同じ種類で同じ id があれば残す。自分の共有を写しても
//   自分の表や録音が消えないようにするため。そのとき、表の読む範囲と録音を伏せる印は自分のノートに
//   合わせる（同じ素材でも、読む範囲や印しだいで、共有フォルダに書き出される中身が変わる）
//
// 見る欄は、ノートがほかを指す場所の一覧（lib/prov-types.ts の RELATION_SITE_VALUES）に合わせてある。
// 一覧に場所が増えたら、foreign-refs.sites.test.ts が知らせる。
//
// 判定の材料（この端末にあるか・利用者のノートはどれか）は features/sharing/local-refs.ts が集める。
// ここは渡された材料だけで決める。通す場所は、複製・テンプレートの取り込み・提案・前の版へ戻す所
// （lib/gate-foreign-doc.ts ほか）と、共有の画面からのコピー（blocks/shared-slice-gate.ts）。

import { parseExternalSource } from "../features/network-graph/external-source";
import { mapPythonOutputImageIds } from "../features/python-block/python";
import type { ChatMessage, GraphiumDocument, GraphiumPage, TableMeta, TableSource, WikiMeta } from "../lib/document-types";
import { ownSet } from "../lib/own-table";
import { isPlainObject } from "../lib/shape";
import { SHARED_BLOB_PREFIX } from "../lib/storage/shared/blob-view-registry";
import { assetFileIdFromKey, assetSourceKey } from "./chart/chart-config";
import { parseDataTableSource, serializeDataTableSource } from "./data-table/source";
import { parseIdList } from "./meeting-transcript/summary";

/** 参照の種類。利用者自身のノートと比べるときは、同じ種類どうしだけを比べる */
export type LocalRefKind =
  | "media"
  | "mediaText"
  | "html"
  | "snapshot"
  | "figure"
  | "table"
  | "tableFrom"
  /** ふつうの表の取り込み元。中身は読み直さないので、元ファイルを読むデータ表とは分ける */
  | "imported"
  | "chart"
  | "recording"
  | "note"
  /** 表の行につないだノート */
  | "rowNote"
  /** ノートどうしのつながり・派生元・計画。相手はノートのことも素材のこともある */
  | "link"
  | "memo"
  | "cited"
  | "attachment"
  | "chatImage";

/**
 * 素材とノートの索引に載らないもの（抽出テキスト・会話の画像・メモ）を指す種類。この端末にあるかを
 * 確かめられないので、利用者自身のノートにあるものだけを残す
 */
export const UNINDEXED_REF_KINDS: ReadonlySet<LocalRefKind> = new Set(["mediaText", "chatImage", "memo"]);

export type LocalRefPolicy = {
  /** この端末にあるものの id か。省くと、どの id もこの端末のものとして扱う */
  isLocalId?: (id: string) => boolean;
  /** 利用者自身のノート（元のノート・前の複製） */
  own?: readonly GraphiumDocument[];
};

type TableOptions = TableSource["options"];
type RecordingFlag = "maskSensitive" | "expanded";

/** 1 つの参照をどうするかを答える */
export type LocalRefJudge = {
  keep: (kind: LocalRefKind, id: string) => boolean;
  /** 残すデータ表の、読む範囲・区切り */
  tableOptions: (fileId: string, options: TableOptions) => TableOptions;
  /** 残す録音の、伏せる印・展開済みの印 */
  recordingFlag: (flag: RecordingFlag, fileId: string, value: boolean) => boolean;
};

const MEDIA_TYPES: ReadonlySet<string> = new Set(["image", "video", "audio", "file", "pdf"]);

/** 保存先が、自分の素材として読む url。後ろが素材の id */
const LOCAL_MEDIA_URL = /^\s*(?:file-media|local-media|media-server|media):\/\/([\s\S]*)$/i;
/** 旧形式の素材の url（サーバー版の保存先は、この id を手元の素材の id として読む） */
const LEGACY_MEDIA_URL = /^\s*https:\/\/lh3\.googleusercontent\.com\/d\/([^=/?]+)/i;
const MEDIA_TEXT_PREFIX = "media-text:";

/** どの素材にも当たらない id にする（空にすると、別の種類のブロックとして描かれるものがある） */
const elsewhere = (id: string): string => (id.startsWith("foreign-") ? id : `foreign-${id}`.slice(0, 200));

/** 1 つも変わらなければ、元の配列をそのまま返す map */
function mapSame<T>(list: readonly T[], fn: (item: T) => T): T[] {
  let out: T[] | null = null;
  list.forEach((item, i) => {
    const next = fn(item);
    if (next !== item) out ??= list.slice(0, i);
    out?.push(next);
  });
  return out ?? (list as T[]);
}

/** 1 つも外れなければ、元の配列をそのまま返す filter */
function filterSame<T>(list: readonly T[], keep: (item: T) => boolean): T[] {
  const kept = list.filter(keep);
  return kept.length === list.length ? (list as T[]) : kept;
}

/** 表（キー → 値）の値を替える。undefined になった項目は外す。1 つも変わらなければ、元の表をそのまま返す */
function mapTable<T>(table: Record<string, T>, fn: (value: T) => T | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  let changed = false;
  for (const [key, value] of Object.entries(table)) {
    const next = fn(value);
    if (next !== value) changed = true;
    if (next !== undefined) ownSet(out, key, next);
  }
  return changed ? out : table;
}

const sameOptions = (a: TableOptions, b: TableOptions): boolean =>
  a.headerRow === b.headerRow &&
  a.endRow === b.endRow &&
  a.delimiter === b.delimiter &&
  (a.customDelimiter ?? "") === (b.customDelimiter ?? "") &&
  Boolean(a.collapseConsecutive) === Boolean(b.collapseConsecutive) &&
  a.lineUnit === b.lineUnit;

/** 素材ブロックの url の中の参照。手元のものを指す形でなければ null */
function mediaRefOf(url: unknown): { kind: LocalRefKind; id: string } | null {
  if (typeof url !== "string" || url === "") return null;
  const text = url.trimStart();
  if (text.toLowerCase().startsWith(MEDIA_TEXT_PREFIX)) {
    return { kind: "mediaText", id: text.slice(MEDIA_TEXT_PREFIX.length) };
  }
  const id = (LOCAL_MEDIA_URL.exec(url) ?? LEGACY_MEDIA_URL.exec(url))?.[1];
  return id === undefined ? null : { kind: "media", id };
}

/** 表の元ファイルと、絞り込みの元の参照。残せないものは欄ごと外す */
function tableSourceOf(
  source: TableSource,
  judge: LocalRefJudge,
  kinds: { file: LocalRefKind; from: LocalRefKind },
): TableSource {
  let next: TableSource = source;
  const fileId: unknown = source.fileId;
  if (fileId !== undefined && fileId !== "" && (typeof fileId !== "string" || !judge.keep(kinds.file, fileId))) {
    const { fileId: _dropped, ...rest } = next;
    next = rest;
  }
  const derivation: unknown = source.derivation;
  if (isPlainObject(derivation) && derivation.fromFileId !== undefined && derivation.fromFileId !== "") {
    const from = derivation.fromFileId;
    if (typeof from !== "string" || !judge.keep(kinds.from, from)) {
      const { fromFileId: _dropped, ...rest } = derivation;
      next = { ...next, derivation: rest as TableSource["derivation"] };
    }
  }
  return next;
}

function dataTableSource(raw: unknown, judge: LocalRefJudge): string | null {
  const source = parseDataTableSource(raw);
  if (!source) return null;
  let next = tableSourceOf(source, judge, { file: "table", from: "tableFrom" });
  if (next.fileId) {
    const options = judge.tableOptions(next.fileId, next.options);
    if (options !== next.options) next = { ...next, options };
  }
  return next === source ? null : serializeDataTableSource(next);
}

/** チャートが素材から読む系列と、その読み方の控え */
function chartProps(props: Record<string, unknown>, judge: LocalRefJudge): Record<string, unknown> | null {
  const gatedId = (id: unknown): unknown =>
    typeof id !== "string" || id === "" || judge.keep("chart", id) ? id : elsewhere(id);
  const gatedKey = (key: unknown): unknown => {
    const fileId = typeof key === "string" ? assetFileIdFromKey(key) : null;
    if (fileId === null) return key;
    const next = gatedId(fileId) as string;
    return next === fileId ? key : assetSourceKey(next);
  };
  /** 並びの要素の 1 つの欄だけを替える */
  const mapField = (list: unknown, field: string, fn: (value: unknown) => unknown): unknown =>
    Array.isArray(list)
      ? mapSame(list, (item: unknown) => {
          if (!isPlainObject(item)) return item;
          const next = fn(item[field]);
          return next === item[field] ? item : { ...item, [field]: next };
        })
      : list;

  let next: Record<string, unknown> | null = null;
  // 旧形式は、参照先をブロックの欄に持つ
  const legacyKey = gatedKey(props.sourceBlockId);
  if (legacyKey !== props.sourceBlockId) next = { ...props, sourceBlockId: legacyKey };

  let config: unknown = null;
  try {
    config = typeof props.config === "string" ? JSON.parse(props.config) : null;
  } catch {
    // 読めない設定は、チャートも既定の設定として読む
  }
  if (isPlainObject(config)) {
    const assetSources = mapField(config.assetSources, "fileId", gatedId);
    const series = mapField(config.series, "sourceBlockId", gatedKey);
    if (assetSources !== config.assetSources || series !== config.series) {
      next = { ...(next ?? props), config: JSON.stringify({ ...config, assetSources, series }) };
    }
  }
  return next;
}

function meetingProps(props: Record<string, unknown>, judge: LocalRefJudge): Record<string, unknown> | null {
  let next: Record<string, unknown> | null = null;
  const set = (key: string, value: unknown) => {
    next ??= { ...props };
    next[key] = value;
  };
  const fileId = props.fileId;
  if (typeof fileId === "string" && fileId !== "") {
    if (!judge.keep("recording", fileId)) {
      set("fileId", "");
    } else {
      for (const flag of ["maskSensitive", "expanded"] as const) {
        const value = props[flag] === true;
        if (judge.recordingFlag(flag, fileId, value) !== value) set(flag, !value);
      }
    }
  }
  const minutes = props.minutesNoteId;
  if (typeof minutes === "string" && minutes !== "" && !judge.keep("note", minutes)) set("minutesNoteId", "");
  const memos = parseIdList(props.memoNoteIds);
  const kept = filterSame(memos, (id) => judge.keep("note", id));
  if (kept !== memos) set("memoNoteIds", kept.length > 0 ? JSON.stringify(kept) : "");
  return next;
}

/** このブロック（または本文の中の画像）の欄を関所に通した結果。変わらなければ null */
export function propsWithoutLocalRefs(
  type: unknown,
  props: Record<string, unknown>,
  judge: LocalRefJudge,
): Record<string, unknown> | null {
  if (typeof type !== "string") return null;
  if (MEDIA_TYPES.has(type)) {
    const ref = mediaRefOf(props.url);
    return ref === null || judge.keep(ref.kind, ref.id) ? null : { ...props, url: "" };
  }
  if (type === "inlineImage") {
    const id = props.fileId;
    return typeof id !== "string" || id === "" || judge.keep("media", id) ? null : { ...props, fileId: elsewhere(id) };
  }
  if (type === "mcpApp") {
    const { htmlFileId: html, snapshotFileId: snapshot } = props;
    let next: Record<string, unknown> | null = null;
    if (typeof html === "string" && html !== "" && !judge.keep("html", html)) {
      next = { ...props, htmlFileId: elsewhere(html) };
    }
    if (typeof snapshot === "string" && snapshot !== "" && !judge.keep("snapshot", snapshot)) {
      next = { ...(next ?? props), snapshotFileId: "" };
    }
    return next;
  }
  if (type === "python") {
    const output = mapPythonOutputImageIds(props.output, (id) => (judge.keep("figure", id) ? undefined : elsewhere(id)));
    return output === props.output ? null : { ...props, output };
  }
  if (type === "dataTable") {
    const source = dataTableSource(props.source, judge);
    return source === null ? null : { ...props, source };
  }
  if (type === "chart") return chartProps(props, judge);
  if (type === "meetingTranscript") return meetingProps(props, judge);
  return null;
}

/** 本文の中の画像。文の途中・リンクの中・表のセルの中まで見る。変わらなければ、同じ参照を返す */
function inlineWithoutLocalRefs(node: unknown, judge: LocalRefJudge): unknown {
  if (Array.isArray(node)) return mapSame(node, (item: unknown) => inlineWithoutLocalRefs(item, judge));
  if (!isPlainObject(node)) return node;
  let next = node;
  if (node.type === "inlineImage" && isPlainObject(node.props)) {
    const props = propsWithoutLocalRefs(node.type, node.props, judge);
    if (props) next = { ...next, props };
  }
  // リンク・セルの中身は content、表は rows の中の cells に入っている
  for (const key of ["content", "rows", "cells"] as const) {
    const value = inlineWithoutLocalRefs(node[key], judge);
    if (value !== node[key]) next = { ...next, [key]: value };
  }
  return next;
}

/** ブロックの木を関所に通した写しを返す（元の木は変えない）。変えるものが無ければ、元の配列をそのまま返す */
export function dropLocalRefs<T>(blocks: readonly T[], judge: LocalRefJudge): T[] {
  return mapSame(blocks, (block) => {
    if (!isPlainObject(block)) return block;
    const patch: Record<string, unknown> = {};
    const props = isPlainObject(block.props) ? propsWithoutLocalRefs(block.type, block.props, judge) : null;
    if (props) patch.props = props;
    const content = inlineWithoutLocalRefs(block.content, judge);
    if (content !== block.content) patch.content = content;
    if (Array.isArray(block.children)) {
      const children = dropLocalRefs(block.children, judge);
      if (children !== block.children) patch.children = children;
    }
    return Object.keys(patch).length > 0 ? ({ ...block, ...patch } as T) : block;
  });
}

/** つながりの相手を残すか。Web ページ・アプリの中の会話・共有エントリは、この端末のノートや素材を指さない */
function keepsLink(target: unknown, judge: LocalRefJudge): boolean {
  if (typeof target !== "string" || target === "") return true;
  const external = parseExternalSource(target);
  if (!external) return judge.keep("link", target);
  const { kind, key } = external;
  if (kind === "url" || kind === "chat" || kind === "shared" || key === "") return true;
  return judge.keep(kind === "memo" ? "memo" : "link", key);
}

/** 行名 → ノート id の表。1 つも残らなければ undefined */
function rowNotesOf(rows: Record<string, string> | undefined, judge: LocalRefJudge): Record<string, string> | undefined {
  if (!isPlainObject(rows)) return rows;
  const kept = mapTable(rows, (id) => (id === "" || (typeof id === "string" && judge.keep("rowNote", id)) ? id : undefined));
  return kept !== rows && Object.keys(kept).length === 0 ? undefined : kept;
}

/** 表の注釈の中の、行につないだノートと取り込み元のファイル */
function tableMetaOf(meta: TableMeta, judge: LocalRefJudge): TableMeta {
  if (!isPlainObject(meta)) return meta;
  let next: TableMeta = meta;
  const noteLinks = rowNotesOf(meta.noteLinks, judge);
  if (noteLinks !== meta.noteLinks) {
    const { noteLinks: _dropped, ...rest } = next;
    next = noteLinks ? { ...rest, noteLinks } : rest;
  }
  if (isPlainObject(meta.source)) {
    const source = tableSourceOf(meta.source, judge, { file: "imported", from: "imported" });
    if (source !== meta.source) next = { ...next, source };
  }
  return next;
}

type PageRefs = Partial<
  Pick<GraphiumPage, "blocks" | "provLinks" | "knowledgeLinks" | "links" | "tableMeta" | "indexTables" | "memoQuotes">
>;

/** 1 ページ分（本文・つながり・表の注釈）を関所に通した写しを返す。変えるものが無ければ、元のページをそのまま返す */
export function dropLocalRefsFromPage<T extends PageRefs>(page: T, judge: LocalRefJudge): T {
  if (!isPlainObject(page)) return page;
  const patch: PageRefs = {};
  if (Array.isArray(page.blocks)) {
    const blocks = dropLocalRefs(page.blocks, judge);
    if (blocks !== page.blocks) patch.blocks = blocks;
  }
  for (const key of ["provLinks", "knowledgeLinks", "links"] as const) {
    const links = page[key] as { targetNoteId?: unknown }[] | undefined;
    if (!Array.isArray(links)) continue;
    const kept = filterSame(links, (link) => keepsLink(link?.targetNoteId, judge));
    if (kept !== links) patch[key] = kept as GraphiumPage[typeof key] & any[];
  }
  if (isPlainObject(page.tableMeta)) {
    const tableMeta = mapTable(page.tableMeta as Record<string, TableMeta>, (meta) => tableMetaOf(meta, judge));
    if (tableMeta !== page.tableMeta) patch.tableMeta = tableMeta;
  }
  if (isPlainObject(page.indexTables)) {
    const indexTables = mapTable(page.indexTables as Record<string, Record<string, string>>, (rows) => rowNotesOf(rows, judge));
    if (indexTables !== page.indexTables) patch.indexTables = indexTables;
  }
  if (isPlainObject(page.memoQuotes)) {
    const memoQuotes = mapTable(page.memoQuotes as NonNullable<GraphiumPage["memoQuotes"]>, (quote) =>
      typeof quote?.captureId !== "string" || judge.keep("memo", quote.captureId) ? quote : undefined,
    );
    if (memoQuotes !== page.memoQuotes) patch.memoQuotes = memoQuotes;
  }
  return Object.keys(patch).length > 0 ? { ...page, ...patch } : page;
}

function chatMessage(message: ChatMessage, judge: LocalRefJudge): ChatMessage {
  if (!isPlainObject(message)) return message;
  const next: ChatMessage = { ...message };
  if (Array.isArray(message.attachments)) {
    next.attachments = message.attachments.map((a) =>
      typeof a?.id !== "string" || judge.keep("attachment", a.id) ? a : { ...a, id: elsewhere(a.id) },
    );
  }
  if (Array.isArray(message.images)) {
    next.images = message.images.map((image) =>
      typeof image?.ref !== "string" || judge.keep("chatImage", image.ref) ? image : { ...image, ref: elsewhere(image.ref) },
    );
  }
  // 修正案は、押すとその相手のノートを書き換える。受け取った会話の案は、相手を引けない形にする
  if (Array.isArray(message.editProposals)) {
    next.editProposals = message.editProposals.map((proposal) =>
      typeof proposal?.target?.id !== "string"
        ? proposal
        : { ...proposal, target: { ...proposal.target, id: elsewhere(proposal.target.id) } },
    );
  }
  return next;
}

/** ナレッジのページが、ほかのノート・素材・ナレッジを並べて指す欄 */
const WIKI_LINK_LISTS = [
  "derivedFromNotes",
  "derivedFromClaims",
  "citedKnowledgeIds",
  "topicIds",
  "conflictsWith",
  "relatedAtoms",
  "reconciledWith",
] as const satisfies readonly (keyof WikiMeta)[];

function wikiMetaOf(meta: WikiMeta, judge: LocalRefJudge): WikiMeta {
  let next = meta;
  for (const key of WIKI_LINK_LISTS) {
    const list: unknown = meta[key];
    if (!Array.isArray(list)) continue;
    // 要素は id そのものか、id を atomId に持つもの
    const kept = filterSame(list, (item: unknown) => keepsLink(isPlainObject(item) ? item.atomId : item, judge));
    if (kept !== list) next = { ...next, [key]: kept };
  }
  return next;
}

function gateDocument(doc: GraphiumDocument, judge: LocalRefJudge): GraphiumDocument {
  const out: GraphiumDocument = { ...doc };
  if (Array.isArray(doc.pages)) out.pages = doc.pages.map((page) => dropLocalRefsFromPage(page, judge));
  if (Array.isArray(doc.chats)) {
    out.chats = doc.chats.map((chat) =>
      Array.isArray(chat?.messages) ? { ...chat, messages: chat.messages.map((m) => chatMessage(m, judge)) } : chat,
    );
  }
  if (Array.isArray(doc.citedAssetFileIds)) {
    // `url:<URL>` は Web ページの参照で、手元の素材の id ではない
    out.citedAssetFileIds = filterSame(
      doc.citedAssetFileIds,
      (id: unknown) => typeof id === "string" && (id.startsWith("url:") || judge.keep("cited", id)),
    );
  }
  for (const [key, kind] of [
    ["sourcePdfFileId", "cited"],
    ["sourceDocumentFileId", "cited"],
    ["sourceTextFileId", "mediaText"],
  ] as const) {
    const id = doc[key];
    if (typeof id === "string" && id !== "" && !judge.keep(kind, id)) delete out[key];
  }
  if (Array.isArray(doc.noteLinks)) out.noteLinks = filterSame(doc.noteLinks, (link) => keepsLink(link?.targetNoteId, judge));
  if (!keepsLink(doc.derivedFromNoteId, judge)) {
    delete out.derivedFromNoteId;
    delete out.derivedFromBlockId;
  }
  if (!keepsLink(doc.partOfPlanNoteId, judge)) delete out.partOfPlanNoteId;
  if (isPlainObject(doc.wikiMeta)) out.wikiMeta = wikiMetaOf(doc.wikiMeta, judge);
  return out;
}

/** 共有の置き場に写した素材の参照は、受け取るときに手元の素材へ替えるもの。どの種類でも残す */
const passesSharedBlobs = (keep: LocalRefJudge["keep"]): LocalRefJudge["keep"] => (kind, id) =>
  id.startsWith(SHARED_BLOB_PREFIX) || keep(kind, id);

/** 利用者自身のノートの中の参照。同じ歩き方で集める（見る欄を食い違わせない） */
function ownRefsOf(docs: readonly GraphiumDocument[]) {
  const refs = new Set<string>();
  const options = new Map<string, TableOptions[]>();
  const flags = new Set<string>();
  const collector: LocalRefJudge = {
    keep: (kind, id) => {
      refs.add(`${kind}|${id}`);
      return true;
    },
    tableOptions: (fileId, value) => {
      const list = options.get(fileId);
      if (list) list.push(value);
      else options.set(fileId, [value]);
      return value;
    },
    recordingFlag: (flag, fileId, value) => {
      if (value) flags.add(`${flag}|${fileId}`);
      return value;
    },
  };
  for (const doc of docs) gateDocument(doc, collector);
  return { refs, options, flags };
}

/** 材料から、1 つの参照をどうするかの答え方を作る */
export function localRefJudgeOf(policy: LocalRefPolicy = {}): LocalRefJudge {
  const own = ownRefsOf(policy.own ?? []);
  const { isLocalId } = policy;
  return {
    keep: passesSharedBlobs(
      (kind, id) =>
        own.refs.has(`${kind}|${id}`) ||
        (!UNINDEXED_REF_KINDS.has(kind) && isLocalId !== undefined && !isLocalId(id)),
    ),
    tableOptions: (fileId, value) => {
      const mine = own.options.get(fileId);
      return !mine || mine.some((o) => sameOptions(o, value)) ? value : mine[0];
    },
    recordingFlag: (flag, fileId, value) => value || own.flags.has(`${flag}|${fileId}`),
  };
}

/** 文書（全ページ・会話・文書の欄）を関所に通した写しを返す。元は変えない */
export function dropLocalRefsFromDocument(doc: GraphiumDocument, policy?: LocalRefPolicy): GraphiumDocument {
  return gateDocument(doc, localRefJudgeOf(policy));
}

/** 文書の中で、素材・ノートを id で指している所の一覧（共有の置き場の参照は除く） */
export function collectLocalRefs(doc: GraphiumDocument): { kind: LocalRefKind; id: string }[] {
  const out: { kind: LocalRefKind; id: string }[] = [];
  gateDocument(doc, {
    keep: passesSharedBlobs((kind, id) => {
      out.push({ kind, id });
      return true;
    }),
    tableOptions: (_fileId, value) => value,
    recordingFlag: (_flag, _fileId, value) => value,
  });
  return out;
}
