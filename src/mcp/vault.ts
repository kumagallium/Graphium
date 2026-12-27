// Graphium vault（ノート本体・インデックス）へのファイル直読みアクセス。
//
// MCP サーバーは（読む・ノートを足す範囲では）**Graphium アプリが起動していなくても動く** ことを要件にするため、
// フロントエンドのストレージ抽象（src/lib/storage）は経由せず Node の fs で直接読む。
// そのため型だけを既存定義から借り、実装はこのファイル内で完結させる
// （src/lib/storage/registry は React 側の状態に依存しており import できない）。
//
// ルート解決の優先順は scripts/claude-code-skill/save-to-graphium/save.mjs と揃える。
// ズレると Skill と MCP で書き込み先が食い違うため、片方を変えたら両方直すこと。

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { GraphiumDocument } from "../lib/document-types";
import type { GraphiumIndex, NoteIndexEntry } from "../features/navigation/index-file";
// 「参照しない」の資料を MCP から見て無いものにする
import { excludedSets, idKey, isDocExcluded, isNoteExcluded } from "./trust";
import { SOURCE_CITATION_RE } from "../lib/source-citations";
import { repairDocumentSkeleton } from "../lib/document-shape";
import { appDataDir, resolveGraphiumRoot } from "./vault-root";

export { appDataDir, resolveGraphiumRoot };

export function notesDir(root = resolveGraphiumRoot()): string {
  // GRAPHIUM_NOTES_DIR は notes ディレクトリを直接指すので、その場合だけ素通しする
  const notesDirEnv = process.env.GRAPHIUM_NOTES_DIR?.trim();
  if (notesDirEnv && !process.env.GRAPHIUM_ROOT?.trim()) return notesDirEnv;
  return join(root, "notes");
}

export function wikiDir(root = resolveGraphiumRoot()): string {
  return join(root, "wiki");
}

/**
 * ノートの JSON を読む。ページの並びがあるものは、どの版にも共通の骨組み（ページ・ブロックの基本の形）を
 * 整える（lib/document-shape.ts）。型の違う値が 1 つあると、本文を辿る道具が例外で落ちるため。
 * 移行はかけない（古い形の欄は、読み手がそのまま読む）。形の合っているノートは何も変えない
 */
export function parseNoteJson(text: string): GraphiumDocument {
  const doc = JSON.parse(text) as GraphiumDocument;
  return doc !== null && typeof doc === "object" && Array.isArray((doc as { pages?: unknown }).pages)
    ? repairDocumentSkeleton(doc)
    : doc;
}

/** vault が存在するか（ノートディレクトリの有無で判定） */
export function vaultExists(root = resolveGraphiumRoot()): boolean {
  return existsSync(notesDir(root));
}

/**
 * note-index.json を読む。
 *
 * このファイルはフロントエンドの ensureIndex が生成・更新するもの。読む側（このファイル）は
 * 読み取り専用で、手入れのツールだけが upkeep/index-store.ts 経由でフラグとエントリを書く
 * （アプリ起動中は断る）。Graphium を一度も起動していない vault では存在しない。
 */
export function readNoteIndex(root = resolveGraphiumRoot()): GraphiumIndex | null {
  const path = join(appDataDir(root), "note-index.json");
  if (!existsSync(path)) return null;
  let parsed: GraphiumIndex;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as GraphiumIndex;
    if (!parsed || !Array.isArray(parsed.notes)) return null;
  } catch {
    return null;
  }
  // 「参照しない」のノートは、一覧の段階で落とす（題・ラベル・来歴の元を道具に渡さない）。
  // 印のファイルが壊れていれば TrustFileUnreadableError を投げる（外れた資料を渡さないため）
  const excluded = excludedSets(root).noteIds;
  if (excluded.size === 0) return parsed;
  return { ...parsed, notes: parsed.notes.filter((n) => !excluded.has(n.noteId)) };
}

