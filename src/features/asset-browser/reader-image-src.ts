// Reader 本文画像の URL 変換（url-reader.ts の sanitizeReaderHtml と対）
//
// サーバーは本文の `<img src>` とインライン SVG の `<image href>` を
// `/api/url/image-proxy?url=<encoded>` というルート相対パスで返す。ルート相対なのは、
// Web / Tauri のどちらでも同じ本文文字列をサーバー側 LRU に載せられるようにするため。
// クライアント側の役目は 2 つだけ:
//
//   1. 描画前に apiBase() 基準へ解決する（Tauri では http://127.0.0.1:3001/api/...）
//   2. 「Graphium に保存」へ渡すときは元のリモート URL に戻す
//
// UrlReaderView.tsx から切り出しているのは、あちらが PdfViewer 経由で pdfjs を
// 引き込むため（純粋な文字列処理だけを import できるようにする）。

/** サーバーが画像要素に埋め込むプロキシパスの目印。 */
const IMAGE_PROXY_MARK = "/url/image-proxy?url=";
/**
 * プロキシパスを載せうる属性。`<img src>` に加えて `href` を見るのは、インライン SVG の
 * `<image>` が src を解釈せず href（サーバー側もそちらに書き込む）を読むため。
 */
const PROXIED_ATTRS = ["src", "href"] as const;

/**
 * 本文 HTML 中のルート相対な image-proxy パスを、base（apiBase() の戻り値）基準に解決する。
 *
 * マッチを `属性="` 込みに絞ってあるので、本文の散文に同じ文字列が出てきても書き換わらない。
 * `href` も対象なので `<a href="/api/url/image-proxy?url=...">` があれば一緒に絶対化されるが、
 * 行き先は自分の sidecar のままで、Readability は本文のリンクを絶対 URL に直すため
 * このルート相対な形が本文リンクとして現れることはない。
 * base が "/api" の Web 版では結果が同じ文字列になり実質 no-op。
 */
export function resolveProxiedImageSrc(html: string, base: string): string {
  let out = html;
  for (const attr of PROXIED_ATTRS) {
    // split/join = 正規表現を挟まない全置換（tsconfig の lib が replaceAll に届かない）
    out = out
      .split(`${attr}="/api${IMAGE_PROXY_MARK}`)
      .join(`${attr}="${base}${IMAGE_PROXY_MARK}`);
  }
  return out;
}

/** 読み込みを後回しにした画像の、元の属性名ごとの控え（data-graphium-src / data-graphium-href） */
const DEFERRED_PREFIX = "data-graphium-";

/**
 * 画像の URL をブラウザに読ませず、控えの属性に移す。
 * バックエンドが画面と同じプロセスにあるときは image-proxy の URL をブラウザが読めないので、
 * 描画したあとに loadDeferredImages で中身を取って入れる。
 */
export function deferProxiedImageSrc(html: string): string {
  let out = html;
  for (const attr of PROXIED_ATTRS) {
    out = out.split(` ${attr}="/api${IMAGE_PROXY_MARK}`).join(` ${DEFERRED_PREFIX}${attr}="/api${IMAGE_PROXY_MARK}`);
  }
  return out;
}

/**
 * 控えた URL（無ければ undefined）。表示中の blob: から元の画像をたどるのにも使う。
 * 同じ名前の属性は記事の側も書けるので、image-proxy 宛て以外は無かったことにする。
 */
export function deferredImageUrl(el: Element, attr: (typeof PROXIED_ATTRS)[number] = "src"): string | undefined {
  const url = el.getAttribute(`${DEFERRED_PREFIX}${attr}`);
  return url?.startsWith(`/api${IMAGE_PROXY_MARK}`) ? url : undefined;
}

/** 控えた画像の中身を上から順に（同時に 4 件まで）取って入れる。戻り値を呼ぶと止めて片付ける */
export function loadDeferredImages(root: ParentNode, fetchImage: typeof fetch = (...a) => fetch(...a)): () => void {
  const controller = new AbortController();
  const urls: string[] = [];
  const queue = PROXIED_ATTRS.flatMap((attr) =>
    [...root.querySelectorAll(`[${DEFERRED_PREFIX}${attr}]`)].flatMap((el) => {
      const url = el.tagName.toLowerCase() === "a" ? undefined : deferredImageUrl(el, attr);
      return url ? [{ el, attr, url }] : [];
    }),
  );
  const worker = async () => {
    for (let item = queue.shift(); item && !controller.signal.aborted; item = queue.shift()) {
      try {
        const res = await fetchImage(item.url, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const objectUrl = URL.createObjectURL(blob);
        urls.push(objectUrl);
        item.el.setAttribute(item.attr, objectUrl);
      } catch {
        // 取れない画像は、代替の文字（alt）だけを見せる
      }
    }
  };
  for (let i = 0; i < 4; i++) void worker();
  return () => {
    controller.abort();
    for (const url of urls) URL.revokeObjectURL(url);
  };
}

/**
 * image-proxy 経由の URL から元のリモート URL を取り出す。プロキシ URL でなければそのまま返す。
 *
 * これを忘れると保存側（note-app の onSaveImageAsAsset）がプロキシ URL をさらに
 * プロキシに包み、sidecar が自分自身を叩いたうえにファイル名の導出も壊れる。
 */
export function unwrapProxiedImageUrl(src: string): string {
  const at = src.indexOf(IMAGE_PROXY_MARK);
  if (at < 0) return src;
  // url は encodeURIComponent 済みの唯一のクエリパラメータなので、以降を丸ごと復号すればよい
  try {
    return decodeURIComponent(src.slice(at + IMAGE_PROXY_MARK.length));
  } catch {
    return src;
  }
}
