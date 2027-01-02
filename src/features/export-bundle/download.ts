// ノートの書き出し（選んだノート・全ノート）を、保存済みのデータから読んでダウンロードする。
//
// 中身を組むのは prov-export/bulk-export.ts（保存先に触れない）。ここは保存先から読む・ZIP にする・落とすだけ。
// ノート一覧の選択バーの「その他」→「書き出す…」と、設定 → ストレージ →「全ノートを書き出す…」の
// 画面（ExportDialog）から呼ばれる。全件は provider.listFiles() の全ノート（アーカイブ・ゴミ箱も含む）。
//
// 何を入れるかは選べる（BundleOptions）: 来歴（PROV-JSON-LD）・Markdown・素材（実体と読み取った文字）。
// 素材の実体はすでに圧縮された形式が多いので、圧縮せずに入れる。

import { loadJoinedPageText } from "../booklet/page-text-store";
import { zipSync, strToU8, type Zippable } from "fflate";
import type { StorageProvider } from "../../lib/storage/types";
import { downloadBlob } from "../../lib/download-file";
import { isTauri } from "../../lib/platform";
import { readIndexFile } from "../navigation/index-file";
import { readCaptureIndex } from "../mobile-capture/capture-store";
import { readMediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { loadAuthorIdentity } from "../identity/store";
import { graphiumDocToMarkdown, buildMarkdownFileContent } from "../markdown-export/doc-to-markdown";
import {
  buildProvZipFiles,
  PROV_ZIP_INDEX,
  type BulkProgress,
  type BulkProvContext,
  type BulkProvEntries,
} from "../prov-export/bulk-export";
import { runFolderExport } from "./folder-output";
import { ensureAiGate, maskKnowledgeText } from "../source-trust/ai-gate";
import type { MaterialReader } from "../prov-export/bulk-materials";
import type { KnowledgeSource } from "../prov-export/bulk-knowledge";
import type { GraphiumDocument } from "../../lib/document-types";
import { ownSet } from "../../lib/own-table";

/** 一覧が固まらないよう、この件数ごとに描画へ手番を返す */
const YIELD_EVERY = 10;

/** 書き出す対象。"all" は全ノート */
export type ExportTarget = string[] | "all";

/** 何を入れるか */
export type BundleOptions = {
  markdown: boolean;
  prov: boolean;
  /** ナレッジのページ（AI がまとめたページ）。Markdown か来歴のどちらかが選ばれているときだけ意味を持つ */
  knowledge: boolean;
  materials: boolean;
  /** 「参照しない」のノート・素材・メモを入れない。既定は入れない（false を明示したときだけ全部入れる） */
  excludeAiExcluded?: boolean;
  /** 保存の形。"folder" はデスクトップ版だけ（素材の大きさに上限が無い）。無ければ "zip" */
  output?: "zip" | "folder";
};

export type BundleProgress = BulkProgress;

/** 画面に出す結果 */
export type BundleResult = {
  /** 少なくとも 1 つのファイルを書き出せたノートの数 */
  notes: number;
  /** 書き出せなかったファイルの数（ノートの来歴・Markdown・計画の PROV） */
  failed: number;
  /** 書き出せたナレッジのページの数 */
  knowledge: number;
  /** 入れた素材の数と合計バイト数 */
  materials: number;
  materialBytes: number;
  /** 入れられなかった素材の数（リンクした素材・大きすぎる・読めない。Web のブックマークは数えない） */
  skippedMaterials: number;
  /** フォルダ選択をやめたので何もしなかった（画面は何も表示しない） */
  cancelled?: boolean;
  /** フォルダへ書き出したときの、作ったフォルダの名前（場所は返さない） */
  folderName?: string;
};

/** yyyymmdd 形式の日付（zip ファイル名用） */
function dateStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

/** 読めなければ null（索引などが無くても、ノートの書き出しは続ける） */
async function readOrNull<T>(read: () => Promise<T | null>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    console.warn("[export] failed to read app data:", e);
    return null;
  }
}

