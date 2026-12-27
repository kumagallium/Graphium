// get_source_text の本体: 資料（PDF / Word / URL / AI との会話 / ノート）の本文を窓に切って返す。
//
// 原文の解決は出典照合と同じ resolveSourceText を Node 用の deps で呼ぶ（取り込みが LLM に
// 渡したのと同じ抽出になる）。PDF は pdf-text-node.ts、Word は mammoth（buffer 渡し）、
// URL は素材インデックスに登録されたものだけを url-reader で取り直す（任意の URL は受けない）。
// AI との会話は、取り込みのときに保存した本文（media/<fileId>.txt）をそのまま読む。

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { resolveSourceText, type ResolveSourceTextDeps } from "../features/source-check/resolve-source-text";
import { isPlaceUrl } from "../features/linked-files/link-url";
import { parseExternalSource } from "../features/network-graph/external-source";
import { WINDOW_OVERLAP, splitIntoWindows } from "../features/wiki/source-windows";
import { extractPdfTextNode } from "./pdf-text-node";
import { describeLinkedFile, isMediaTrashed, readMediaIndex } from "./sources";
import { readNoteForOutput } from "./trashed-links";
import { isMediaExcluded, isSourceIdExcluded, trustStateKey } from "./trust";
import { isNoteTrashed, notesDir, readNote, readNoteIndex, readNoteRaw, resolveGraphiumRoot, wikiDir } from "./vault";
import { extractDocxText } from "../lib/docx-text";
import { isLegacyOfficeMime, LEGACY_OFFICE_MAX_BYTES } from "../lib/legacy-office";
import { extractLegacyOfficeText, LegacyOfficeError, type LegacyOfficeFailure } from "../lib/legacy-office/extract";
import { parseConversationFileId } from "../lib/conversation/types";
import { materialOcrText } from "./page-text";
import { sanitizeOcrText } from "../lib/ocr-text";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** 窓の大きさの既定と下限（文字数） */
export const DEFAULT_WINDOW_CHARS = 4000;
export const MIN_WINDOW_CHARS = 1000;

export type SourceTextInput = {
  sourceId: string;
  /** 窓の番号（0 始まり。既定 0） */
  window?: number;
  /** PDF のページ（1 始まり）。window より優先 */
  page?: number;
  windowChars?: number;
};

type Extracted = { title: string; text: string; pageStarts?: number[] };

// ── 抽出結果のキャッシュ（sourceId + ファイルの mtime。上限 20 件） ──
const CACHE_LIMIT = 20;
const cache = new Map<string, Extracted>();

