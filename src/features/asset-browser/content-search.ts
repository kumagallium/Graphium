// 素材の読み物（URL のリーダー表示・Word / Excel / PowerPoint・AI との会話・データ）の
// 中を探すコアロジック。照合と Range の復元は PDF 内検索（pdf-search.ts）と共通で、
// 索引の作り方だけが違う。
//
// PDF の text-layer は span が行の断片なので境界に空白を補うが、こちらは普通の HTML。
// - <b>Cu</b><sub>2</sub>O のようなインライン要素の境界は、つないだまま扱う
// - 段落・セル・リスト項目などのブロックの境界は改行で区切る。検索語の空白は半角 1 つに
//   畳まれるので改行を含まず、隣の段落やセルの文字とつながって当たることはない

import type { PageTextIndex } from "./pdf-search";

/** 検索の対象から外す要素に付ける目印（ツールバー・行番号など、本文でない文字） */
export const FIND_SKIP_ATTR = "data-find-skip";
/** 自分で Cmd+F を受ける部品（PdfViewer）に付ける目印。中に居るときは何もしない */
export const FIND_OWN_ATTR = "data-find-own";

/** CSS Custom Highlight の名前（app.css の ::highlight と揃える） */
export const CONTENT_HIGHLIGHT_NAMES = {
  all: "gph-content-match",
  active: "gph-content-match-active",
} as const;

/** 文の途中に現れる要素。ここに無いものはブロックとして扱い、前後を区切る */
const INLINE_TAGS = new Set(
  (
    "a abbr b bdi bdo big cite code data del dfn em font i ins kbd label mark q ruby s samp small " +
    "span strike strong sub sup time tt u var wbr img svg " +
    "math semantics mrow mi mn mo ms mtext mspace msub msup msubsup munder mover munderover mfrac msqrt mroot mstyle mpadded mphantom"
  ).split(" "),
);

/** 文字として読まないもの。rt / rp はふりがな（本文の語を分断する） */
const SKIP_TAGS = new Set(
  "style script noscript template svg rt rp annotation annotation-xml input textarea select".split(" "),
);

/** 隣とつながらないが、自分の中は 1 行として扱うもの（改行） */
const BREAK_TAG = "br";

function isSkipped(el: Element, tag: string): boolean {
  if (SKIP_TAGS.has(tag)) return true;
  if (el.hasAttribute(FIND_SKIP_ATTR)) return true;
  if (el.getAttribute("role") === "tablist" || el.getAttribute("role") === "search") return true;
  if (el.hasAttribute("data-selection-pill")) return true;
  // 閉じた <details> の中など、画面に出ていないものは数えない（辿っても見えないため）。
  // jsdom や古い WebView には checkVisibility が無いので、そのときは対象に含める
  const check = (el as { checkVisibility?: () => boolean }).checkVisibility;
  if (typeof check === "function" && tag !== "wbr") {
    // display: contents は箱を持たず checkVisibility が false になるが、中身は見えている
    if (!check.call(el) && getComputedStyle(el).display !== "contents") return true;
  }
  return false;
}

/** root の中の文字から検索用の索引を作る（空白は 1 つに畳み、ブロックの境界は改行にする） */
export function buildContentIndex(root: Element): PageTextIndex {
  const parts: string[] = [];
  const sources: PageTextIndex["sources"] = [];
  let pendingBreak = false;
  let pendingSpace: { node: Text; offset: number } | null = null;

  const visitText = (node: Text) => {
    const data = node.data;
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      if (/\s/.test(ch)) {
        pendingSpace ??= { node, offset: i };
        continue;
      }
      if (parts.length > 0) {
        if (pendingBreak) {
          parts.push("\n");
          sources.push({ node, offset: i });
        } else if (pendingSpace) {
          parts.push(" ");
          sources.push(pendingSpace);
        }
      }
      pendingBreak = false;
      pendingSpace = null;
      parts.push(ch);
      sources.push({ node, offset: i });
    }
  };

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      visitText(node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.localName;
    if (tag === BREAK_TAG) {
      pendingBreak = true;
      return;
    }
    if (el !== root && isSkipped(el, tag)) return;
    const block = !INLINE_TAGS.has(tag);
    if (block) pendingBreak = true;
    for (let child = el.firstChild; child; child = child.nextSibling) visit(child);
    if (block) pendingBreak = true;
  };
  visit(root);

  return { text: parts.join(""), sources };
}

/**
 * range が見えるように、root までのスクロールする祖先を順に動かす。
 * 表のように中にもう 1 つスクロール領域があるもの（Excel・データ）に対応するため、
 * 内側から外側へ 1 つずつ合わせる。
 */
export function scrollRangeIntoView(range: Range, root: HTMLElement): void {
  let el: HTMLElement | null =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  for (; el; el = el === root ? null : el.parentElement) {
    const style = getComputedStyle(el);
    const scrollsY = /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
    const scrollsX = /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
    if (!scrollsY && !scrollsX) continue;
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const area = el.getBoundingClientRect();
    if (scrollsY) {
      const delta = rect.top - area.top - area.height / 2 + rect.height / 2;
      if (Math.abs(delta) >= 8) el.scrollTop += delta;
    }
    // 横は、はみ出しているときだけ動かす
    if (scrollsX && (rect.left < area.left || rect.right > area.right)) {
      el.scrollLeft += rect.left - area.left - area.width / 2 + rect.width / 2;
    }
  }
}
