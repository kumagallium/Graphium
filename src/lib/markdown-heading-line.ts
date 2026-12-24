// Markdown の見出しの行（`# 題`）を読む。
//
// `/^(#{1,3})\s+(.+?)\s*$/` と同じものを拾うが、1 本の正規表現にはしない。題の中に長い空白があると
// `.+?` と `\s*$` が 1 文字ごとにやり直しになり、長さの 2 乗の時間が掛かって画面や保存が止まるため、
// 端から切り出す。
// save.mjs（scripts/claude-code-skill/save-to-graphium）に同じ関数の写しがある。片方を変えたらもう片方も直す。

/** 見出しの行なら段と題を返す。そうでない行（`#` だけ・`#題` など）は null */
export function parseHeadingLine(line: string, maxLevel = 3): { level: number; text: string } | null {
  let level = 0;
  while (line[level] === "#") level += 1;
  if (level < 1 || level > maxLevel) return null;
  if (!/\s/.test(line.charAt(level))) return null;
  const rest = line.slice(level + 1);
  // 題が空白だけのときは、空白 1 文字の題にする（元の正規表現と同じ）
  const text = rest.trim() || rest.replace(/[\n\r\u2028\u2029]/g, "").slice(-1);
  if (!text || /[\n\r\u2028\u2029]/.test(text)) return null;
  return { level, text };
}

/**
 * `## 題 ##` のように、頭の字下げ（空白 3 つまで）と末尾の # を許す見出しの行を読む。
 * `/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/` と同じものを拾う（この書き方は、長い空白で 3 乗の時間が掛かる）。
 */
export function parseClosedHeadingLine(line: string): { level: number; text: string } | null {
  const heading = line.replace(/^\s{0,3}/, "");
  let level = 0;
  while (heading[level] === "#") level += 1;
  if (level < 1 || level > 6 || !/\s/.test(heading.charAt(level))) return null;
  const rest = heading.slice(level + 1);
  const body = rest.trim();
  // 題が空白だけのときは空白 1 文字、# だけのときは # 1 文字を題にする（元の正規表現と同じ）
  if (!body) {
    const blank = rest.replace(/[\n\r\u2028\u2029]/g, "").slice(-1);
    return blank ? { level, text: blank } : null;
  }
  let end = body.length;
  while (end > 0 && body[end - 1] === "#") end -= 1;
  const text = body.slice(0, end).trimEnd() || "#";
  return /[\n\r\u2028\u2029]/.test(text) ? null : { level, text };
}
