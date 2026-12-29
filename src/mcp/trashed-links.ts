// 外の AI に返す前に、ゴミ箱と「参照しない」の相手を指す欄を落とした写しを作る。
// つながりの控えや出典の欄は相手の題・手順名・ファイル名・URL・ID を持つので、生きているノートを
// 返すだけでも出てしまう。元の文書は書き換えない（写しだけ。保存に使う読み込みには通さない）。
// 利用者が本文に書いた文字は中身なのでそのまま返す（落とすのは、ナレッジのページの「@題」と、
// 人のノートに AI の道具が書いた参考文献の行の「@題」だけ）。

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { GraphiumDocument } from "../lib/document-types";
import { formatSourceCitation, SOURCE_CITATION_RE, UNVERIFIED_PASSAGE_NOTE } from "../lib/source-citations";
import { contentForModel } from "../features/ai-assistant/attachment-suffix";
import type { CaptureIndex } from "../features/mobile-capture/capture-store";
import { buildIndexEntry, type NoteIndexEntry } from "../features/navigation/index-file";
import { stripDocKeyPrefix } from "../features/prov-export/note-export";
import {
  collectMentionTitles,
  maskExcludedMentions,
  maskRawCitations,
  mentionRanges,
  squeezeMarkup,
  squeezeWithMap,
  type MentionTitles,
} from "../features/source-trust/mention-mask";
import { parsePythonOutput, stringifyPythonOutput } from "../features/python-block/python";
import type { TrustNoteEntry } from "../features/source-trust/trust-resolve";
import { readCaptureIndex } from "./captures";
import { localMediaIdOf } from "./note-preview";
import { readMediaIndexRaw } from "./media-index-raw";
import { excludedSets, idKey, isDocExcluded, isMediaExcluded, isSourceIdExcluded, mediaKeyMatches, trustStateKey } from "./trust";
import {
  appDataDir,
  isNoteTrashed,
  notesDir,
  readNote,
  readNoteRaw,
  resolveGraphiumRoot,
  wikiDir,
} from "./vault";
import { normalizeNfkc } from "../lib/normalize-text";

/** 外の AI に知らせない相手か（ゴミ箱と「参照しない」） */
export type HiddenRefs = {
  /** ノート・ページ・素材・URL・メモの、どの形の ID でも受ける */
  ref(id: unknown): boolean;
  /** 素材の fileId */
  media(fileId: unknown): boolean;
  url(url: unknown): boolean;
  /** ナレッジのページに残る「@題」のうち、知らせない相手のもの */
  mentions(): MentionTitles;
};

const MEDIA_SOURCE_RE = /^(pdf|document|data|image|conversation|audio|video):(.+)$/;

/**
 * フォルダの中身の増減と置き換えを表す文字列。一覧（readdir）を取らずに済ませる
 *（この確認はページ 1 件ごとに走るので、件数に比例する読み方はしない）
 */
