// ノート・ナレッジの一覧を一度でも読めたかの記録。
// 一覧の取得に失敗すると索引が空になるが、それを「読めて 0 件」として AI の関門に渡すと、
// フォルダ由来・派生由来の除外が効かなくなる（use-file-manager.ts が使う）。

export type ListedState = { note: boolean; wiki: boolean };

export const NOTHING_LISTED: ListedState = { note: false, wiki: false };

/** 今回の取得の成否を足す。一度読めた一覧は、後の失敗でも前回の中身を持ち続けるので読めた扱いのまま */
export function mergeListedState(prev: ListedState, noteOk: boolean, wikiOk: boolean): ListedState {
  return { note: prev.note || noteOk, wiki: prev.wiki || wikiOk };
}

/** 一度も読めていない一覧があるか（あれば索引を関門に渡さない） */
export function isListMissing(state: ListedState): boolean {
  return !(state.note && state.wiki);
}
