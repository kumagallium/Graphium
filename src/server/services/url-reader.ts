// URL Reader Mode (PR3-d)
// @mozilla/readability + linkedom で URL を「読める形」に変換して返す。
// PDF Quote-to-Memo (PR2 #339) と対称な体験を URL アセットに与えるための
// バックエンド。/api/url/reader から呼ばれる。
//
// url-fetcher.ts とは独立した経路:
//   - url-fetcher.ts: LLM ingest 用の軽量パス。タイトル + プレーンテキスト + 抜粋
//   - url-reader.ts: Reader View 用。Readability で本文 HTML を抽出し、選択 →
//     Memo 化のために textContent も一緒に返す
//
// linkedom を使う理由: jsdom はパッケージ内部資産（default-stylesheet.css /
// data/patch.json 等）をランタイムで読み込むため、esbuild の ESM single-file
// bundle に載せると sidecar 起動時に確実にクラッシュする（0.9.2 で実害発生）。
// linkedom は ESM ネイティブ・依存資産ゼロで bundle 可能。Readability が要求
// する DOM インタフェースは linkedom 側で満たされている。

import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
// 属性の & を実体参照にして書き出す（抽出が本文を書き出して読み直しても、確かめた値が変わらないように）
import "./linkedom-attr-escape.js";
import { BlockedTargetError, guardedFetch } from "./safe-fetch.js";
import { BodyTooLargeError, readTextCapped } from "./read-capped.js";
import { exceedsParseBudget } from "./html-prescan.js";
import { host } from "../host/index.js";
import { DeadlineExceededError } from "../host/deadline.js";
import { isClobberingId } from "../../lib/clobber-id";

// 多くのサイトは "Graphium/1.0" のような非ブラウザ UA を素で 403 にする。
// 現実的なブラウザ UA + 充実した Accept ヘッダにして互換性を上げる
// （Reader 系サービスの慣例。ただし Cloudflare 等の JS チャレンジは UA では突破できない）。
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const ACCEPT_LANGUAGE = "en-US,en;q=0.9";
const FETCH_TIMEOUT_MS = 15_000;
/** 読む HTML の大きさの上限。時間切れだけでは縛れない（速い相手は時間内に何百 MB も送れる）。 */
const READER_MAX_HTML_BYTES = 8 * 1024 * 1024;
/** 形ごとの上限で止まらない重いページを、抽出にかける時間で止める。遅い端末でも、正しい大きなページを断らない長さにする */
const READER_SOFT_DEADLINE_MS = 12_000;
const READER_HARD_DEADLINE_MS = 15_000;
/** 抽出の中の関数を何回呼ぶごとに時計を読むか（2 のべき） */
const READER_CLOCK_INTERVAL = 256;
/**
 * URL のホストの部分（ユーザー名・ポートを含む）と <base href> の長さの上限。長い値は変換が重いので、
 * 超える値は new URL に渡さない
 */
const READER_MAX_URL_HOST_CHARS = 320;
const READER_MAX_BASE_HREF_CHARS = 4096;
/** ホストの部分を取り出しにくい形（http: の後ろに // が無い）で、これより長い値も渡さない */
const READER_MAX_AMBIGUOUS_URL_CHARS = 2048;
/** 箇条書き 1 つの項目の数の上限 */
const READER_MAX_LIST_ITEMS = 50_000;
/** Readability の遅延読み込みの画像が、値を srcset に写すかの判定（版を上げたら合わせる） */
const LAZY_SRCSET_VALUE_RE = /\.(jpg|jpeg|png|webp)\s+\d/;
/** 値がそのまま URL として読まれうる属性 */
const URL_VALUE_ATTRS = new Set(["href", "src", "poster", "xlink:href", "data-src", "data-original"]);
/** http(s) などの、ホストを持ち `\` を `/` と同じに読むスキーム */
const SPECIAL_SCHEMES = new Set(["http", "https", "ws", "wss", "ftp", "file"]);

/**
 * 記事として扱う木の深さ・要素数・深さの合計（各要素の深さを足したもの）の上限。抽出の手間は、深さと
 * 要素の数で大きくなる。ふつうの記事の深さは 100 に届かない。要素数は大きな表（1 万行を超える）が
 * 読める大きさにしてある。超えるページは記事として読まない。
 *
 * 文字の量と深さの組み合わせにも上限を置く（深さ 20 で約 250 万字まで）。
 */
const READER_MAX_TREE_DEPTH = 256;
const READER_MAX_ELEMENTS = 150_000;
const READER_MAX_DEPTH_SUM = 1_500_000;
const READER_MAX_TEXT_WEIGHT = 1_000_000_000;
/** 要素ごとの「深さ × 属性の数」の合計の上限。抽出は祖先ごとに属性の節もたどる。 */
const READER_MAX_ATTR_WEIGHT = 12_000_000;
/**
 * 抽出は、同じ親に並ぶ中から本文を 1 つ拾うたびに、親の子の一覧を作り直す。そのため「拾われうる子の数 ×
 * 子の数」の合計に上限を置く（短い段落が 1 万個並ぶと約 2 秒。大きな表の短い行は拾われないので数えない）。
 */
const READER_MAX_SIBLING_WORK = 100_000_000;
/** リンクと画像の数の上限。抽出は 1 つずつ URL を解決して調べるので、ほかの要素より時間がかかる */
const READER_MAX_LINKS_AND_IMAGES = 60_000;
/**
 * 要素がこれより多いページは、抽出のやり直しを 1 回までにする（Readability は本文が 500 字に満たないと、
 * 条件を緩めて最大 3 回やり直し、時間が数倍になる）。1 回はやり直さないと、sidebar などの名前の枠に包まれた
 * 本文が丸ごと欠けたまま成功になる。
 */
const READER_MAX_RETRY_ELEMENTS = 30_000;
/**
 * 相対 URL を絶対 URL にした結果の文字数の上限（見積もり）。長い <base href> があると、短いリンクの 1 本ずつが
 * その長さになり、メモリが足りなくなる。
 */
const READER_MAX_RESOLVED_URL_CHARS = 16_000_000;
/** URL を解決するたびに base の全体が読み直される。その合計の上限（絶対 URL のリンクでも掛かる） */
const READER_MAX_BASE_PARSE_CHARS = 1_000_000_000;
/** figure の属性のうち、画像の URL に見えるものを残す数。抽出は 1 個ごとに figure の中を調べ直す */
const READER_MAX_FIGURE_IMAGE_ATTRS = 4;
/** meta の property / name / itemprop の長さの上限（長すぎる値は抽出が重くなる） */
const READER_MAX_META_KEY_CHARS = 200;
/**
 * 読み込む前の確認の上限（閉じないタグや深い所の開閉が並ぶと、読み込み自体が伸びる）。深さの境目は
 * 読み込んだあとの確認が決めるので、少し余らせる。手間は、読み込んだあとの上限を通るページが必ず通る大きさ。
 */
const READER_PARSE_BUDGET = {
  maxDepth: READER_MAX_TREE_DEPTH + 8,
  maxWork: 2 * READER_MAX_DEPTH_SUM + 2 * READER_MAX_ELEMENTS + 100_000,
  // 読み込んだあとに落とす要素（script・style・template）も数に入るので、倍まで通す
  maxElements: 2 * READER_MAX_ELEMENTS,
  maxAttributes: 256,
  maxAttrWeight: 7_000_000,
  maxTextNodes: 500_000,
};
/** 抽出が書き出した HTML を読み直すときの上限。入力の < > & は実体参照になるので、文字の節は倍まで通す */
const READER_OUTPUT_BUDGET = { ...READER_PARSE_BUDGET, maxTextNodes: 2 * READER_PARSE_BUDGET.maxTextNodes };
/**
 * 抽出に渡す属性の長さの上限。抽出には長い値で急に重くなる処理がある。超えた属性は落とす（要素は残す）。
 */
const READER_MAX_STYLE_CHARS = 2000;
const READER_MAX_SRCSET_CHARS = 4000;
const READER_MAX_MEDIA_ATTR_CHARS = 4000;
/** 上限内の値を大量に並べた形への備え。正規表現の手間の見積もり（文字数の 2 乗）の、ページ全体の上限 */
const READER_MAX_ATTR_REGEX_WORK = 150_000_000;
/**
 * 属性の中の、書き出すと実体参照になる文字（" と &）の数の、ページ全体の上限。抽出は本文を書き出して
 * 読み直すので、この文字が多いと、その数だけ時間とメモリを使う（8MB のページに数百万個詰めると数 GB）。
 * 1 つの属性にこれより多く詰まった値は、別の枠（READER_MAX_BLOB_ESCAPES）に数える。
 */
const READER_MAX_ATTR_ESCAPES = 400_000;
const READER_BLOB_ATTR_ESCAPES = 1000;
const READER_MAX_BLOB_ESCAPES = 100_000;
const MEDIA_TAGS = new Set(["img", "picture", "source", "figure", "video", "audio"]);
/** Readability が属性の値を画像の URL か調べる要素 */
const LAZY_IMAGE_TAGS = new Set(["img", "picture", "figure"]);
/**
 * 抽出に回す題の長さの上限（`<title>`・h1・meta や JSON-LD の題）。抽出は題と見出しを語ごとに突き合わせる
 */
const READER_MAX_TITLE_CHARS = 300;
/** 抽出が div の中で 1 つの段落にまとめる文中の要素（Readability の PHRASING_ELEMS。font は先に span になる） */
const PHRASING_TAGS = new Set(
  (
    "abbr audio b bdo br button cite code data datalist dfn em embed i img input kbd label mark math meter " +
    "noscript object output progress q ruby samp script select small span strong sub sup textarea time var wbr font"
  ).split(" "),
);
/** 空白がそのまま表示や中身になる要素。この中の文字は詰めない。 */
const KEEP_BLANK_TEXT_TAGS = new Set(["pre", "listing", "textarea", "script"]);
/** HTML が空白とみなす文字だけの並び。&nbsp; や全角空白は見た目の字下げに使われるので含めない。 */
const BLANK_TEXT_RE = /^[ \t\n\f\r]+$/;
/** <head> / <html> の開始タグを探すときに見る、属性の長さの上限。 */
const HEAD_TAG_RE = /<head[^<>]{0,2000}>/i;
const HTML_TAG_RE = /<html[^<>]{0,2000}>/i;