function dirStamp(dir: string): string {
  try {
    const st = statSync(dir);
    return `${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
  } catch {
    return "";
  }
}

// 「@題」の一覧は作るのに索引とファイルの一覧を読むので、印と索引とフォルダが変わるまで持つ
let mentionCache: { key: string; titles: MentionTitles } | null = null;

/**
 * 知らせないノート・ページ・素材の題。索引に無いファイルだけ本体を読む
 *（索引に載っている分は、索引のゴミ箱の印と「参照しない」の集合で決まる）
 */
function hiddenMentionTitles(root: string): MentionTitles {
  const key = `${root}|${trustStateKey(root)}|${dirStamp(notesDir(root))}|${dirStamp(wikiDir(root))}|${dirStamp(join(appDataDir(root), "captures.json"))}`;
  if (mentionCache?.key === key) return mentionCache.titles;

  const sets = excludedSets(root);
  const excluded = sets.noteIds;
  const notes = new Map<string, TrustNoteEntry>();
  const hiddenIds = new Set<string>();
  const add = (noteId: string, title: string, hide: boolean) => {
    notes.set(noteId, { noteId, title });
    if (hide) hiddenIds.add(noteId);
  };
  try {
    const index = JSON.parse(readFileSync(join(appDataDir(root), "note-index.json"), "utf8"));
    for (const n of index.notes) add(n.noteId, n.title, !!n.deletedAt || excluded.has(n.noteId));
  } catch {
    // 索引が無い・読めないときはファイルだけから集める
  }
  for (const dir of [notesDir(root), wikiDir(root)]) {
    if (!existsSync(dir)) continue;
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const noteId = file.slice(0, -".json".length);
      if (notes.has(noteId)) continue;
      const doc = readNoteRaw(noteId, root);
      if (doc) add(noteId, doc.title ?? "", isDocExcluded(noteId, doc, root));
    }
  }
  const media = [...readMediaIndexRaw(root).values()];
  const trashedMemos = (readCaptureIndex(root)?.captures ?? []).filter((c) => c?.deletedAt).map((c) => `memo:${c.id}`);
  // 本文の組み立てで変わった姿（実体参照の展開・エスケープ・空白のそろえ）でも照合できるように足す
  const noteList = [...notes.values()];
  for (const n of [...noteList]) {
    const form = plainForm(n.title ?? "").text.trim();
    if (form && form !== n.title?.trim()) noteList.push({ noteId: n.noteId, title: form });
  }
  const mediaList = [...media];
  for (const m of media) {
    const form = plainForm(m.name ?? "").text.trim();
    if (form && form !== m.name?.trim()) mediaList.push({ ...m, name: form });
  }
  const titles = collectMentionTitles(noteList, mediaList, {
    noteIds: new Set([...hiddenIds, ...excluded]),
    mediaIds: new Set(
      media.filter((m) => isMediaExcluded(m.fileId, root) || (m.deletedAt && m.archivedAt)).map((m) => m.fileId),
    ),
    sourceIds: new Set([...sets.sourceIds, ...trashedMemos]),
    sharedIds: new Set(),
  });
  mentionCache = { key, titles };
  return titles;
}

// 素材の一覧から作る索引。一覧が読み直されるまで持つ（hiddenRefs を作るたびに全件を走らない）
type MediaEntries = ReturnType<typeof readMediaIndexRaw>;
const derivedMedia = new WeakMap<MediaEntries, { trashedKeys: Set<string>; byUrl: Map<string, string[]> }>();

function derivedOf(entries: MediaEntries): { trashedKeys: Set<string>; byUrl: Map<string, string[]> } {
  let derived = derivedMedia.get(entries);
  if (!derived) {
    const trashedKeys = new Set<string>();
    const byUrl = new Map<string, string[]>();
    for (const m of entries.values()) {
      if (m.deletedAt && m.archivedAt) trashedKeys.add(idKey(m.fileId));
      if (!m.url) continue;
      const same = byUrl.get(m.url);
      if (same) same.push(m.fileId);
      else byUrl.set(m.url, [m.fileId]);
    }
    derived = { trashedKeys, byUrl };
    derivedMedia.set(entries, derived);
  }
  return derived;
}

export function hiddenRefs(root: string): HiddenRefs {
  const seen = new Map<string, boolean>();
  const seenMedia = new Map<string, boolean>();
  let mediaEntries: MediaEntries | null = null;
  let trashedMemos: Set<string> | null = null;

  const entries = () => (mediaEntries ??= readMediaIndexRaw(root));

  const media = (fileId: unknown): boolean => {
    if (typeof fileId !== "string" || fileId === "") return false;
    let gone = seenMedia.get(fileId);
    if (gone === undefined) {
      gone = isMediaExcluded(fileId, root) || mediaKeyMatches(derivedOf(entries()).trashedKeys, fileId);
      seenMedia.set(fileId, gone);
    }
    return gone;
  };

  const url = (value: unknown): boolean => {
    if (typeof value !== "string" || value === "") return false;
    if (isSourceIdExcluded(`url:${value}`, root)) return true;
    // 同じ URL の素材がすべて外れているときだけ（生きた素材が 1 つでもあれば URL は知らせてよい）
    const same = derivedOf(entries()).byUrl.get(value);
    return !!same && same.every(media);
  };

  const memo = (id: string): boolean => {
    trashedMemos ??= new Set(
      (readCaptureIndex(root)?.captures ?? []).filter((c) => c?.deletedAt).map((c) => c.id),
    );
    return trashedMemos.has(id) || isSourceIdExcluded(`memo:${id}`, root);
  };

  const resolve = (key: string): boolean => {
    const material = MEDIA_SOURCE_RE.exec(key);
    if (material) return media(material[2]) || isSourceIdExcluded(key, root);
    if (key.startsWith("url:")) return url(key.slice("url:".length)) || isSourceIdExcluded(key, root);
    if (key.startsWith("memo:")) return memo(key.slice("memo:".length));
    if (isNoteTrashed(key, root) || isSourceIdExcluded(key, root) || media(key)) return true;
    // 索引にまだ載っていないノートは本体から判定する
    const target = readNoteRaw(key, root);
    return !!target && isDocExcluded(key, target, root);
  };

  const ref = (id: unknown): boolean => {
    if (typeof id !== "string" || id === "") return false;
    const key = stripDocKeyPrefix(id);
    let hidden = seen.get(key);
    if (hidden === undefined) {
      hidden = resolve(key);
      seen.set(key, hidden);
    }
    return hidden;
  };

  // 鮮度を確かめるのにフォルダの一覧を読むので、1 回の書き出しの中では持ち回る
  let mentionTitles: MentionTitles | null = null;
  return { ref, media, url, mentions: () => (mentionTitles ??= hiddenMentionTitles(root)) };
}

// ── 写しを作る ───────────────────────────────────────────
// 落とすものが無ければ同じ参照を返す（書き出しの中身を変えないため）

function keep<T>(list: T, visible: (item: any) => boolean): T {
  if (!Array.isArray(list)) return list;
  const out = list.filter(visible);
  return (out.length === list.length ? list : out) as T;
}

function mapKeep<T>(list: T, fn: (item: any) => any): T {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const out = list.map((item) => {
    const next = fn(item);
    if (next !== item) changed = true;
    return next;
  });
  return (changed ? out : list) as T;
}

/** patch の値が今と違う欄だけを書き換える。undefined はその欄を消す */
function patched<T extends object>(target: T, patch: Record<string, unknown>): T {
  const changes = Object.entries(patch).filter(([k, v]) => (target as Record<string, unknown>)[k] !== v);
  if (changes.length === 0) return target;
  const next = { ...target } as Record<string, unknown>;
  for (const [k, v] of changes) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return next as T;
}

/** 値が object の JSON 文字列を読んで直す。直すものが無ければ元の文字列のまま */
function patchJson(value: unknown, fn: (parsed: any) => any): unknown {
  if (typeof value !== "string" || !value) return value;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return value;
  }
  if (!parsed || typeof parsed !== "object") return value;
  const next = fn(parsed);
  return next === parsed ? value : next === null ? "" : JSON.stringify(next);
}

/** 表の取り込み元。元の素材が外れていれば丸ごと、派生の元だけが外れていれば派生の控えを落とす */
function cleanTableSource(source: any, hidden: HiddenRefs): any {
  if (!source || typeof source !== "object") return source;
  if (hidden.media(source.fileId)) return null;
  if (source.derivation && hidden.media(source.derivation.fromFileId)) return patched(source, { derivation: undefined });
  return source;
}

/** チャートの設定。外れた素材の読み方と、それを読む系列を落とす */
function cleanChartConfig(config: any, hidden: HiddenRefs): any {
  const gone = (id: unknown) => typeof id === "string" && id.startsWith("asset:") && hidden.media(id.slice("asset:".length));
  return patched(config, {
    assetSources: keep(config.assetSources, (a) => !hidden.media(a?.fileId)),
    series: keep(config.series, (s) => !gone(s?.sourceBlockId)),
  });
}

const MEDIA_BLOCKS = new Set(["image", "video", "audio", "file", "pdf"]);

/** ブロック・インライン要素 1 つの props。素材そのものを指していて外れていれば gone */
function cleanProps(type: string, props: any, hidden: HiddenRefs): { props: any; gone: boolean } {
  const urlGone = (value: unknown): boolean => {
    const id = typeof value === "string" ? localMediaIdOf(value) : null;
    return (id !== null && hidden.media(id)) || hidden.url(value);
  };
  if (MEDIA_BLOCKS.has(type) && urlGone(props.url)) {
    const caption = props.caption === props.name ? "" : props.caption;
    return { props: patched(props, { url: "", name: "", ...("caption" in props ? { caption } : {}) }), gone: true };
  }
  if (type === "bookmark" && urlGone(props.url)) {
    const cleared = Object.fromEntries(["url", "title", "description", "domain", "ogImage"].filter((k) => k in props).map((k) => [k, ""]));
    return { props: patched(props, cleared), gone: true };
  }
  if (type === "inlineImage" && (hidden.media(props.fileId) || urlGone(props.url))) {
    const cleared = Object.fromEntries(["fileId", "url", "name"].filter((k) => k in props).map((k) => [k, ""]));
    return { props: patched(props, cleared), gone: true };
  }
  if (type === "meetingTranscript") {
    const patch: Record<string, unknown> = {};
    if (hidden.media(props.fileId)) patch.fileId = "";
    // 議事録とメモのノート
    if (hidden.ref(props.minutesNoteId)) patch.minutesNoteId = "";
    patch.memoNoteIds = patchJson(props.memoNoteIds, (ids) => keep(ids, (id) => !hidden.ref(id)));
    if (patch.memoNoteIds === undefined) delete patch.memoNoteIds;
    return { props: patched(props, patch), gone: false };
  }
  if (type === "mcpApp") {
    const patch: Record<string, unknown> = {};
    if (hidden.media(props.snapshotFileId)) patch.snapshotFileId = "";
    if (hidden.media(props.htmlFileId)) patch.htmlFileId = "";
    return { props: patched(props, patch), gone: false };
  }
  if (type === "python") {
    const output = parsePythonOutput(props.output);
    if (!output?.images.some((i) => hidden.media(i.fileId))) return { props, gone: false };
    const images = output.images.filter((i) => !hidden.media(i.fileId));
    return { props: patched(props, { output: stringifyPythonOutput({ ...output, images }) }), gone: false };
  }
  if (type === "dataTable") {
    return { props: patched(props, { source: patchJson(props.source, (s) => cleanTableSource(s, hidden)) }), gone: false };
  }
  if (type === "chart") {
    return { props: patched(props, { config: patchJson(props.config, (c) => cleanChartConfig(c, hidden)) }), gone: false };
  }
  return { props, gone: false };
}

const URL_IN_TEXT_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/g;
const URL_TAIL_RE = /[).,;:!?'"\]]/;

/** 文字の中の素の URL のうち、知らせないものを消す。末尾の句読点や括弧は 3 文字まではがして確かめる */
function maskHiddenUrls(text: string, hidden: HiddenRefs): string {
  if (!text.includes("http")) return text;
  return text.replace(URL_IN_TEXT_RE, (found) => {
    for (let n = found.length, peeled = 0; n > 0; n--, peeled++) {
      if (hidden.url(found.slice(0, n))) return found.slice(n);
      if (peeled === 3 || !URL_TAIL_RE.test(found[n - 1])) break;
    }
    return found;
  });
}

const ENTITY_OR_TAG_RE = /\\(?=[!-/:-@[-`{-~])|&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});|<\/?su[bp](?:\s[^<>]*)?>|\s+/g;
const NAMED_ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };

/**
 * 記法のエスケープ・実体参照・上付き下付きのタグを外し、空白を 1 つにそろえた写し。
 * from[i]・to[i] は写しの i 文字目が元の文字列のどこからどこまでか
 */
function plainForm(value: string): { text: string; from: number[]; to: number[] } {
  let text = "";
  const from: number[] = [];
  const to: number[] = [];
  const put = (chars: string, start: number, end: number) => {
    for (let i = 0; i < chars.length; i++) {
      from.push(start);
      to.push(end);
    }
    text += chars;
  };
  let pos = 0;
  const copy = (end: number) => {
    for (let i = pos; i < end; i++) put(value[i], i, i + 1);
  };
  for (const m of value.matchAll(ENTITY_OR_TAG_RE)) {
    copy(m.index);
    pos = m.index + m[0].length;
    const hit = m[0];
    if (hit.startsWith("&")) {
      const code = /^&#(x?)([0-9a-fA-F]+);$/.exec(hit);
      const point = code ? parseInt(code[2], code[1] ? 16 : 10) : NaN;
      put(code ? (point <= 0x10ffff ? String.fromCodePoint(point) : hit) : (NAMED_ENTITIES[hit] ?? hit), m.index, pos);
    } else if (/^\s/.test(hit)) {
      put(" ", m.index, pos);
    }
  }
  copy(value.length);
  return { text, from, to };
}