/** 保存済みの索引・メモ・素材・書いた人を読む */
async function readContext(): Promise<BulkProvContext> {
  const [noteIndex, captureIndex, mediaIndex] = await Promise.all([
    readOrNull(readIndexFile),
    readOrNull(readCaptureIndex),
    readOrNull(readMediaIndex),
  ]);
  return {
    noteIndex,
    captureIndex,
    mediaIndex: mediaIndex?.media ?? null,
    identity: loadAuthorIdentity() ?? undefined,
  };
}

/**
 * 保存先から素材を読む口。
 * - 実体: readMediaBytes（blob URL を作らない）。無いプロバイダでは素材を入れない
 * - 文字: 音声の文字起こし（デスクトップ版だけが読める transcript.json）→ 保存済みの本文（会話の素材など）
 */
function materialReaderFor(provider: StorageProvider): MaterialReader {
  return {
    async readBytes(entry: MediaIndexEntry, maxBytes: number) {
      if (!provider.readMediaBytes) return undefined;
      const fileId = provider.extractFileId(entry.url) ?? entry.fileId;
      return provider.readMediaBytes(fileId, maxBytes);
    },
    async readText(entry: MediaIndexEntry) {
      if (entry.booklet) return (await loadJoinedPageText(entry)) ?? null;
      if (entry.type === "audio" && isTauri()) {
        const { loadTranscriptText } = await import("../meeting-recorder/transcript-text");
        const text = await loadTranscriptText(entry.fileId).catch(() => null);
        if (text) return text;
      }
      if (entry.type === "conversation" && provider.loadMediaText) {
        return (await provider.loadMediaText(entry.fileId).catch(() => undefined)) ?? null;
      }
      return null;
    },
  };
}

/** 素材の数の見込み（選ぶ画面に出す）。素材の索引の「使われている場所」から、実体を持つものを数える */
export async function estimateMaterialCount(target: ExportTarget): Promise<number> {
  const index = await readOrNull(readMediaIndex);
  const media: MediaIndexEntry[] = index?.media ?? [];
  const ids = target === "all" ? null : new Set(target);
  return media.filter(
    (m) =>
      m.type !== "url" &&
      !m.link &&
      (m.usedIn ?? []).some((u) => (ids ? ids.has(u.noteId) : true)),
  ).length;
}

/**
 * 対象のうち「参照しない」で外れる件数（選ぶ画面に出す）。ノート・ナレッジのページと、
 * 対象のノートが使う素材を数える。印が読めなければ例外
 */
export async function countExcludedInTarget(provider: StorageProvider, target: ExportTarget): Promise<number> {
  const excluded = await ensureAiGate();
  if (excluded.noteIds.size === 0 && excluded.mediaIds.size === 0) return 0;
  const noteIds = target === "all" ? (await provider.listFiles()).map((f) => f.id) : target;
  const noteIndex = await readOrNull(readIndexFile);
  const media: MediaIndexEntry[] = (await readOrNull(readMediaIndex))?.media ?? [];
  const knowledge = await knowledgeSourceFor(provider, target, noteIndex);
  const ids = new Set([...noteIds, ...(knowledge?.ids ?? [])]);
  const notes = [...ids].filter((id) => excluded.noteIds.has(id)).length;
  const selected = target === "all" ? null : new Set(target);
  const materials = media.filter(
    (m) =>
      excluded.mediaIds.has(m.fileId) && (m.usedIn ?? []).some((u) => (selected ? selected.has(u.noteId) : true)),
  ).length;
  return notes + materials;
}

/**
 * 選んだものが 1 種類で、書き出せたノートが 1 件・計画も素材も無いなら、ZIP にせずそのファイルだけ落とす。
 * 失敗した件数は画面に出す
 */
