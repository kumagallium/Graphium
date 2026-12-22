/**
 * メモを書く欄に渡す「作る」処理の戻り値。失敗は reject。
 * 作ったメモの id を返すと、書く欄が @ で選んだ相手とつなげられる（返さない場所では @ を選んでもつながらない）
 */
export type MemoCreateResult = void | { id: string } | Promise<void | { id: string }>;
