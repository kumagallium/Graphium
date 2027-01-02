// 中身をまるごと写した先に、「参照しない」の印を引き継ぐ。
//
// 印はファイルの id に付くので、アプリが中身を写して新しい id を作ると、写した先には印が無い。
// そのままだと、外したはずの本文が、写した先から AI に渡る。写しを作る所は次のとおり:
//   - ノートの複製・前の版からの複製（isCopySourceExcluded で確かめて付ける）
//   - 会話の回答から作るノート（引用・質問・回答を写す。isChatNoteExcluded）
//   - 自分が共有した写しからの複製（isSharedCopySourceExcluded）
//   - Excel の計算のノート（全部の表と式を写す。isMaterialCopySourceExcluded）
//   - ノートを分ける・続きを書く・ブロックから作る（use-file-manager の handleCreateContinuationNote が、印もフォルダも写す）
//   - 素材の新しい版（carryMediaTrust。版のつながりだけでも効く。trust-resolve.ts の規則 3''）
// 一部を取り出したもの（PDF の図・翻訳・手順など）は別の資料として扱い、引き継がない。

import {
  directMediaTrust,
  ensureAiGate,
  isMediaExcludedFromAi,
  isNoteExcludedFromAi,
  isSharedEntryMarkedExcluded,
} from "./ai-gate";
import { isKnowledgePage, resolveNoteTrust, type TrustNoteEntry } from "./trust-resolve";
import { ensureTrustFile, setMediaTrust } from "./trust-store";

/**
 * 写す元のノートに「参照しない」が効いているか（自分の印でも、フォルダの印でも）。
 * 写した先が元のフォルダに入らない経路もあり、入っても後で移せるので、フォルダの印も写した先の印として付ける。
 * 印を読めなければ例外。呼び出し側は写しを作らない（印なしとして進めない）
 */
export async function isCopySourceExcluded(source: TrustNoteEntry): Promise<boolean> {
  if (resolveNoteTrust(source, await ensureTrustFile())?.trust === "excluded") return true;
  // ナレッジのページは、元の資料がすべて外れると一緒に外れる。索引がそろってから集合で見る
  if (!isKnowledgePage(source)) return false;
  await ensureAiGate();
  return isNoteExcludedFromAi(source.noteId);
}

/** 会話のあるノート・ページに「参照しない」が効いているか（その会話を AI に送れるかと同じ見方） */
export async function isChatNoteExcluded(noteId: string): Promise<boolean> {
  await ensureAiGate();
  return isNoteExcludedFromAi(noteId);
}

/** 共有の写しの、手元にある元のノート・ページに「参照しない」が効いているか。元が手元に無ければ false */
export async function isSharedCopySourceExcluded(sharedId: string): Promise<boolean> {
  await ensureAiGate();
  return isSharedEntryMarkedExcluded(sharedId);
}

/** 中身をノートへ写す元の素材に「参照しない」が効いているか */
export async function isMaterialCopySourceExcluded(fileId: string): Promise<boolean> {
  await ensureAiGate();
  return isMediaExcludedFromAi(fileId);
}

/**
 * 素材の新しい版に、前の版に付いている印を付ける。
 * 付けられなくても例外にしない: 版のつながりがあるあいだは「参照しない」が効く。
 * 印そのものも付けるのは、前の版を完全に消してつながりが切れたあとも外れたままにするため
 */
export async function carryMediaTrust(fromFileId: string, toFileId: string): Promise<void> {
  try {
    await ensureTrustFile();
    const trust = directMediaTrust(fromFileId);
    if (trust) await setMediaTrust([toFileId], trust);
  } catch (err) {
    console.warn("[source-trust] 新しい版に印を付けられませんでした:", err);
  }
}