/** `[[題]]`（`⟦P:n⟧` 付きも）の範囲。題に `]]` が入っていても、題そのものを探すので拾える */
function bracketTitleRanges(text: string, titles: MentionTitles): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (!text.includes("[[") && !text.includes("]]")) return ranges;
  for (const title of titles.excluded) {
    ranges.push(...brokenTitleRanges(text, title));
    for (const head of ["[[", "[[🤖 "]) {
      const open = head + title;
      for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at + 1)) {
        const tail = /^(?:\u27E6P:\d+\u27E7)?\]\]/.exec(text.slice(at + open.length, at + open.length + 16));
        // 題に「]]」があると本文の組み立てで閉じがずれるので、「[[＋題」だけでも落とす
        if (tail) ranges.push([at, at + open.length + tail[0].length]);
        else if (title.includes("]]")) ranges.push([at, at + open.length]);
      }
    }
  }
  return ranges;
}

/**
 * 題に「]]」があると、本文の組み立てがそこを引用の閉じと読み、「[[」と最初の「]]」が消えて
 * 「題の残り＋]]」の形で残る（記法の文字も消える）。その姿を探す
 */
function brokenTitleRanges(text: string, title: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const cut = title.indexOf("]]");
  if (cut < 0) return ranges;
  const broken = title.slice(0, cut) + title.slice(cut + 2);
  for (const form of new Set([broken, squeezeMarkup(broken)])) {
    if (!form) continue;
    for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1)) {
      const tail = /^(?:\u27E6P:\d+\u27E7)?\]\]/.exec(text.slice(at + form.length, at + form.length + 16));
      if (tail) ranges.push([at, at + form.length + tail[0].length]);
    }
  }
  return ranges;
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [at, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && at < prev[1]) prev[1] = Math.max(prev[1], end);
    else merged.push([at, end]);
  }
  return merged;
}

/** 知らせない相手を指す範囲。そのままの文字と、エスケープや飾りを外した写しの両方で探す */
function hiddenRanges(text: string, titles: MentionTitles, breaks?: ReadonlySet<number>): Array<[number, number]> {
  if (titles.excluded.length === 0 || (!text.includes("@") && !text.includes("[[") && !text.includes("]]") && !text.includes("&#"))) return [];
  const ranges = [...mentionRanges(text, titles, breaks), ...bracketTitleRanges(text, titles)];
  const plain = plainForm(text);
  if (plain.text !== text) {
    const plainBreaks = breaks && new Set(plain.to.flatMap((end, i) => (breaks.has(end) ? [i + 1] : [])));
    for (const [at, end] of [...mentionRanges(plain.text, titles, plainBreaks), ...bracketTitleRanges(plain.text, titles)]) {
      ranges.push([plain.from[at], plain.to[end - 1]]);
    }
  }
  return mergeRanges(ranges);
}

function cutRanges(text: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return text;
  let out = "";
  let pos = 0;
  for (const [at, end] of ranges) {
    out += text.slice(pos, at);
    pos = end;
  }
  return out + text.slice(pos);
}

// このアプリの ID の形（ノート・素材・ページは UUID、URL のブックマークは url_<時刻>_<乱数>）
const APP_ID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[uU][rR][lL]_\d+_[a-zA-Z0-9]+/g;

/** ただの文字として残った、知らせない相手の ID を落とす（本文を 1 回走査するだけ） */
function maskHiddenIds(text: string, hidden: HiddenRefs): string {
  return text.replace(APP_ID_RE, (id) => (hidden.ref(id) ? "" : id));
}

// ── 控えの仕込みを落とす ──────────────────────────────────

/** 控えの仮の印に使う私用領域の文字。外から来た文には残さない */
const INTERNAL_CHARS_RE = /[\uE000-\uE002\uE010-\uE013]/g;
const PLANTED_ROUNDS = 20;

const WITHHELD_REF_RE = /\[\[\s*(?:source|claim):\s*withheld-\d+/g;

/**
 * `[[source: withheld-1 …]]` の形を落とす。`/…withheld-\d+[^\]\n]*\]\]/g` の置換と同じ結果。
 * 閉じの無い形が並んでも、「]」か改行を探すのは前から 1 回だけ
 */
function dropWithheldRefs(text: string): string {
  const open = new RegExp(WITHHELD_REF_RE);
  const stop = /[\]\n]/g;
  let stopAt = -1;
  let out = "";
  let kept = 0;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const end = m.index + m[0].length;
    if (stopAt < end) {
      stop.lastIndex = end;
      stopAt = stop.exec(text)?.index ?? text.length;
    }
    if (!text.startsWith("]]", stopAt)) continue;
    out += text.slice(kept, m.index);
    kept = open.lastIndex = stopAt + 2;
  }
  return out + text.slice(kept);
}

/** 控えの形を、変化が無くなるまで落とす（入れ子で作り直されないように） */
export function stripPlaceholderShapes(text: string): string {
  let out = text;
  for (let round = 0; round < PLANTED_ROUNDS; round++) {
    const next = dropWithheldRefs(
      out
        .replace(/@\{withheld-\d+\}/g, "")
        .replace(SOURCE_CITATION_RE, (raw, id: string) => (/^withheld-\d+$/.test(id.trim()) ? "" : raw)),
    );
    if (next === out) return out;
    out = next;
  }
  // 深すぎる入れ子は、控えの形を作れないように括弧をすべて落とす
  return out.replace(/[{}[\]]/g, "");
}

/** 外から来た文・保存してあった文から、内部の印の文字と控えの形を落とす */
export function unplant(text: string): string {
  return stripPlaceholderShapes(text.replace(INTERNAL_CHARS_RE, ""));
}

/** 値の中の文字列すべてを fn に通した写し */
function mapStrings<T>(value: T, fn: (text: string) => string): T {
  if (typeof value === "string") return fn(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)])) as T;
}

export const unplantDeep = <T,>(value: T): T => mapStrings(value, unplant);
/** 控えを戻す前の文に使う（控えの形は戻す段が要るので残す） */
export const stripInternalChars = <T,>(value: T): T => mapStrings(value, (s) => s.replace(INTERNAL_CHARS_RE, ""));

/** ナレッジの本文の文字から、知らせない相手の「@題」・生の引用の形・素の URL を落とす */
export function maskHiddenText(text: string, hidden: HiddenRefs, titles: MentionTitles = hidden.mentions()): string {
  // 先に題の全体を探して落とす（中の短い題だけが先に落ちて、長い題の残りが出ないように）
  const cut = cutRanges(text, hiddenRanges(text, titles));
  const masked = maskRawCitations(maskExcludedMentions(cut, titles), titles, hidden.ref);
  return maskHiddenIds(maskHiddenUrls(masked, hidden), hidden);
}

/** props の文字列の欄すべてに伏せ字をかける（数式の latex など、型を決め打ちしない） */
function maskProps(props: any, hidden: HiddenRefs, titles: MentionTitles): any {
  // 欄の名前は保存された文書のもの。"__proto__" も自前のキーとして持てる形にする
  const patch: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === "string" && value) patch[key] = maskHiddenText(value, hidden, titles);
  }
  return patched(props, patch);
}

/**
 * ナレッジのページの並び。知らせない相手へのリンクは中の文字ごと落とし、
 * 後ろに続く引用文・一節の注記（斜体か灰色の文字）も落とす
 */
function cleanMaskedList(list: any[], hidden: HiddenRefs, mask: MentionTitles, gone: Set<string>): any[] {
  let changed = false;
  let dropping = false;
  const out: any[] = [];
  for (const item of list) {
    if (
      item?.type === "link" &&
      typeof item.href === "string" &&
      (hidden.url(item.href) || maskHiddenText(item.href, hidden, mask) !== item.href)
    ) {
      dropping = true;
      changed = true;
      continue;
    }
    if (dropping && item?.type === "text" && (item.styles?.italic === true || item.styles?.textColor === "gray")) {
      changed = true;
      continue;
    }
    dropping = false;
    const next = cleanNode(item, hidden, mask, gone);
    if (next !== item) changed = true;
    out.push(next);
  }
  return changed ? out : list;
}

const PASSAGE_NOTES = new Set(Object.values(UNVERIFIED_PASSAGE_NOTE).map((note) => note.trim()));

/**
 * 隠した引用の直後に付く「一節が資料に見つからない」の注記も落とす（注記だけ残ると、隠した引用が
 * あったと分かる）。before は伏せる前、after は「@題」を落としたあとの同じ形の木
 */
