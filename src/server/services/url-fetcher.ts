// URL fetcher
// 外部 URL を取得し、HTML からタイトル・OGP・本文テキストを抽出する
// /api/wiki/fetch-url と /api/prov/ingest-url の両方から使う共通処理

import { parseHTML } from "linkedom";
import { BlockedTargetError, guardedFetch } from "./safe-fetch.js";
import { exceedsParseBudget } from "./html-prescan.js";

const USER_AGENT = "Graphium/1.0 (Knowledge Layer)";
const ACCEPT = "text/html,application/xhtml+xml,text/plain,application/pdf";
const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_TEXT_CHARS = 5000;
/** 読む HTML の上限。超えた分は読まずに、読めた分から抜き出す（失敗にはしない） */
const MAX_HTML_BYTES = 2 * 1024 * 1024;
/** 1 つのタグとして調べる長さの上限 */
const MAX_TAG_CHARS = 4096;
/** 要素の入れ子の上限。これより深い所は要素にしない（解析の時間が深さに応じて膨らむため） */
const MAX_NESTING_DEPTH = 2000;
/**
 * 書き直した HTML を読み込む前の確認の上限。深さは、包む html / body と上限の所の改行のぶんを余らせる。
 * 手間は「開いている要素の並びを動かす回数」の見積もり。要素が多くて深いふつうのページ
 *（20 万要素が平均の深さ 100 まで）は通し、深い所での開閉の繰り返しは、解析が数十ミリ秒のうちに断る。
 */
// 文字の節は、`<` の連打が実体参照の連打に書き直される形で数百万個になるので、数にも上限を置く
const PARSE_BUDGET = { maxDepth: MAX_NESTING_DEPTH + 8, maxWork: 40_000_000, maxTextNodes: 500_000 };

export type FetchedPage = {
  url: string;
  title: string;
  description: string;
  text: string;
  /** 取得時点の ISO 8601 */
  fetchedAt: string;
};

export type FetchPageError = {
  status: number;
  message: string;
  /** "PDF_URL" = 相手が PDF。画面側は PDF として読み直す（src/lib/pdf-url.ts と同じ値） */
  code?: "PDF_URL";
};

/**
 * URL を取得してプレーンテキスト + メタ情報を返す
 *
 * - PDF は未対応（明示エラー）
 * - script/style/nav/header/footer は除去
 * - 本文は maxTextChars で打ち切り（LLM コンテキスト節約）
 *
 * 正常時は FetchedPage を返し、失敗時は FetchPageError を throw する
 */
