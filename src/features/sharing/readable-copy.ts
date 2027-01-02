// 共有フォルダの「読める写し」を置く（共有・再共有のたびに呼ぶ）。
//
// 共有フォルダの中身（<root>/notes/<id>.json）は Graphium が無いと読めない。共有フォルダごとの
// スイッチ（SharedFolder.readableCopies）が入っていると、同じ共有フォルダの readable/notes/ に
// Markdown（.md）と来歴（.prov.jsonld）を置く。ファイル名は Rust（shared_readable_sync）が決める
// ので、ここからは題と id だけを渡し、パスは渡さない。
//
// 設計の決まり:
// - 写しの中身は「共有したものと同じ範囲」。共有コピーに載せないもの（AI チャット・編集の履歴・メモ）は
//   写しにも載せない（呼び出し側が履歴を落とした doc を渡し、メモの索引は渡さない）。録音の発言も
//   共有コピーには無い（録音の素材の側にある）ので、画面で読めていても書かない（forShare）
// - 写しの失敗で共有そのものを失敗にしない。ただし黙らず、結果として返す
// - スイッチが切（または写しの材料が無い）のときは、その id の古い写しを消すよう Rust に頼む
//   （古い中身が共有フォルダに残らないように）

import { invoke } from "@tauri-apps/api/core";
import type { GraphiumDocument } from "../../lib/document-types";
import type { AuthorIdentity } from "../document-provenance/types";
import type { GraphiumIndex } from "../navigation/index-file";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { findSharedFolderByRoot } from "../../lib/storage/shared/config";
import { withoutBrokenChars } from "../../lib/storage/shared/hash";
import { buildMarkdownFileContent, graphiumDocToMarkdown } from "../markdown-export/doc-to-markdown";
import { buildNoteProvJsonLdText } from "../prov-export/note-jsonld-text";

export type ReadableCopyContext = {
  /** 手元のノートの id（来歴の中でこのノートを指す名前になる） */
  noteId: string;
  /** ノートの索引（つながりの相手の種類と題を引く） */
  noteIndex?: GraphiumIndex | null;
  /** 素材の索引（素材の名前を引く） */
  mediaIndex?: MediaIndexEntry[] | Map<string, MediaIndexEntry> | null;
};

export type ReadableCopyStatus = "written" | "removed" | "off" | "failed";

export type SyncReadableCopyInput = {
  root: string;
  authorEmail: string;
  /**
   * 書いた直後の共有の本体の hash。作者以外（受け付け中のノートを更新した人）が写しを
   * 置くときに Rust が本体の hash と突き合わせる。作者は渡さなくてよい
   */
  entryHash?: string;
  /** 共有 id（uuidv7） */
  sharedId: string;
  title: string;
  /** 実際に共有した doc（共有してよい範囲だけにして、素材を shared-blob: に置き換えたもの） */
  entryDoc: GraphiumDocument;
  /** 来歴を組む doc（同じ範囲。素材の URL は元のまま） */
  provDoc: GraphiumDocument;
  author: AuthorIdentity;
  context?: ReadableCopyContext;
  /** 共有した時刻（ISO 8601） */
  sharedAt: string;
};

/** 絵文字の途中で切れた文字を、共有の本体と同じ文字に置き換える（残っていると写しを置けない） */
function withoutBrokenCharsIn<T extends object>(value: T): T {
  const json = JSON.stringify(value);
  const fixed = withoutBrokenChars(json);
  return fixed === json ? value : (JSON.parse(fixed) as T);
}

/** 来歴（.prov.jsonld）の中身。doc は共有してよい範囲だけにしたもの（shared-scope.ts） */
export function buildReadableProv(doc: GraphiumDocument, context: ReadableCopyContext, authorName: string): string | null {
  // メモの索引（captureIndex）は渡さない。メールアドレスも渡さない（名前だけ）。
  // includeMemos も切る: 索引を渡さなくても、メモから引用したブロック（page.memoQuotes）が
  // あると、引用した時点のメモ本文（quotedText）とメモの id が来歴に出てしまう。引用ブロックの
  // 本文そのものはノートの本文なので、Markdown の側に入る
  return buildNoteProvJsonLdText(doc, context.noteId, {
    noteIndex: context.noteIndex ?? null,
    mediaIndex: context.mediaIndex ?? null,
    identity: { name: authorName },
    options: { includeChats: false, includeMemos: false, includeGenerator: false },
    // 素材に指定した元データは本文で引用したものではないので、共有先には出さない
    includeSourceData: false,
  });
}

/** 前付け（YAML）。値は JSON.stringify で引用して、改行や記号で崩れないようにする。メールアドレスは書かない */
function buildFrontMatter(input: SyncReadableCopyInput, noteId: string): string {
  const q = (v: string) => JSON.stringify(v);
  return [
    "---",
    `title: ${q(input.title)}`,
    `graphium_note_id: ${q(noteId)}`,
    `graphium_shared_id: ${q(input.sharedId)}`,
    `author: ${q(input.author.name)}`,
    `shared_at: ${q(input.sharedAt)}`,
    "---",
    "",
  ].join("\n");
}

/**
 * 読める写しを置く（スイッチが入っているとき）／古い写しを消す（切のとき）。
 * 例外は投げない。失敗は { status: "failed", error } で返す。
 */
export async function syncReadableCopy(
  input: SyncReadableCopyInput,
): Promise<{ status: ReadableCopyStatus; error?: string }> {
  try {
    const enabled = findSharedFolderByRoot(input.root)?.readableCopies === true;
    const context = input.context;
    if (!enabled || !context) {
      await invoke("shared_readable_sync", {
        root: input.root,
        entryType: "notes",
        id: input.sharedId,
        title: "",
        markdown: null,
        prov: null,
        authorEmail: input.authorEmail,
        entryHash: input.entryHash ?? null,
      });
      return { status: "off" };
    }
    const { title, entryDoc, provDoc, author } = input;
    const shared = { ...input, ...withoutBrokenCharsIn({ title, entryDoc, provDoc, author }) };
    const markdown =
      buildFrontMatter(shared, context.noteId) +
      "\n" +
      buildMarkdownFileContent(shared.title, await graphiumDocToMarkdown(shared.entryDoc, { forShare: true, forExport: true }));
    const prov = buildReadableProv(shared.provDoc, context, shared.author.name);
    await invoke("shared_readable_sync", {
      root: input.root,
      entryType: "notes",
      id: input.sharedId,
      title: shared.title,
      markdown,
      prov,
      authorEmail: input.authorEmail,
      entryHash: input.entryHash ?? null,
    });
    return { status: "written" };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn("[readable-copy] 読める写しを置けませんでした:", error);
    return { status: "failed", error };
  }
}