/**
 * 本文画像を差し替える先（sidecar の image-proxy）。ここではルート相対で埋め込み、
 * クライアント側が apiBase() で解決する（Web は同一オリジン、Tauri は 127.0.0.1:3001）。
 */
const IMAGE_PROXY_PATH = "/api/url/image-proxy";

/** blank.gif / spacer.png のような「中身の無い」汎用画像。計測用か lazy-load の placeholder。 */
// 後ろを末尾まで読まない（同じ語が並ぶ長い値で、時間が長さの 2 乗にならないように）
const BLANK_IMAGE_RE = /(blank|spacer|pixel|transparent)\.(gif|png|webp)(?:[?#]|$)/i;

export type ReaderArticle = {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  /**
   * Readability が抽出した本文 HTML（sanitize 済み）。
   * `<img src>` とインライン SVG の `<image href>` は `/api/url/image-proxy?url=...` の
   * ルート相対 URL に書き換えてあり、クライアントが apiBase() で解決する。
   */
  content: string;
  /** 本文プレーンテキスト（textFragment 構築用） */
  textContent: string;
  /** Readability の自動要約（先頭 1-2 段落、空文字の可能性あり） */
  excerpt: string;
  /**
   * 記事内の代表画像 URL（先頭の意味のある `<img>` を絶対 URL で）。
   * tracker 1x1 / data URI / 拡張子非画像は除外する。
   * 見つからなければ null。
   */
  leadImage: string | null;
  fetchedAt: string;
};

export type ReaderError = {
  status: 400 | 403 | 422 | 500;
  message: string;
  /**
   * 機械可読なエラー種別。ルート側が message 文字列に依存せず分岐するために使う。
   * "pdf" = content-type が application/pdf。Reader（Readability）では読めないが
   * クライアントの PdfViewer では表示できるので、ルートはこれを検知して
   * エラーではなく PDF シグナルへ変換する。
   */
  code?: "pdf";
};

/**
 * URL を fetch して Readability で本文抽出する。
 *
 * 失敗パターン:
 * - fetch 失敗 → 500
 * - HTTP non-200 → 400
 * - PDF / 非 HTML → 400（PDF は別経路）
 * - Readability が null を返した（reader 不能） → 422
 */
export async function fetchAsReaderArticle(url: string): Promise<ReaderArticle> {
  let res: Response;
  try {
    // 利用者が自分で指定する URL なので LAN は止めない。リンクローカルとクラウドのメタデータだけ、
    // リダイレクト先も含めて止める（リダイレクトは 1 段ずつ検査してから辿る）
    res = await guardedFetch(
      url,
      {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: ACCEPT,
          "Accept-Language": ACCEPT_LANGUAGE,
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
      "metadata-only",
    );
  } catch (err) {
    if (err instanceof BlockedTargetError) {
      // 名前を引けないのは取得の失敗。禁止された宛先（403）とは分ける
      if (err.reason === "unresolved") {
        throw { status: 500, message: err.message } satisfies ReaderError;
      }
      throw { status: 403, message: "This host is not allowed" } satisfies ReaderError;
    }
    const message = err instanceof Error ? err.message : "URL fetch failed";
    throw { status: 500, message } satisfies ReaderError;
  }

  if (!res.ok) {
    // Cloudflare 等のボット保護は、ブラウザでは開けてもサーバー側 fetch では
    // 403/503 になる（TLS フィンガープリント + JS チャレンジ）。UA では突破できない
    // ので、ユーザーが「サイト側の保護」だと分かる文言にして無駄な再試行を防ぐ。
    const server = (res.headers.get("server") ?? "").toLowerCase();
    const botProtected =
      res.headers.get("cf-mitigated") !== null ||
      ((res.status === 403 || res.status === 503) &&
        (server.includes("cloudflare") || server.includes("akamai")));
    throw {
      status: 400,
      message: botProtected
        ? `This page is behind bot protection (e.g. Cloudflare) and cannot be fetched from the server, even though it may open in your browser. Try a different URL. (${res.status})`
        : `Fetch failed: ${res.status} ${res.statusText}`,
    } satisfies ReaderError;
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/pdf")) {
    // Reader では読めないが、ルートが code:"pdf" を検知して PdfViewer 表示へ回す。
    // message は他経路（テスト・ログ）向けのフォールバック。
    throw {
      status: 400,
      code: "pdf",
      message:
        "PDF URLs cannot be opened in Reader Mode. Paste the URL into a note as a PDF block instead.",
    } satisfies ReaderError;
  }

  // HTML 以外（動画・圧縮ファイルなど）を、時間切れまで読み続けない
  if (contentType && !/^\s*(?:text\/html|application\/xhtml\+xml|text\/plain|application\/xml|text\/xml)\b/i.test(contentType)) {
    await res.body?.cancel().catch(() => undefined);
    throw { status: 422, message: "This URL is not an HTML page" } satisfies ReaderError;
  }

  const finalUrl = res.url || url;
  let html: string;
  try {
    html = await readTextCapped(res, READER_MAX_HTML_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      throw { status: 422, message: "This page is too large for Reader Mode" } satisfies ReaderError;
    }
    const message = err instanceof Error ? err.message : "URL fetch failed";
    throw { status: 500, message } satisfies ReaderError;
  }

  return extractReaderFromHtml(html, finalUrl);
}

/** 試験用。ふつうの呼び出しは渡さない */
export type ExtractLimits = { softMs?: number; hardMs?: number; now?: () => number };

function tooSlow(): ReaderError {
  return { status: 422, message: "This page takes too long to read in Reader Mode" };
}

/**
 * HTML 文字列から Reader 表現を抽出する（fetch 部分を切り離してテスト可能に）。
 * 読めない形のページで抽出の中が失敗しても、サーバーの失敗（500）にせず 422 を返す。
 */
export function extractReaderFromHtml(html: string, url: string, limits: ExtractLimits = {}): ReaderArticle {
  const { softMs = READER_SOFT_DEADLINE_MS, hardMs = READER_HARD_DEADLINE_MS, now = () => performance.now() } = limits;
  try {
    const deadline = now() + softMs;
    const checkTime = () => {
      if (now() > deadline) throw tooSlow();
    };
    // 打ち切られた側では finally が動かないので、この中に後で戻す状態を置かない
    const run = () => extractArticle(html, url, checkTime);
    return host.compute ? host.compute.runWithDeadline(run, hardMs) : run();
  } catch (err) {
    if (isReaderError(err)) throw err;
    if (err instanceof DeadlineExceededError) {
      console.warn(`[url-reader] extraction failed: ${err.constructor.name}`);
      throw tooSlow();
    }
    // 中身はページ由来の文字を含みうるので、型の名前だけを残す
    console.warn(`[url-reader] extraction failed: ${err instanceof Error ? err.constructor.name : typeof err}`);
    // 同じ階層に要素が非常に多いページは、抽出の中でスタックを使い切る。大きすぎるページとして断る
    throw {
      status: 422,
      message:
        err instanceof RangeError
          ? "This page is too large or too deeply nested for Reader Mode"
          : "Reader Mode could not read this page",
    } satisfies ReaderError;
  }
}

function isReaderError(err: unknown): err is ReaderError {
  return !(err instanceof Error) && typeof (err as ReaderError | null)?.status === "number";
}

function tooComplex(): ReaderError {
  return { status: 422, message: "This page is too large or too deeply nested for Reader Mode" };
}

function extractArticle(html: string, url: string, checkTime: () => void): ReaderArticle {
  // linkedom で document を生成。スクリプトは実行されないため安全。
  // linkedom は `parseHTML(html, options)` に url を渡せないので、`<base href>`
  // を head に注入することで Readability の相対 URL 解決と documentURI/baseURI
  // を機能させる（既存の <base> がある場合はユーザー側を尊重して触らない）。
  const baseUrl = encodeAttr(url);
  let preparedHtml = html;
  if (!/<base[\s>]/i.test(html)) {
    // 属性の長さを区切って探す（閉じない開始タグが並ぶ入力でも、時間が入力の長さに比例する）
    if (HEAD_TAG_RE.test(html)) {
      preparedHtml = html.replace(HEAD_TAG_RE, (m) => `${m}<base href="${baseUrl}">`);
    } else if (HTML_TAG_RE.test(html)) {
      // <head> が無い場合は <html> の直後に <head><base/></head> を差し込む
      preparedHtml = html.replace(HTML_TAG_RE, (m) => `${m}<head><base href="${baseUrl}"></head>`);
    } else {
      preparedHtml = `<!doctype html><html><head><base href="${baseUrl}"></head><body>${html}</body></html>`;
    }
  }
  if (exceedsParseBudget(preparedHtml, READER_PARSE_BUDGET)) throw tooComplex();
  const { document: doc } = parseHTML(preparedHtml);
  checkTime();
  // template・style・JSON-LD 以外の script は本文ではないので、最初に落とす（下の上限と抽出が、同じ中身を見る）。
  // コメントや処理命令は本文ではない。落としてから文字をつなげる（残る文字の節は要素の数に比例する）。
  // 字下げのような空白だけの節は 1 文字に詰める（下の文字の量の上限に、整形の空白を数え込まない）。
  // 対象は文書の全体。解析の結果、本文が documentElement の外（兄弟）に載る形がある
  removeNonContentNodes(doc, true);
  checkTime();
  // 抽出に回す前に、木の形を確かめる（上の READER_MAX_TREE_DEPTH の説明を参照）
  const elements = measureTree(doc);
  if (elements === null) throw tooComplex();
  checkTime();
  limitTitleLengths(doc);
  replaceOverlongBase(doc, url);
  // linkedom の document.documentURI は read-only な getter のみ提供されるケースが
  // あるため、Readability が直接 documentURI を読みに来るパスに備えて明示設定する。
  try {
    Object.defineProperty(doc, "documentURI", { value: url, configurable: true });
  } catch {
    // 既に固定の getter で設定されていたら諦める（Readability は baseURI 経由でも動く）
  }

  // lang は <html lang="..."> から事前に拾う（Readability が削るケースに備える）
  const lang = doc.documentElement?.getAttribute("lang") ?? null;

  const reader = new Readability(doc, {
    // 本文要素以外も拾うとサイドバーが混じる。Mozilla のデフォルトに任せる
    charThreshold: 500,
    // 通常 keepClasses は false。Reader 表示で見出しなど最小限の見た目を取りたい
    keepClasses: false,
  });
  limitMetadataTitle(reader);
  limitSimplifiedAttributes(reader);
  recheckLazyImageAttributes(reader);
  limitResolvedUrls(reader, url, checkTime);
  cacheChildrenWhileRemoving(reader);
  if (elements > READER_MAX_RETRY_ELEMENTS) limitRetries(reader);
  // 上の差し替えが置いた関数も包むので、最後に呼ぶ
  checkTimeInside(reader, checkTime);

  checkTime();
  const article = reader.parse();
  checkTime();
  if (!article || !article.content || !article.textContent) {
    throw {
      status: 422,
      message: "Readability extraction returned null",
    } satisfies ReaderError;
  }

  // 読み直せない形の本文は、空の記事にせず断る
  if (exceedsParseBudget(`<!doctype html><html><body>${article.content}</body></html>`, READER_OUTPUT_BUDGET)) throw tooComplex();

  // 記事の lead image を抽出する（OGP より記事ごとの hero 画像を優先したい）
  // article.content は parsed HTML 断片なので、別の JSDOM で wrap して走査する
  const leadImage = extractLeadImage(article.content, url);
  checkTime();
  const content = sanitizeReaderHtml(article.content, url);
  checkTime();

  return {
    url,
    title: article.title ?? "",
    byline: article.byline ?? null,
    siteName: article.siteName ?? null,
    lang: article.lang ?? lang,
    content,
    textContent: normalizeWhitespace(article.textContent),
    excerpt: article.excerpt ?? "",
    leadImage,
    fetchedAt: new Date().toISOString(),
  };
}

function clipTitle(text: string): string {
  // 切れ目で文字（サロゲートペア）を割らない
  return text.slice(0, READER_MAX_TITLE_CHARS).replace(/[\uD800-\uDBFF]$/, "");
}

/**
 * 抽出に回す前に `<title>` を切り、長すぎる h1 は見出しとして扱わない（中身と属性はそのままの div にする）。
 * 木の形の上限を確かめた後に呼ぶ（h1 は入れ子にできるが、残っている文字はすべて上限に数えてあるので、
 * 読み直す量は抑えられる）。template を落とした後なので、querySelectorAll は抽出が拾う要素を漏らさない。
 */
function limitTitleLengths(doc: QueryHost): void {
  for (const el of Array.from(doc.querySelectorAll("title"))) {
    const text = (el.textContent ?? "").trim();
    if (text.length > READER_MAX_TITLE_CHARS) el.textContent = clipTitle(text);
  }
  for (const h1 of Array.from(doc.querySelectorAll("h1"))) {
    // タグ名だけを書き換える（属性を 1 つずつ写すと、属性の多い要素で時間が 2 乗になる）
    if ((h1.textContent ?? "").replace(/\s+/g, " ").trim().length > READER_MAX_TITLE_CHARS) h1.localName = "div";
  }
}

type QueryHost = {
  querySelectorAll(selector: string): Iterable<{ textContent: string | null; localName: string }>;
};

/**
 * 題は meta や JSON-LD からも来て、`<title>` より優先される。Readability が突き合わせに使う前に切る。
 * Readability の内部の名前に頼るので、版を上げて名前が変わると効かなくなる（テストで固定している）。
 */
function limitMetadataTitle(reader: unknown): void {
  const internal = reader as { _getArticleMetadata?: (jsonld: unknown) => { title?: unknown } };
  const read = internal._getArticleMetadata;
  if (typeof read !== "function") return;
  internal._getArticleMetadata = function (this: unknown, jsonld: unknown) {
    const metadata = read.call(this, jsonld);
    if (typeof metadata.title === "string") metadata.title = clipTitle(metadata.title);
    return metadata;
  };
}

type SimplifyNode = {
  tagName: string;
  id: string;
  parentNode: { replaceChild(next: unknown, prev: unknown): unknown } | null;
  children: ArrayLike<SimplifyNode>;
  attributes: ArrayLike<{ name: string; cloneNode(): unknown }>;
  hasAttribute(name: string): boolean;
  setAttributeNode(attribute: unknown): unknown;
};

type SimplifyHost = {
  _isElementWithoutContent(node: SimplifyNode): boolean;
  _hasSingleTagInsideElement(node: SimplifyNode, tag: string): boolean;
  _removeAndGetNext(node: SimplifyNode): SimplifyNode | null;
  _getNextNode(node: SimplifyNode): SimplifyNode | null;
};

/**
 * 抽出が入れ子の要素をまとめるときに属性が積み上がらないように、写した後の属性の数を読み込み前の上限に収める。
 * 内部の名前に頼るので、版を上げて名前が変わると効かなくなる（テストで固定している）。
 */
function limitSimplifiedAttributes(reader: unknown): void {
  const internal = reader as { _simplifyNestedElements?: (content: SimplifyNode) => void };
  if (typeof internal._simplifyNestedElements !== "function") return;
  internal._simplifyNestedElements = function (this: SimplifyHost, content: SimplifyNode) {
    let node: SimplifyNode | null = content;
    while (node) {
      if (node.parentNode && ["DIV", "SECTION"].includes(node.tagName) && !node.id?.startsWith("readability")) {
        if (this._isElementWithoutContent(node)) {
          node = this._removeAndGetNext(node);
          continue;
        }
        if (this._hasSingleTagInsideElement(node, "DIV") || this._hasSingleTagInsideElement(node, "SECTION")) {
          const child: SimplifyNode = node.children[0]!;
          let count = child.attributes.length;
          // attributes は呼ぶたびに作り直されるので、1 回だけ読む
          for (const attr of Array.from(node.attributes)) {
            if (!child.hasAttribute(attr.name)) {
              if (count >= READER_PARSE_BUDGET.maxAttributes) continue;
              count += 1;
            }
            child.setAttributeNode(attr.cloneNode());
          }
          node.parentNode.replaceChild(child, node);
          node = child;
          continue;
        }
      }
      node = this._getNextNode(node);
    }
  };
}

/**
 * Readability のインスタンスの関数を、時計の確かめを挟んで呼ぶものに置き換える（時計を読むのは
 * READER_CLOCK_INTERVAL 回に 1 回）。prototype は書き換えない。内部の形に頼る（テストで固定している）。
 */
function checkTimeInside(reader: object, checkTime: () => void): void {
  const internal = reader as Record<string, unknown>;
  let calls = 0;
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(reader))) {
    if (name === "constructor" || name === "parse") continue;
    const method = internal[name];
    if (typeof method !== "function") continue;
    internal[name] = function (this: unknown, ...args: unknown[]) {
      calls = (calls + 1) % READER_CLOCK_INTERVAL;
      if (calls === 0) checkTime();
      return method.apply(this, args);
    };
  }
}

/**
 * 大きいページのやり直しは 2 回までにする（最初・STRIP_UNLIKELYS を外す・WEIGHT_CLASSES を外す）。
 * 最後の回は、何か拾えれば終える（0 は既定の 500 に戻されるので 1）。内部の名前に頼る（テストで固定している）。
 */
function limitRetries(reader: unknown): void {
  const internal = reader as { _removeFlag?: (flag: number) => void };
  const remove = internal._removeFlag;
  if (typeof remove !== "function") return;
  internal._removeFlag = function (this: { _charThreshold?: number; FLAG_WEIGHT_CLASSES?: number }, flag: number) {
    if (flag === this.FLAG_WEIGHT_CLASSES) this._charThreshold = 1;
    remove.call(this, flag);
  };
}

type NodeFilter = (node: object, ...rest: unknown[]) => unknown;

/**
 * 要素を消すかを判定している間（木は変わらない）は、children の一覧を 1 回だけ作る。内部の名前に頼る（テストで固定している）。
 */
function cacheChildrenWhileRemoving(reader: unknown): void {
  const internal = reader as { _removeNodes?: (list: unknown, filter?: NodeFilter) => void };
  const removeNodes = internal._removeNodes;
  if (typeof removeNodes !== "function") return;
  internal._removeNodes = function (this: unknown, list: unknown, filter?: NodeFilter) {
    const cached: NodeFilter | undefined =
      filter &&
      function (this: unknown, node, ...rest) {
        let children: unknown;
        Object.defineProperty(node, "children", {
          configurable: true,
          get: () => (children ??= Reflect.get(Object.getPrototypeOf(node), "children", node)),
        });
        try {
          return filter.call(this, node, ...rest);
        } finally {
          Reflect.deleteProperty(node, "children");
        }
      };
    removeNodes.call(this, list, cached);
  };
}

const isSlash = (c: string | undefined) => c === "/" || c === "\\";

/**
 * new URL に渡すと、ホストの部分が上限より長い値か。new URL の読み方に合わせて、前後の空白と制御文字・
 * 途中のタブと改行を落とし、http(s) などでは `\` を `/` と同じに扱う。data: と blob: はホストを持たない。
 */
function hasOverlongHost(value: string): boolean {
  if (value.length <= READER_MAX_URL_HOST_CHARS) return false;
  // 端の削りは正規表現を使わない（途中の空白の長い並びで、時間が 2 乗になる）
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) start++;
  while (end > start && value.charCodeAt(end - 1) <= 0x20) end--;
  const s = value.slice(start, end).replace(/[\t\n\r]/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  const name = scheme?.[1]?.toLowerCase();
  if (name === "data" || name === "blob") return false;
  let from = scheme ? scheme[0].length : 0;
  const special = name === undefined || SPECIAL_SCHEMES.has(name);
  if (special) {
    const slashes = isSlash(s[from]) && isSlash(s[from + 1]);
    if (!slashes) {
      // スキームも // も無ければ相対 URL（ホストは base のもの）
      if (name === undefined) return false;
      if (s.length > READER_MAX_AMBIGUOUS_URL_CHARS) return true;
    }
    while (isSlash(s[from])) from++;
  } else {
    if (!s.startsWith("//", from)) return false;
    from += 2;
  }
  const delimiter = special ? /[/\\?#]/g : /[/?#]/g;
  delimiter.lastIndex = from;
  const to = delimiter.exec(s)?.index ?? s.length;
  return to - from > READER_MAX_URL_HOST_CHARS;
}

/** この属性の値から new URL に渡るものに、長すぎるホストがあるか（<base> は replaceOverlongBase が見る） */
function hasOverlongUrl(tag: string, rawName: string, name: string, value: string): boolean {
  if (tag === "base") return false;
  if (tag === "meta") return name === "content" && hasOverlongHost(value.trim());
  const lazy = LAZY_IMAGE_TAGS.has(tag);
  const copiedToSrcset = lazy && rawName !== "src" && rawName !== "alt" && LAZY_SRCSET_VALUE_RE.test(value);
  if (copiedToSrcset || (name === "srcset" && MEDIA_TAGS.has(tag))) {
    if (hasOverlongSrcsetHost(value)) return true;
  }
  // 遅延読み込みの画像は、どの属性の値も src に写されうる
  return (URL_VALUE_ATTRS.has(name) || (lazy && name !== "alt")) && hasOverlongHost(value);
}

/**
 * srcset の候補のどれかに長すぎるホストがあるか。候補の URL は、空白で区切った並びの先頭か、
 * その中のカンマの直後から始まる（長い値でも軽い分け方にする）
 */
function hasOverlongSrcsetHost(value: string): boolean {
  if (value.length <= READER_MAX_URL_HOST_CHARS) return false;
  for (const chunk of value.split(/\s+/)) {
    for (let at = 0; chunk.length - at > READER_MAX_URL_HOST_CHARS; ) {
      if (hasOverlongHost(chunk.slice(at))) return true;
      const comma = chunk.indexOf(",", at);
      if (comma < 0) break;
      at = comma + 1;
    }
  }
  return false;
}

/** 長すぎる <base href> は、ページの URL に置き換える */
function replaceOverlongBase(doc: BaseHost, url: string): void {
  for (const base of Array.from(doc.querySelectorAll("base"))) {
    const href = base.getAttribute("href");
    if (href !== null && (href.length > READER_MAX_BASE_HREF_CHARS || hasOverlongHost(href))) base.setAttribute("href", url);
  }
}

type BaseHost = { querySelectorAll(selector: string): Iterable<AttrElement> };

type UrlElement = { localName: string; getAttribute(name: string): string | null; removeAttribute(name: string): void };

type UrlContent = { querySelectorAll(selector: string): Iterable<UrlElement> };

type ForEachNode = (list: unknown, fn: (...args: unknown[]) => unknown) => void;

/**
 * 使う直前の確かめ直し。長すぎるホストと、遅延読み込みの調べの手間は読み込み直後に確かめてあるが、抽出は
 * 途中で本文を書き出して読み直す（やり直しと、noscript の中の画像の取り出し）。その往復で値が変わっても、
 * 打ち切れない処理（new URL と、長い値で伸びる正規表現）へ渡さない。ふつうは何も落ちない。
 * 内部の名前に頼るので、版を上げて名前が変わると効かなくなる（テストで固定している）。
 */
function recheckLazyImageAttributes(reader: unknown): void {
  const internal = reader as { _fixLazyImages?: (root: LazyRoot) => void };
  const fix = internal._fixLazyImages;
  if (typeof fix !== "function") return;
  internal._fixLazyImages = function (this: unknown, root: LazyRoot) {
    const budget = newAttrBudget();
    for (const el of Array.from(root.querySelectorAll("img, picture, figure"))) stripLongAttributes(el, budget);
    fix.call(this, root);
  };
}

type LazyRoot = { querySelectorAll(selector: string): Iterable<ChildNodeHost> };

/** Readability が new URL に渡す属性（a の href と、画像・動画の src / poster / srcset）から、長すぎるホストを落とす */
function dropOverlongUrls(content: UrlContent): void {
  for (const el of Array.from(content.querySelectorAll("a, img, picture, figure, video, audio, source"))) {
    for (const name of ["href", "src", "poster"]) {
      const value = el.getAttribute(name);
      if (value && hasOverlongHost(value)) el.removeAttribute(name);
    }
    const srcset = el.getAttribute("srcset");
    if (srcset && hasOverlongSrcsetHost(srcset)) el.removeAttribute("srcset");
  }
}

/**
 * 相対 URL を解決する直前に、結果の大きさを見積もって、大きすぎるページは断る。解決の間は要素ごとに時計を見る
 * （new URL は base が重いと 1 回が長く、srcset は 1 要素に数百の候補がある。256 回に 1 回の確かめでは間に合わない）
 */
function limitResolvedUrls(reader: unknown, url: string, checkTime: () => void): void {
  const internal = reader as { _fixRelativeUris?: (content: UrlContent) => void };
  const fix = internal._fixRelativeUris;
  if (typeof fix !== "function") return;
  internal._fixRelativeUris = function (
    this: {
      _doc: BaseHost & { baseURI?: string | null; documentURI?: string | null };
      _forEachNode: ForEachNode;
    },
    content: UrlContent,
  ) {
    // 読み込み直後の確かめの後で値が変わっていても、長いホストを new URL に渡さない（上の説明を参照）
    replaceOverlongBase(this._doc, url);
    dropOverlongUrls(content);
    // Readability が # だけの参照を残すのは、この 2 つが同じときだけ（<base> があると # も base へ解決される）
    const keepsHash = this._doc.baseURI == this._doc.documentURI;
    if (exceedsResolvedUrlBudget(content, this._doc.baseURI ?? "", url, keepsHash)) throw tooComplex();
    // 途中で投げたときは戻らないが、この reader は使い捨て
    const forEach = this._forEachNode;
    this._forEachNode = function (this: unknown, list, fn) {
      forEach.call(this, list, function (this: unknown, ...args) {
        checkTime();
        return fn.apply(this, args);
      });
    };
    fix.call(this, content);
    this._forEachNode = forEach;
  };
}

function exceedsResolvedUrlBudget(content: UrlContent, baseURI: string, url: string, keepsHash: boolean): boolean {
  let base = baseURI;
  try {
    base = new URL(baseURI).href; // 符号化で長くなった後の形
  } catch {
    // 解決できない base は、書かれたままの長さで数える
  }
  // 画像は、あとの整形で取得元の URL を基準に解決する
  const baseLength = Math.max(base.length, url.length);
  let total = 0;
  let parsed = 0;
  for (const el of content.querySelectorAll("a, area, img, image, picture, figure, video, audio, source")) {
    for (const name of ["href", "xlink:href", "src", "poster", "srcset", "data-src", "data-original"]) {
      const value = el.getAttribute(name);
      if (!value) continue;
      total += value.length;
      // srcset は候補ごとに解決されるので、1 つずつ見る
      const candidates = name === "srcset" ? srcsetCandidates(value) : [value];
      for (const candidate of candidates) {
        if (keepsHash && candidate.startsWith("#")) continue;
        parsed += baseURI.length;
        // data: とホストまで書いた URL の結果には、base が足されない
        if (!/^(?:data:|(?:https?:)?\/\/)/i.test(candidate)) total += baseLength;
      }
    }
    if (total > READER_MAX_RESOLVED_URL_CHARS || parsed > READER_MAX_BASE_PARSE_CHARS) return true;
  }
  return false;
}

/**
 * srcset の中で解決されうる URL。Readability の式（srcsetUrl）が拾うものを漏らさないように、空白とカンマで
 * 多めに分ける。URL のすぐ後の
 * 1x / 800w は数えない。式が語の残り全体を 1 つの URL として読む並びでは、URL の中のカンマで分けない
 * （画像配信の変換パラメータ型の URL を、相対の候補の集まりと数えないため）。
 */
function srcsetCandidates(value: string): string[] {
  const candidates: string[] = [];
  const tokens = value.split(/\s+/).filter(Boolean);
  let afterUrl = false;
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!;
    let end = token.length;
    while (end > 0 && token[end - 1] === ",") end--;
    // カンマだけの並びは、それ自体が URL として読まれる
    const pieces = end === 0 ? [token] : token.slice(0, end).split(",");
    const isDescriptor: boolean = afterUrl && /^[\d.]+[xw]$/.test(pieces[0]!);
    const first = isDescriptor ? 1 : 0;
    const oneUrl = endsAsOneUrl(tokens, at);
    if (first < pieces.length && oneUrl) {
      candidates.push(token.slice(isDescriptor ? token.indexOf(",") + 1 : 0, end || token.length));
    } else {
      for (let i = first; i < pieces.length; i++) candidates.push(pieces[i]!);
      // 末尾に 2 つ以上並ぶカンマも、URL として読まれることがある
      if (end > 0 && token.length - end > 1) candidates.push(",");
    }
    // 区切りにならない並びの後ろの 1x / 800w は、式では URL として読まれる
    afterUrl = oneUrl && end === token.length && !(isDescriptor && pieces.length === 1);
  }
  return candidates;
}

/** tokens[at] の後ろが、srcsetUrl の区切り（大きさの指定があれば、その後ろのカンマか終わり）になるか */
function endsAsOneUrl(tokens: string[], at: number): boolean {
  const next = tokens[at + 1];
  if (tokens[at]!.endsWith(",") || next === undefined || next.startsWith(",")) return true;
  if (/^[\d.]+[xw],/.test(next)) return true;
  return /^[\d.]+[xw]$/.test(next) && (tokens[at + 2]?.startsWith(",") ?? true);
}

/**
 * 本文 HTML から先頭の意味ある `<img>` を 1 件抽出して絶対 URL で返す。
 *
 * 除外条件:
 *   - width / height が 1 (tracker pixel)
 *   - data: URI（インライン画像、ほとんどはアイコン）
 *   - blank.gif / spacer.gif / pixel.gif 等の汎用空画像
 *   - srcset の先頭は src のフォールバック扱い
 */
export function extractLeadImage(contentHtml: string, baseUrl: string): string | null {
  // 相対 URL 解決はこの関数内で `new URL(rawSrc, baseUrl)` を明示的に行うので、
  // 文書側の baseURI は不要。linkedom に素の HTML だけ渡せばよい。
  const wrapped = `<!doctype html><html><body>${contentHtml}</body></html>`;
  if (exceedsParseBudget(wrapped, READER_OUTPUT_BUDGET)) return null;
  const { document: doc } = parseHTML(wrapped);
  const imgs = Array.from(doc.querySelectorAll("img"));
  for (const img of imgs) {
    const rawSrc = pickImageSource(img);
    if (!rawSrc || hasOverlongHost(rawSrc)) continue;
    // 判定は本文サニタイズ側と共通のヘルパーに寄せる（lead 用と本文用が食い違わないように）
    if (isLikelyTrackingPixel(img, rawSrc)) continue;
    if (rawSrc.startsWith("data:")) continue;

    try {
      const absolute = new URL(rawSrc, baseUrl).toString();
      // http(s) のみ受け付ける（mailto:/javascript: 等を弾く）
      if (!/^https?:/i.test(absolute)) continue;
      return absolute;
    } catch {
      // 不正な URL → skip
      continue;
    }
  }
  return null;
}

/**
 * Readability の出力 HTML に対する軽量サニタイズ。
 *
 * 前段の検査。この出力は、画面側が自分のパーサで読んで許可リストで清め直してから表示する
 * （features/asset-browser/reader-dom.ts）。linkedom とブラウザでは HTML の読み方が違うので、
 * ここだけを信頼して innerHTML に入れてはいけない。
 *
 * Readability 自体が JSDOMParser ベースで `<script>` 等の危険要素を落としているが、
 * 念のため:
 *   - script / style / iframe / object / embed / link 等は DOM 上で削除
 *   - on* 属性（onclick 等）は削除
 *   - javascript: / vbscript: / data:（img 以外）で始まる URL 属性を `#` に置換
 *
 * すべて `rewriteReaderMedia` が linkedom の DOM 上で行う（正規表現は使わない）。
 * baseUrl は相対 URL 解決用。省略時は絶対 URL の画像だけが残る。
 *
 * Reader 表示は本文のテキストを読ませるのが目的なので、外部リソースを過剰に許可しない。
 */
export function sanitizeReaderHtml(html: string, baseUrl?: string): string {
  // 危険要素・属性の除去は正規表現でなく DOM 上（rewriteReaderMedia）で行う。
  // 正規表現は `</script >` や入れ子の分断（`<scr<script>ipt>`）で取りこぼすため。
  return rewriteReaderMedia(html, baseUrl);
}

/**
 * 実行・外部読み込み・入力につながる要素。DOM 上で丸ごと落とす。
 *
 * noembed / noframes / plaintext は、サーバーと画面で読み方が分かれうるので、中身ごと落とす。
 *
 * ここは前段の検査で、これだけで安全にはならない。読み方の差は一覧にしきれないので、
 * 画面側が自分のパーサで読んだ木を許可リストで清め直す（features/asset-browser/reader-dom.ts）。
 * この出力を、画面側の清め直しを通さずに innerHTML へ入れないこと。
 */
const DANGEROUS_ELEMENTS_SELECTOR =
  "script, style, iframe, frame, frameset, object, embed, applet, portal, fencedframe, link, track, meta, " +
  "noscript, noembed, noframes, plaintext, template, base, form, input, button, textarea, select";

/**
 * SVG のアニメーション要素。`<a><animate attributeName="href" values="javascript:...">` のように、
 * 属性検査の後で href を書き換えられるので要素ごと落とす（tagName は大文字小文字が混ざるため小文字で比べる）。
 */
const SVG_ANIMATION_TAGS = new Set([
  "animate",
  "set",
  "animatetransform",
  "animatemotion",
  "mpath",
  "discard",
]);

/**
 * style 属性を丸ごと落とす条件。CSS のエスケープ（バックスラッシュ）で url( を隠す手口と、
 * 画面全体を覆う配置（position / z-index）、外部読み込み（url( / @import / expression）を見る。
 */
const DANGEROUS_STYLE_RE = /\\|url\(|expression|@import|position|z-index/i;

/** CSS の url(...) を取りうる presentation 属性。バックスラッシュ入りの値は落とす（`u\72l(` 対策）。 */
const CSS_VALUE_ATTRS = new Set([
  "fill",
  "stroke",
  "mask",
  "filter",
  "clip-path",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
]);

/** URL を取る属性。 */
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction"]);

/** 空白・制御文字を除いて小文字化（`java\tscript:` や `JaVaScRiPt:` を同じ形に寄せる）。 */
function normalizeUrlForScheme(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000- \u007f-\u009f]+/g, "").toLowerCase();
}