/**
 * 検索・一覧の対象になるエントリだけを返す。
 *
 * ゴミ箱（deletedAt）とアーカイブ（archivedAt）はフロントの一覧・検索から外れるので、
 * MCP でも同じ見え方に揃える。Skill ノート（source === "skill"）はプロンプトテンプレートで
 * 知識ではないため除外する。
 */
export function activeNotes(index: GraphiumIndex, root = resolveGraphiumRoot()): NoteIndexEntry[] {
  // 「参照しない」で外れたノートも落とす（readNoteIndex を通っていない索引が渡されても外れる）
  const excluded = excludedSets(root).noteIds;
  return index.notes.filter(
    (n) => !n.deletedAt && !n.archivedAt && n.source !== "skill" && !excluded.has(n.noteId),
  );
}

// ゴミ箱の印（deletedAt）は索引にしか無いので、索引の更新時刻と大きさが変わるまで持つ
let trashCache: { path: string; stamp: string; keys: Set<string> } | null = null;

function trashedKeys(root: string): Set<string> {
  const path = join(appDataDir(root), "note-index.json");
  let stamp: string;
  try {
    const st = statSync(path);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    return new Set();
  }
  if (trashCache && trashCache.path === path && trashCache.stamp === stamp) return trashCache.keys;
  try {
    const index = JSON.parse(readFileSync(path, "utf8")) as GraphiumIndex;
    const keys = new Set(index.notes.filter((n) => n.deletedAt).map((n) => idKey(n.noteId)));
    trashCache = { path, stamp, keys };
    return keys;
  } catch {
    // 書きかけなどで読めない間は、直前に読めた印を使う（ゴミ箱が空になった扱いにしない）
    return trashCache && trashCache.path === path ? trashCache.keys : new Set();
  }
}

/**
 * そのノート（ナレッジのページを含む）がゴミ箱にあるか。
 * ファイル名は大文字小文字を区別しない環境があるので、「参照しない」と同じ形（idKey）で照合する。
 */
export function isNoteTrashed(noteId: string, root = resolveGraphiumRoot()): boolean {
  return trashedKeys(root).has(idKey(noteId));
}

/**
 * 外から受けた id を、実際のファイル名の表記にそろえる関数を作る。ファイル名の大文字小文字を
 * 区別しない環境では別の表記でも同じファイルが読めるので、そのまま書き込み・索引の更新に使うと
 * 同じページの項目が 2 つでき、自分自身との統合も起きる。
 * ファイルに無い id（pdf: などの資料 id や、存在しない id）はそのまま返す。
 * フォルダの一覧が取れない環境では索引の表記にそろえ、索引にも無い大文字混じりの id は空にする
 * （表記を確かめられないものは「見つからない」に倒す。アプリの id は小文字）
 */
export function canonicalIdResolver(
  root: string,
  dirs: readonly string[] = [notesDir(root), wikiDir(root)],
  options: { includeTrashed?: boolean } = {},
): (id: string) => string {
  const ids: string[] = [];
  let listed = true;
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    try {
      for (const f of readdirSync(dir)) if (f.endsWith(".json")) ids.push(f.slice(0, -".json".length));
    } catch {
      listed = false;
    }
  }
  if (!listed) ids.push(...(readNoteIndex(root)?.notes ?? []).map((n) => n.noteId));
  const exact = new Set(ids);
  const folded = new Map(ids.map((id) => [idKey(id), id]));
  return (id) => {
    if (exact.has(id)) return id;
    const found = folded.get(idKey(id));
    if (found !== undefined) {
      // 「参照しない」とゴミ箱の相手は、本当の表記を返事に写さないよう、受けたままにする
      // （読み込みは表記に関係なく断る）。ゴミ箱を扱う手入れだけは includeTrashed でそろえる
      const hidden = isNoteExcluded(found, root) || (!options.includeTrashed && isNoteTrashed(found, root));
      return hidden ? id : found;
    }
    return listed || id.includes(":") || id === id.toLowerCase() ? id : "";
  };
}

