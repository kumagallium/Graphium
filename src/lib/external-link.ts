// 外部リンクの開き方（Web / Tauri 両対応）。
//
// Tauri v2 の WebView では `<a target="_blank">` も `window.open()` も
// OS のブラウザを開かない（受け手のハンドラが無く、クリックしても何も起きない）。
// 世界照合の出典リンク（Wikipedia / DOI / arXiv）が開けない原因がこれ。
//
// 部品は揃っている（@tauri-apps/plugin-opener インストール済み・opener:default 許可済み）
// が、クライアントが openUrl() を一度も呼んでいなかった。ここで橋渡しする。

import { isTauri } from "./platform";
import { safeExternalHref } from "./safe-href";

/**
 * 外部 URL を OS のデフォルトブラウザで開く。
 * - Tauri: opener プラグインの openUrl() に流す（動的 import で web バンドルを汚さない）
 * - Web:   従来どおり window.open(_blank)
 *
 * openUrl が失敗したら window.open にフォールバックする（取りこぼしより誤動作の方がマシ）。
 */
export async function openExternalUrl(rawUrl: string): Promise<void> {
  // 入口で検査する。外部由来の URL（javascript: / data: / file: 等）はここで止める
  const url = safeExternalHref(rawUrl);
  if (!url) {
    console.warn("[external-link] 許可されないスキームの URL は開かない");
    return;
  }
  if (isTauri()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch (err) {
      console.warn("[external-link] openUrl 失敗、window.open にフォールバック:", err);
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * 「OS ブラウザで開くべき外部リンク」かどうか。
 * http(s) かつ現在のオリジンと異なる（クロスオリジン）ものだけを対象にする。
 * 同一オリジンの内部リンク（dev では http://localhost:5174/... 等）を誤って
 * 横取りしてアプリ外に飛ばさないための条件。世界照合の出典（Wikipedia / DOI /
 * arXiv）や bookmark / graph の外部 URL は常にクロスオリジンなのでここに入る。
 */
function isExternalHttpUrl(href: string): boolean {
  try {
    const u = new URL(href, window.location.href);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return u.origin !== window.location.origin;
  } catch {
    return false;
  }
}

/** クリックを横取りせず素通しする絶対スキーム（http(s) は外部リンクとして別に扱う） */
const PASSTHROUGH_SCHEMES = new Set(["http", "https", "mailto", "blob", "data"]);

/** href がアプリ自身のオリジン（スキーム・ホスト・ポートが同じ）を指す絶対 URL か */
export function isSameOriginHref(href: string, base: string = window.location.href): boolean {
  try {
    const here = new URL(base);
    const there = new URL(href);
    return there.protocol === here.protocol && there.host === here.host;
  } catch {
    return false;
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

/** 要素がリンクなら行き先の文字列、そうでなければ null。SVG の <a> は xlink:href も見る。 */
function linkHref(el: Element): string | null {
  if (el.localName !== "a" && el.localName !== "area") return null;
  const href = el.getAttribute("href");
  if (href !== null || el.namespaceURI !== SVG_NS) return href;
  return el.getAttribute("xlink:href") ?? el.getAttributeNS(XLINK_NS, "href");
}

/**
 * 押された場所から上へたどり、行き先を持ついちばん近い <a> / <area> を返す。
 * 行き先の無い <a> で止まらない（外側のリンクが、ブラウザの既定の動作として働くため）。
 */
export function findClosestLink(target: EventTarget | null): { element: Element; href: string } | null {
  const node = target as Node | null;
  if (!node) return null;
  let el = node.nodeType === 1 ? (node as Element) : node.parentElement;
  for (; el; el = el.parentElement) {
    const href = linkHref(el);
    if (href !== null) return { element: el, href };
  }
  return null;
}

/**
 * Tauri 環境でのみ、ドキュメント全体のアンカークリックを横取りして
 * 外部 http(s) リンクを openUrl() に流すグローバルハンドラを仕込む。
 *
 * `<a href target="_blank">` で描画している全箇所（世界照合バナーの出典など）を
 * 個別に書き換えずに一括で救う。capture フェーズで拾い、外部リンクのみ
 * preventDefault する（アプリ内ルーティングや mailto: 等は素通し）。
 */
export function installExternalLinkHandler(): void {
  if (!isTauri()) return;
  document.addEventListener(
    "click",
    (e) => {
      // 修飾キー併用（新規タブ等の OS 操作）は尊重して素通し
      if (e.defaultPrevented || e.button !== 0) return;
      // SVG の <a>（href が SVGAnimatedString・xlink:href のみの場合もある）と <area> も拾う。
      // 拾わないと既定動作でメインウィンドウ自体が外部ページへ遷移する。
      const link = findClosestLink(e.target);
      if (!link) return;
      const { element: anchor, href } = link;
      if (!href) return;
      if (!isExternalHttpUrl(href)) {
        // 許可リストにない絶対スキーム（javascript: / vbscript: / smb: / file: / ms-msdt: など
        // OS のハンドラを呼べるもの）は遷移させず、何もしない。相対・# 始まり・mailto・
        // ダウンロード用の blob: / data: は素通し（アプリ内の <a href> に入るのはこれらだけ）
        // eslint-disable-next-line no-control-regex
        const norm = href.replace(/[\u0000-\u0020\u007f-\u009f]+/g, "");
        const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(norm)?.[1].toLowerCase();
        // アプリ自身のオリジンを指す絶対 URL（macOS の本番は tauri://localhost/…#note/<id>。
        // 「リンクをコピー」が作る形）はアプリ内の移動なので素通しする
        if (scheme && !PASSTHROUGH_SCHEMES.has(scheme) && !isSameOriginHref(norm)) e.preventDefault();
        return;
      }
      // エディタ本文（contenteditable）内のリンクはサイドピークのリーダーで開く
      // （note-app / side-peek のクリックハンドラが担当）。ここで openUrl すると
      // 「外部ブラウザとピークが同時に開く」二重動作になるので素通しする。
      if (anchor.closest('[contenteditable="true"]')) return;
      e.preventDefault();
      void openExternalUrl(new URL(href, window.location.href).toString());
    },
    true,
  );
}