/**
 * on* 属性の削除と、危険なスキーム（javascript: / vbscript: / data:）の URL 属性の無害化。
 * img / image の data: 画像は後段で扱うのでここでは触らない。
 */
function stripDangerousAttrs(el: SweepElement): void {
  const tag = el.tagName.toLowerCase();
  for (const name of el.getAttributeNames()) {
    const lower = name.toLowerCase();
    if (lower.startsWith("on")) {
      el.removeAttribute(name);
      continue;
    }
    // name は DOM クロバリング（window / document の名前付きプロパティ）に使われるので落とす。
    // id は脚注のアンカー（#fn1）に要るので残すが、window / document の既存名を隠す id
    // （__TAURI_INTERNALS__ など）は落とす。
    if (lower === "name" || (lower === "id" && isClobberingId(el.getAttribute(name) ?? ""))) {
      // 古い記事の脚注は `<a name="x">` だけでアンカーを作る。ページ内リンク（<a href="#x">）が
      // 効き続けるよう、id が無い a は name の値を id に移す（名前付きプロパティを隠す値は移さない）
      const nameValue = el.getAttribute(name) ?? "";
      if (lower === "name" && tag === "a" && el.getAttribute("id") === null && nameValue.trim() && !isClobberingId(nameValue)) {
        el.setAttribute("id", nameValue);
      }
      el.removeAttribute(name);
      continue;
    }
    if (lower === "style" && DANGEROUS_STYLE_RE.test(el.getAttribute(name) ?? "")) {
      el.removeAttribute(name);
      continue;
    }
    if (CSS_VALUE_ATTRS.has(lower) && (el.getAttribute(name) ?? "").includes("\\")) {
      el.removeAttribute(name);
      continue;
    }
    if (!URL_ATTRS.has(lower)) continue;
    const norm = normalizeUrlForScheme(el.getAttribute(name) ?? "");
    if (norm.startsWith("javascript:") || norm.startsWith("vbscript:")) {
      el.setAttribute(name, "#");
    } else if (norm.startsWith("data:") && tag !== "img" && tag !== "image") {
      el.setAttribute(name, "#");
    } else if ((tag === "a" || tag === "area") && (lower === "href" || lower === "xlink:href") && !isAllowedLinkHref(norm)) {
      // 本文のリンクは相対・# 始まり・http・https・mailto だけ残す（smb: / file: / ms-msdt: など
      // OS のハンドラを呼べるスキームは href ごと落とす。リンクの文字は残る）
      el.removeAttribute(name);
    }
  }
}

