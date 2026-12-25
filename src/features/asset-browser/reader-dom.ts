// Reader 本文を、画面（WebView）自身の HTML の読み方で清めてから DOM として差し込む。
//
// サーバーの解析器と画面の解析器は同じとは限らないので、サーバーの検査だけには頼らず、
// 表示する木そのものを画面側で検査する。
//
// ここでは WebView のパーサ（DOMParser。スクリプトは動かず、画像も取りに行かない）で読んだ木を
// 許可リストで清め、その木を文字列に戻さずに差し込む。検査した木と表示する木が同じなので、
// 読み方の差が入り込む余地が無い。サーバー側の検査は、応答を小さくし、画像を中継に向ける前段として残る。
//
// 規則（許可していないものは落とす）:
//   - 要素: 本文の組みに要る HTML・図に要る SVG・数式に要る MathML だけ。
//     一覧に無い HTML 要素は中身だけ残す。実行・読み込み・入力につながる要素と、
//     一覧に無い SVG / MathML は中身ごと落とす
//   - 属性: 要素の種類ごとの許可リスト。on*・class・data-*・name は残らない。
//     style は SVG の中の、外を読まず配置も変えないものと、foreignObject の中の HTML の
//     決まった性質（図の中の文字の位置と見た目）だけ
//   - id: 記事の id はすべて接頭辞つきの名前に付け替える（READER_ID_PREFIX）。
//     記事の id がアプリの画面の id や、window / document の名前と重なることが無くなる。
//     同じ記事の中の参照（#…・url(#…)・headers）も同じ名前に付け替える
//   - リンク: http / https / mailto と、同じ記事の中（#）だけ。記事の中の移動は href に書かず
//     控えの属性（READER_ANCHOR_ATTR）に持ち、画面の側が動かす（findReaderAnchorTarget）。
//     行き先の無い a・a の中の a・use が複製する範囲の a はリンクにしない（押した場所の
//     行き先が、画面の側の処理から 1 つに決まるようにする）
//   - 画像: サーバーが書き換えた image-proxy のパス（行き先は https）と data:image だけ。
//     画面が外のホストへ直接取りに行く画像は残らない
//
// 許可リストを広げるときは reader-dom.test.ts の「許可リストの外は残らない」を先に読むこと。

import { safeExternalHref } from "../../lib/safe-href";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

/** 記事の id に付ける接頭辞。アプリの id にも、スクリプトが読む名前にもならない形にする。 */
export const READER_ID_PREFIX = "rdr-";
/** 記事の中の移動先（# の後ろ）を控える属性。href には書かない。 */
export const READER_ANCHOR_ATTR = "data-reader-anchor";

/** サーバーが画像に書き込む中継のパス（url-reader.ts の IMAGE_PROXY_PATH と対）。 */
const PROXY_PREFIX = "/api/url/image-proxy?url=";
/** 読み込みを後回しにする画像の控え（reader-image-src.ts の loadDeferredImages が読む）。 */
const DEFERRED_PREFIX = "data-graphium-";

/** ブラウザのパーサが作る木の深さの上限（512）より少し上。超えた枝は落とす。 */
const MAX_DEPTH = 600;
/** id と、記事の中の移動先の長さの上限（符号化を解いた名前で数える）。 */
const MAX_NAME_LENGTH = 200;
/** 符号化されたままの長さの上限（日本語 1 文字は符号化すると 9 文字になる）。 */
const MAX_ENCODED_NAME_LENGTH = 2000;

