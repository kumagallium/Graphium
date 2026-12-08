// 書けた保存の来歴を、次に書く文書の土台にする
//
// エディタは文書を組むとき、来歴（documentProvenance）を画面の state から読む。state は
// 保存が書けたあとの描画で進むので、続けて走る保存や、先に本文を取り置いた書き出し
// （アンマウント時・開いたままの書き出し）は、1 つ前の来歴を土台にしうる。そのまま版の記録を
// 足して書くと、直前の保存が刻んだ版の記録を保存先から消す。
// 取り置いた文書の来歴が「最後に書けた保存が土台にした来歴」と同じものなら、古い。
// その保存が書いた来歴へ差し替える。違うもの（state が進んだ・版の復元などで外から
// 差し替わった）なら、そのまま使う

import type { GraphiumDocument } from "../../lib/document-types";

type Provenance = GraphiumDocument["documentProvenance"];

/** 最後に書けた保存: 土台にした来歴（state から読んだもの）と、書いた来歴 */
export type SavedProvenance = { base: Provenance; saved: NonNullable<Provenance> };

export function withSavedProvenance(
  captured: GraphiumDocument,
  last: SavedProvenance | null,
): GraphiumDocument {
  if (!last || captured.documentProvenance !== last.base || last.saved === last.base) return captured;
  return { ...captured, documentProvenance: last.saved };
}