/** 本文の <a href> に残してよい値か（引数は normalizeUrlForScheme 済み）。スキームが無ければ相対 */
function isAllowedLinkHref(norm: string): boolean {
  const m = /^([a-z][a-z0-9+.-]*):/.exec(norm);
  if (!m) return true;
  return m[1] === "http" || m[1] === "https" || m[1] === "mailto";
}

/**
 * 本文中のメディア要素を書き換える。
 *
 * 記事本文は WebView で dangerouslySetInnerHTML されるので、生き残った `<img>` は
 * そのまま WebView 自身の身元（そのホストの Cookie / Referer / 実 UA + client hints /
 * HTTP キャッシュの ETag）を付けた外部リクエストになる。ここでやること:
 *
 *   1. 計測用ピクセルらしき画像を落とす（1x1 / 0 サイズ / spacer.gif 等）
 *   2. `srcset` / `sizes` / `<source>` を除去する。ブラウザは srcset を src より
 *      優先するので、残すと 3. の書き換えが素通りされる
 *   3. https の src を sidecar の image-proxy 経由に差し替える
 *   4. 生き残った `<img>` に referrerpolicy="no-referrer" と loading="lazy" を付ける
 *   5. `<video>` / `<audio>` を落とす。media-src で再生自体が既に塞がれている一方、
 *      poster は img-src の fetch として生きており計測に使える
 *   6. 外部 `url(...)` を引く属性値と `background` 属性を落とす（`stripRemoteUrlAttrs`）
 *   7. インライン `<svg>` の href / xlink:href の外部参照を落とす（`stripSvgRemoteRefs`）
 *   8. `script` / `style` / `iframe` / `object` / `embed` / `link` / `track` / `meta` 等を落とし、
 *      on* 属性と危険スキームの URL 属性を無害化する
 *
 * 対象は `<img>` だけでなく `<image>` も含む。`<image>` は 2 通りの意味を持つ:
 *   - `<svg>` の中: SVG の画像要素。src ではなく href / xlink:href を読む
 *   - `<svg>` の外: HTML パーサが `<img>` に読み替える（HTML 仕様の tag name 変換）
 * どちらも消さずに `<img>` と同じフィルタ・プロキシに通し、書き込む属性だけ解釈に
 * 合わせて変える。消さないのは、インライン SVG の図版がラスタ画像を `<image>` で
 * 重ねる形が実在し、落とすと本文の図が欠けるため。
 * ただし SVG の `<image>` は referrerpolicy も loading も解釈しない（SVG2 がこの 2 つを
 * 定義していない。applyReaderImgDefaults は属性を付けるが SVG 側では無視される）ので、
 * 4. の保険は `<img>` に読み替えられる場合にしか効かない。書き換え後の参照先が同一
 * マシンの sidecar なので Referer の宛先は 127.0.0.1 で、上流へ投げ直すのは sidecar
 * 側（Referer は付けない）。取りこぼすのは lazy 読み込みの分だけ。
 *
 * プロキシが実際に消すもの / 消さないもの（誇張しないこと）:
 *   消す = Cookie の送出と保存、Referer、WebView の実 UA / client hints、
 *          WebView の HTTP キャッシュ（ETag 経由の再識別）。
 *   消さない = リクエストそのものと送信元 IP。sidecar は同じマシンで動くので、
 *          配信元には「その IP がその時刻にその画像を取った」記録が変わらず残る。
 *   つまり「識別可能で紐付け可能な追跡」→「匿名の IP レベルのヒット」に落とすだけで、
 *   第三者ホストへの接続を無くすものではない。
 */