/** 残す HTML 要素。 */
const HTML_ALLOWED = new Set([
  // 区切りと段落
  "div", "p", "span", "br", "hr", "wbr",
  "section", "article", "aside", "header", "footer", "main", "nav", "address", "hgroup",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "blockquote", "pre", "figure", "figcaption", "details", "summary",
  // リスト
  "ul", "ol", "li", "dl", "dt", "dd", "menu",
  // 表
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
  // 文字
  "a", "strong", "b", "em", "i", "u", "s", "strike", "del", "ins", "sub", "sup", "small", "big", "mark",
  "abbr", "cite", "q", "dfn", "time", "code", "kbd", "samp", "var", "tt", "bdi", "bdo",
  "ruby", "rt", "rp", "rb", "rtc", "center", "font",
  // 画像（picture の中の source は落ち、img だけが残る）
  "img", "picture",
]);

/**
 * 中身ごと落とす HTML 要素。子を残すと文字として見えてしまうもの（スクリプトやスタイルの本文・
 * 入力欄の値・埋め込みの代替の中身）と、実行・読み込み・送信につながるもの。
 * ここにも HTML_ALLOWED にも無い要素は、要素だけ外して中身を残す。
 */
const HTML_DROP = new Set([
  "script", "style", "template", "noscript", "noembed", "noframes",
  "iframe", "frame", "frameset", "object", "embed", "applet", "portal", "fencedframe", "param",
  "link", "meta", "base", "title", "head",
  "form", "input", "button", "textarea", "select", "option", "optgroup", "datalist", "keygen", "isindex",
  "audio", "video", "source", "track", "canvas", "map", "area", "bgsound", "slot",
]);

/** 中身を文字として pre に移す HTML 要素（古い書き方の整形済みテキスト）。 */
const HTML_AS_PRE = new Set(["xmp", "plaintext", "listing"]);

/** どの HTML 要素にも残す属性（id は別に扱う）。 */
const HTML_GLOBAL_ATTRS = new Set(["title", "lang", "dir"]);

/** 要素ごとに足して残す属性（値の検査は sanitizeHtmlAttrs）。a の href と img の src は別に扱う。 */
const HTML_TAG_ATTRS: Record<string, readonly string[]> = {
  img: ["alt", "width", "height"],
  td: ["colspan", "rowspan", "headers", "nowrap"],
  th: ["colspan", "rowspan", "headers", "scope", "abbr", "nowrap"],
  col: ["span", "width"],
  colgroup: ["span", "width"],
  ol: ["start", "reversed", "type"],
  ul: ["type"],
  li: ["value"],
  time: ["datetime"],
  details: ["open"],
};

/** 整数だけを受ける属性と上限。 */
const INT_ATTRS: Record<string, number> = {
  colspan: 1000,
  rowspan: 1000,
  span: 1000,
  start: 1_000_000,
  value: 1_000_000,
};

/** 大きさの属性と、px で書かれたときの上限。 */
const DIMENSION_ATTRS: Record<string, number> = {
  width: 10_000,
  height: 10_000,
};

/**
 * 大きさの属性の値を、画面の読み方でそろえる。画面は先頭の数だけを読み、すぐ後ろが % なら割合、
 * それ以外（`300px` の px など）は読み飛ばして px として扱う。読めない値（`auto` など）と
 * 大きすぎる値は null（属性を落とす。画面も読めない値は無いものとして扱う）
 */
function normalizeDimension(value: string, max: number): string | null {
  const m = /^(\d{1,6})(?:\.\d{1,6})?(%?)/.exec(value);
  if (!m) return null;
  const size = Number(m[1]);
  if (m[2]) return size <= 100 ? `${size}%` : "100%";
  return size <= max ? String(size) : null;
}

/** 残す SVG 要素（HTML のパーサが直した大文字小文字の形）。動き・filter・fe* は残さない。 */
const SVG_ALLOWED = new Set([
  "svg", "g", "defs", "symbol", "use", "title", "desc", "switch",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "textPath",
  "linearGradient", "radialGradient", "stop", "pattern", "clipPath", "mask", "marker",
  "image", "a", "foreignObject",
]);