export async function fetchPageAsText(
  url: string,
  opts: { maxTextChars?: number } = {},
): Promise<FetchedPage> {
  const maxTextChars = opts.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS;

  let res: Response;
  try {
    // 利用者が指定する URL なので LAN は止めない。リンクローカルとクラウドのメタデータだけ、
    // リダイレクト先も含めて止める
    res = await guardedFetch(
      url,
      {
        headers: { "User-Agent": USER_AGENT, Accept: ACCEPT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
      "metadata-only",
    );
  } catch (err) {
    if (err instanceof BlockedTargetError) {
      if (err.reason === "unresolved") {
        throw { status: 500, message: err.message } satisfies FetchPageError;
      }
      throw { status: 403, message: err.message } satisfies FetchPageError;
    }
    const message = err instanceof Error ? err.message : "URL fetch failed";
    throw { status: 500, message } satisfies FetchPageError;
  }

  if (!res.ok) {
    throw {
      status: 400,
      message: `Fetch failed: ${res.status} ${res.statusText}`,
    } satisfies FetchPageError;
  }

  const contentType = res.headers.get("content-type") ?? "";

  if (contentType.includes("application/pdf")) {
    throw {
      status: 400,
      code: "PDF_URL",
      message:
        "Fetching PDF URLs directly is not supported. Paste the URL into a note as a PDF block, then run Ingest.",
    } satisfies FetchPageError;
  }

  const html = await readTextHead(res, MAX_HTML_BYTES);
  const { title, description, text } = extractFromHtml(html, maxTextChars);

  return {
    url,
    title,
    description,
    text,
    fetchedAt: new Date().toISOString(),
  };
}

/** 本文を先頭から maxBytes まで読む。残りは読まずに接続を切る */
async function readTextHead(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8");
  let out = "";
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    const part = value.subarray(0, maxBytes - total);
    total += part.byteLength;
    out += decoder.decode(part, { stream: true });
  }
  await reader.cancel().catch(() => undefined);
  return out + decoder.decode();
}

// タグの抜き出しは、外から来た HTML に対して入力の長さに比例する時間で終わらせる。
// 全文に後戻りする正規表現を当てず、タグの開始位置ごとに長さを区切った範囲だけを調べる。

/**
 * `<name` の位置ごとに、上限の長さまでの範囲（win）と、次の同じタグまでの長さ（own）を返す。
 * 値の中に同じタグ風の文字があるので、win は次の位置で区切らない。
 */
function* tagWindows(html: string, name: string): Generator<{ win: string; own: number }> {
  const re = new RegExp(`<${name}`, "gi");
  let start = re.exec(html)?.index;
  while (start !== undefined) {
    const next = re.exec(html)?.index;
    const from = start + name.length + 1;
    yield { win: html.slice(from, start + MAX_TAG_CHARS), own: (next ?? html.length) - from };
    start = next;
  }
}

function extractTitleTag(html: string): string {
  for (const { win, own } of tagWindows(html, "title")) {
    const open = win.indexOf(">");
    if (open < 0 || open >= own) continue;
    const end = win.indexOf("<", open + 1);
    if (end >= 0 && /^<\/title>/i.test(win.slice(end, end + 8))) return win.slice(open + 1, end).trim();
  }
  return "";
}

/**
 * `<meta {attr}="{value}" … content="…">`（attr が content より前）の content を返す。
 * 2 つの属性はどちらも最初の `>` より前に始まるものを見る。content の値は次の引用符まで。
 */
function extractMetaContent(html: string, attr: "property" | "name", value: string): string {
  const keyRe = new RegExp(`${attr}=["']${value}["']`, "i");
  for (const { win, own } of tagWindows(html, "meta")) {
    const close = win.indexOf(">");
    const end = close < 0 ? win.length : close;
    const key = keyRe.exec(win.slice(1, Math.min(end, own)));
    if (!key) continue;
    const head = win.slice(0, end);
    const from = 1 + key.index + key[0].length + 1;
    let found: string | null = null;
    const contentRe = /content=["']/gi;
    contentRe.lastIndex = from;
    const quoteRe = /["']/g;
    for (let m = contentRe.exec(head); m; m = contentRe.exec(head)) {
      quoteRe.lastIndex = m.index + m[0].length;
      const end = quoteRe.exec(win);
      if (end) found = win.slice(m.index + m[0].length, end.index);
    }
    if (found !== null) return found;
  }
  return "";
}

const VOID_ELEMENTS = new Set([
  "area", "base", "basefont", "br", "col", "command", "embed", "frame", "hr", "img", "input", "isindex", "keygen",
  "link", "meta", "param", "source", "track", "wbr",
]);
// 中をタグとして読まない要素
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title", "xmp"]);
// 開始タグが、開いている要素を先に閉じる組み合わせ。解析器（htmlparser2 の openImpliesClose）と同じ表にする。
// 表がずれると、閉じ忘れた `<p>` の後ろでこちらが足す `</p>` を解析器が空の段落として読み、本文の空行の数が変わる。
// 引くキーは外から来たタグ名なので Map にする（素のオブジェクトだと Object の持ち物に当たる）
const CLOSES_P = new Set(["p"]);
const CLOSES_FORM = new Set(["input", "option", "optgroup", "select", "button", "datalist", "textarea"]);
const CLOSES_DD_DT = new Set(["dd", "dt"]);
const CLOSES_RT_RP = new Set(["rt", "rp"]);
const CLOSES_TABLE_SECTION = new Set(["thead", "tbody"]);
const IMPLIED_CLOSE = new Map<string, ReadonlySet<string>>([
  ["tr", new Set(["tr", "th", "td"])], ["th", new Set(["th"])], ["td", new Set(["thead", "th", "td"])],
  ["body", new Set(["head", "link", "script"])], ["li", new Set(["li"])],
  ["option", new Set(["option"])], ["optgroup", new Set(["optgroup", "option"])],
  ["dd", CLOSES_DD_DT], ["dt", CLOSES_DD_DT], ["rt", CLOSES_RT_RP], ["rp", CLOSES_RT_RP],
  ["tbody", CLOSES_TABLE_SECTION], ["tfoot", CLOSES_TABLE_SECTION],
  ...["select", "input", "output", "button", "datalist", "textarea"].map((name) => [name, CLOSES_FORM] as const),
  ...[
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "address", "article", "aside", "blockquote", "details", "div", "dl",
    "fieldset", "figcaption", "figure", "footer", "form", "header", "hr", "main", "nav", "ol", "pre", "section",
    "table", "ul",
  ].map((name) => [name, CLOSES_P] as const),
]);

/** コメントがあった印（空のコメント） */
const COMMENT_MARK = "<!---->";

/** HTML がタグの中で空白として扱う文字（\s と違い、NBSP などは含めない） */
const isTagSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r";

/**
 * タグ名の直後から、タグを閉じる `>` を HTML の規則で探す（1 回の走査）。
 * 引用符は値の先頭にあるときだけ値の区切り。引用符の無い値は空白か `>` まで。
 * 自己終了は、値の外の `/` の直後に `>` が来たときだけ。
 */
function scanTag(html: string, from: number): { end: number; selfClosing: boolean } {
  let i = from;
  let hasName = false; // 直前に属性名があるか（値を始める `=` はこのときだけ）
  while (i < html.length) {
    const c = html[i]!;
    if (c === ">") return { end: i, selfClosing: false };
    if (c === "/") {
      if (html[i + 1] === ">") return { end: i + 1, selfClosing: true };
      hasName = false;
      i++;
    } else if (isTagSpace(c)) {
      i++;
    } else if (c === "=" && hasName) {
      hasName = false;
      i++;
      while (isTagSpace(html[i] ?? "")) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        i = close < 0 ? html.length : close + 1;
      } else {
        while (i < html.length && html[i] !== ">" && !isTagSpace(html[i]!)) i++;
      }
    } else {
      // 属性名。先頭の `=` と途中の引用符は名前の一部
      i++;
      while (i < html.length && !isTagSpace(html[i]!) && html[i] !== "/" && html[i] !== ">" && html[i] !== "=") i++;
      hasName = true;
    }
  }
  return { end: -1, selfClosing: false };
}

/**
 * 外から来た HTML を、解析器に渡せる正規の形に書き直す（1 回の走査）。
 * 出力に残すのは属性の無い開始・終了タグと本文だけで、入れ子は上限までにする。
 * 解析器の時間は深さと属性の量で膨らむため。生の HTML を解析器に直接渡すと、
 * こちらの数え方と解析器の読み方が食い違って上限が効かなくなる。
 */
function normalizeHtml(html: string): string {
  const out: string[] = [];
  const stack: { name: string; tag: string }[] = [];
  const open = new Map<string, number>();
  const pop = () => {
    const top = stack.pop();
    if (!top) return;
    open.set(top.name, (open.get(top.name) ?? 1) - 1);
    out.push(`</${top.tag}>`);
  };
  const text = (chunk: string) => {
    if (chunk) out.push(chunk.replace(/</g, "&lt;"));
  };
  /**
   * コメントがあった印を残す（中身は運ばない）。本文の取り出しは、コメントの位置で段落を分けてきた。
   * 続けては置かない（空行の数は 1 つでも変わらない。コメントを大量に並べても節を増やさない）
   */
  const mark = () => {
    if (out[out.length - 1] !== COMMENT_MARK) out.push(COMMENT_MARK);
  };
  /** from 以降の `>` の直後の位置。無ければ末尾 */
  const after = (token: string, from: number) => {
    const at = html.indexOf(token, from);
    return at < 0 ? html.length : at + token.length;
  };
  const nameRe = /[^ \t\n\f\r/>]*/y;
  /**
   * from 以降で最初の pattern（直後がタグ名の区切り）の位置。無ければ -1。
   * 前に見つけた位置を使い回す（from は増えるだけなので、走査の合計は入力の長さに比例する）。
   */
  const found = new Map<string, number>();
  const nextAt = (pattern: string, from: number) => {
    const cached = found.get(pattern);
    if (cached !== undefined && (cached < 0 || cached >= from)) return cached;
    const re = new RegExp(`${pattern}(?=[\\s/>])`, "gi");
    re.lastIndex = from;
    const at = re.exec(html)?.index ?? -1;
    found.set(pattern, at);
    return at;
  };
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt < 0) {
      text(html.slice(pos));
      break;
    }
    text(html.slice(pos, lt));
    if (html.startsWith("<!--", lt)) {
      mark();
      pos = after("-->", lt + 2);
      continue;
    }
    if (html.startsWith("<![CDATA[", lt)) {
      // HTML では CDATA もコメントとして読まれる（終わりは `]]>`）
      mark();
      pos = after("]]>", lt + 9);
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      pos = after(">", lt + 2);
      continue;
    }
    const closing = html[lt + 1] === "/";
    let nameStart = lt + (closing ? 2 : 1);
    // `</` の直後の空白は読み飛ばされる（`</ div>` は div の閉じタグ）
    if (closing) while (isTagSpace(html[nameStart] ?? "")) nameStart++;
    if (!/[a-zA-Z]/.test(html[nameStart] ?? "")) {
      if (closing) {
        // `</3…>` のような形はコメントとして読まれる（`</>` は何も残さない）
        if (nameStart < html.length && html[nameStart] !== ">") mark();
        pos = after(">", nameStart);
      } else {
        text("<");
        pos = lt + 1;
      }
      continue;
    }
    nameRe.lastIndex = nameStart;
    const rawName = nameRe.exec(html)?.[0] ?? "";
    const name = rawName.toLowerCase();
    const { end: tagEnd, selfClosing } = scanTag(html, nameStart + rawName.length);
    if (tagEnd < 0) break; // 閉じていないタグは捨てる
    pos = tagEnd + 1;
    const tag = /^[a-z][a-z0-9:_.-]*$/.test(name) ? name : "x";

    if (closing) {
      if (!open.get(name)) {
        if (name === "p" || name === "br") out.push("<br>");
        continue;
      }
      while (stack.length > 0) {
        const found = stack[stack.length - 1]?.name === name;
        pop();
        if (found) break;
      }
      continue;
    }
    // 閉じタグの要らない要素・中をタグとして読まない要素も、開いている要素を先に閉じる（`<p>…<hr>` など）
    const implied = IMPLIED_CLOSE.get(name);
    while (implied?.has(stack[stack.length - 1]?.name ?? "")) pop();
    if (VOID_ELEMENTS.has(name)) {
      out.push(`<${tag}>`);
      continue;
    }
    if (RAW_TEXT_ELEMENTS.has(name)) {
      // textarea・title・xmp は中の文字を本文に残すので、解析器が特別扱いしない名前に置き換えて運ぶ
      const outTag = name === "script" || name === "style" ? tag : "x";
      out.push(`<${outTag}>`);
      // 自己終了はブラウザの HTML の位置では開いたままになるので、終了タグがあれば中身を囲む。
      // ただし SVG・MathML の中と、XHTML の書き方と分かる場合（終了タグより前に、同じ名前の
      // 開始タグ・`</head>`・`<body` がある）は、その場で閉じる（後ろの本文を失わないため）
      let end = -1;
      const inForeign = selfClosing && (open.get("svg") || open.get("math"));
      if (!inForeign) end = nextAt(`</${name}`, pos);
      if (selfClosing && end >= 0) {
        const cut = [`<${name}`, "</head", "<body"].some((p) => {
          const at = nextAt(p, pos);
          return at >= 0 && at < end;
        });
        if (cut) end = -1;
      }
      if (!inForeign && (end >= 0 || !selfClosing)) {
        if (end < 0) end = html.length;
        // script・style の中身は本文にしないので運ばない
        // xmp の中は実体参照も読まれないので、& もそのままの文字として運ぶ
        if (outTag === "x") {
          const inner = html.slice(pos, end);
          text(name === "xmp" ? inner.replace(/&/g, "&amp;") : inner);
        }
        // 終了タグの終わりも、開始タグと同じ規則で探す
        const close = scanTag(html, end + name.length + 2).end;
        pos = close < 0 ? html.length : close + 1;
      }
      out.push(`</${outTag}>`);
      continue;
    }
    // 自己終了で閉じたことになるのは、`<svg/>`・`<math/>` と、その中の要素（`<path/>` など）だけ
    if (selfClosing && (name === "svg" || name === "math" || open.get("svg") || open.get("math"))) {
      out.push(`<${tag}></${tag}>`);
      continue;
    }
    // 上限より深い所は、要素にせず改行だけ残す（本文は落とさない）
    if (stack.length >= MAX_NESTING_DEPTH) {
      out.push("<br>");
      continue;
    }
    out.push(`<${tag}>`);
    stack.push({ name, tag });
    open.set(name, (open.get(name) ?? 0) + 1);
  }
  while (stack.length > 0) pop();
  return out.join("");
}

