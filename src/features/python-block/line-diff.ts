// 行単位の差分（純ロジック。下書きと今のコードを見比べる表示用）
//
// 共通の先頭・末尾の行を先に落としてから、残りを LCS で比べる。残りが大きすぎるときは
// 「消えた行 → 増えた行」の塊にして返す（計算量を抑える。AI の下書きは信頼しない入力）。

/** 差分を計算する行数の上限（どちらかがこれを超えたら、塊のまとめ表示にする） */
export const MAX_DIFF_LINES = 2000;
/** 表示する行数の上限（超えた分は「ほか N 行」） */
export const MAX_SHOWN_LINES = 400;

/** 行の分け方: \r\n・\r・\n（実行する Python と同じ数え方） */
export function splitLines(text: string): string[] {
  return text === "" ? [] : text.split(/\r\n|\r|\n/);
}

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** LCS で比べる行数の積の上限（これを超えたら塊で返す） */
const MAX_LCS_CELLS = 2_000_000;

export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const out: DiffLine[] = a.slice(0, head).map((text) => ({ kind: "same", text }));
  if (midA.length > MAX_DIFF_LINES || midB.length > MAX_DIFF_LINES || midA.length * midB.length > MAX_LCS_CELLS) {
    for (const text of midA) out.push({ kind: "del", text });
    for (const text of midB) out.push({ kind: "add", text });
  } else {
    out.push(...lcsDiff(midA, midB));
  }
  for (const text of a.slice(a.length - tail)) out.push({ kind: "same", text });
  return out;
}

function lcsDiff(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  // dp[i][j] = a[i..] と b[j..] の LCS の長さ
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i++] });
    } else {
      out.push({ kind: "add", text: b[j++] });
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i++] });
  while (j < m) out.push({ kind: "add", text: b[j++] });
  return out;
}

/** 変わった行の前後 context 行だけ残す（間は null＝省略の印）。全部同じなら空 */
export function foldDiff(lines: DiffLine[], context = 2): (DiffLine | null)[] {
  if (!lines.some((l) => l.kind !== "same")) return [];
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out: (DiffLine | null)[] = [];
  lines.forEach((l, i) => {
    if (keep[i]) out.push(l);
    else if (out[out.length - 1] !== null) out.push(null);
  });
  return out;
}

/** 見えない文字（双方向制御・ゼロ幅）。表示のずれ（Trojan Source 型）を避けるため、差分の表示では印に置き換える */
const HIDDEN_CHARS = /[\u202A-\u202E\u2066-\u2069\u200B-\u200F\uFEFF]/g;

export function hasHiddenChars(text: string): boolean {
  HIDDEN_CHARS.lastIndex = 0;
  return HIDDEN_CHARS.test(text);
}

/** 見えない文字を ⟨U+202E⟩ のような目に見える印にした表示用の文字列（元のコードは変えない） */
export function visibleHiddenChars(text: string): string {
  return text.replace(HIDDEN_CHARS, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`);
}

/** 折りたたんだ差分を、表示の上限で打ち切る。shown = 表示する行、omitted = 打ち切った（省略の印を除く）行数 */
export function capShown(folded: (DiffLine | null)[], max = MAX_SHOWN_LINES): { shown: (DiffLine | null)[]; omitted: number } {
  let count = 0;
  const shown: (DiffLine | null)[] = [];
  let omitted = 0;
  for (const l of folded) {
    if (l === null) {
      if (count < max) shown.push(l);
      continue;
    }
    if (count < max) {
      shown.push(l);
      count++;
    } else omitted++;
  }
  while (shown.length > 0 && shown[shown.length - 1] === null) shown.pop();
  return { shown, omitted };
}