function rewriteReaderMedia(html: string, baseUrl?: string): string {
  const wrapped = `<!doctype html><html><body>${html}</body></html>`;
  // 読み込みが伸びる形は、何も残さない（清めていない HTML を返さない）
  if (exceedsParseBudget(wrapped, READER_OUTPUT_BUDGET)) return "";
  const { document: doc } = parseHTML(wrapped);

  // <video>/<audio> ごと削除。poster は img-src 扱いなので残すと計測経路になる。
  for (const el of Array.from(doc.querySelectorAll("video, audio"))) el.remove();
  // <picture><source srcset> は <img src> より優先されるので、<img> をフォールバックに残して落とす。
  for (const el of Array.from(doc.querySelectorAll("source"))) el.remove();
  // DOM 上では閉じられていない `<iframe src=x>` 等も区別なく落とせる。
  // <track> は media 要素の子でなければ読み込まれず、その親は上で消しているので
  // ここに残るのは孤児だけだが、宙に浮いた参照を残さないよう一緒に落とす。
  // <meta> は本文に居る理由が無い一方、http-equiv="refresh" は挿入時に処理する実装がある。
  for (const el of Array.from(doc.querySelectorAll(DANGEROUS_ELEMENTS_SELECTOR))) {
    el.remove();
  }
  // コメントは本文に要らないので落とす。
  removeNonContentNodes(doc.body);
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    if (SVG_ANIMATION_TAGS.has(el.tagName.toLowerCase())) el.remove();
  }
  for (const el of Array.from(doc.querySelectorAll("*"))) stripDangerousAttrs(el);

  // 外部リソースを引く属性値。Readability の _cleanStyles も同じものを落とすが、
  // あれは svg で早期 return するのでインライン SVG の中には効かない。
  for (const el of Array.from(doc.querySelectorAll("*"))) stripRemoteUrlAttrs(el);
  // href / xlink:href の外部参照は svg の中だけ落とす（本文の <a href> は残すため）。
  // 子孫セレクタ（"svg *"）は使わない。深い入れ子の文書で、要素ごとに祖先をさかのぼるぶん時間が 2 乗になる
  for (const svg of Array.from(doc.querySelectorAll("svg"))) {
    for (const el of Array.from(svg.querySelectorAll("*"))) stripSvgRemoteRefs(el);
  }

  for (const img of Array.from(doc.querySelectorAll("img, image"))) {
    // <svg> の中の <image> だけが href / xlink:href を実体として読む。
    // <svg> の中の <img>（foreignObject 経由）は通常の HTML 画像なので src のまま。
    const isSvgImage = img.tagName.toLowerCase() === "image" && img.closest("svg") !== null;
    const sourceAttrs = isSvgImage ? SVG_IMAGE_SOURCE_ATTRS : IMG_SOURCE_ATTRS;
    const targetAttr = isSvgImage ? "href" : "src";

    const raw = pickImageSource(img, sourceAttrs);
    if (!raw || hasOverlongHost(raw) || isLikelyTrackingPixel(img, raw)) {
      img.remove();
      continue;
    }

    // DPR 選択は失われるが、srcset の候補を個別に書き換えるのは URL にカンマを含む
    // 配信元（imgix / Cloudinary 等）で壊れるので割に合わない。68ch 幅なら実害は小さい。
    img.removeAttribute("srcset");
    img.removeAttribute("sizes");
    // SVG 1.1 の xlink:href。SVG2 では href が優先だが古い実装は xlink 側を見るので、
    // 書き換えた href を迂回されないよう消す。
    if (isSvgImage) img.removeAttribute("xlink:href");

    if (raw.startsWith("data:")) {
      // インライン画像は外部に出ないのでそのまま残す
      img.setAttribute(targetAttr, raw);
      applyReaderImgDefaults(img);
      continue;
    }

    let absolute: URL;
    try {
      absolute = new URL(raw, baseUrl);
    } catch {
      img.remove();
      continue;
    }
    // https 以外は落とす。これが image-proxy の SSRF ゲートでもある: プレーン http を
    // 通すと記事側が <img src="http://192.168.1.1/..."> で sidecar に LAN を叩かせられる。
    // パッケージ版の CSP は元々 http: の画像を許可していないので表示上の後退も無い。
    if (absolute.protocol !== "https:") {
      img.remove();
      continue;
    }
    img.setAttribute(
      targetAttr,
      `${IMAGE_PROXY_PATH}?url=${encodeURIComponent(absolute.toString())}`,
    );
    applyReaderImgDefaults(img);
  }

  return doc.body.innerHTML;
}