/** 本文の [[source:<id>]] の id を、実際のファイル名の表記にそろえる */
export function withCanonicalCitations(body: string, canonical: (id: string) => string): string {
  return body.replace(SOURCE_CITATION_RE, (match, id: string) => {
    const trimmed = id.trim();
    const actual = canonical(trimmed);
    return actual && actual !== trimmed ? match.replace(trimmed, () => actual) : match;
  });
}

/** 書き出しに載せる前に、ページの出どころからゴミ箱のノートの ID を外した写しを返す */
export function withoutTrashedSources<T extends { derivedFromNotes?: string[] }>(meta: T, root = resolveGraphiumRoot()): T {
  if (!meta.derivedFromNotes?.some((id) => isNoteTrashed(id, root))) return meta;
  return { ...meta, derivedFromNotes: meta.derivedFromNotes.filter((id) => !isNoteTrashed(id, root)) };
}

/**
 * ノート本体を読む。notes/ に無ければ wiki/ を見る（Wiki ドキュメントも noteId で引けるため）。
 *
 * 「参照しない」で外れたノートと、ゴミ箱のノートは null（存在しない ID と同じ扱い）。
 * MCP の道具がノートを読む入口はここ 1 本にして、道具ごとの書き足しを要らなくする。
 */
export function readNote(
  noteId: string,
  root = resolveGraphiumRoot(),
): GraphiumDocument | null {
  if (isNoteTrashed(noteId, root)) return null;
  return readNoteIncludingTrashed(noteId, root);
}

/**
 * ゴミ箱のノートも読む（「参照しない」は外す）。ゴミ箱を扱う手入れ（取り消し・復元）や、
 * 既存ページの資料名を保つときだけ使う。外の AI に本文を返す道具からは呼ばない。
 */
export function readNoteIncludingTrashed(
  noteId: string,
  root = resolveGraphiumRoot(),
): GraphiumDocument | null {
  const doc = readNoteRaw(noteId, root);
  if (!doc) return null;
  return isDocExcluded(noteId, doc, root) ? null : doc;
}

