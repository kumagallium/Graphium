// encodeURIComponent と同じ符号化。壊れた文字が入っていても例外を投げない。
//
// 壊れた文字 = 絵文字などの 2 つ組（サロゲートペア）が、片方だけ残ったもの。長さで切った文の端や、
// 他人のノートの中の id に入りうる。encodeURIComponent は 1 つあるだけで URIError を投げるので、
// 描画や画面の移動の途中だと画面ごと落ちる。先に U+FFFD へ置き換えてから符号化する。
//
// 来歴の書き出しでは使わない（id を置き換えず、そのノートだけ失敗したと知らせる）。

const BROKEN_CHAR_RE = /\p{Surrogate}/gu;

/** 読み込んだ JSON では文字列でないこともあるので、encodeURIComponent と同じく文字列にして扱う */
export function encodeUriPart(text: string): string {
  return encodeURIComponent(String(text).replace(BROKEN_CHAR_RE, "\uFFFD"));
}