/**
 * 文書の木が深さ・要素数・深さの合計・深い所の文字の量・兄弟の並び・リンクと画像の数の上限を超えれば null、
 * 収まれば要素の数を返す。文書そのものを根にして、直下の節をすべて同じ累計で数える（documentElement の下だけを
 * 数えると、その兄弟に載った中身が上限を通り抜ける）。再帰にしない（深い木でスタックを使い切らないように）。
 */
function measureTree(doc: ElementTreeNode): number | null {
  let elements = 0;
  let depthSum = 0;
  let textWeight = 0;
  let attrWeight = 0;
  let siblingWork = 0;
  let linksAndImages = 0;
  // 深さ 0 は文書そのもの（要素には数えない）
  const stack: Array<[ElementTreeNode, number]> = [[doc, 0]];
  for (let item = stack.pop(); item; item = stack.pop()) {
    const [node, depth] = item;
    const tag = (node.localName ?? "").toLowerCase();
    if (depth > 0) {
      elements += 1;
      depthSum += depth;
      if (depth > READER_MAX_TREE_DEPTH || elements > READER_MAX_ELEMENTS || depthSum > READER_MAX_DEPTH_SUM) return null;
      attrWeight += depth * (node.attributes?.length ?? 0);
      if (attrWeight > READER_MAX_ATTR_WEIGHT) return null;
      if ((tag === "a" || tag === "img") && ++linksAndImages > READER_MAX_LINKS_AND_IMAGES) return null;
    }
    // 文書の直下の文字は、深さ 1 として数える
    const textDepth = Math.max(depth, 1);
    let children = 0;
    let breaks = 0;
    const list = Array.from(node.childNodes) as ElementTreeChild[];
    for (const child of list) {
      if (child.nodeType === 1) {
        stack.push([child as ElementTreeChild & ElementTreeNode, depth + 1]);
        // <br> は拾われないが、2 つ続くと段落になる
        if (child.localName === "br") breaks += 1;
        else children += 1;
      } else if (child.nodeType === 3) {
        textWeight += (child.textContent?.length ?? 0) * textDepth * textDepth;
      }
    }
    if (textWeight > READER_MAX_TEXT_WEIGHT) return null;
    // 子が少ない親は、全部足しても上限に届かないので調べない
    if (list.length < 100) continue;
    siblingWork += siblingCost(tag, list, children, breaks);
    if (siblingWork > READER_MAX_SIBLING_WORK) return null;
  }
  return elements;
}

/** 親 1 つぶんの「拾われうる子の数 × 子の数」 */
function siblingCost(tag: string, list: ElementTreeChild[], elementChildren: number, breaks: number): number {
  const isList = tag === "ul" || tag === "ol";
  // div の中の文字と文中の要素の続きは、抽出が 1 つの段落にまとめる
  if (tag === "div") return divSiblingCost(list);
  // <br> も子の一覧に並ぶ
  let children = elementChildren + breaks;
  let pickable = 0;
  let items = 0;
  let breakRun = 0;
  for (const child of list) {
    if (child.nodeType === 1 && child.localName === "br") {
      breakRun += 1;
      continue;
    }
    // 空白は <br> の並びを切らない
    if (child.nodeType !== 1 && !(child.textContent ?? "").trim()) continue;
    // 2 つ以上続く <br> の後ろは、段落に包まれて兄弟になる。1 つで区切った文字は文字の節のままで、兄弟にならない
    if (breakRun >= 2) {
      children += 1;
      pickable += 1;
    }
    breakRun = 0;
    if (child.nodeType !== 1) continue;
    // 箇条書きの項目は、数の上限だけを見る（cacheChildrenWhileRemoving で、時間が数の 2 乗にならない）
    if (isList && child.localName === "li") items += 1;
    else if (isList || mayBePickedAsSibling(child as ElementTreeChild & ElementTreeNode)) pickable += 1;
  }
  if (items > READER_MAX_LIST_ITEMS) return Number.POSITIVE_INFINITY;
  return pickable * children;
}

