// 動画を端から順に見ていく。DOM には触らない（コマの読み方と開き直し方は呼び出し側が渡す）。
//
// WebKit は、負荷が高いときに頭出しが「成功」しても古い絵を出し続けることがある。エラーにならないので、
// そのまま進むと、めくったページを黙って落とす。カメラで撮った映像は、止まっていても画素が完全に同じには
// ならないので、まったく同じ絵が続いたら動画を開き直して見比べ、違っていれば止まった所からやり直す。

/** 同じ絵がこれだけ続いたら確かめる。本当に止まっている動画（画面の録画など）では、確かめるたびに倍にする */
const CHECK_AFTER = 4;
/** 同じ所でこれだけやり直しても進まなければ、読めない動画とみなす */
const MAX_RETRIES = 3;

export type FrameWalk = {
  /** 見るコマの数 */
  count: number;
  /** n 番目のコマの画素 */
  read: (n: number) => Promise<Uint8ClampedArray>;
  /** 動画を開き直す */
  reopen: () => Promise<void>;
  /** 確かめ終えたコマを順に受け取る */
  visit: (pixels: Uint8ClampedArray, n: number) => void;
};

export function samePixels(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export async function walkFrames({ count, read, reopen, visit }: FrameWalk): Promise<void> {
  let last: Uint8ClampedArray | null = null;
  /** last と同じ絵で、まだ確かめていないコマの先頭（無ければ -1） */
  let held = -1;
  let checkAfter = CHECK_AFTER;
  let retryAt = -1;
  let retries = 0;

  const accept = (until: number) => {
    if (last && held >= 0) for (let k = held; k < until; k++) visit(last, k);
    held = -1;
  };
  const goBack = () => {
    const n = held;
    retries = retryAt === n ? retries + 1 : 1;
    retryAt = n;
    if (retries > MAX_RETRIES) throw new Error("video frames are stuck");
    held = -1;
    return n;
  };

  let n = 0;
  while (n < count) {
    const pixels = await read(n);
    if (last && samePixels(last, pixels)) {
      if (held < 0) held = n;
      if (n - held + 1 < checkAfter && n < count - 1) {
        n++;
        continue;
      }
      await reopen();
      if (samePixels(last, await read(n))) {
        accept(++n);
        checkAfter *= 2;
      } else n = goBack();
      continue;
    }
    // 動き出した。同じ絵だった間も本当に止まっていたかを、いま動いている動画で見直す
    if (last && held >= 0 && !samePixels(last, await read(n - 1))) {
      n = goBack();
      continue;
    }
    accept(n);
    checkAfter = CHECK_AFTER;
    last = pixels;
    visit(pixels, n++);
  }
}
