// 共有し終えたあと、手元のノートに保存し直す文書を決める
//
// 共有の処理（写真の書き出しなど）は数秒かかり、そのあいだも本文は書ける。共有を始めたときの
// 文書に共有の目印（sharedRef）を付けて保存すると、待つあいだに書き足して自動保存まで済んだ分を、
// 古い本文で上書きしてしまう。画面には新しい文が残るので、開き直すまで気づけない。
// 目印（と派生元の版の控え forkedFrom）だけを、いちばん新しい本文に足す。

import type { GraphiumDocument } from "../../lib/document-types";

export type SaveAfterShareInput = {
  /** 共有の処理が返した文書（共有を始めたときの本文 ＋ 新しい sharedRef） */
  sharedDoc: GraphiumDocument;
  /** エディタがまだ開いているか。呼ぶたびに確かめる（待つあいだに閉じることがある） */
  isOpen: () => boolean;
  /** 開いているエディタの、いまの本文から組んだ文書 */
  readLatest: () => Promise<GraphiumDocument>;
  /** 画面を離れたときの書き出しが残っていれば、その終わり */
  pendingSave: () => Promise<unknown> | null;
  /** 共有を始めたあとに、このエディタが保存先へ書けた文書（無ければ null） */
  writtenSinceStart: () => GraphiumDocument | null;
};

export async function docToSaveAfterShare(input: SaveAfterShareInput): Promise<GraphiumDocument> {
  const { sharedDoc } = input;
  // 共有の処理が変えるのは、共有先の控え（sharedRef）と、派生元の版の控え（forkedFrom）だけ
  const withRef = (doc: GraphiumDocument): GraphiumDocument => ({
    ...doc,
    sharedRef: sharedDoc.sharedRef,
    forkedFrom: sharedDoc.forkedFrom,
  });
  if (input.isOpen()) return withRef(await input.readLatest());
  // 画面を離れたあと。エディタはもう読めないので、離れるときの書き出しを待って、その文書を使う
  await input.pendingSave()?.catch(() => undefined);
  const written = input.writtenSinceStart();
  return written ? withRef(written) : sharedDoc;
}