/**
 * div の兄弟の手間。抽出は、間に別の要素が無い文字と文中の要素を 1 つの段落にまとめる。
 * 2 つ以上続く <br> は段落の区切りになり、後ろの文字はその段落に入る。
 */
function divSiblingCost(list: ElementTreeChild[]): number {
  let children = 0;
  let pickable = 0;
  let inRun = false;
  let breaks = 0;
  const flushBreaks = () => {
    if (breaks >= 2) {
      children += 1;
      pickable += 1;
      inRun = true;
    } else if (breaks === 1 && !inRun) {
      children += 1;
    }
    breaks = 0;
  };
  for (const child of list) {
    if (child.nodeType === 1 && child.localName === "br") {
      breaks += 1;
      continue;
    }
    // 空白は、段落も <br> の並びも切らない
    if (child.nodeType !== 1 && !(child.textContent ?? "").trim()) continue;
    flushBreaks();
    const element = child as ElementTreeChild & ElementTreeNode;
    if (child.nodeType !== 1 || isPhrasing(element)) {
      if (!inRun) {
        children += 1;
        pickable += 1;
        inRun = true;
      }
    } else {
      inRun = false;
      children += 1;
      if (mayBePickedAsSibling(element)) pickable += 1;
    }
  }
  flushBreaks();
  return pickable * children;
}

/** 抽出が文中の要素とみなすか。a・del・ins は、中身がすべて文中のときだけ */
function isPhrasing(el: ElementTreeNode): boolean {
  const tag = (el.localName ?? "").toLowerCase();
  if (PHRASING_TAGS.has(tag)) return true;
  if (tag !== "a" && tag !== "del" && tag !== "ins") return false;
  return (Array.from(el.childNodes) as Array<ElementTreeChild & ElementTreeNode>).every(
    (child) => child.nodeType !== 1 || isPhrasing(child),
  );
}

/** 抽出が「短くても本文」と拾う文字か（Readability の兄弟の判定と同じ形。広めに見る） */
function looksLikeSentence(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 80 || /\.(\s|$)/.test(trimmed);
}

/** 抽出が、隣の本文と一緒に拾いうる要素か。迷う形は拾う側に数える */
function mayBePickedAsSibling(el: ElementTreeNode & ElementTreeChild): boolean {
  const tag = (el.localName ?? "").toLowerCase();
  if (tag === "ul" || tag === "ol") return true;
  const inner = (Array.from(el.childNodes) as ElementTreeChild[]).filter((c) => c.nodeType === 1);
  // 表の行は、25 字以上の欄が無ければ点が付かないので拾われない
  if (tag === "tr") return inner.some((cell) => (cell.textContent ?? "").trim().length >= 25);
  return inner.length > 0 || looksLikeSentence(el.textContent ?? "");
}

type ElementTreeNode = { localName?: string; childNodes: ArrayLike<unknown>; attributes?: ArrayLike<unknown> };

type ElementTreeChild = { nodeType: number; localName?: string; textContent: string | null };

/**
 * 抽出が本文として読まない要素か。template の中身は、linkedom の検索の関数によって見えたり見えなかったりする
 * ので、残すと上限を掛ける側と抽出が読む側で範囲がずれる。script は JSON-LD（題などの出どころ）だけ残す。
 */
function isUnreadElement(el: ChildNodeHost): boolean {
  const name = (el.localName ?? "").toLowerCase();
  if (name === "template" || name === "style") return true;
  // 題などの出どころの meta でも、名前の側が長すぎるものは抽出に渡さない（content は長くてよい）
  if (name === "meta") {
    return ["property", "name", "itemprop"].some(
      (attr) => (el.getAttribute?.(attr)?.length ?? 0) > READER_MAX_META_KEY_CHARS,
    );
  }
  return name === "script" && el.getAttribute?.("type") !== "application/ld+json";
}

/**
 * 要素でも文字でもない節（コメント・CDATA・処理命令）を木から落とし、隣り合う文字の節を 1 つにする。
 * 文書型の節は残す。forExtraction のときは、抽出が読まない要素も落とし、空白だけの文字の節を 1 文字
 * （改行を含むなら改行）に詰める（pre / textarea / script の中は詰めない）。抽出で時間が伸びる長い属性も
 * 落とす。時間は節の数と属性の量に比例する（1 つの要素の属性の数は読み込み前に絞ってある）。
 *
 * forExtraction のときは、noscript の中の noscript も落とす。抽出は noscript ごとに中身を書き出して読み直す
 * ので、入れ子のままだと同じ中身を段の数だけ読み直す（大きな画像 1 枚が、段の数だけ時間とメモリを使う）。
 * 入れ子の noscript の中の画像は、もともと本文に残らない。
 */
function removeNonContentNodes(root: ChildNodeHost, forExtraction = false): void {
  // 再帰にしない（深い入れ子の記事でスタックを使い切らないように）
  const stack: Array<[ChildNodeHost, boolean, boolean]> = [[root, forExtraction, false]];
  const budget = newAttrBudget();
  for (let item = stack.pop(); item; item = stack.pop()) {
    const [node, collapse, inNoscript] = item;
    let run: ChildNodeHost[] = [];
    // つなぐのは 1 回だけ（1 つずつ足すと、時間が数の 2 乗になる）
    const joinRun = () => {
      const first = run[0];
      if (!first) return;
      if (run.length > 1) {
        first.textContent = run.map((t) => t.textContent ?? "").join("");
        for (const extra of run.slice(1)) node.removeChild(extra);
      }
      if (collapse) {
        const text = first.textContent ?? "";
        if (text.length > 1 && BLANK_TEXT_RE.test(text)) first.textContent = text.includes("\n") ? "\n" : " ";
      }
      run = [];
    };
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        run.push(child);
      } else if (child.nodeType === 1) {
        const isNoscript = (child.localName ?? "").toLowerCase() === "noscript";
        if (forExtraction && (isUnreadElement(child) || (inNoscript && isNoscript))) {
          // 前後の文字は、続けてつなげる
          node.removeChild(child);
          continue;
        }
        if (forExtraction) stripLongAttributes(child, budget);
        joinRun();
        stack.push([child, collapse && !KEEP_BLANK_TEXT_TAGS.has(child.localName ?? ""), inNoscript || isNoscript]);
      } else if (child.nodeType !== 10) {
        node.removeChild(child);
      }
    }
    joinRun();
  }
}

type ChildNodeHost = {
  nodeType: number;
  localName?: string;
  textContent: string | null;
  childNodes: Iterable<ChildNodeHost>;
  removeChild(child: unknown): unknown;
  getAttribute?(name: string): string | null;
  attributes?: ArrayLike<{ name: string; value: string }>;
  removeAttributeNode?(attribute: unknown): unknown;
};

/** 属性に掛ける上限の、ページ全体の累計 */
type AttrBudget = { work: number; escapes: number; blobEscapes: number };

const newAttrBudget = (): AttrBudget => ({ work: 0, escapes: 0, blobEscapes: 0 });

/**
 * 属性を書き出すと実体参照になる文字（" と &）の数を、ページ全体の累計に足す。上限に収まらなければ false。
 * 1 つの属性に多く詰まった値（JSON を入れた data-* など。抽出には要らない）は、別の小さい枠に数える
 * （そういう値が並ぶページでも、ふつうのリンクの & が落ちないように）。
 */
function fitsEscapeBudget(value: string, budget: AttrBudget): boolean {
  if (!value.includes("&") && !value.includes('"')) return true;
  let count = 0;
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at);
    if (code === 0x26 || code === 0x22) count += 1;
  }
  if (count > READER_BLOB_ATTR_ESCAPES) {
    if (budget.blobEscapes + count > READER_MAX_BLOB_ESCAPES) return false;
    budget.blobEscapes += count;
  } else {
    if (budget.escapes + count > READER_MAX_ATTR_ESCAPES) return false;
    budget.escapes += count;
  }
  return true;
}

/** 長い属性と、手間や実体参照になる文字の合計が上限を超える属性を落とす */
function stripLongAttributes(el: ChildNodeHost, budget: AttrBudget): void {
  const tag = (el.localName ?? "").toLowerCase();
  let figureImageAttrs = 0;
  // attributes は呼ぶたびに作り直されるので、1 回だけ読む
  for (const attr of Array.from(el.attributes ?? [])) {
    const name = attr.name.toLowerCase();
    const value = String(attr.value);
    if (tag === "figure" && !["src", "srcset", "alt"].includes(attr.name) && /\.(jpg|jpeg|png|webp)/i.test(value)) {
      figureImageAttrs += 1;
      if (figureImageAttrs > READER_MAX_FIGURE_IMAGE_ATTRS) {
        el.removeAttributeNode?.(attr);
        continue;
      }
    }
    // 遅延読み込みの調べから外れるのは、小文字の src だけ。動画などの参照先は残す。
    // 遅延読み込みの data: 画像は、空白が無ければ正規表現が長さに比例するので残す
    const keepLong = LAZY_IMAGE_TAGS.has(tag)
      ? attr.name === "src" ||
        ((attr.name === "data-src" || attr.name === "data-original") && value.startsWith("data:") && !/\s/.test(value))
      : name === "src" || name === "href" || name === "poster";
    const tooLong =
      (name === "style" && value.length > READER_MAX_STYLE_CHARS) ||
      ((name === "srcset" || name === "sizes") && value.length > READER_MAX_SRCSET_CHARS) ||
      (MEDIA_TAGS.has(tag) && !keepLong && value.length > READER_MAX_MEDIA_ATTR_CHARS);
    const work = tooLong ? 0 : attrRegexWork(tag, attr.name, name, value);
    // ホストの確かめは、長さと手間の上限に収まった値にだけ掛ける。実体参照になる文字は、残す値だけを数える
    if (
      tooLong ||
      budget.work + work > READER_MAX_ATTR_REGEX_WORK ||
      hasOverlongUrl(tag, attr.name, name, value) ||
      !fitsEscapeBudget(value, budget)
    ) {
      el.removeAttributeNode?.(attr);
    } else budget.work += work;
  }
}

