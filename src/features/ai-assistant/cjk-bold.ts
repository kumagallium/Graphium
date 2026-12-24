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

/** インラインコードの範囲（`…`）。中の `**` は数えない */
function inlineCodeRanges(line: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const m of line.matchAll(/(`+)[\s\S]*?[^`]\1(?!`)/g)) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

/** 1 行の中で対になる `**` を探し、解析されない側にだけ目印を足す */
function fixLine(line: string): string {
  if (!line.includes("**")) return line;
  const codes = inlineCodeRanges(line);
  const inserts: number[] = [];
  let open = -1;
  for (const m of line.matchAll(/(?<![*\\])\*\*(?!\*)/g)) {
    const at = m.index;
    if (codes.some(([s, e]) => at >= s && at < e)) continue;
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
  let out = line;
  for (const at of inserts.sort((a, b) => b - a)) out = out.slice(0, at) + MARK + out.slice(at);
  return out;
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