function dropHiddenPassageNotes(before: any, after: any, hidden: HiddenRefs, titles: MentionTitles): any {
  if (Array.isArray(after)) {
    let changed = false;
    let cut = false;
    const out: any[] = [];
    after.forEach((item, i) => {
      if (cut && item?.type === "text" && item.styles?.textColor === "gray" && typeof item.text === "string" && PASSAGE_NOTES.has(item.text.trim())) {
        cut = false;
        changed = true;
        return;
      }
      if (item?.type === "text") {
        // 空になった節（題が節をまたぐ）の次も、隠した引用の後ろとみなす
        const gone = item !== before?.[i] || maskHiddenText(item.text, hidden, titles) !== item.text;
        cut = gone || (cut && item.text === "");
      } else if (item?.type === "link") cut = hidden.url(item.href);
      else cut = false;
      const next = dropHiddenPassageNotes(before?.[i], item, hidden, titles);
      if (next !== item) changed = true;
      out.push(next);
    });
    return changed ? out : after;
  }
  if (!after || typeof after !== "object") return after;
  const patch: Record<string, unknown> = {};
  for (const key of ["content", "children", "rows", "cells"] as const) {
    if (after[key] && typeof after[key] === "object") {
      patch[key] = dropHiddenPassageNotes(before?.[key], after[key], hidden, titles);
    }
  }
  return patched(after, patch);
}

/** 本文の木（ブロック・インライン・表のセル）を辿る。gone には素材を落としたブロックの id が入る */
function cleanNode(node: any, hidden: HiddenRefs, mask: MentionTitles | null, gone: Set<string>): any {
  if (Array.isArray(node)) {
    return mask ? cleanMaskedList(node, hidden, mask, gone) : mapKeep(node, (n) => cleanNode(n, hidden, mask, gone));
  }
  if (!node || typeof node !== "object") return node;
  const patch: Record<string, unknown> = {};
  if (node.props && typeof node.props === "object") {
    let props = node.props;
    if (typeof node.type === "string") {
      const cleaned = cleanProps(node.type, props, hidden);
      props = cleaned.props;
      if (cleaned.gone && typeof node.id === "string") gone.add(node.id);
    }
    patch.props = mask ? maskProps(props, hidden, mask) : props;
  }
  if (mask && node.type === "text" && typeof node.text === "string") patch.text = maskHiddenText(node.text, hidden, mask);
  for (const key of ["content", "children", "rows", "cells"] as const) {
    if (node[key] && typeof node[key] === "object") patch[key] = cleanNode(node[key], hidden, mask, gone);
  }
  return patched(node, patch);
}

// 見た目の指定は本文の文字ではない。間に挟むと、セルをまたいだ題がつながらない
const STYLE_PROPS = new Set(["textColor", "backgroundColor", "textAlignment"]);

type MapText = (value: string, node?: any) => string;

function mapPropTexts(props: any, fn: MapText): any {
  if (!props || typeof props !== "object") return props;
  // 欄の名前は保存された文書のもの。"__proto__" も自前のキーとして持てる形にする
  const patch: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === "string" && value && !STYLE_PROPS.has(key)) patch[key] = fn(value);
  }
  return patched(props, patch);
}

/** ブロック 1 つの中の「文字の入れ物」を、読む順に fn へ通す（子ブロックは含めない） */
function mapInlineTexts(node: any, fn: MapText): any {
  if (Array.isArray(node)) return mapKeep(node, (n) => mapInlineTexts(n, fn));
  if (!node || typeof node !== "object") return node;
  const patch: Record<string, unknown> = {};
  if (node.type === "text" && typeof node.text === "string") patch.text = fn(node.text, node);
  if (node.props) patch.props = mapPropTexts(node.props, fn);
  for (const key of ["content", "rows", "cells"] as const) {
    if (node[key] && typeof node[key] === "object") patch[key] = mapInlineTexts(node[key], fn);
  }
  if (node.type === "link" && typeof node.href === "string") patch.href = fn(node.href);
  return patched(node, patch);
}

/**
 * 「@題」をブロックの中の文字をつないで照合し、入れ物ごとに切り取る（記法の文字で節が分かれた題も拾う）。
 * 節ごとの伏せ字より前にかける。先に節ごとに落とすと「@」が消え、頭が同じ長い題の残りが拾えない。
 * hold を渡すと、色の付いていない 1 つの文字の節に収まる言及は、落とさずに戻り値を置く
 */
function maskSplitMentions(blocks: any, titles: MentionTitles, hold?: (hit: string) => string): any {
  return mapKeep(blocks, (block) => {
    if (!block || typeof block !== "object") return block;
    const visit = (fn: MapText) =>
      patched(block, {
        ...(block.props ? { props: mapPropTexts(block.props, fn) } : {}),
        ...(block.content && typeof block.content === "object" ? { content: mapInlineTexts(block.content, fn) } : {}),
      });
    let joined = "";
    // 入れ物の終わりは語の切れ目（次の節の英数字を、題の続きと数えない）
    const breaks = new Set<number>();
    visit((value) => {
      joined += value;
      breaks.add(joined.length);
      return value;
    });
    let next = block;
    const ranges = hiddenRanges(joined, titles, breaks);
    if (ranges.length > 0) {
      let offset = 0;
      next = visit((value, node) => {
        const from = offset;
        const to = (offset += value.length);
        let out = "";
        let pos = from;
        for (const [at, end] of ranges) {
          if (end <= pos || at >= to) continue;
          out += joined.slice(pos, Math.max(pos, at));
          const plainText = node?.type === "text" && !node.styles?.textColor;
          if (hold && plainText && at >= from && end <= to && joined[at] === "@") out += hold(joined.slice(at, end));
          pos = Math.min(end, to);
        }
        return out + joined.slice(pos, to);
      });
    }
    return block.children ? patched(next, { children: maskSplitMentions(block.children, titles, hold) }) : next;
  });
}