function cacheGet(key: string): Extracted | undefined {
  const hit = cache.get(key);
  if (hit) {
    // 使った順に並べ直す（古いものから捨てるため）
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: Extracted): void {
  cache.set(key, value);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** テスト用: キャッシュを捨てる */
export function resetSourceTextCache(): void {
  cache.clear();
}

/** URL の取り直し結果を持つ時間（窓を送るたびにネットワークへ行かない） */
const URL_CACHE_MS = 10 * 60 * 1000;

/** `<root>/media/` から fileId の実体を探す（`.meta.json` / `.txt` / `.transcript.json` / `.cleanup.json` / `.summary.json` は除く。拡張子なしも許す） */
export function findMediaFile(fileId: string, root: string): string | null {
  if (!fileId || /[\\/]/.test(fileId) || fileId.includes("..")) return null;
  // 「参照しない」の素材は、どの呼び出し元からも実体を開かせない（ID の表記違いも当てる）
  if (isMediaExcluded(fileId, root)) return null;
  const dir = join(root, "media");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const hit = names.find(
    (n) =>
      (n === fileId || n.startsWith(`${fileId}.`)) && !n.endsWith(".meta.json") && !n.endsWith(".txt") && !n.endsWith(".transcript.json") && !n.endsWith(".cleanup.json") && !n.endsWith(".summary.json") && !n.endsWith(".tmp"),
  );
  return hit ? join(dir, hit) : null;
}

/**
 * AI との会話の本文（`<root>/media/<fileId>.txt`）。会話の素材 id の形（英数字・ハイフン・下線だけ）で
 * なければ探さない — 同じ場所に、ほかの素材の原文や文字起こしも `.txt` で置かれている
 */
export function conversationTextFile(fileId: string, root: string): string | null {
  if (!parseConversationFileId(fileId)) return null;
  // デスクトップ版は media/、セルフホストのサーバーは media-text/ に本文テキストを置く
  for (const dir of ["media", "media-text"]) {
    const path = join(root, dir, `${fileId}.txt`);
    if (existsSync(path)) return path;
  }
  return null;
}

function mtimeOf(path: string | null): number {
  if (!path) return 0;
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function noteFilePath(id: string, root: string): string | null {
  // ノート ID はファイル名そのもの。区切り文字や「..」を含む ID で vault の外のファイルの有無を探らせない
  // （readNote と同じ検査）
  if (!id || /[\\/]/.test(id) || id.includes("..")) return null;
  for (const dir of [notesDir(root), wikiDir(root)]) {
    const p = join(dir, `${id}.json`);
    if (existsSync(p)) return p;
  }
  return null;
}

/** 断る文（先頭の語で判定できるようにする） */
function refuse(code: string, message: string): string {
  return `${code}: ${message}`;
}

/** Node 用の deps を組む */
function buildDeps(root: string): ResolveSourceTextDeps {
  const index = readNoteIndex(root);
  const entries = new Map((index?.notes ?? []).map((n) => [n.noteId, n]));
  return {
    findNote: (id) => {
      // ゴミ箱は表記違いの ID でも当てる
      if (isNoteTrashed(id, root)) return { deletedAt: entries.get(id)?.deletedAt ?? "trashed" };
      const entry = entries.get(id);
      if (entry) return { deletedAt: entry.deletedAt };
      // 索引に載っていないノート（作ったばかりなど）はファイルの有無で見る
      return existsSync(join(notesDir(root), `${id}.json`)) ? {} : undefined;
    },
    isWikiId: (id) =>
      !existsSync(join(notesDir(root), `${id}.json`)) && existsSync(join(wikiDir(root), `${id}.json`)),
    loadNoteDoc: async (id) => readNoteForOutput(id, root),
    loadMediaBytes: async (fileId) => {
      const path = findMediaFile(fileId, root);
      return path ? new Uint8Array(readFileSync(path)) : undefined;
    },
    findMediaName: (fileId) => readMediaIndex(root).get(fileId)?.name,
    // スキャン PDF をアプリの取り込みで OCR して残した文字（素材の索引の ocrText）
    findMediaOcrText: (fileId) => materialOcrText(readMediaIndex(root).get(fileId), root),
    extractPdfText: async (blob) => extractPdfTextNode(new Uint8Array(await blob.arrayBuffer())),
    extractDocxText: async (blob) => {
      // mammoth は Node では { buffer } を受ける（{ arrayBuffer } は失敗する）。bundle の
      // external に入れて動的 import で読む
      return extractDocxText(await import("mammoth"), { buffer: Buffer.from(await blob.arrayBuffer()) });
    },
    loadStoredUrlText: undefined,
    fetchUrlText: async (url) => {
      // リンクした素材（置き場のファイル）は Web ではない。取りに行かない
      if (isPlaceUrl(url)) return null;
      // 宛先は外の AI が選ぶので、この PC 内・LAN 宛（リダイレクト先を含む）は取りに行かない
      const { fetchPublicUrlText } = await import("./public-url-fetch");
      return fetchPublicUrlText(url);
    },
    findCaptureText: () => undefined,
    loadConversationText: async (fileId) => {
      const path = conversationTextFile(fileId, root);
      return path ? readFileSync(path, "utf8") : undefined;
    },
  };
}

const REASON_TEXT: Record<string, string> = {
  deleted: "実体が見つかりません（削除されたか、ゴミ箱にあります）",
  empty: "本文が空です（画像だけのページなど）",
  unreadable: "読み取れませんでした（壊れているか、取得に失敗しました）",
  "unsupported-kind": "この種類の資料は文字起こしできません",
  "no-reference": "元の資料への参照が無いため辿れません",
};

/** ページ番号（1 始まり）を文字オフセットから引く */
function pageOfOffset(pageStarts: number[], offset: number): number {
  let page = 1;
  for (let i = 0; i < pageStarts.length; i++) {
    if (pageStarts[i] <= offset) page = i + 1;
    else break;
  }
  return page;
}

function pageRange(pageStarts: number[] | undefined, start: number, end: number): string {
  if (!pageStarts || pageStarts.length === 0) return "";
  const a = pageOfOffset(pageStarts, start);
  const b = pageOfOffset(pageStarts, Math.max(start, end - 1));
  return a === b ? `ページ ${a}` : `ページ ${a}〜${b}`;
}

/** 資料の全文（窓に切る前）。断る場合は message の先頭に安定した語（UNKNOWN_SOURCE など）を置く */
export type FullSourceText =
  | { ok: true; title: string; text: string; pageStarts?: number[]; legacyOffice?: boolean; kind: "note" | "pdf" | "document" | "url" | "conversation" }
  | { ok: false; message: string };

/**
 * 資料の全文を解決する（get_source_text と手順の課題が共有する。キャッシュも共有）。
 * 対象: 通常のノート・ナレッジのページ・PDF / Word（.docx）素材・素材に登録した URL・取り込んだ AI との会話。
 * legacyOffice を渡したときだけ、旧形式の Office（.doc / .xls / .ppt）も読む。手順・トピックの課題には渡さない
 * （上付き・下付きが残らず、「1×10⁵」と「1×105」を見分けられないまま記録になるため）
 */
export async function resolveFullSourceText(
  sourceId: string,
  root = resolveGraphiumRoot(),
  options: { legacyOffice?: boolean } = {},
): Promise<FullSourceText> {
  const parsed = parseExternalSource(sourceId);

  // 種類ごとの事前確認と、キャッシュの鍵（ファイルの mtime）
  let stamp = 0;
  let kind: "note" | "pdf" | "document" | "url" | "conversation" = "note";
  // ゴミ箱の素材は読ませない（利用者が消したもの）。URL は下で同じ URL の生きた素材を探す
  const trashed = (m: { deletedAt?: string; archivedAt?: string } | undefined) => Boolean(m?.deletedAt && m.archivedAt);
  if (parsed && parsed.kind !== "url" && isMediaTrashed(parsed.key, root)) {
    return { ok: false, message: refuse("UNKNOWN_SOURCE", `資料が見つかりません: ${sourceId}`) };
  }
  if (parsed?.kind === "pdf" || parsed?.kind === "document") {
    kind = parsed.kind;
    const media = readMediaIndex(root).get(parsed.key);
    const file = findMediaFile(parsed.key, root);
    // 「参照しない」の素材は、実体のファイルがあっても存在しないものと同じ応答にする
    if ((!media && !file) || isSourceIdExcluded(sourceId, root)) {
      return { ok: false, message: refuse("UNKNOWN_SOURCE", `資料が見つかりません: ${sourceId}`) };
    }
    if (parsed.kind === "document" && options.legacyOffice && isLegacyOfficeMime(media?.mimeType)) {
      return readLegacyOffice(sourceId, media?.name ?? sourceId, file);
    }
    if (parsed.kind === "document" && media?.mimeType !== DOCX_MIME) {
      return {
        ok: false,
        message: refuse(
          "UNSUPPORTED_FORMAT",
          `この形式（${media?.mimeType ?? "不明"}）は文字起こしできません。Word（.docx）${options.legacyOffice ? "と旧形式の Office（.doc / .xls / .ppt）" : ""}だけに対応しています。`,
        ),
      };
    }
    stamp = mtimeOf(file);
  } else if (parsed?.kind === "url") {
    kind = "url";
    const registeredEntry = [...readMediaIndex(root).values()].find((m) => m.type === "url" && m.url === parsed.key && !trashed(m));
    const registered = !!registeredEntry;
    // リンクした素材（置き場のファイル）は Web へ取りに行かず、場所の説明を返す
    const linkedNote = registeredEntry ? describeLinkedFile(registeredEntry) : undefined;
    if (linkedNote) return { ok: false, message: refuse("LINKED_FILE", linkedNote) };
    if (!registered) {
      return {
        ok: false,
        message: refuse(
          "UNKNOWN_SOURCE",
          `Graphium に登録された Web ページ（素材）ではありません: ${parsed.key}（search_media で登録済みの URL を探せます）`,
        ),
      };
    }
    stamp = Math.floor(Date.now() / URL_CACHE_MS);
  } else if (parsed?.kind === "conversation") {
    kind = "conversation";
    // 素材の一覧に「AI との会話」として載っていて、本文が置かれているものだけを読む
    const media = readMediaIndex(root).get(parsed.key);
    const file = conversationTextFile(parsed.key, root);
    if (media?.type !== "conversation" || !file) {
      return { ok: false, message: refuse("UNKNOWN_SOURCE", `資料が見つかりません: ${sourceId}`) };
    }
    stamp = mtimeOf(file);
  } else if (parsed) {
    return { ok: false, message: refuse("UNSUPPORTED_FORMAT", `この種類の資料（${parsed.kind}:）は文字起こしできません。`) };
  } else {
    const path = noteFilePath(sourceId, root);
    // 「参照しない」のノートは、ファイルがあっても存在しないものと同じ応答にする
    const hiddenByTrust = !!path && readNote(sourceId, root) === null && readNoteRaw(sourceId, root) !== null;
    if (!path || hiddenByTrust) return { ok: false, message: refuse("UNKNOWN_SOURCE", `ノートまたは資料が見つかりません: ${sourceId}`) };
    stamp = mtimeOf(path);
  }

  // ノートの本文は外した相手の名前を落として組むので、索引や印が変わったら作り直す
  const key = `${sourceId}@${stamp}${kind === "note" ? `@${trustStateKey(root)}` : ""}`;
  let extracted = cacheGet(key);
  if (!extracted) {
    let result;
    try {
      result = await resolveSourceText(sourceId, buildDeps(root));
    } catch (err) {
      return { ok: false, message: refuse("EXTRACT_FAILED", err instanceof Error ? err.message : String(err)) };
    }
    if (!result.ok) {
      const reason = REASON_TEXT[result.reason] ?? result.reason;
      // 資料が実在するのに無いと言われたら、素材インデックスや索引の食い違い
      return {
        ok: false,
        message: refuse(result.reason === "deleted" ? "UNKNOWN_SOURCE" : "EXTRACT_FAILED", `${sourceId}: ${reason}`),
      };
    }
    extracted = { title: result.title ?? sourceId, text: result.text, pageStarts: result.pageStarts };
    cacheSet(key, extracted);
  }
  return { ok: true, kind, ...extracted };
}

const LEGACY_FAILURE_TEXT: Record<LegacyOfficeFailure, string> = {
  encrypted: "パスワードで保護されています",
  "unsupported-version": "対応していない古い版です（Word 95 以前・Excel 4.0 以前など）",
  "not-legacy-office": "旧形式の Office ファイルではありません",
  corrupt: "読み取れませんでした（壊れています）",
};

function readLegacyOffice(sourceId: string, title: string, file: string | null): FullSourceText {
  if (!file) return { ok: false, message: refuse("UNKNOWN_SOURCE", `${sourceId}: ${REASON_TEXT.deleted}`) };
  const key = `${sourceId}@${mtimeOf(file)}`;
  let extracted = cacheGet(key);
  if (!extracted) {
    try {
      if (statSync(file).size >= LEGACY_OFFICE_MAX_BYTES) {
        return { ok: false, message: refuse("EXTRACT_FAILED", `${sourceId}: 大きすぎるため読めません（上限 40 MB）`) };
      }
      extracted = { title, text: extractLegacyOfficeText(new Uint8Array(readFileSync(file))) };
    } catch (err) {
      const why = err instanceof LegacyOfficeError ? LEGACY_FAILURE_TEXT[err.reason] : err instanceof Error ? err.message : String(err);
      return { ok: false, message: refuse("EXTRACT_FAILED", `${sourceId}: ${why}`) };
    }
    if (!extracted.text) return { ok: false, message: refuse("EXTRACT_FAILED", `${sourceId}: ${REASON_TEXT.empty}`) };
    cacheSet(key, extracted);
  }
  return { ok: true, kind: "document", legacyOffice: true, ...extracted };
}

/** 資料の本文を解決して窓で返す。断る場合は先頭に安定した語（UNKNOWN_SOURCE など）を置く */
export async function getSourceText(
  input: SourceTextInput,
  root = resolveGraphiumRoot(),
): Promise<string> {
  const { sourceId } = input;
  const size = Math.max(MIN_WINDOW_CHARS, Math.floor(input.windowChars ?? DEFAULT_WINDOW_CHARS));
  const extracted = await resolveFullSourceText(sourceId, root, { legacyOffice: true });
  if (!extracted.ok) return extracted.message;

  const { title, text, pageStarts } = extracted;
  const windows = splitIntoWindows(text, { size, overlap: WINDOW_OVERLAP });
  const notes: string[] = [];
  if (extracted.legacyOffice) {
    notes.push("（旧形式の Office なので文字だけを読んでいます。上付き・下付きは残らず「10⁵」が「105」に、Excel の日付は通し番号になります）");
  }

  let windowIndex = Math.floor(input.window ?? 0);
  if (input.page !== undefined) {
    if (!pageStarts || pageStarts.length === 0) {
      notes.push("（この資料にはページ番号が無いため、page は無視しました）");
    } else if (input.page < 1 || input.page > pageStarts.length) {
      return refuse("OUT_OF_RANGE", `ページは 1〜${pageStarts.length} で指定してください（指定: ${input.page}）`);
    } else {
      const offset = pageStarts[input.page - 1];
      // 窓は重なるので、そのページの先頭を含む最後の窓を選ぶ（先頭に近い窓のほうが読みやすい）
      let found = 0;
      for (const w of windows) if (w.start <= offset && offset < w.end) found = w.index;
      windowIndex = found;
    }
  }
  if (windowIndex < 0 || windowIndex >= windows.length) {
    return refuse("OUT_OF_RANGE", `窓は 0〜${windows.length - 1} で指定してください（指定: ${windowIndex}）`);
  }

  const current = windows[windowIndex];
  const label = (w: { start: number; end: number }) => pageRange(pageStarts, w.start, w.end);
  const here = label(current);
  const next = windows[windowIndex + 1];

  return [
    `# ${title}`,
    `sourceId: ${sourceId}`,
    `全体 ${text.length.toLocaleString("en-US")} 字・窓 ${windows.length} 枚（1 枚 ${size.toLocaleString("en-US")} 字・重なり ${WINDOW_OVERLAP} 字・window は 0 始まり）` +
      (pageStarts && pageStarts.length > 0 ? `・全 ${pageStarts.length} ページ` : ""),
    `今の窓: ${windowIndex}${here ? `（${here}）` : ""}`,
    ...notes,
    "",
    "---",
    current.text,
    "---",
    "",
    next
      ? `次の窓: window: ${windowIndex + 1}${label(next) ? `（${label(next)}）` : ""} で続きを読めます。`
      : "ここが最後の窓です。",
  ].join("\n");
}

/** 資料の中の検索で返す箇所の上限と、箇所の前後に添える文字数 */
export const MAX_SEARCH_HITS = 20;
const SNIPPET_CONTEXT = 120;

/**
 * 検索語を正規表現にする。大文字・小文字は区別しない。正規表現の記号はそのままの文字として探す。
 * PDF の抽出は文字のかたまりを空白でつなぐので、行の折り返しや日本語の文字の間に空白が入る
 * （"sam ple"・"熱 伝導率"）。そのため文字の間の空白は有っても無くても当たりにし、
 * 検索語の中の空白は 1 つ以上の空白として扱う
 */
function queryPattern(query: string): RegExp | null {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const escapeChar = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordPattern = (w: string) => Array.from(w, escapeChar).join("\\s*");
  return new RegExp(words.map(wordPattern).join("\\s+"), "giu");
}

/** 箇所の前後を 1 行に詰めて切り出す */
function snippetAt(text: string, start: number, end: number): string {
  const a = Math.max(0, start - SNIPPET_CONTEXT);
  const b = Math.min(text.length, end + SNIPPET_CONTEXT);
  const body = text.slice(a, b).replace(/\s+/g, " ").trim();
  return `${a > 0 ? "…" : ""}${body}${b < text.length ? "…" : ""}`;
}

/**
 * 資料の中で語句を探し、出てくる箇所を窓の番号（PDF ならページも）と前後の文つきで返す。
 * 返すのは箇所の一覧だけ。本文は返した window を get_source_text で読んでもらう。
 */
export async function searchSourceText(
  input: SourceTextInput & { query: string },
  root = resolveGraphiumRoot(),
): Promise<string> {
  const { sourceId, query } = input;
  const pattern = queryPattern(query);
  if (!pattern) return refuse("EMPTY_QUERY", "探す語句を指定してください");
  const size = Math.max(MIN_WINDOW_CHARS, Math.floor(input.windowChars ?? DEFAULT_WINDOW_CHARS));
  const extracted = await resolveFullSourceText(sourceId, root, { legacyOffice: true });
  if (!extracted.ok) return extracted.message;

  const { title, text, pageStarts } = extracted;
  const windows = splitIntoWindows(text, { size, overlap: WINDOW_OVERLAP });
  // 返す文に埋め込む検索語は 1 行に詰める（改行で sourceId: などの行を偽造させない）
  const shown = query.trim().replace(/\s+/g, " ");

  const hits: { start: number; end: number }[] = [];
  let total = 0;
  for (const m of text.matchAll(pattern)) {
    total++;
    if (hits.length < MAX_SEARCH_HITS) hits.push({ start: m.index, end: m.index + m[0].length });
  }

  const header = [`# ${title}`, `sourceId: ${sourceId}`, `検索語: ${shown}`];
  if (total === 0) {
    return [
      refuse("NO_MATCH", `「${shown}」はこの資料の本文に見つかりませんでした（別の言い方・略語・単数形などで探し直せます）`),
      ...header,
    ].join("\n");
  }

  const lines = hits.map((h, i) => {
    // 箇所がまるごと入る最初の窓を選ぶ（窓は重なるので、境目の箇所も切れずに読める）
    const w =
      windows.find((x) => x.start <= h.start && h.end <= x.end) ??
      windows.find((x) => x.start <= h.start && h.start < x.end) ??
      windows[windows.length - 1];
    const page = pageStarts && pageStarts.length > 0 ? `・ページ ${pageOfOffset(pageStarts, h.start)}` : "";
    return `${i + 1}. window: ${w.index}${page}\n   ${snippetAt(text, h.start, h.end)}`;
  });

  return [
    ...header,
    `${total} か所${total > hits.length ? `（先頭から ${hits.length} か所を表示）` : ""}・窓 ${windows.length} 枚（1 枚 ${size.toLocaleString("en-US")} 字）`,
    "",
    ...lines,
    "",
    "前後を詳しく読むときは、get_source_text に同じ sourceId とその window を渡してください（query は付けない）。",
  ].join("\n");
}
