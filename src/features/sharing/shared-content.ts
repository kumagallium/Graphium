// 共有したあとに、手元のノートの中身が変わったかを見分ける。
//
// 共有した時点の「共有される中身」の指紋を sharedRef.contentHash に控え、保存した文書から
// 同じ関数で作った指紋と比べる。更新日時（modifiedAt）は中身が同じでも進むので使わない。
//
// 除くもの（これ以外はすべて比べる）:
//   - chats・documentProvenance: 手元だけで変わる。既定では共有コピーに入らない
//   - sharedRef: 共有の記録そのもの
//   - noteLinks: 本文から参照が無くなった線は、次の保存で片付く（本文が同じでも変わりうる）。
//     つながりを足した・消したことは、本文の側の変化で分かる
//   - fullWidth・paperSize: 自分の画面での見え方

import type { GraphiumDocument } from "../../lib/document-types";
import { computeBlobHash } from "../../lib/storage/shared";
import { buildSavedForm } from "../note-save/saved-form";

/** 共有される中身の指紋（`sha256:<hex>`） */
export async function computeSharedContentHash(doc: GraphiumDocument): Promise<string> {
  const content: GraphiumDocument = { ...doc };
  delete content.chats;
  delete content.documentProvenance;
  delete content.sharedRef;
  delete content.noteLinks;
  delete content.fullWidth;
  delete content.paperSize;
  return computeBlobHash(new TextEncoder().encode(buildSavedForm(content)));
}

/**
 * 最後に共有したあとに、中身が変わっているか。
 * 共有していない・指紋を控える前の版で共有したノートは、分からないので false
 */
export async function isChangedSinceShared(doc: GraphiumDocument | null | undefined): Promise<boolean> {
  const sharedHash = doc?.sharedRef?.contentHash;
  if (!doc || !sharedHash) return false;
  return (await computeSharedContentHash(doc)) !== sharedHash;
}