/** 行の頭の記法の印（本文の組み立てで見出し・箇条書き・引用になると消える） */
const LINE_MARKER_RE = /^\s*(?:#{1,6}|[-*+>]|\d+\.)\s+/;

// 詰めて照合するときに、記法の文字と一緒に無いものとして扱う（リンク先と一節の番号）
const LINK_TARGET_RE = /\]\([^()\n]*\)/g;
const UNREAD_IN_TITLE_RE = new RegExp(`${URL_IN_TEXT_RE.source}|\u27E6P:\\d+\u27E7`, "g");
const OPEN_BEFORE_RE = /\[\[(?:[*`\[\]()$\\|\s]|🤖)*$/;
/** URL を空白にするとき、閉じの「]]」は残す */
const blankOut = (hit: string) => {
  const end = hit.indexOf("]]");
  return end < 0 ? " ".repeat(hit.length) : " ".repeat(end) + hit.slice(end);
};

/**
 * 改行を含む題に太字・コード・リンクなどの記法もあると、本文の組み立てで記法が消えて題と一致しない。
 * 題と本文の両方を記法の文字とリンク先を詰めた形にして「[[題]]」を探す
 */
function squeezedBracketRanges(joined: string, titles: readonly string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  if (!joined.includes("[[") || !joined.includes("]]")) return ranges;
  const { squeezed, map } = squeezeWithMap(joined.replace(UNREAD_IN_TITLE_RE, blankOut));
  for (const title of titles) {
    const form = squeezeMarkup(
      plainForm(title.replace(LINK_TARGET_RE, "]")).text.replace(UNREAD_IN_TITLE_RE, ""),
    );
    if (!form) continue;
    for (let at = squeezed.indexOf(form); at >= 0; at = squeezed.indexOf(form, at + 1)) {
      const first = map[at];
      const last = map[at + form.length - 1];
      // 題のすぐ外が、記法の文字と 🤖 を挟んで「[[」と「]]」のものだけ
      const open = OPEN_BEFORE_RE.exec(joined.slice(Math.max(0, first - 200), first));
      const after = joined.slice(last + 1, map[at + form.length] ?? joined.length);
      const close = after.indexOf("]]");
      if (!open || close < 0) continue;
      ranges.push([first - open[0].length, last + 1 + close + 2]);
    }
  }
  return ranges;
}

/**
 * 改行を含む題（<title> を折り返したページなど）は、本文の組み立てで複数のブロックに割れる。
 * ブロックをまたいでつないで照合し、またぐ範囲だけを切り取る
 */
function maskCrossBlockTitles(blocks: any, titles: MentionTitles): any {
  const forms = new Set<string>();
  const multiline: string[] = [];
  for (const title of titles.excluded) {
    if (!/[\r\n\u0085\u2028\u2029]/.test(title)) continue;
    forms.add(plainForm(title).text.trim());
    const unmarked = title.split("\n").map((line) => line.replace(LINE_MARKER_RE, "")).join("\n");
    forms.add(plainForm(unmarked).text.trim());
    multiline.push(title, unmarked);
    // 「# References」の行は、本文の組み立てで行ごと消える
    multiline.push(unmarked.split(/\r\n|\r|\n/).filter((line) => line.trim().toLowerCase() !== "references").join("\n"));
  }
  forms.delete("");
  if (forms.size === 0) return blocks;

  const walk = (list: any, fn: MapText, end: () => void): any =>
    mapKeep(list, (block) => {
      if (!block || typeof block !== "object") return block;
      const patch: Record<string, unknown> = {};
      if (block.content && typeof block.content === "object") patch.content = mapInlineTexts(block.content, fn);
      end();
      if (block.children) patch.children = walk(block.children, fn, end);
      return patched(block, patch);
    });
  let joined = "";
  const boundaries: number[] = [];
  walk(
    blocks,
    (value) => {
      joined += value;
      return value;
    },
    () => {
      boundaries.push(joined.length);
      joined += "\n";
    },
  );
  const local: MentionTitles = { excluded: [...forms].sort((a, b) => b.length - a.length), longerVisible: [] };
  // 1 つのブロックに収まる言及は、後の段（控えにする・伏せる）に任せる
  const ranges = mergeRanges([
    ...hiddenRanges(joined, local).filter(([at, end]) => boundaries.some((b) => at < b && b < end)),
    ...squeezedBracketRanges(joined, multiline),
  ]);
  if (ranges.length === 0) return blocks;

  let offset = 0;
  return walk(
    blocks,
    (value) => {
      const from = offset;
      const to = (offset += value.length);
      let out = "";
      let pos = from;
      for (const [at, end] of ranges) {
        if (end <= pos || at >= to) continue;
        out += joined.slice(pos, Math.max(pos, at));
        pos = Math.min(end, to);
      }
      return out + joined.slice(pos, to);
    },
    () => void (offset += 1),
  );
}

/**
 * 書き直しを外の AI に頼む本文のブロック。文字に直す前に、知らせない言及を控え（hold の戻り値）に
 * 置き換え、控えにできないもの（色の付いた @ リンク・節をまたぐ題・生の `[[題]]`）は落とす
 */
export function withholdBlockMentions(blocks: any[], hidden: HiddenRefs, hold: (hit: string) => string): any[] {
  const titles = hidden.mentions();
  return cleanNode(maskSplitMentions(maskCrossBlockTitles(blocks, titles), titles, hold), hidden, titles, new Set());
}

// References の「今の本文では引用していない」注記（wiki-service の UNCITED_REFERENCE_NOTE と同じ文）
const UNCITED_NOTES = new Set([
  "（読んだ資料。今の本文では引用していない）",
  "(read, but not cited in the current text)",
  "(읽었지만 현재 본문에서는 인용하지 않음)",
]);

function isBareNote(block: any): boolean {
  if (!Array.isArray(block?.content)) return false;
  const joined = block.content.map((c: any) => (typeof c?.text === "string" ? c.text : "?")).join("");
  return UNCITED_NOTES.has(joined.trim());
}

/** 相手を落として注記だけになった References の行は、行ごと落とす（隠した資料の数が分かるため） */
function dropBareNotes(before: any, after: any): any {
  if (before === after || !Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return after;
  const out = after.filter((block, i) => !(block !== before[i] && isBareNote(block) && !isBareNote(before[i])));
  return out.length === after.length ? after : out;
}

function omitKeys<T>(record: T, drop: (key: string, value: any) => boolean): T {
  if (!record || typeof record !== "object") return record;
  const entries = Object.entries(record);
  const out = entries.filter(([k, v]) => !drop(k, v));
  return (out.length === entries.length ? record : Object.fromEntries(out)) as T;
}

function cleanTableMeta(tableMeta: any, hidden: HiddenRefs, keepRowLinks: boolean): any {
  if (!tableMeta || typeof tableMeta !== "object") return tableMeta;
  let changed = false;
  const out = Object.fromEntries(
    Object.entries(tableMeta as Record<string, any>).map(([blockId, meta]) => {
      if (!meta || typeof meta !== "object") return [blockId, meta];
      const source = cleanTableSource(meta.source, hidden);
      const next = patched(meta, {
        // 行の名前（セルの文字）はこのノートの中身なので残し、相手の ID だけを外す
        noteLinks: keepRowLinks ? meta.noteLinks : omitKeys(meta.noteLinks, (_row, noteId) => hidden.ref(noteId)),
        source: source === null ? undefined : source,
      });
      if (next !== meta) changed = true;
      return [blockId, next];
    }),
  );
  return changed ? out : tableMeta;
}

/**
 * 人のノートの、AI の道具（create_note・propose_note_revision）が書いた参考文献の行。
 * 「@題」が知らせない相手を指していれば題を落とし、番号だけになった行は行ごと落とす。
 * 見るのは、「[1] @題」で始まる行か「@題」だけの行で、@ が 1 つのものだけ。
 * 文の中の @、利用者が自分で入れた @、行に書き足した文字は中身なので残す
 */
function dropHiddenReferenceRows(blocks: any, links: unknown[], hidden: HiddenRefs): any {
  // 行の id → 生きている相手へのつながりもあるか（@ を差し替えて、古いつながりだけが残った行がある）
  const rows = new Map<string, boolean>();
  const all = links.flatMap((list) => (Array.isArray(list) ? list : [])).filter((l) => l?.sourceBlockId && l.targetNoteId);
  for (const l of all) if (l.createdBy === "ai" && hidden.ref(l.targetNoteId)) rows.set(l.sourceBlockId, false);
  if (rows.size === 0) return blocks;
  for (const l of all) if (rows.has(l.sourceBlockId) && !hidden.ref(l.targetNoteId)) rows.set(l.sourceBlockId, true);

  const titles = hidden.mentions();
  const isMention = (c: any) => c?.type === "text" && c.styles?.textColor === "blue" && typeof c.text === "string" && c.text.startsWith("@");
  const textOf = (list: any[]) => list.map((c) => (typeof c?.text === "string" ? c.text : "?")).join("");
  const cleanRow = (content: any[], hasLiveLink: boolean): any[] => {
    const at = content.findIndex(isMention);
    if (at < 0 || content.filter(isMention).length > 1) return content;
    const numbered = /^\s*\[\d{1,3}\]\s*$/.test(textOf(content.slice(0, at)));
    if (!numbered && textOf(content.filter((_c, i) => i !== at)).trim() !== "") return content;
    // 題のあとに続けて打った文字も青くなるので、題だけを落とす
    let left = maskExcludedMentions(content[at].text, titles, () => "");
    // 題が合わない（題を変えた）ときは、ほかに生きた相手がいなければ、この @ が外れた相手
    if (left === content[at].text) {
      if (hasLiveLink) return content;
      left = "";
    }
    return content.flatMap((c, i) => (i !== at ? [c] : left ? [{ ...c, text: left }] : []));
  };
  const walk = (list: any): any => {
    if (!Array.isArray(list)) return list;
    const out = mapKeep(list, (b) => {
      if (!b || typeof b !== "object") return b;
      const next = patched(b, { children: walk(b.children) });
      const hasLiveLink = rows.get(b.id);
      if (hasLiveLink === undefined || !Array.isArray(b.content)) return next;
      const content = cleanRow(b.content, hasLiveLink);
      if (content === b.content) return next;
      return /^\s*(?:\[\d{1,3}\]\s*)?$/.test(textOf(content)) && !b.children?.length ? null : { ...next, content };
    });
    return keep(out, (b) => b !== null);
  };
  return walk(blocks);
}

function cleanPage(page: any, hidden: HiddenRefs, mask: MentionTitles | null, keepRowLinks: boolean): any {
  if (!page || typeof page !== "object") return page;
  const gone = new Set<string>();
  const liveLinks = (links: unknown) => keep(links, (l) => !hidden.ref(l?.targetNoteId));
  const shown = mask
    ? dropHiddenPassageNotes(page.blocks, maskSplitMentions(maskCrossBlockTitles(page.blocks, mask), mask), hidden, mask)
    : dropHiddenReferenceRows(page.blocks, [page.knowledgeLinks, page.links], hidden);
  const blocks = cleanNode(shown, hidden, mask, gone);
  return patched(page, {
    blocks: mask ? dropBareNotes(page.blocks, blocks) : blocks,
    provLinks: liveLinks(page.provLinks),
    knowledgeLinks: liveLinks(page.knowledgeLinks),
    links: liveLinks(page.links),
    tableMeta: cleanTableMeta(page.tableMeta, hidden, keepRowLinks),
    // 古い形の行のリンク（表のブロック ID → 行の値 → ノート ID）
    indexTables:
      !keepRowLinks && page.indexTables && typeof page.indexTables === "object"
        ? patched(
            page.indexTables,
            Object.fromEntries(
              Object.entries(page.indexTables).map(([blockId, rows]) => [
                blockId,
                omitKeys(rows, (_row, noteId) => hidden.ref(noteId)),
              ]),
            ),
          )
        : page.indexTables,
    mediaInlineLabels: omitKeys(page.mediaInlineLabels, (blockId) => gone.has(blockId)),
    mediaOcr: omitKeys(page.mediaOcr, (blockId) => gone.has(blockId)),
    memoQuotes: omitKeys(page.memoQuotes, (_blockId, q) => hidden.ref(q?.captureId ? `memo:${q.captureId}` : "")),
  });
}

/**
 * 版の控えの本文差分は、いつも落とす（消したブロックの文字も持つので、部分的な掃除では守れない）。
 * 取り込み元（紙の写真・録音）の素材 ID も外す。段落の記録は残す
 */
function cleanRevision(revision: any, hidden: HiddenRefs): any {
  const summary = revision?.summary;
  if (!summary || typeof summary !== "object") return revision;
  const strip = (list: unknown) =>
    mapKeep(list, (r) => (r && hidden.media(r.sourceFileId) ? patched(r, { sourceFileId: undefined }) : r));
  const next = patched(summary, {
    contentDiff: undefined,
    paperInputs: strip(summary.paperInputs),
    voiceInputs: strip(summary.voiceInputs),
  });
  return next === summary ? revision : patched(revision, { summary: next });
}

/** 編集の記録の取り込み元から、知らせない相手を外す */
function cleanProvenance(provenance: any, hidden: HiddenRefs): any {
  if (!provenance || typeof provenance !== "object") return provenance;
  return patched(provenance, {
    activities: mapKeep(provenance.activities, (a) =>
      a && typeof a === "object" ? patched(a, { used: keep(a.used, (id) => !hidden.ref(id)) }) : a,
    ),
    revisions: mapKeep(provenance.revisions, (r) => cleanRevision(r, hidden)),
  });
}

/** AI との会話。外れた添付の参照と、本文の末尾の「📎 題」を落とす */
function cleanChats(chats: any, hidden: HiddenRefs): any {
  return mapKeep(chats, (chat) => {
    if (!chat || typeof chat !== "object") return chat;
    return patched(chat, {
      messages: mapKeep(chat.messages, (m) => {
        if (!Array.isArray(m?.attachments)) return m;
        return patched(m, {
          attachments: keep(m.attachments, (a) => !hidden.ref(a?.id)),
          content: contentForModel(m, (id) => hidden.ref(id)),
        });
      }),
    });
  });
}

/**
 * ナレッジの本文（Markdown の正本）のうち、外れた資料の引用（ID と一節）と「@題」を番号の控えに
 * 置き換える。書き直した本文は restore で元の文字に戻す（保存してある出典と言及を減らさないため）。
 * 番号は元の本文の中の順番（引用は何番目の引用か、言及は何番目の「@」か）。外す相手が増減しても、
 * 同じ本文なら同じ番号が同じ文字を指す
 */
export function withheldCitations(
  body: string,
  hidden: HiddenRefs,
): {
  body: string;
  restore: (next: string) => string;
  /** 控えを戻さずに消す */
  drop: (next: string) => string;
  /** 控えで戻しうる文字（言及の題、引用の ID と一節） */
  secrets: string[];
} {
  // 控えと同じ形の元からの文字は落とす（番号で相手の文字に戻らないように）。本物の控えは仮の印で置き、
  // 後の伏せ字で仕込みの形ができても落とせるようにする
  body = unplant(body);
  const citations = [...body.matchAll(SOURCE_CITATION_RE)];
  const mentions = new Map<number, string>();
  const titles = hidden.mentions();
  // `[[題]]` の中の「@」は控えにせず、後でまるごと落とす
  const bracketed = bracketTitleRanges(body, titles);
  const unmentioned = maskExcludedMentions(body, titles, (hit, at) => {
    if (bracketed.some(([from, to]) => at >= from && at < to)) return hit;
    const n = body.slice(0, at + 1).split("@").length - 1;
    mentions.set(n, hit);
    return `\uE010${n}\uE011`;
  });
  const secrets = [...mentions.values()].map(mentionTitleOf);
  let count = 0;
  const masked = unmentioned.replace(SOURCE_CITATION_RE, (raw) => {
    const i = count++;
    const original = citations[i];
    if (!original || !hidden.ref(original[1].trim())) return raw;
    secrets.push(...original.slice(1).filter(Boolean));
    return `\uE012${i + 1}\uE013`;
  });
  // 控えにできなかった言及（`[[題]]`・エスケープや飾りで形が変わったもの）は落とす
  // 素の URL（資料の ID にあたる）もほかの出口と同じく落とす
  const cleaned = maskHiddenIds(
    maskHiddenUrls(maskRawCitations(cutRanges(masked, hiddenRanges(masked, titles)), titles, hidden.ref), hidden),
    hidden,
  );
  const scrubbed = stripPlaceholderShapes(cleaned)
    .replace(/\uE010(\d+)\uE011/g, "@{withheld-$1}")
    .replace(/\uE012(\d+)\uE013/g, (_m, n: string) => formatSourceCitation(`withheld-${n}`));
  return {
    body: scrubbed,
    restore: (next) => {
      const cited = next
        // 控えに一節や空白が足されていても、番号だけで元の引用に戻す。対応の無い番号は残さない
        .replace(SOURCE_CITATION_RE, (raw, id: string) => {
          const m = /^withheld-(\d+)$/.exec(id.trim());
          return m ? (citations[Number(m[1]) - 1]?.[0] ?? "") : raw;
        });
      return restoreWithheldMentions(cited, (n) => mentions.get(n), hidden.mentions());
    },
    drop: (next) =>
      next
        .replace(SOURCE_CITATION_RE, (raw, id: string) => (/^withheld-\d+$/.test(id.trim()) ? "" : raw))
        .replace(WITHHELD_MENTION_RE, ""),
    secrets,
  };
}

/** 言及の控えの文字（「@題」「@🤖 題」）の題 */
export function mentionTitleOf(hit: string): string {
  return hit.replace(/^@(?:🤖 )?/u, "");
}

/** 相手の文字を断片に区切る位置（記法の文字・上付きと下付きのタグ・空白） */
const FRAGMENT_SPLIT_RE = /<\/?su[bp](?:\s[^<>]*)?>|[*`\[\]()$\\|\s<>\u27E6\u27E7]/i;
const MAX_FRAGMENT_CHARS = 8;
const MAX_FRAGMENTS = 20_000;

/** 探す断片。長いものは 8 文字ずつの連続した部分にする（一部だけが出ても見つける） */
function fragmentsOf(secrets: readonly string[]): Set<string> {
  const fragments = new Set<string>();
  for (const secret of secrets) {
    for (const piece of secret.split(FRAGMENT_SPLIT_RE)) {
      if (piece.length < 2) continue;
      for (let i = 0; i === 0 || i + MAX_FRAGMENT_CHARS <= piece.length; i++) {
        if (fragments.size >= MAX_FRAGMENTS) return fragments;
        fragments.add(piece.slice(i, i + MAX_FRAGMENT_CHARS));
      }
    }
  }
  return fragments;
}

/** 比べる前の形（NFKC と小文字にそろえ、空白は数えない） */
function foldChars(text: string): string {
  return normalizeNfkc(text).toLowerCase().replace(/\s+/g, "");
}

/** 文書の中の文字列（ID・型・日時の欄を除く）に、断片と 1 文字がそれぞれ何回出るか */
function countFragments(
  value: unknown,
  fragments: ReadonlySet<string>,
  lengths: readonly number[],
  chars: ReadonlySet<string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  // 見た目の指定（styles・色・そろえ）は画面の文字ではないので、1 文字の数には入れない
  const walk = (node: unknown, styling: boolean): void => {
    if (typeof node === "string") {
      for (const n of lengths) {
        for (let i = 0; i + n <= node.length; i++) {
          const part = node.slice(i, i + n);
          if (fragments.has(part)) bump(part);
        }
      }
      // 断片と混ざらないよう、1 文字の数は印を付けて持つ
      if (!styling) for (const c of foldChars(node)) if (chars.has(c)) bump(`\u0000${c}`);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((child) => walk(child, styling));
    for (const [key, child] of Object.entries(node)) {
      if (!/^(?:id|type|kind|version)$|(?:Id|At)$/.test(key)) walk(child, styling || key === "styles" || STYLE_PROPS.has(key));
    }
  };
  walk(value, false);
  return counts;
}

/**
 * 控えを戻した文書を出口に通したとき、戻した相手の文字が、戻さなかった文書より多く出るか。
 * 控えを置く場所は外の AI が選べるので、組み立てたあとの姿で確かめる。
 * 断片（2〜8 文字）に加えて 1 文字ごとにも数える（1 文字の題や、途中が欠けた題も止める）
 */
export function restoredTextShows(
  restored: GraphiumDocument,
  plain: GraphiumDocument,
  root: string,
  hidden: HiddenRefs,
  secrets: readonly string[],
): boolean {
  const fragments = fragmentsOf(secrets);
  const chars = new Set(secrets.flatMap((s) => [...foldChars(s)]));
  if (chars.size === 0) return false;
  const lengths = [...new Set([...fragments].map((f) => f.length))];
  const count = (doc: GraphiumDocument) => {
    const { title, pages, wikiMeta } = withoutHiddenRefs(doc, root, hidden);
    return countFragments([title, pages, wikiMeta], fragments, lengths, chars);
  };
  const before = count(plain);
  return [...count(restored)].some(([fragment, n]) => n > (before.get(fragment) ?? 0));
}

// ── 控えを置ける場所 ──────────────────────────────────────

const HELD = "\uE000";
const CITED = "\uE001";
const BOLD = "\uE002";
/** 控えに空白なしで接してはいけない記法の文字 */
const NEAR_MARKUP = new Set([..."[]<>`$\\{}&#^~=_|*@"]);
const FENCE_RE = /^\s*(?:```|~~~)/;
const PAIRED_TAGS = ["sup", "sub", "b", "i", "u", "s", "span", "em", "strong", "a", "code", "mark", "del"];

const holdsPlaceholder = (line: string) => /@\{withheld-\d+\}|\[\[source:withheld-\d+/.test(line);

/** 行と、それがコードの囲みの中かどうか */
function linesWithFence(text: string): { line: string; fenced: boolean }[] {
  let fenced = false;
  return text.split("\n").map((raw) => {
    const line = raw.trimEnd();
    const fence = FENCE_RE.test(line);
    const out = { line, fenced: fenced || fence };
    if (fence) fenced = !fenced;
    return out;
  });
}

function openedBefore(before: string, after: string, loneDollar: boolean): boolean {
  // 全体で 1 つしかない「$5」のような $ は数式の始まりではない
  if (loneDollar) before = before.replace(/\$(?=\d)/, "");
  const count = (re: RegExp) => before.match(re)?.length ?? 0;
  if (count(/`/g) % 2 === 1 || count(/(?<!\\)\$/g) % 2 === 1) return true;
  if (count(/\[/g) > count(/\]/g) || count(/\{/g) > count(/\}/g)) return true;
  // 「<」は、後ろに閉じの「>」があるときだけタグとみなす（「a<b の条件」は通す）
  if (/\]\([^)]*$/.test(before) || (/<[A-Za-z/!][^<>]*$/.test(before) && after.includes(">"))) return true;
  if (before.lastIndexOf("<!--") > before.lastIndexOf("-->")) return true;
  if (before.lastIndexOf("\\(") > before.lastIndexOf("\\)")) return true;
  return PAIRED_TAGS.some((tag) => count(new RegExp(`<${tag}(?:\\s[^<>]*)?>`, "gi")) > count(new RegExp(`</${tag}\\s*>`, "gi")));
}

/** 置き場所の確かめで読み直してよい字数の合計。超える形（控えを何万行にも置く）は読めない扱いにする */
const PLACEMENT_SCAN_BUDGET = 50_000_000;

/**
 * 外の AI が控えを置いた場所が、文の中のふつうの場所か（戻す前に確かめる）。
 * 記法の文字に接する・コードやタグやリンクや別の引用の中、は false。
 * 配った本文と同じ行は、置き場所を選んだのが外の AI ではないので通す
 */
export function placeholdersWellPlaced(next: string, handedOut: readonly string[]): boolean {
  const handed = new Set(
    handedOut.flatMap((text) => linesWithFence(text).map((l) => `${l.fenced}\n${l.line}`)),
  );
  let block = "";
  let budget = PLACEMENT_SCAN_BUDGET;
  const loneDollar = (next.match(/\$/g)?.length ?? 0) === 1;
  for (const { line, fenced } of linesWithFence(next)) {
    if (!line.trim()) {
      block = "";
      continue;
    }
    const marked = line
      .replace(/@\{withheld-\d+\}/g, HELD)
      // 控えの引用を先に印にする（前後や外側に足した括弧が、隣の文字として見えるように）
      .replace(/\[\[source:withheld-\d+(?:\|[^\]\n]*)?\]\]/g, HELD)
      .replace(SOURCE_CITATION_RE, (raw, id: string) => {
        if (/^withheld-\d+$/.test(id.trim())) return HELD;
        // 別の引用の中に控えがある形は、そのまま残して下で断る
        return raw.includes(HELD) ? raw : CITED;
      })
      .replace(/\*\*/g, BOLD);
    const before = block;
    block += `${marked}\n`;
    if (!holdsPlaceholder(line) || handed.has(`${fenced}\n${line}`)) continue;
    if (fenced) return false;
    // 表の行（| で始まる）では、詰めたセルの区切りに接していてよい
    const tableRow = marked.trimStart().startsWith("|");
    const near = (c: string) => NEAR_MARKUP.has(c) && !(tableRow && c === "|");
    for (let at = marked.indexOf(HELD); at >= 0; at = marked.indexOf(HELD, at + 1)) {
      if (near(marked[at - 1]) || near(marked[at + 1])) return false;
      budget -= before.length + marked.length;
      if (budget < 0) return false;
      if (openedBefore(before + marked.slice(0, at), marked.slice(at + 1), loneDollar)) return false;
    }
  }
  return true;
}