/** 残す SVG の属性（小文字にして比べる）。id と href の類は別に扱う。 */
const SVG_ATTRS = new Set([
  "xmlns", "xmlns:xlink", "xml:space", "version", "viewbox", "preserveaspectratio",
  "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "d", "points", "pathlength", "transform", "dx", "dy", "rotate", "textlength", "lengthadjust",
  "startoffset", "method", "spacing", "side",
  "gradientunits", "gradienttransform", "spreadmethod", "fx", "fy", "fr", "offset",
  "patternunits", "patterncontentunits", "patterntransform",
  "clippathunits", "maskunits", "maskcontentunits",
  "markerunits", "markerwidth", "markerheight", "refx", "refy", "orient",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "opacity", "color",
  "stop-color", "stop-opacity", "font-family", "font-size", "font-weight", "font-style", "font-variant",
  "font-stretch", "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift",
  "letter-spacing", "word-spacing", "text-decoration", "writing-mode", "direction", "unicode-bidi",
  "visibility", "display", "overflow", "clip-path", "clip-rule", "mask",
  "marker-start", "marker-mid", "marker-end", "vector-effect", "shape-rendering", "text-rendering",
  "image-rendering", "color-interpolation", "paint-order", "systemlanguage",
  "role", "aria-label", "aria-hidden",
  "style",
]);

/** 残す MathML 要素（表示用だけ。annotation-xml・maction・mglyph は残さない）。 */
const MATHML_ALLOWED = new Set([
  "math", "mrow", "mi", "mn", "mo", "mtext", "mspace", "ms", "mfrac", "msqrt", "mroot", "mstyle",
  "merror", "mpadded", "mphantom", "mfenced", "menclose", "msub", "msup", "msubsup",
  "munder", "mover", "munderover", "mmultiscripts", "mprescripts", "none",
  "mtable", "mtr", "mlabeledtr", "mtd", "semantics", "annotation",
]);

/** 残す MathML の属性（小文字にして比べる）。id は別に扱う。href と style は残さない。 */
const MATHML_ATTRS = new Set([
  "xmlns", "display", "displaystyle", "mathvariant", "mathsize", "mathcolor", "mathbackground", "dir",
  "scriptlevel", "form", "fence", "separator", "lspace", "rspace", "stretchy", "symmetric", "maxsize", "minsize",
  "largeop", "movablelimits", "accent", "accentunder", "linethickness", "numalign", "denomalign", "bevelled",
  "notation", "columnalign", "rowalign", "columnspacing", "rowspacing", "columnlines", "rowlines", "frame",
  "framespacing", "columnspan", "rowspan", "width", "height", "depth", "voffset", "open", "close", "separators",
  "subscriptshift", "superscriptshift", "encoding", "alttext", "align",
]);

