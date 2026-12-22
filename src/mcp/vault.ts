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
import { homedir } from "node:os";
import { join } from "node:path";

import type { GraphiumDocument } from "../lib/document-types";
import type { GraphiumIndex, NoteIndexEntry } from "../features/navigation/index-file";
// 「参照しない」の資料を MCP から見て無いものにする（循環 import。trust.ts の冒頭を参照）
import { excludedSets, isDocExcluded } from "./trust";

/** Graphium アプリの設定ディレクトリ（Tauri v2 の app_config_dir と一致させる） */
function graphiumAppConfigDir(): string {
  const id = "com.graphium.app";
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", id);
  }
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appdata, id);
  }
  const xdg = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(xdg, id);
}

/** Graphium 本体の config.json から graphiumRoot を読む（未設定・破損なら null） */
function readConfiguredGraphiumRoot(): string | null {
  const configPath = join(graphiumAppConfigDir(), "config.json");
  if (!existsSync(configPath)) return null;
  try {
    const raw = readFileSync(configPath, "utf8").trim();
    if (!raw) return null;
    const root = (JSON.parse(raw) as { graphiumRoot?: unknown })?.graphiumRoot;
    return typeof root === "string" && root.trim() ? root.trim() : null;
  } catch {
    return null;
  }
}

/**
 * vault のルートを解決する。
 * GRAPHIUM_ROOT > アプリ設定の graphiumRoot > ~/Documents/Graphium
 *
 * save.mjs 互換のため GRAPHIUM_NOTES_DIR も尊重する（notes ディレクトリの親をルートとみなす）。
 */
export function resolveGraphiumRoot(): string {
  const explicit = process.env.GRAPHIUM_ROOT?.trim();
  if (explicit) return explicit;

  const notesDirEnv = process.env.GRAPHIUM_NOTES_DIR?.trim();
  if (notesDirEnv) return join(notesDirEnv, "..");

  return readConfiguredGraphiumRoot() ?? join(homedir(), "Documents", "Graphium");
}

export function notesDir(root = resolveGraphiumRoot()): string {
  // GRAPHIUM_NOTES_DIR は notes ディレクトリを直接指すので、その場合だけ素通しする
  const notesDirEnv = process.env.GRAPHIUM_NOTES_DIR?.trim();
  if (notesDirEnv && !process.env.GRAPHIUM_ROOT?.trim()) return notesDirEnv;
  return join(root, "notes");
}

export function wikiDir(root = resolveGraphiumRoot()): string {
  return join(root, "wiki");
}

export function appDataDir(root = resolveGraphiumRoot()): string {
  return join(root, "appdata");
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

/**
 * ノート本体を読む。notes/ に無ければ wiki/ を見る（Wiki ドキュメントも noteId で引けるため）。
 *
 * 「参照しない」で外れたノートは null（存在しない ID と同じ。存在を教えない）。
 * MCP の道具がノートを読む入口はここ 1 本にして、道具ごとの書き足しを要らなくする。
 */
export function readNote(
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
      return JSON.parse(readFileSync(path, "utf8")) as GraphiumDocument;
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