/** 外れた資料の判定を通さずにノート本体を読む（判定そのものや、走査の中だけで使う） */
export function readNoteRaw(
  noteId: string,
  root = resolveGraphiumRoot(),
): GraphiumDocument | null {
  // ノート ID はファイル名そのもの。区切り文字や「..」を含む ID（`url:https://…` などの
  // 外部資料 ID や、vault の外を指す値）でファイルを開きに行かない
  if (!noteId || /[\\/]/.test(noteId) || noteId.includes("..")) return null;
  for (const dir of [notesDir(root), wikiDir(root)]) {
    const path = join(dir, `${noteId}.json`);
    if (!existsSync(path)) continue;
    try {
      const doc = parseNoteJson(readFileSync(path, "utf8"));
      // オブジェクトでない JSON（null・配列・数・文字列）はノートではない。読めないファイルと同じに扱う
      if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
      // ページの並びが無いもの（外で作られた、題と種類だけの最小の形）は、ページ 0 枚として読む。
      // 題や種類だけを使う道具（知見の書き出しなど）は今までどおり動き、ページを辿る道具は例外にならない
      return Array.isArray((doc as { pages?: unknown }).pages) ? doc : { ...doc, pages: [] };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * note-index.json にまだ載っていないノート・Wiki のファイルを走査し、最小限のエントリを組む
 * （title と種別のみ）。
 *
 * アプリは一覧を取り直す（起動時など）まで、新しいファイルを note-index.json に載せない。
 * MCP の create_note / save_answer や Claude Code の Skill が書いたばかりのものは、ここで
 * しか拾えない（note-index.json が無い vault では、すべてのファイルがこれにあたる）。
 * 走査する範囲はアプリの一覧（notes/ と wiki/ 直下の *.json）に、種別の取り方はアプリの
 * buildIndexEntry（ドキュメントの source / wikiMeta.kind）に揃える。Skill ノートは
 * activeNotes と同じ理由で除く。
 */
export function scanUnlistedDocuments(
  listed: ReadonlySet<string>,
  root = resolveGraphiumRoot(),
): NoteIndexEntry[] {
  const entries: NoteIndexEntry[] = [];
  const seen = new Set<string>();
  const excluded = excludedSets(root).noteIds;
  for (const dir of [notesDir(root), wikiDir(root)]) {
    if (!existsSync(dir)) continue;
    // Claude Desktop が起動した MCP プロセスでは、~/Documents の中でフォルダの一覧（scandir）だけが
    // macOS の権限で拒否されることがある（EPERM。名指しの読み書きは通る。2026-11-16〜21 に発生）。
    // 一覧が取れないときは、索引に載っているものだけで答える（検索・list_folders をまとめて落とさない）
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const noteId = file.slice(0, -".json".length);
      // 同じ id が notes/ と wiki/ の両方にあれば、readNote と同じく notes/ を採る
      if (listed.has(noteId) || seen.has(noteId)) continue;
      seen.add(noteId);
      // 外れたノートは索引に載っていても（listed に無い扱いで）ここへ来うるので、集合でも落とす
      if (excluded.has(noteId)) continue;
      const doc = readNote(noteId, root);
      if (!doc || doc.source === "skill") continue;
      entries.push({
        noteId,
        title: doc.title ?? "(untitled)",
        modifiedAt: "",
        createdAt: "",
        headings: [],
        labels: [],
        outgoingLinks: [],
        source: doc.source,
        wikiKind: doc.wikiMeta?.kind,
        // フォルダで絞る検索（collectFolderScopeIds）が、アプリが索引に載せる前でも効くように
        ...(doc.noteContexts?.length ? { noteContexts: doc.noteContexts } : {}),
        ...(doc.wikiMeta?.derivedFromNotes?.length ? { derivedFromNotes: doc.wikiMeta.derivedFromNotes } : {}),
        ...(doc.wikiMeta?.derivedFromClaims?.length ? { derivedFromClaims: doc.wikiMeta.derivedFromClaims } : {}),
      });
    }
  }
  return entries;
}

/**
 * note-index.json の更新時刻（ミリ秒）。無ければ 0。
 *
 * MCP のプロセスはクライアントが生きている間ずっと残るため、その間に Graphium 本体が
 * ノートを追加・更新したことを検知する必要がある。Graphium は保存のたびにこのファイルを
 * 書き直すので、更新時刻が索引の鮮度の代わりになる。
 */
export function noteIndexMtimeMs(root = resolveGraphiumRoot()): number {
  try {
    return statSync(join(appDataDir(root), "note-index.json")).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * 指定ディレクトリ直下にある *.json ファイルの件数。フォルダが無い・読めない場合は 0 件とする。
 *
 * withFileTypes でファイルだけを数える（`*.json` という名前のディレクトリが紛れ込んでも
 * 誤って数えない。scanUnlistedDocuments も readNote の読み込み失敗でディレクトリを
 * スキップするので、数える範囲を揃えておく）
 */
function countJsonFiles(dir: string): number {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".json")).length;
  } catch {
    return 0;
  }
}

/**
 * notes/ と wiki/ 直下にある *.json の件数。
 *
 * note-index.json の更新時刻だけでは、アプリの外（Claude Code の Skill の save.mjs など、
 * note-index.json を意図的に書き換えない経路）が notes/ や wiki/ にファイルを足した・消した
 * ことを検知できない。ファイル数の増減を鮮度判定に加えることで、そのケースも組み直しの
 * トリガーにする。readdir だけで済ませ、ファイルごとの stat や読み込みはしない（呼び出しの
 * たびに走るので軽く保つ）。数える範囲は scanUnlistedDocuments が見る範囲（直下の *.json）と
 * 揃える。既にあるファイルの中身だけを書き換えた場合は件数が変わらないため検知できない
 * （note-index.json が書き直されるまで古い内容のまま——これは今回の変更でも直らない）。
 */
export function vaultFileCounts(root = resolveGraphiumRoot()): { notes: number; wiki: number } {
  return {
    notes: countJsonFiles(notesDir(root)),
    wiki: countJsonFiles(wikiDir(root)),
  };
}