export const WITHHELD_MENTION_RE = /@\{withheld-(\d+)\}/g;

/**
 * その言及が、いまも伏せる対象か。控えを作る側と同じ hiddenRanges で判定する
 *（本文の姿が題と少し違う言及を「もう対象ではない」と数えないように）
 */
export function isStillHidden(hit: string, titles: MentionTitles): boolean {
  return hiddenRanges(hit, titles).length > 0;
}

const RESTORE_ROUNDS = 4;

/**
 * 言及の控え `@{withheld-n}` を元の文字に戻す。戻すのは、戻した位置が次の読み出しでちょうど同じ
 * 文字として伏せられるものだけ（直後に英数字を足すなどで伏せをすり抜ける戻し方は、控えごと消す）
 */
export function restoreWithheldMentions(
  text: string,
  hitOf: (n: number) => string | undefined,
  titles: MentionTitles,
): string {
  // 偶数番目が地の文、奇数番目が控えの番号
  const parts = text.split(WITHHELD_MENTION_RE);
  if (parts.length === 1) return text;
  const hits: string[] = [];
  for (let i = 1; i < parts.length; i += 2) hits.push(hitOf(Number(parts[i])) ?? "");
  // いまはもう伏せる対象でないもの（配ったあとで印を外した・ゴミ箱から戻した）は、確かめずに戻す
  const free = hits.map((hit) => !isStillHidden(hit, titles));

  // 1 つ消すと隣の判定が変わることがあるので、消したら確かめ直す
  for (let round = 0; round < RESTORE_ROUNDS; round++) {
    let out = parts[0];
    const placed: { i: number; at: number }[] = [];
    hits.forEach((hit, i) => {
      if (hit && !free[i]) placed.push({ i, at: out.length });
      out += hit + parts[i * 2 + 2];
    });
    const found = new Map(hiddenRanges(out, titles).map(([at, end]) => [at, out.slice(at, end)]));
    let dropped = false;
    for (const { i, at } of placed) {
      if (found.get(at) === hits[i]) continue;
      hits[i] = "";
      dropped = true;
    }
    if (!dropped) return out;
  }
  // 収まらなければ、伏せる対象は 1 つも戻さない
  return parts.map((part, i) => (i % 2 === 0 ? part : free[(i - 1) / 2] ? hits[(i - 1) / 2] : "")).join("");
}