/** この属性の値を抽出が調べる手間の見積もり */
function attrRegexWork(tag: string, rawName: string, name: string, value: string): number {
  if (name === "style") return sumOfSquares(value, /\s+/g);
  if (name === "srcset" && MEDIA_TAGS.has(tag)) return srcsetWork(value);
  // 遅延読み込みの画像の調べは、どの属性の値にも掛かる
  if (rawName !== "srcset" && LAZY_IMAGE_TAGS.has(tag) && /\S\s+\S/.test(value)) {
    const lookup = value.length * (value.match(/\.(?:jpg|jpeg|png|webp)/gi)?.length ?? 0);
    // srcset に写される値は、本物の srcset と同じ手間も掛かる
    const copiedToSrcset = rawName !== "src" && rawName !== "alt" && LAZY_SRCSET_VALUE_RE.test(value);
    return lookup + (copiedToSrcset ? srcsetWork(value) : 0);
  }
  return 0;
}

function srcsetWork(value: string): number {
  return sumOfSquares(value, /\s+|\S+/g);
}

function sumOfSquares(value: string, runs: RegExp): number {
  let sum = 0;
  for (let m = runs.exec(value); m; m = runs.exec(value)) sum += m[0].length * m[0].length;
  return sum;
}

/**
 * 外部リソースを引く CSS の値。次のどれかを含めば落とす。
 *   - `url(...)` のうち同一文書内フラグメント（`url(#id)`）でないもの。引用符付きも見る
 *   - `image-set()` / `-webkit-image-set()` / `image()` — これらは引数をベア文字列で
 *     書けるため（`image-set("https://…/a.png" 1x)`）、`url(` だけを見ると素通りする
 *
 * この判定は全要素の全属性に掛かる（`querySelectorAll("*")`）ので、記事本文の
 * `<a href="https://…">` を巻き込まないよう「スキームを含む値」では判定しない。
 * `image(` も CSS の値位置（先頭・`:`・`,`・`(` の直後）に限り、`alt="photo image(1)"`
 * のような散文を誤検出しないようにする。`image-set(` は `image(` と一致しないので別に並べる。
 */
const REMOTE_URL_FUNC_RE =
  /url\(\s*['"]?(?!#)|(?:-webkit-)?image-set\(|(?:^|[:,(])\s*image\(/i;

/**
 * 外部リソースを引く「値」を持つ属性を落とす。
 *   - `url(#...)` 以外の url(...) を含む値。style だけでなく fill / mask / clip-path /
 *     filter も取りうるので、属性名の列挙ではなく値の形で判定する
 *   - `background`（`<table background>` 等の表示用属性）
 *
 * Readability の _cleanStyles も style / background を落とすが、あれは svg で早期
 * return するのでインライン SVG の中（`<foreignObject>` の HTML を含む）には効かない。
 * 実装依存にしないよう本文全体に一律で掛ける。
 */
function stripRemoteUrlAttrs(el: SweepElement): void {
  for (const name of el.getAttributeNames()) {
    if (name.toLowerCase() === "background") {
      el.removeAttribute(name);
      continue;
    }
    if (REMOTE_URL_FUNC_RE.test(el.getAttribute(name) ?? "")) el.removeAttribute(name);
  }
}

/**
 * インライン `<svg>` の中の href / xlink:href の外部参照を落とす。`<image>` は上の
 * プロキシ経路に回すので触らず、それ以外は書き換え先が無いので属性ごと削除する
 * （`<use>` / `<feImage>` 等）。`#id`（同一文書内）参照は残す。
 * `<a href>` はクリック起点なので本文の HTML リンクと同じ扱いで残す。
 *
 * ここで落とす参照が実際にリクエストになるかはブラウザ次第（外部 `<use>` を読まない
 * 実装、外部 paint server を無視する実装がある）。当てにせず、参照そのものを消す。
 */
function stripSvgRemoteRefs(el: SweepElement): void {
  const tag = el.tagName.toLowerCase();
  if (tag === "image" || tag === "a") return;
  for (const name of el.getAttributeNames()) {
    const lower = name.toLowerCase();
    if (lower !== "href" && lower !== "xlink:href") continue;
    if (!(el.getAttribute(name) ?? "").trim().startsWith("#")) el.removeAttribute(name);
  }
}

/** 生き残った画像に共通で付ける保険。SVG の `<image>` では解釈されない（属性が無視される）。 */
function applyReaderImgDefaults(img: AttrElement): void {
  // プロキシを通らない経路（data:）や将来の抜け漏れに備える。
  // コードベース全体で外部画像を出すときの作法（favicon.tsx 等）と揃える。
  img.setAttribute("referrerpolicy", "no-referrer");
  // 画面外の画像は取りに行かない。フィルタをすり抜けた計測用画像も、
  // そこまでスクロールされなければリクエスト自体が発生しない。
  img.setAttribute("loading", "lazy");
}

type AttrElement = {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
};

type SweepElement = AttrElement & {
  tagName: string;
  getAttributeNames(): string[];
  removeAttribute(name: string): void;
};

/** `<img>` が実体として読む属性（優先順）。`srcset` は先頭候補に潰して比べる。 */
const IMG_SOURCE_ATTRS = ["src", "srcset", "data-src", "data-original"] as const;
/** `<svg>` の中の `<image>` が読む属性。src は解釈されない。 */
const SVG_IMAGE_SOURCE_ATTRS = ["href", "xlink:href"] as const;

/**
 * 画像要素の実体 src を選ぶ。`<img>` なら src → srcset の先頭候補 → data-src →
 * data-original、SVG の `<image>` なら href → xlink:href の順。
 *
 * lazy-load サイトは src に placeholder（spacer.gif 等）を置いて実体を data-src に
 * 逃がすので、placeholder らしい候補は後回しにする。全部 placeholder なら先頭を返し、
 * 呼び出し側の計測ピクセル判定に委ねる。
 */
function pickImageSource(img: AttrElement, attrs: readonly string[] = IMG_SOURCE_ATTRS): string {
  const candidates = attrs
    .map((name) => {
      const value = img.getAttribute(name) ?? "";
      return name === "srcset" ? firstSrcsetCandidate(value) : value;
    })
    .filter((c) => c.length > 0);
  return candidates.find((c) => !BLANK_IMAGE_RE.test(c)) ?? candidates[0] ?? "";
}

/**
 * `"a.jpg 1x, b.jpg 2x"` の先頭 URL を返す。srcset を落とすときの src フォールバック用。
 *
 * カンマではなく空白で切る。srcset の URL は空白だけが必ず percent-encode される一方
 * カンマは生で入りうる（imgix / Cloudinary の変換パラメータ）ので、カンマで切ると
 * それらの URL を途中でぶった切ってしまう。先頭候補の URL は必ず先頭から最初の
 * 空白までなので、この切り方なら descriptor の有無にも左右されない。
 */
function firstSrcsetCandidate(srcset: string): string {
  return srcset.replace(/^[\s,]+/, "").split(/\s+/)[0] ?? "";
}

/**
 * 計測用ピクセルらしい `<img>` か。
 * width / height が 0 か 1、または blank.gif / spacer.png 等の汎用空画像。
 * 完全ではない（CSS で 1px にするタイプは見抜けない）が、素直なものは落とせる。
 */
function isLikelyTrackingPixel(img: AttrElement, rawSrc: string): boolean {
  const w = parseInt(img.getAttribute("width") ?? "", 10);
  const h = parseInt(img.getAttribute("height") ?? "", 10);
  if (w === 0 || w === 1 || h === 0 || h === 1) return true;
  return BLANK_IMAGE_RE.test(rawSrc);
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[  -​]+/g, " ") // nbsp 等の特殊空白
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 注入用 `<base href="...">` の値として URL を埋め込めるように
 * HTML 属性で問題になる文字（&, ", <, >）だけ最小エスケープする。
 * URL 自体は RFC 的に "/<>& を生で持たないので、防衛的に処理する程度で十分。
 */
function encodeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ── 取得結果のメモリ LRU キャッシュ ──
// 同一 URL の再取得を防ぐ。Reader Mode は読み返し頻度が高いので 30s で十分。
// 永続化はしない（プロセス再起動で消える）。

type CacheEntry = { article: ReaderArticle; expiresAt: number };
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 256;
const cache = new Map<string, CacheEntry>();

export function getCachedReaderArticle(url: string): ReaderArticle | null {
  const entry = cache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(url);
    return null;
  }
  // LRU: 取得した key を末尾に移す
  cache.delete(url);
  cache.set(url, entry);
  return entry.article;
}

export function setCachedReaderArticle(url: string, article: ReaderArticle): void {
  if (cache.size >= CACHE_MAX) {
    // 先頭（最古）を 1 つ捨てる
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(url, { article, expiresAt: Date.now() + CACHE_TTL_MS });
}

/** テスト用。プロセス内のキャッシュをクリア。 */
export function clearReaderCache(): void {
  cache.clear();
}