function singleFileOf(result: BulkProvEntries, options: BundleOptions): { path: string; mime: string } | null {
  const kinds = (options.markdown ? 1 : 0) + (options.prov ? 1 : 0);
  if (kinds !== 1 || options.materials || result.exported !== 1 || result.plans > 0 || result.knowledge > 0) return null;
  const path = [...result.files.keys()].find((p) => p.startsWith("notes/"));
  if (!path) return null;
  return { path, mime: path.endsWith(".md") ? "text/markdown;charset=utf-8" : "application/ld+json" };
}

/**
 * 書き出すナレッジのページを絞る（1 ノートの書き出しと同じ範囲の考え方）。
 * "all" は全ページ。選んだノートなら、wikiMeta.derivedFromNotes に選んだノートの id を 1 つでも含むページだけ。
 */
export function selectKnowledgeIds(
  target: ExportTarget,
  pages: { id: string; derivedFromNotes?: string[] }[],
): string[] {
  if (target === "all") return pages.map((p) => p.id);
  const picked = new Set(target);
  return pages.filter((p) => (p.derivedFromNotes ?? []).some((n) => picked.has(n))).map((p) => p.id);
}

/**
 * 保存先からナレッジのページを読む口を作る。ページの一覧か読み口が無いプロバイダでは undefined（何もしない）。
 * 選んだノートの書き出しでは、まずノートの索引（ナレッジの行に derivedFromNotes が入っている）で絞る。
 * 全ページを読まずに済む（数千ページあると、ノート 1 件の書き出しでも全部を読むことになるため。Drive では通信の数になる）。
 * 索引が無いときだけ、全ページを一度読んで絞り、読んだ中身を使い回す。
 * その絞り込みで読めなかったページは、id を残して buildProvZipFiles 側で失敗に数える。
 */