function cleanWikiMeta(meta: any, hidden: HiddenRefs): any {
  if (!meta || typeof meta !== "object") return meta;
  const visible = (list: unknown) => keep(list, (id) => !hidden.ref(id));
  return patched(meta, {
    derivedFromNotes: visible(meta.derivedFromNotes),
    derivedFromClaims: visible(meta.derivedFromClaims),
    topicIds: visible(meta.topicIds),
    conflictsWith: visible(meta.conflictsWith),
    reconciledWith: visible(meta.reconciledWith),
    procedureContext: meta.procedureContext
      ? patched(meta.procedureContext, { derivedFromNotes: visible(meta.procedureContext.derivedFromNotes) })
      : meta.procedureContext,
    decisionFrame: meta.decisionFrame
      ? patched(meta.decisionFrame, {
          triggerClaimIds: visible(meta.decisionFrame.triggerClaimIds),
          rationaleRuleIds: visible(meta.decisionFrame.rationaleRuleIds),
          outcomeClaimIds: visible(meta.decisionFrame.outcomeClaimIds),
        })
      : meta.decisionFrame,
    citedKnowledgeIds: visible(meta.citedKnowledgeIds),
    relatedAtoms: keep(meta.relatedAtoms, (r) => !hidden.ref(r?.atomId)),
    passageContexts: keep(meta.passageContexts, (c) => !hidden.ref(c?.sourceId)),
    externalReferences: keep(meta.externalReferences, (r) => !hidden.url(r?.url)),
    // 裏付けの文は残し、指す先（URL・知見の ID）だけを落とす
    backing: mapKeep(meta.backing, (b) =>
      b && typeof b === "object"
        ? patched(b, {
            url: hidden.url(b.url) ? undefined : b.url,
            internalClaimId: hidden.ref(b.internalClaimId) ? undefined : b.internalClaimId,
          })
        : b,
    ),
    sourceCheck: meta.sourceCheck
      ? patched(meta.sourceCheck, { entries: keep(meta.sourceCheck.entries, (e) => !hidden.ref(e?.sourceId)) })
      : meta.sourceCheck,
    // 外れた資料の引用（ID と一節）は取り除く
    topicMarkdown:
      typeof meta.topicMarkdown === "string"
        ? maskHiddenText(
            meta.topicMarkdown.replace(SOURCE_CITATION_RE, (raw: string, id: string) => (hidden.ref(id.trim()) ? "" : raw)),
            hidden,
          )
        : meta.topicMarkdown,
  });
}

