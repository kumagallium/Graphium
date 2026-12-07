// ナレッジのページを開いているエディタの保存が、ほかの保存の最中だったので書かれなかったあとの扱い。
//
// handleSaveWikiFile の順番待ち（savingRef）は、エディタの保存と、エディタの外の保存（種類の
// 付け直し・知見の結び直し・AI の更新など）が共有する。外の保存の最中に届いたエディタの保存は
// 書かずに戻る。以前はやり直しが無く、その編集は次に打つかページを離れるまで保存先に入らなかった。
// いまは順番待ちが空いたら、エディタが最新の中身でもう一度保存する
// （use-file-manager の editorSaveRetrySignal → use-auto-save）。
//
// やり直しは外の保存が終わった直後に走る。エディタは wikiMeta を自分では変えず、開いている文書の
// 写し（activeDoc）のものをそのまま渡す。写しは外の保存に追従するが、画面の更新が追いつく前に
// 組み立てた文書には、まだ前の wikiMeta が入っている。そのまま書くと、外の保存が直前に書いた
// メタデータ（種類など）を巻き戻す。

import type { GraphiumDocument } from "../../lib/document-types";

/**
 * 書かれなかった保存のあとの最初の保存で、書く文書を返す。
 * エディタがまだ「書かれなかった時点の wikiMeta」を持ったままで、そのあいだに保存先の wikiMeta が
 * 進んでいたら、進んだほうを採る。それ以外は渡された文書をそのまま返す（本文・題・ほかの欄には
 * 触れない。doc は書き換えない）。
 * @param doc エディタが組み立てた文書
 * @param metasWhenDropped 保存を書かずに戻した時点で、最後に保存されていた wikiMeta
 *   （続けて戻したなら、それぞれの時点のもの。エディタはそのどれかを持っていることがある）
 * @param saved いま最後に保存されている文書（doc キャッシュ）
 */
export function withWikiMetaSavedMeanwhile(
  doc: GraphiumDocument,
  metasWhenDropped: readonly NonNullable<GraphiumDocument["wikiMeta"]>[],
  saved: GraphiumDocument | undefined,
): GraphiumDocument {
  if (!saved || !doc.wikiMeta) return doc;
  // エディタの持つ wikiMeta が、もう前のものではない（画面の更新が追いついた・別の経路で変わった）
  if (!metasWhenDropped.includes(doc.wikiMeta)) return doc;
  // 待つあいだに wikiMeta は書かれていない
  if (saved.wikiMeta === doc.wikiMeta) return doc;
  return { ...doc, wikiMeta: saved.wikiMeta };
}