async function knowledgeSourceFor(
  provider: StorageProvider,
  target: ExportTarget,
  noteIndex: BulkProvContext["noteIndex"],
  onProgress?: (p: BundleProgress) => void,
): Promise<KnowledgeSource | undefined> {
  if (!provider.listWikiFiles || !provider.loadWikiFile) return undefined;
  const loadWiki = provider.loadWikiFile.bind(provider);
  let files: { id: string }[];
  try {
    files = await provider.listWikiFiles();
  } catch (e) {
    console.warn("[export] failed to list knowledge pages:", e);
    return undefined;
  }
  if (target === "all") return { ids: files.map((f) => f.id), load: loadWiki };
  if (noteIndex) {
    const existing = new Set(files.map((f) => f.id));
    const ids = selectKnowledgeIds(target, noteIndex.notes.map((n) => ({ id: n.noteId, derivedFromNotes: n.derivedFromNotes })));
    return { ids: ids.filter((id) => existing.has(id)), load: loadWiki };
  }
  const cache = new Map<string, GraphiumDocument>();
  const unreadable: string[] = [];
  const metas: { id: string; derivedFromNotes?: string[] }[] = [];
  for (let i = 0; i < files.length; i++) {
    if ((i + 1) % YIELD_EVERY === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    onProgress?.({ phase: "knowledge", done: i, total: files.length });
    const id = files[i].id;
    try {
      const doc = await loadWiki(id);
      cache.set(id, doc);
      metas.push({ id, derivedFromNotes: doc.wikiMeta?.derivedFromNotes });
    } catch {
      // どのノートから派生したか分からないので、絞り込めない。失敗に数える
      unreadable.push(id);
    }
  }
  const ids = [...selectKnowledgeIds(target, metas), ...unreadable];
  return { ids, load: async (id) => cache.get(id) ?? loadWiki(id) };
}

/** 書き出しを実行してダウンロードする */
export async function exportBundle(
  provider: StorageProvider,
  target: ExportTarget,
  options: BundleOptions,
  onProgress?: (p: BundleProgress) => void,
): Promise<BundleResult> {
  const noteIds = target === "all" ? (await provider.listFiles()).map((f) => f.id) : target;
  const ctx = await readContext();
  // 印を読めなければ例外（外したものを入れたまま書き出さない）
  const excluded = options.excludeAiExcluded === false ? undefined : await ensureAiGate();
  // ナレッジは Markdown か来歴のどちらかが選ばれているときだけ意味を持つ
  const knowledge =
    options.knowledge && (options.markdown || options.prov) ? await knowledgeSourceFor(provider, target, ctx.noteIndex, onProgress) : undefined;
  const build = (materials?: MaterialReader) =>
    buildProvZipFiles(noteIds, (id) => provider.loadFile(id), ctx, new Date(), {
      prov: options.prov,
      ...(knowledge ? { knowledge } : {}),
      ...(excluded ? { excluded } : {}),
      ...(options.markdown
        ? {
            markdown: async (doc, title) => {
              // 外した素材を開くデータ表の行・録音の発言も書かない
              const body = await graphiumDocToMarkdown(doc, {
                forExport: true,
                ...(excluded ? { hideMedia: (fileId: string) => excluded.mediaIds.has(fileId) } : {}),
              });
              // AI が作ったページには、外した資料の題が「@題」で残りうる
              return buildMarkdownFileContent(title, excluded && doc.wikiMeta ? maskKnowledgeText(body) : body);
            },
          }
        : {}),
      ...(materials ? { materials } : {}),
      onProgress,
    });

  // フォルダへ書き出す（デスクトップ版だけ）。素材は実体を書き出し先へ直接写す
  if (options.output === "folder" && isTauri()) {
    const run = await runFolderExport({
      fileIdOf: (entry) => provider.extractFileId(entry.url) ?? entry.fileId,
      build: (place) => build(options.materials ? { ...materialReaderFor(provider), place } : undefined),
      onProgress,
    });
    if (run.cancelled) {
      return { notes: 0, failed: 0, knowledge: 0, materials: 0, materialBytes: 0, skippedMaterials: 0, cancelled: true };
    }
    const r = run.entries;
    return {
      notes: r.exported,
      knowledge: r.knowledge,
      failed: r.failed + run.writeFailed,
      materials: r.materials,
      materialBytes: r.placedBytes,
      skippedMaterials: r.skippedMaterials,
      folderName: run.folderName,
    };
  }

  const result = await build(options.materials ? materialReaderFor(provider) : undefined);
  let materialBytes = 0;
  for (const bytes of result.binaries.values()) materialBytes += bytes.length;
  const summary: BundleResult = {
    notes: result.exported,
    knowledge: result.knowledge,
    failed: result.failed,
    materials: result.materials,
    materialBytes,
    skippedMaterials: result.skippedMaterials,
  };
  // 1 件も書き出せなければ何も落とさない（失敗の件数は画面に出る）
  if (result.exported === 0 && result.knowledge === 0) return summary;

  const single = singleFileOf(result, options);
  if (single) {
    const blob = new Blob([result.files.get(single.path)!], { type: single.mime });
    await downloadBlob(blob, single.path.slice("notes/".length));
    return summary;
  }
  // 索引を先頭に置く（ZIP を開いたとき最初に目に入るように）
  const entries: Zippable = { [PROV_ZIP_INDEX]: strToU8(result.files.get(PROV_ZIP_INDEX) ?? "") };
  for (const [path, text] of result.files) if (path !== PROV_ZIP_INDEX) ownSet(entries, path, strToU8(text));
  // 素材の実体は圧縮しない（画像・PDF・音声・動画はたいてい圧縮済みで、縮まずに時間だけかかる）
  for (const [path, bytes] of result.binaries) ownSet(entries, path, [bytes, { level: 0 }]);
  const zipped = zipSync(entries);
  const blob = new Blob([zipped as unknown as BlobPart], { type: "application/zip" });
  await downloadBlob(blob, `graphium-export-${dateStamp()}.zip`);
  return summary;
}
