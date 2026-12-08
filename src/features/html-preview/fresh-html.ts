// いま書き終わった回答の HTML を「自動で動かして見せる」ための目印（メモリだけ。保存しない）
//
// チャットで直接頼んだ（ブロックへ下書きを届ける先が無い）とき、書き終えた回答の、名前の書き置きがある最後の HTML は、
// 押さなくても動かして見せる。過去の会話を開き直したときは動かさない。
// そのため、書き終わった瞬間にホストが目印を付け、カードが出たときに読む。
// 親の再描画でカードが作り直されても動き直せるよう、読んでも消さない（付けてから 10 分は有効）。
// 利用者が「止める」を押したら、その HTML の目印を消す（作り直しで勝手に動き直さない）。
// 目印は新しい順に 5 件まで（古いものから捨てる）。

const FRESH_TTL_MS = 10 * 60_000;
const FRESH_MAX = 5;
const fresh = new Map<string, number>();

/** 書き終えた回答の HTML に目印を付ける（付け直すと新しい順の先頭になる） */
export function markFreshHtml(source: string, now: number = Date.now()): void {
  fresh.delete(source);
  fresh.set(source, now);
  while (fresh.size > FRESH_MAX) {
    const oldest = fresh.keys().next().value;
    if (oldest === undefined) break;
    fresh.delete(oldest);
  }
}

/** 有効な目印があるか（読んでも消さない。期限切れは捨てる） */
export function isFreshHtml(source: string, now: number = Date.now()): boolean {
  const at = fresh.get(source);
  if (at === undefined) return false;
  if (now - at > FRESH_TTL_MS) {
    fresh.delete(source);
    return false;
  }
  return true;
}

/** 目印を消す（利用者が「止める」を押したとき） */
export function dismissFreshHtml(source: string): void {
  fresh.delete(source);
}

/** テスト用 */
export function resetFreshHtml(): void {
  fresh.clear();
}