/** 出典の欄。指す先が外れていれば、ID と対の名前をまとめて落とす */
function cleanSourceFields(doc: GraphiumDocument, hidden: HiddenRefs): GraphiumDocument {
  const patch: Record<string, unknown> = {};
  const pdfGone = hidden.media(doc.sourcePdfFileId);
  const wordGone = hidden.media(doc.sourceDocumentFileId);
  const urlGone = hidden.url(doc.sourceUrl);
  if (pdfGone) Object.assign(patch, { sourcePdfFileId: undefined, sourcePdfName: undefined });
  if (wordGone) Object.assign(patch, { sourceDocumentFileId: undefined, sourceDocumentName: undefined });
  if (urlGone) Object.assign(patch, { sourceUrl: undefined, sourceTitle: undefined, sourceFetchedAt: undefined });
  // 抜き出した本文の控えは、元の資料が外れていれば一緒に落とす
  if (pdfGone || wordGone || urlGone || hidden.media(doc.sourceTextFileId)) patch.sourceTextFileId = undefined;
  patch.citedAssetFileIds = keep(doc.citedAssetFileIds, (id) =>
    typeof id === "string" && id.startsWith("url:") ? !hidden.ref(id) : !hidden.media(id),
  );
  if (hidden.ref(doc.derivedFromNoteId)) Object.assign(patch, { derivedFromNoteId: undefined, derivedFromBlockId: undefined });
  if (hidden.ref(doc.partOfPlanNoteId)) patch.partOfPlanNoteId = undefined;
  return patched(doc, patch);
}

/** 外の AI に返してよい形の写し。落とすものが無ければ同じ文書を返す */
export function withoutHiddenRefs(
  doc: GraphiumDocument,
  root: string,
  hidden: HiddenRefs = hiddenRefs(root),
  /** 表の行のリンク（相手の ID）を残す。計画の書き出しだけが使い、出力の側で ID を落とす */
  options: { keepRowLinks?: boolean } = {},
): GraphiumDocument {
  const mask = doc.wikiMeta ? hidden.mentions() : null;
  return patched(cleanSourceFields(doc, hidden), {
    pages: mapKeep(doc.pages, (page) => cleanPage(page, hidden, mask, options.keepRowLinks ?? false)),
    noteLinks: keep(doc.noteLinks, (l) => !hidden.ref(l?.targetNoteId)),
    documentProvenance: cleanProvenance(doc.documentProvenance, hidden),
    chats: cleanChats(doc.chats, hidden),
    wikiMeta: cleanWikiMeta(doc.wikiMeta, hidden),
  });
}

/** 道具が中身を返すためにノートを読むときの入口。保存に使う読み込みには使わない */
export function readNoteForOutput(
  noteId: string,
  root = resolveGraphiumRoot(),
  hidden?: HiddenRefs,
): GraphiumDocument | null {
  const doc = readNote(noteId, root);
  return doc ? withoutHiddenRefs(doc, root, hidden) : null;
}

/**
 * 索引の行を、外の AI に返してよい形にする。ゴミ箱の行は落とし、知らせない相手を指す
 * リンク・派生元・出どころを外す。行の控え（ラベルなど）に素材の名前が残る分は、呼び出し側が
 * 写しの本体から組み直す（rebuiltEntry）
 */
export function withoutHiddenEntryRefs(
  entries: NoteIndexEntry[],
  root: string,
  hidden: HiddenRefs = hiddenRefs(root),
): NoteIndexEntry[] {
  const listed = new Set(entries.filter((e) => !e.deletedAt).map((e) => e.noteId));
  // 一覧にある生きた相手は、本体を読まずに済ませる
  const gone = (id: unknown) => !(typeof id === "string" && listed.has(id)) && hidden.ref(id);
  const visible = (ids: unknown) => keep(ids, (id) => !gone(id));
  return entries
    .filter((e) => !e.deletedAt)
    .map((e) =>
      patched(e, {
        outgoingLinks: keep(e.outgoingLinks, (l) => !gone(l?.targetNoteId)),
        derivedFromNoteId: gone(e.derivedFromNoteId) ? undefined : e.derivedFromNoteId,
        derivedFromNotes: visible(e.derivedFromNotes),
        derivedFromClaims: visible(e.derivedFromClaims),
      }),
    );
}

/** 写しの本文が元と違うときだけ、本文由来の控え（手順・見出し・ラベル・チェックリスト）を組み直す */
export function rebuiltEntry(entry: NoteIndexEntry, raw: unknown, shown: GraphiumDocument): NoteIndexEntry {
  // 控えは pages だけから作る。版の控えを落とした写しまで組み直すと、検索が遅くなる
  if ((raw as { pages?: unknown } | null)?.pages === shown.pages) return entry;
  const next = buildIndexEntry(entry.noteId, shown);
  return patched(entry, {
    headings: next.headings,
    steps: next.steps,
    checklist: next.checklist,
    labels: next.labels,
    inlineLabels: next.inlineLabels,
  });
}

/** ゴミ箱の相手に付けたメモは、付け先（ノート・手順の文・素材）を外す。メモの本文は残す */
export function withoutHiddenMemoRefs(index: CaptureIndex | null, root: string): CaptureIndex | null {
  if (!index || !Array.isArray(index.captures)) return index;
  const hidden = hiddenRefs(root);
  return {
    ...index,
    captures: mapKeep(index.captures, (c) => {
      if (!c || typeof c !== "object") return c;
      const patch: Record<string, unknown> = {};
      if (hidden.ref(c.sourceNote?.fileId)) Object.assign(patch, { sourceNote: undefined, sourceEdge: undefined });
      if (hidden.media(c.sourceAsset?.fileId)) patch.sourceAsset = undefined;
      if (c.generatedBy && hidden.media(c.generatedBy.sourceFileId)) {
        patch.generatedBy = patched(c.generatedBy, { sourceFileId: undefined });
      }
      return patched(c, patch);
    }),
  };
}