/** 本文テキストに含めない要素（実行物・装飾・ページの枠）。 */
const NON_CONTENT_SELECTOR = "script, style, noscript, template, nav, header, footer";

/**
 * HTML 文字列からタイトル・説明・本文を抽出する
 */
export function extractFromHtml(
  html: string,
  maxTextChars: number = DEFAULT_MAX_TEXT_CHARS,
): { title: string; description: string; text: string } {
  const titleTag = extractTitleTag(html);
  const ogTitle = extractMetaContent(html, "property", "og:title");
  const ogDescription = extractMetaContent(html, "property", "og:description");
  const metaDescription = extractMetaContent(html, "name", "description");

  // 本文は DOM（linkedom）で取り出す。正規表現でのタグ除去は `</script >` や
  // 入れ子で分断された形を取りこぼす。テキストノードを改行でつなぐので、
  // 「タグの位置で改行する」従来の見た目は保つ。エンティティは DOM がデコードする
  // （`&amp;lt;` は `&lt;` のまま。二重デコードしない）。
  // linkedom は文書の形をしていない断片を body に入れないので、包んでから解析する。
  const safeHtml = normalizeHtml(html);
  const docHtml = /<html[\s>]/i.test(safeHtml)
    ? safeHtml
    : `<!doctype html><html><head></head><body>${safeHtml}</body></html>`;
  // 読み込みが伸びる形は、本文を出さずに題と説明だけ返す
  let bodyText = exceedsParseBudget(docHtml, PARSE_BUDGET) ? "" : extractBodyText(docHtml);

  if (bodyText.length > maxTextChars) {
    bodyText = bodyText.slice(0, maxTextChars) + "\n\n[... truncated]";
  }

  return {
    title: ogTitle || titleTag,
    // title は trim() しているのに description はしていなかった非対称を無くす。
    // 空白だけの description（実質空）が呼び出し側の空判定をすり抜ける一次原因の 1 つ。
    description: (ogDescription || metaDescription).trim(),
    text: bodyText,
  };
}

/** 書き直した HTML を DOM にして、本文のテキストを取り出す */
function extractBodyText(docHtml: string): string {
  const { document: doc } = parseHTML(docHtml);
  for (const el of Array.from(doc.querySelectorAll(NON_CONTENT_SELECTOR))) el.remove();
  const root = doc.body ?? doc.documentElement;
  // 改行は要素の境目（開きと閉じ）にだけ入れる。linkedom はエンティティの位置で
  // テキストノードを分けることがあるので、テキスト同士の間には入れない。
  const texts: string[] = [];
  type WalkNode = { nodeType: number; nodeValue: string | null; childNodes: ArrayLike<unknown> };
  const walk = (node: WalkNode) => {
    if (node.nodeType === 3) {
      texts.push((node.nodeValue ?? "").replace(/\u00a0/g, " "));
      return;
    }
    texts.push("\n");
    for (const child of Array.from(node.childNodes)) walk(child as WalkNode);
    texts.push("\n");
  };
  if (root) for (const child of Array.from(root.childNodes)) walk(child as unknown as WalkNode);
  return texts
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
