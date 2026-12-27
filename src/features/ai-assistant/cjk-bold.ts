// チャットの回答の太字を、かぎ括弧や句読点に接していても太字で出すための前処理。
//
// CommonMark の規則では、`**「結果」**です` の閉じの `**` は「直前が記号・直後が文字」になるため
// 閉じとして認められず、記号がそのまま画面に出る（ノートに入れるときの BlockNote の解析は
// この規則を持たないので太字になる）。
// そこで、解析できない位置の `**` の外側に、幅の無い空白（U+FEFF。解析では空白扱い）を
// 表示用にだけ足し、解析のあとで remark プラグインが取り除く。保存してある本文は変えない。

/** 足す目印。画面に幅を持たず、Markdown の解析では空白として扱われる */
const MARK = "\uFEFF";

const PUNCT = /[\p{P}\p{S}]/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uff65]/u;

const isSpace = (c: string) => c === "" || /\s/.test(c);
const isPunct = (c: string) => c !== "" && PUNCT.test(c);

/**
 * インラインコードの範囲（`…`）。中の `**` は数えない。
 *
 * 結果は /(`+)[\s\S]*?[^`]\1(?!`)/g の一致と同じ。長い入力でも固まらないように、並びを 1 回数えてから対を探す。
 * 開きの並び（長さ L）は、後ろの並びのうち「長さが L 以下でいちばん長いもの」の、最初の 1 つと対になる
 */
export function inlineCodeRanges(line: string): [number, number][] {
  // バッククォートの並び（始まりと長さ）
  const starts: number[] = [];
  const lens: number[] = [];
  for (let i = line.indexOf("`"); i >= 0; ) {
    let j = i + 1;
    while (j < line.length && line[j] === "`") j++;
    starts.push(i);
    lens.push(j - i);
    i = line.indexOf("`", j);
  }
  // 長さごとの並びの番号（昇順）と、その中で読み進めた所
  const byLen = new Map<number, number[]>();
  lens.forEach((len, n) => {
    const list = byLen.get(len);
    if (list) list.push(n);
    else byLen.set(len, [n]);
  });
  const read = new Map<number, number>();
  const ranges: [number, number][] = [];
  for (let n = 0; n < starts.length; ) {
    let close = -1;
    for (let k = lens[n]; k >= 1 && close < 0; k--) {
      const list = byLen.get(k);
      if (!list) continue;
      let at = read.get(k) ?? 0;
      while (at < list.length && list[at] <= n) at++;
      read.set(k, at);
      if (at < list.length) close = list[at];
    }
    if (close < 0) {
      n++;
      continue;
    }
    ranges.push([starts[n], starts[close] + lens[close]]);
    n = close + 1;
  }
  return ranges;
}

/** 1 行の中で対になる `**` を探し、解析されない側にだけ目印を足す */
function fixLine(line: string): string {
  if (!line.includes("**")) return line;
  const codes = inlineCodeRanges(line);
  const inserts: number[] = [];
  let open = -1;
  let code = 0;
  for (const m of line.matchAll(/(?<![*\\])\*\*(?!\*)/g)) {
    const at = m.index;
    // 範囲は左から順に、重ならずに並ぶ。読み進めた所から見る
    while (code < codes.length && codes[code][1] <= at) code++;
    if (code < codes.length && at >= codes[code][0]) continue;
    const prev = line[at - 1] ?? "";
    const next = line[at + 2] ?? "";
    if (open >= 0 && !isSpace(prev)) {
      // 開き: 直後が記号で直前が文字だと、開きと認められない
      const before = line[open - 1] ?? "";
      const inner = line[open + 2] ?? "";
      if (isPunct(inner) && !isSpace(before) && !isPunct(before) && (CJK.test(inner) || CJK.test(before))) {
        inserts.push(open);
      }
      // 閉じ: 直前が記号で直後が文字だと、閉じと認められない
      if (isPunct(prev) && !isSpace(next) && !isPunct(next) && (CJK.test(prev) || CJK.test(next))) {
        inserts.push(at + 2);
      }
      open = -1;
    } else if (!isSpace(next)) {
      open = at;
    }
  }
  if (inserts.length === 0) return line;
  // 前から順に組み立てる（差し込むたびに行を作り直すと、差し込みの数だけ行の長さぶんの時間が掛かる）
  const parts: string[] = [];
  let from = 0;
  for (const at of inserts.sort((a, b) => a - b)) {
    parts.push(line.slice(from, at), MARK);
    from = at;
  }
  parts.push(line.slice(from));
  return parts.join("");
}

/** 回答の Markdown に目印を足す。コードブロック（書いている途中で閉じていないものも）は触らない */
export function markCjkBold(markdown: string): string {
  if (!markdown.includes("**")) return markdown;
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const m = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
        return line;
      }
      if (m) {
        fence = m[1];
        return line;
      }
      return fixLine(line);
    })
    .join("\n");
}

function stripMarks(node: any): void {
  if (typeof node.value === "string" && node.value.includes(MARK)) node.value = node.value.split(MARK).join("");
  if (Array.isArray(node.children)) node.children.forEach(stripMarks);
}

/** markCjkBold の目印を、解析後の木から取り除く remark プラグイン */
export function remarkStripCjkBoldMarks() {
  return (tree: unknown) => stripMarks(tree);
}
