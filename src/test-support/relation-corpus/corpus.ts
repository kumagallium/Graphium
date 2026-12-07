// 関係の固定値テスト用の見本の束（合成）
//
// ノート間・ノートと素材・ナレッジ間の線を持つ文書をひととおり組み、
// 索引・素材の索引・メモとあわせて返す。実在の人名・組織名・実データ由来の文は入れない。
//
// 文書は「保存された JSON のまま」（raw）と、アプリの読み込み経路（ストレージの loadFile が
// migrateToLatest を selfId つきで通したもの）の 2 通りで取り出せる。どちらが読み手に届くかは、
// 本番の呼び出し元で違う（アプリ: 移行済み / MCP: 生のまま）。

import { collectSourceAssetFileIdsFromDoc, extractMediaFromBlocks, syncUsedIn } from "../../features/asset-browser/media-index";
import type { MediaIndex } from "../../features/asset-browser/media-index";
import type { CaptureIndex } from "../../features/mobile-capture/capture-store";
import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../../features/navigation/index-file";
import type { GraphiumIndex } from "../../features/navigation/index-file";
import { migrateToLatest } from "../../lib/document-migration";
import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import { T_CREATED, T_FILE, type CorpusDoc } from "./builders";
import { knowledgeDocs } from "./docs-knowledge";
import { legacyDocs } from "./docs-legacy";
import { mentionDocs } from "./docs-mentions";
import { planDocs } from "./docs-plan";
import { recordDocs } from "./docs-records";
import { sourceDocs } from "./docs-sources";
import { baseCaptureIndex, baseMediaIndex } from "./media-captures";

export type { CorpusDoc } from "./builders";

/** 索引にだけ付くフラグの時刻（ゴミ箱・アーカイブ） */
const T_FLAG = "2026-03-02T12:00:00.000Z";

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 見本の全件（毎回作り直す。読み手が書き換えても次に影響しない） */
export function corpusDocs(): CorpusDoc[] {
  return [
    ...planDocs(),
    ...mentionDocs(),
    ...sourceDocs(),
    ...recordDocs(),
    ...knowledgeDocs(),
    ...legacyDocs(),
  ];
}

export type Corpus = {
  /** 保存された JSON のまま */
  raw: CorpusDoc[];
  /** アプリの読み込み経路を通したもの（migrateToLatest(doc, id)） */
  migrated: CorpusDoc[];
  /**
   * 索引の全件（ゴミ箱・アーカイブも含む）。アプリの rawNoteIndex・保存された note-index.json にあたる。
   * 書き出し・逆引き・計画の索引など、全件を渡す呼び出し元が使う
   */
  noteIndex: GraphiumIndex;
  /**
   * ゴミ箱・アーカイブを除いた索引。アプリの fm.noteIndex（use-file-manager.ts:305）にあたる。
   * 全体グラフ・チャットの来歴・計画の書き出しなど、絞った索引を渡す呼び出し元が使う
   */
  visibleNoteIndex: GraphiumIndex;
  mediaIndex: MediaIndex;
  captureIndex: CaptureIndex;
};

/** ストレージのファイルとして渡す（固定の更新時刻） */
export function fileOf(id: string, doc: GraphiumDocument): GraphiumFile {
  return { id, name: `${doc.title}.graphium.json`, modifiedTime: T_FILE, createdTime: T_CREATED };
}

export function buildCorpus(): Corpus {
  const raw = corpusDocs();
  const migrated: CorpusDoc[] = raw.map((c) => ({ ...c, doc: migrateToLatest(clone(c.doc), c.id) }));

  const notes = migrated
    .filter((c) => !c.notInIndex)
    .map((c) => {
      const e = buildIndexEntry(c.id, clone(c.doc), fileOf(c.id, c.doc));
      if (c.trashed) e.deletedAt = T_FLAG;
      if (c.archived) e.archivedAt = T_FLAG;
      return e;
    });
  const noteIndex: GraphiumIndex = { version: INDEX_SCHEMA_VERSION, updatedAt: T_FILE, notes };

  // 素材の使用先は、アプリの保存と同じ手順（syncUsedIn）で足す
  let mediaIndex = baseMediaIndex();
  for (const c of migrated) {
    const page = c.doc.pages?.[0];
    if (!page) continue;
    const mediaMap = extractMediaFromBlocks(page.blocks ?? []);
    const refs = collectSourceAssetFileIdsFromDoc(c.doc as never);
    mediaIndex = syncUsedIn(mediaIndex, c.dir === "wiki" ? `wiki:${c.id}` : c.id, c.doc.title, mediaMap, refs);
  }
  mediaIndex = { ...mediaIndex, updatedAt: T_FILE };

  // use-file-manager.ts:305 と同じ絞り方
  const visibleNoteIndex: GraphiumIndex = { ...noteIndex, notes: notes.filter((n) => !n.deletedAt && !n.archivedAt) };

  return { raw, migrated, noteIndex, visibleNoteIndex, mediaIndex, captureIndex: baseCaptureIndex() };
}

/** 文書の取り出し方。app = 読み込み経路を通したもの / raw = 保存されたまま */
export type Route = "app" | "raw";

export function docsOf(corpus: Corpus, route: Route): CorpusDoc[] {
  return (route === "app" ? corpus.migrated : corpus.raw).map((c) => ({ ...c, doc: clone(c.doc) }));
}