/** 外を読みに行く CSS の値（url(#id) だけは同じ文書の中なので通す）。url-reader.ts の同名の式と同じ。 */
const REMOTE_URL_FUNC_RE = /url\(\s*['"]?(?!#)|(?:-webkit-)?image-set\(|(?:^|[:,(])\s*image\(/i;
/**
 * foreignObject の中の HTML の style に残す性質（図の中の文字の位置と見た目を決めるものだけ）。
 * 重なりや変形を作る性質（position・z-index・transform・filter・content・cursor）は入れない。
 */
const FOREIGN_STYLE_PROPS = [
  "display", "flex-direction", "flex-wrap", "flex-grow", "flex-shrink", "flex-basis",
  "align-items", "align-self", "justify-content",
  "width", "height", "min-width", "min-height", "max-width", "max-height",
  "font-size", "font-family", "font-weight", "font-style", "color", "background-color",
  "text-align", "line-height", "white-space", "overflow-wrap", "word-wrap", "word-break",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
  "padding-inline-start", "padding-inline-end", "padding-block-start", "padding-block-end",
  "margin-top", "margin-right", "margin-bottom", "margin-left",
  "margin-inline-start", "margin-inline-end", "margin-block-start", "margin-block-end",
  "vertical-align", "text-decoration", "text-decoration-line", "text-decoration-style",
  "text-decoration-color", "text-decoration-thickness", "box-sizing",
  "overflow", "overflow-x", "overflow-y",
] as const;
/** 上の性質でも、外を読む・式を計算する・隠し書きになりうる値は残さない。 */
const FOREIGN_STYLE_VALUE_RE = /url\(|image\(|image-set\(|var\(|expression|@|\\|</i;
/** overflow に残す値（中身を送れる形にはしない）。 */
const FOREIGN_OVERFLOW_RE = /^(?:visible|hidden)(?: (?:visible|hidden))?$/;
/** 同じ文書の中を指す url(#id)。id の付け替えに合わせて書き直す。 */
const LOCAL_URL_REF_RE = /url\(\s*#([^'")\s]+)(\s*\))?/gi;
/** 付け替えた id を指していない url(。書き直しのあとに残っていたら、その属性は落とす。 */
const FOREIGN_URL_REF_RE = new RegExp(`url\\((?!#${READER_ID_PREFIX})`, "i");
/** 残さない style の中身（外の読み込み・配置の変更・エスケープでの隠し書き）。 */
const DANGEROUS_STYLE_RE = /\\|url\(|expression|@import|position|z-index|behavior|binding/i;
/** 空白と制御文字。 */
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0020\u007f-\u009f]/;

export type ReaderDomOptions = {
  /**
   * image-proxy を叩ける基底（apiBase() の戻り値。Web は "/api"、デスクトップは http://127.0.0.1:3001/api）。
   * null のときは画像を読み込まず、控えの属性に移す（中核が画面と同じプロセスにあるとき）。
   */
  imageBase: string | null;
};

/**
 * URL として読まれるときの形（タブと改行を除き、前後の空白と制御文字を落とす）。
 * 判定にだけ使う。画像の中身が変わらないよう、書き込むのは元の値。
 */
function asUrlParserReads(value: string): string {
  const joined = value.replace(/[\t\n\r]+/g, "");
  // 端の除去は正規表現にしない（途中に空白が長く続く値で、時間が長さの 2 乗になる）
  let start = 0;
  let end = joined.length;
  while (start < end && joined.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && joined.charCodeAt(end - 1) <= 0x20) end -= 1;
  return joined.slice(start, end);
}

/** 符号化を解く。解けない値は null。 */
function decodeName(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** 記事の id・参照に使える名前か（空・長すぎ・空白や制御文字を含むものは使わない）。 */
function isUsableName(value: string): boolean {
  if (!value || value.length > MAX_ENCODED_NAME_LENGTH || CONTROL_RE.test(value)) return false;
  return (decodeName(value) ?? value).length <= MAX_NAME_LENGTH;
}

/** id を接頭辞つきの名前に付け替える。使えない値なら落とす。 */
function applyId(el: Element): void {
  const raw = el.getAttribute("id");
  if (raw === null) return;
  const value = raw.trim();
  if (isUsableName(value)) el.setAttribute("id", `${READER_ID_PREFIX}${value}`);
  else el.removeAttribute("id");
}

/**
 * url(#id) を付け替えた id に向け直す。閉じ括弧の無い参照は読んだ所まで飛ばす
 * （開きが並ぶ属性値で、時間が長さの 2 乗にならないように）。
 */
export function rewriteLocalUrlRefs(value: string): string {
  const re = new RegExp(LOCAL_URL_REF_RE);
  let out = "";
  let copied = 0;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m[2] === undefined) {
      // 末尾の "url(" から次の一致が始まることがあるので、その 4 字だけ戻る
      re.lastIndex = Math.max(m.index + 1, re.lastIndex - "url(".length);
      continue;
    }
    out += `${value.slice(copied, m.index)}url(#${READER_ID_PREFIX}${m[1]})`;
    copied = re.lastIndex;
  }
  return out + value.slice(copied);
}

/** `<img>` にそのまま置ける data: の画像か。 */
function isDataImage(value: string): boolean {
  return /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(
    asUrlParserReads(value),
  );
}

/** サーバーが書き換えた中継のパスで、行き先が https のものか。 */
function isProxiedHttpsImage(value: string): boolean {
  if (!value.startsWith(PROXY_PREFIX)) return false;
  try {
    return new URL(decodeURIComponent(value.slice(PROXY_PREFIX.length))).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * 画像の参照を検査して書き込む。残せないときは false（呼び出し側が要素ごと落とす）。
 * attr は HTML の img なら "src"、SVG の image なら "href"。呼ぶ前に元の属性は外しておく
 * （読み込みを遅らせる指定より後ろに参照が並ぶようにするため）。
 */
function applyImageSource(el: Element, attr: "src" | "href", raw: string, opts: ReaderDomOptions): boolean {
  if (isDataImage(raw)) {
    // 整えた値は書き込まない（符号化していない SVG は、空白を落とすと壊れる）
    el.setAttribute(attr, raw);
    return true;
  }
  if (!isProxiedHttpsImage(raw)) return false;
  if (opts.imageBase === null) {
    el.setAttribute(`${DEFERRED_PREFIX}${attr}`, raw);
  } else {
    // サーバーのパスは "/api" 始まり。基底（apiBase()）も "/api" で終わるので、その分を差し替える
    el.setAttribute(attr, `${opts.imageBase}${raw.slice("/api".length)}`);
  }
  return true;
}

/** リンクの行き先を検査して書き込む。残せないときは属性を落とす（文字は残る）。 */
function applyLink(el: Element, isHtml: boolean): void {
  const raw = (el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "").trim();
  el.removeAttribute("href");
  el.removeAttribute("xlink:href");
  if (!raw) return;
  if (raw.startsWith("#")) {
    // 同じ記事の中の移動。行き先は控えの属性に持ち、href はアプリの画面を動かさない形にする
    const name = raw.slice(1);
    if (isUsableName(name) && decodeName(name) !== null) {
      el.setAttribute("href", "#");
      el.setAttribute(READER_ANCHOR_ATTR, name);
    }
    return;
  }
  const safe = safeExternalHref(raw);
  if (!safe) return;
  el.setAttribute("href", safe);
  if (isHtml) {
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
  }
}

/**
 * foreignObject の中の HTML の style を、決まった性質だけにして返す。
 * 値は CSS の読み方（CSSOM）で読むので、書き方の揺れは残らない。
 */
function filterForeignStyle(doc: Document, raw: string): string {
  const probe = doc.createElement("div");
  probe.setAttribute("style", raw);
  const kept: string[] = [];
  for (const prop of FOREIGN_STYLE_PROPS) {
    const value = probe.style.getPropertyValue(prop);
    if (!value || FOREIGN_STYLE_VALUE_RE.test(value)) continue;
    if (prop.startsWith("overflow") && prop !== "overflow-wrap" && !FOREIGN_OVERFLOW_RE.test(value)) continue;
    kept.push(`${prop}: ${value}`);
  }
  return kept.join("; ");
}

/** リストの type に残す値。ol は番号の種類、ul は印の形（古い書き方。画面はどちらも見た目に使う）。 */
function isKnownListType(tag: string, value: string): boolean {
  return tag === "ul" ? /^(?:disc|circle|square|none)$/i.test(value.trim()) : /^[1aAiI]$/.test(value);
}

function sanitizeHtmlAttrs(el: Element, tag: string, inForeignObject: boolean): void {
  const extra = HTML_TAG_ATTRS[tag] ?? [];
  const style = inForeignObject ? el.getAttribute("style") : null;
  for (const name of el.getAttributeNames()) {
    const lower = name.toLowerCase();
    if (lower === "id") continue;
    if (!HTML_GLOBAL_ATTRS.has(lower) && !extra.includes(lower)) {
      el.removeAttribute(name);
      continue;
    }
    const value = el.getAttribute(name) ?? "";
    const trimmed = value.trim();
    if (lower === "dir" && !/^(?:ltr|rtl|auto)$/i.test(trimmed)) el.removeAttribute(name);
    else if (lower === "lang" && !/^[A-Za-z0-9-]{1,35}$/.test(trimmed)) el.removeAttribute(name);
    else if (lower === "type" && !isKnownListType(tag, value)) el.removeAttribute(name);
    else if (lower === "nowrap" && value !== "") el.setAttribute(name, "");
    else if (lower === "scope" && !/^(?:row|col|rowgroup|colgroup)$/i.test(trimmed)) el.removeAttribute(name);
    else if (lower === "headers") {
      // 見出しセルの id を指す。id の付け替えに合わせる
      const names = trimmed.split(/\s+/).filter(isUsableName).slice(0, 50);
      if (names.length > 0) el.setAttribute(name, names.map((n) => `${READER_ID_PREFIX}${n}`).join(" "));
      else el.removeAttribute(name);
    } else if (lower in INT_ATTRS) {
      if (!/^-?\d{1,9}$/.test(trimmed) || Math.abs(Number(trimmed)) > INT_ATTRS[lower]) el.removeAttribute(name);
    } else if (lower in DIMENSION_ATTRS) {
      const size = normalizeDimension(trimmed, DIMENSION_ATTRS[lower]);
      if (size === null) el.removeAttribute(name);
      else if (size !== value) el.setAttribute(name, size);
    }
  }
  if (style !== null) {
    const kept = filterForeignStyle(el.ownerDocument, style);
    if (kept) el.setAttribute("style", kept);
  }
  applyId(el);
}

function sanitizeSvgAttrs(el: Element): void {
  for (const name of el.getAttributeNames()) {
    const lower = name.toLowerCase();
    // id と href の類は別に扱う
    if (lower === "id" || lower === "href" || lower === "xlink:href") continue;
    if (!SVG_ATTRS.has(lower)) {
      el.removeAttribute(name);
      continue;
    }
    const value = el.getAttribute(name) ?? "";
    if (value.includes("\\") || REMOTE_URL_FUNC_RE.test(value)) {
      el.removeAttribute(name);
      continue;
    }
    if (lower === "style") {
      if (DANGEROUS_STYLE_RE.test(value)) el.removeAttribute(name);
      continue;
    }
    if (/url\(/i.test(value)) {
      const rewritten = rewriteLocalUrlRefs(value);
      if (FOREIGN_URL_REF_RE.test(rewritten)) el.removeAttribute(name);
      else el.setAttribute(name, rewritten);
    }
  }
  applyId(el);
}

function sanitizeMathAttrs(el: Element): void {
  for (const name of el.getAttributeNames()) {
    const lower = name.toLowerCase();
    if (lower === "id") continue;
    const value = el.getAttribute(name) ?? "";
    if (!MATHML_ATTRS.has(lower) || value.includes("\\") || /url\(/i.test(value)) el.removeAttribute(name);
  }
  applyId(el);
}

/** 要素だけ外して、清め済みの子をその場所に残す。 */
function unwrap(el: Element, parent: Node): void {
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

function sanitizeHtmlElement(
  el: Element,
  parent: Node,
  opts: ReaderDomOptions,
  depth: number,
  inForeignObject: boolean,
): void {
  const tag = el.localName.toLowerCase();
  if (HTML_DROP.has(tag)) {
    parent.removeChild(el);
    return;
  }
  if (HTML_AS_PRE.has(tag)) {
    const pre = el.ownerDocument.createElement("pre");
    pre.textContent = el.textContent ?? "";
    parent.replaceChild(pre, el);
    return;
  }
  sanitizeChildren(el, opts, depth + 1, inForeignObject);
  if (!HTML_ALLOWED.has(tag)) {
    unwrap(el, parent);
    return;
  }
  if (tag === "a") {
    // 行き先は、属性を絞る前の値で決める
    const href = el.getAttribute("href");
    sanitizeHtmlAttrs(el, tag, inForeignObject);
    if (href !== null) {
      el.setAttribute("href", href);
      applyLink(el, true);
    }
    return;
  }
  if (tag === "img") {
    const src = el.getAttribute("src") ?? "";
    sanitizeHtmlAttrs(el, tag, inForeignObject);
    // 読み込みを遅らせる指定を、参照より先に並べる（複製のときに先に読み込みが始まらないように）
    el.setAttribute("loading", "lazy");
    el.setAttribute("referrerpolicy", "no-referrer");
    el.setAttribute("decoding", "async");
    if (!applyImageSource(el, "src", src, opts)) parent.removeChild(el);
    return;
  }
  sanitizeHtmlAttrs(el, tag, inForeignObject);
}

function sanitizeSvgElement(
  el: Element,
  parent: Node,
  opts: ReaderDomOptions,
  depth: number,
  inForeignObject: boolean,
): void {
  const tag = el.localName;
  if (!SVG_ALLOWED.has(tag)) {
    parent.removeChild(el);
    return;
  }
  sanitizeChildren(el, opts, depth + 1, inForeignObject || tag === "foreignObject");
  const href = (el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "").trim();
  sanitizeSvgAttrs(el);
  if (tag === "a") {
    applyLink(el, false);
    return;
  }
  el.removeAttribute("href");
  el.removeAttribute("xlink:href");
  if (tag === "image") {
    if (!applyImageSource(el, "href", href, opts)) parent.removeChild(el);
    return;
  }
  // use / textPath / グラデーションの継承など。同じ記事の中の参照だけ、付け替えた id に向けて残す。
  // % を含む use の参照は残さない。どの id を複製するかの読み方がブラウザごとに違い、
  // normalizeLinks の判定と食い違うため
  if (href.startsWith("#") && isUsableName(href.slice(1)) && !(tag === "use" && href.includes("%"))) {
    el.setAttribute("href", `#${READER_ID_PREFIX}${href.slice(1)}`);
  }
}

function sanitizeChildren(parent: Node, opts: ReaderDomOptions, depth: number, inForeignObject: boolean): void {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3) continue; // 文字
    if (child.nodeType !== 1 || depth > MAX_DEPTH) {
      // コメント・CDATA・処理命令・深すぎる枝
      parent.removeChild(child);
      continue;
    }
    const el = child as Element;
    const ns = el.namespaceURI;
    if (ns === HTML_NS) {
      sanitizeHtmlElement(el, parent, opts, depth, inForeignObject);
    } else if (ns === SVG_NS) {
      sanitizeSvgElement(el, parent, opts, depth, inForeignObject);
    } else if (ns === MATHML_NS && MATHML_ALLOWED.has(el.localName)) {
      sanitizeChildren(el, opts, depth + 1, inForeignObject);
      sanitizeMathAttrs(el);
    } else {
      // 一覧に無い MathML と、知らない名前空間
      parent.removeChild(el);
    }
  }
}

/** リンクにするための属性。リンクでなくすときに外す。 */
const LINK_ATTRS = ["href", "xlink:href", "target", "rel", READER_ANCHOR_ATTR];

/** SVG の文字の組の中にあるか（中の入れ物を g にすると文字が出なくなる）。 */
function isInSvgText(el: Element): boolean {
  for (let p = el.parentElement; p && p.namespaceURI === SVG_NS; p = p.parentElement) {
    if (p.localName === "text" || p.localName === "tspan" || p.localName === "textPath") return true;
  }
  return false;
}

/**
 * a をリンクでなくす。中身は残す。id などの属性が残るときは、リンクでない入れ物に移し替える
 * （記事内の移動先と、図の形を保つため）。
 */
function demoteAnchor(a: Element): void {
  const parent = a.parentNode;
  if (!parent) return;
  for (const name of LINK_ATTRS) a.removeAttribute(name);
  if (a.attributes.length === 0) {
    unwrap(a, parent);
    return;
  }
  const tag = a.namespaceURI === SVG_NS ? (isInSvgText(a) ? "tspan" : "g") : "span";
  const box = a.ownerDocument.createElementNS(a.namespaceURI, tag);
  for (const attr of Array.from(a.attributes)) box.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  while (a.firstChild) box.appendChild(a.firstChild);
  parent.replaceChild(box, a);
}

/** 自分か祖先が、条件に合うか。 */
function selfOrAncestor(el: Element, test: (node: Element) => boolean): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (test(node)) return true;
  }
  return false;
}

/**
 * リンクを、押した場所から上へたどって行き先が 1 つに決まる形にそろえる。
 * 残すのは、行き先があり、ほかのリンクの中でなく、use が複製する範囲にも無い a だけ
 * （use の複製の中のリンクは、クリックを受ける側から見えない）。
 */
function normalizeLinks(root: Element): void {
  const cloned = new Set<string>();
  for (const use of Array.from(root.querySelectorAll("use"))) {
    // 清めたあとの参照は、% を含まない "#名前" の形だけ
    const href = use.getAttribute("href");
    if (href) cloned.add(href.slice(1));
  }
  // 文書の順（外側が先）に見る。残った祖先の a は、行き先を持つものだけになる
  for (const a of Array.from(root.querySelectorAll("a"))) {
    const nested = a.parentElement !== null && selfOrAncestor(a.parentElement, (node) => node.localName === "a");
    const isCloned = cloned.size > 0 && selfOrAncestor(a, (node) => cloned.has(node.getAttribute("id") ?? ""));
    if (!a.hasAttribute("href") || nested || isCloned) demoteAnchor(a);
  }
}

/**
 * Reader 本文の HTML を清めた DOM の断片にして返す。
 * 返した断片は、そのまま画面の要素に入れる（文字列に戻して innerHTML に入れない）。
 *
 * @param html サーバーの /api/url/reader が返した本文
 * @param opts 画像の参照の解決のしかた
 * @param targetDoc 断片を作る文書（既定は画面の document）
 */
export function buildReaderFragment(
  html: string,
  opts: ReaderDomOptions,
  targetDoc: Document = document,
): DocumentFragment {
  // 明示の <body> の後では、パーサは frameset を無視し、head 向けの要素もその場に置く。
  // 清めるのは body の中だけで、それ以外に置かれたものは使わない
  const parsed = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  sanitizeChildren(parsed.body, opts, 0, false);
  normalizeLinks(parsed.body);
  const fragment = targetDoc.createDocumentFragment();
  for (const node of Array.from(parsed.body.childNodes)) {
    fragment.appendChild(targetDoc.importNode(node, true));
  }
  return fragment;
}

/**
 * 記事の中のリンクの移動先を、記事の中から探す。
 * 画面のアドレスのハッシュはアプリの画面切り替えに使っているので、記事のリンクでは書き換えない。
 *
 * @param root 記事を差し込んだ要素
 * @param name リンクが控えている移動先（READER_ANCHOR_ATTR の値。# は含まない）
 */
export function findReaderAnchorTarget(root: ParentNode, name: string): Element | null {
  if (!name) return null;
  const names = [name];
  try {
    const decoded = decodeURIComponent(name);
    if (decoded !== name) names.push(decoded);
  } catch {
    // 復号できない値はそのまま探す
  }
  const ids = names.map((n) => `${READER_ID_PREFIX}${n}`);
  for (const el of Array.from(root.querySelectorAll("[id]"))) {
    if (ids.includes(el.getAttribute("id") ?? "")) return el;
  }
  return null;
}
