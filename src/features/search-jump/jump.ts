// 検索から開いたノートで、語のある最初のブロックへ移る。
//
// 開いた先の本文は非同期に組み上がるので、目印（data-note-root）の付いた器の中に
// ブロックが出るまで待つ。全画面でも横のパネルでも同じ。見つからなければ何もしない（先頭のまま）。

import { revealStepTable } from "../../blocks/step/reveal";
import { searchJumpTerms } from "./terms";
import { normalizeNfkc } from "../../lib/normalize-text";

const POLL_MS = 100;
/** 本文が出るまで待つ上限 */
const GIVE_UP_MS = 5000;
/** 本文が出たあと、語が見つからないまま待つ回数（表などが後から描かれる分） */
const RETRIES_AFTER_CONTENT = 10;
/** 色を付けておく時間 */
const FLASH_MS = 1500;
const FLASH_STYLE_ID = "search-jump-flash";

/** 器の目印。値はノートの id */
export const NOTE_ROOT_ATTR = "data-note-root";

let cancelCurrent: (() => void) | null = null;

const bare = (id: string) => id.replace(/^(wiki|skill):/, "");
const fold = (s: string) => normalizeNfkc(s).toLowerCase();

/** 語を全部含む最初のブロック。無ければ、どれか 1 語を含む最初のブロック */
export function findTermBlock(root: Element, query: string): Element | null {
  const words = searchJumpTerms(query).words.map(fold);
  if (words.length === 0) return null;
  const blocks = Array.from(root.querySelectorAll(".bn-block-content"));
  const texts = blocks.map((el) => fold(el.textContent ?? ""));
  let at = texts.findIndex((text) => words.every((w) => text.includes(w)));
  if (at < 0) at = texts.findIndex((text) => words.some((w) => text.includes(w)));
  return at < 0 ? null : blocks[at].closest('[data-node-type="blockOuter"]');
}

/** ブロックに一時的な色を付ける（本文の DOM は触らず、style で当てる。再描画で消えないように） */
function flash(blockId: string): () => void {
  document.getElementById(FLASH_STYLE_ID)?.remove();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(blockId)) return () => {};
  const style = document.createElement("style");
  style.id = FLASH_STYLE_ID;
  style.textContent = `[${NOTE_ROOT_ATTR}] [data-id="${blockId}"][data-node-type="blockOuter"] { outline: 2px solid #5b8fb9; }`;
  document.head.appendChild(style);
  const timer = setTimeout(() => style.remove(), FLASH_MS);
  return () => {
    clearTimeout(timer);
    style.remove();
  };
}

export function jumpToSearchTerm(noteId: string, query: string): void {
  jumpTo(noteId, searchJumpTerms(query).phrase ? (root) => findTermBlock(root, query) : null);
}

/** 決まったブロックへ移る（ノートを並べて比べる画面から、値のあるステップを開くとき） */
export function jumpToBlock(noteId: string, blockId: string): void {
  jumpTo(noteId, (root) =>
    Array.from(root.querySelectorAll('[data-node-type="blockOuter"]')).find((el) => el.getAttribute("data-id") === blockId) ?? null,
  );
}

function jumpTo(noteId: string, find: ((root: Element) => Element | null) | null): void {
  cancelCurrent?.();
  cancelCurrent = null;
  if (!find) return;

  const startedAt = Date.now();
  let retries = 0;
  let found: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let clearFlash: (() => void) | null = null;

  const tick = () => {
    const roots = Array.from(document.querySelectorAll(`[${NOTE_ROOT_ATTR}]`)).filter(
      (el) => bare(el.getAttribute(NOTE_ROOT_ATTR) ?? "") === bare(noteId),
    );
    let block: Element | null = null;
    let hasContent = false;
    for (const root of roots) {
      if (root.querySelector(".bn-block-content")) hasContent = true;
      block = find(root);
      if (block) break;
    }
    if (block) {
      // 2 回続けて同じブロックが見つかったら（配置が落ち着いたら）送る
      if (block === found) {
        revealStepTable(block);
        // 画面より長いブロック（ステップなど）は、真ん中でなく頭をそろえる
        const tall = block.getBoundingClientRect().height > window.innerHeight * 0.6;
        block.scrollIntoView?.({ block: tall ? "start" : "center" });
        clearFlash = flash(block.getAttribute("data-id") ?? "");
        return;
      }
      found = block;
    } else if (hasContent && ++retries > RETRIES_AFTER_CONTENT) {
      return;
    }
    if (Date.now() - startedAt < GIVE_UP_MS) timer = setTimeout(tick, POLL_MS);
  };
  timer = setTimeout(tick, POLL_MS);

  cancelCurrent = () => {
    if (timer) clearTimeout(timer);
    clearFlash?.();
  };
}
