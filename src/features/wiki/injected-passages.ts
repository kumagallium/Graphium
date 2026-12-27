// AI に渡した資料の断片の控え。
//
// 回答の番号 [#N] から「どのノートのどこを渡したか」へ戻れるように、断片を文脈へ書くときに
// 題・本文・参照・始まりのブロックを覚える。番号は質問ごとに振り直すので、番号では覚えず、
// 回答ができたときに文脈の番号付きの見出しと本文の書き出しを突き合わせて引く。
// 覚えるのは、この画面を開いている間だけ（回答に残すのは引用された断片だけ。answer-citations.ts）。

export type InjectedPassage = {
  /** 文脈の見出しに書いた題 */
  title: string;
  /** 渡した本文 */
  text: string;
  /** `note:<id>` / `asset:<fileId>` / `shared:<id>` / ナレッジのページ id */
  ref: string;
  /** 断片の始まりのブロック（分からなければ無し） */
  blockId?: string;
};

/** 覚えておく断片の数。古いものから捨てる */
const MAX_PASSAGES = 1500;
/** 見出しの後の、突き合わせに使う文字数 */
const KEY_CHARS = 80;

const passages: InjectedPassage[] = [];

export function rememberInjectedPassage(passage: InjectedPassage): void {
  passages.push(passage);
  if (passages.length > MAX_PASSAGES) passages.splice(0, passages.length - MAX_PASSAGES);
}

/** 突き合わせ用の文字の並び。文脈に書くときに変わる所（空白・枠のタグの崩し）は見ない */
const flat = (text: string): string => text.replace(/[\s<]/g, "");
const keyOf = (text: string): string => flat(text.slice(0, KEY_CHARS * 4)).slice(0, KEY_CHARS);

/** 見出しの後の文脈が、どの断片を渡したものか。決められなければ無し */
function passageAt(context: string, at: number, title: string): InjectedPassage | undefined {
  const start = keyOf(context.slice(at, at + KEY_CHARS * 4));
  const near = passages.filter((p) => p.title === title && !!keyOf(p.text) && start.startsWith(keyOf(p.text)));
  if (near.length === 0) return undefined;
  // 書き出しが同じ別の断片（ひな形のノートなど）があるので、全文が合うものを採る。長いものを先に見る
  const longest = Math.max(...near.map((p) => p.text.length));
  const body = flat(context.slice(at, at + longest * 2 + 200));
  let same = near.filter((p) => body.startsWith(flat(p.text)));
  if (same.length > 0) {
    const size = Math.max(...same.map((p) => flat(p.text).length));
    same = same.filter((p) => flat(p.text).length === size);
  } else if (new Set(near.map((p) => p.text)).size === 1) {
    // 文脈の側が途中で切れている
    same = near;
  }
  // 同じ題・同じ文の別のノート（写し）があると、どちらを渡したか決められない
  return new Set(same.map((p) => p.ref)).size === 1 ? same[same.length - 1] : undefined;
}

/** 文脈の番号ごとに、渡した断片を返す（同じ番号でページを読み直すと 2 件以上になる） */
export function passagesByNumber(context: string): Map<number, InjectedPassage[]> {
  const found = new Map<number, InjectedPassage[]>();
  for (const m of context.matchAll(/\[#(\d+)\s*\|(?:[^|"\n]+\|)?\s*"([^"\n]+)"\][^\n]*\n/g)) {
    const [head, number, title] = m;
    const passage = passageAt(context, m.index + head.length, title);
    if (!passage) continue;
    const list = found.get(Number(number)) ?? [];
    if (!list.includes(passage)) list.push(passage);
    found.set(Number(number), list);
  }
  return found;
}
