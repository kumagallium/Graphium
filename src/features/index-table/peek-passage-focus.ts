// 横のピークで開いたノートを、指定した文の所まで送って色を付ける。
//
// チャットの回答の番号 [1] から使う。ピークが開く前でも、もう開いていても届くように、
// 頼みを控えに置いて知らせる（SidePeek を開く経路は何本もあり、全部に引数を通さなくて済む）。

import { useEffect, useState } from "react";

export type PassageTarget = {
  /** 断片の始まりのブロック */
  blockId?: string;
  /** 探す文（1 行） */
  text: string;
};

type Request = { noteId: string; target: PassageTarget; at: number };

/** ピークが開くまで待つ長さ。過ぎた頼みは、あとで別の用で開いたときに効かないよう捨てる */
const REQUEST_TTL_MS = 10_000;

let pending: Request | null = null;
const listeners = new Set<() => void>();

/** noteId はピークに渡す形（ノートはそのまま、ナレッジは `wiki:<id>`） */
export function requestPeekPassage(noteId: string, target: PassageTarget): void {
  pending = { noteId, target, at: Date.now() };
  for (const fn of [...listeners]) fn();
}

function takeRequest(noteId: string): PassageTarget | null {
  if (!pending || pending.noteId !== noteId) return null;
  const { target, at } = pending;
  pending = null;
  return Date.now() - at <= REQUEST_TTL_MS ? target : null;
}

const flat = (s: string) => s.normalize("NFKC").replace(/^#{1,6}\s/, "").replace(/\s+/g, "");

/** 短い文は、含むかどうかで比べると無関係な行に当たる */
const MIN_PARTIAL = 10;

/** 文に当たるブロック。断片の始まりより後ろを先に見る。無ければ null */
export function findPassageBlock(lines: readonly { blockId: string; text: string }[], target: PassageTarget): string | null {
  const wanted = flat(target.text);
  if (!wanted) return null;
  const from = Math.max(0, lines.findIndex((l) => l.blockId === target.blockId));
  const ordered = [...lines.slice(from), ...lines.slice(0, from)];
  const own = ordered.map((l) => ({ id: l.blockId, text: flat(l.text) }));
  const hit =
    own.find((l) => l.text === wanted) ??
    own.find((l) => wanted.length >= MIN_PARTIAL && l.text.includes(wanted)) ??
    own.find((l) => l.text.length >= MIN_PARTIAL && wanted.includes(l.text));
  return hit?.id || null;
}

/** 開いた直後は画像や表で高さが変わるので、落ち着くまで送り直す */
const SCROLL_AT_MS = [0, 250, 800];

/**
 * ピークの中で頼みを受け取る。戻り値の missing は「文が見つからなかった」（答えのあとで書き換えたなど）。
 * readLines はいまの本文の行。エディタがまだ無ければ null
 */
export function usePeekPassageFocus(
  noteId: string,
  root: HTMLElement | null,
  ready: boolean,
  readLines: () => { blockId: string; text: string }[] | null,
): { css: string; missing: boolean; dismiss: () => void } {
  const [target, setTarget] = useState<PassageTarget | null>(null);
  const [blockId, setBlockId] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const take = () => {
      const next = takeRequest(noteId);
      if (next) setTarget(next);
    };
    take();
    listeners.add(take);
    return () => {
      listeners.delete(take);
    };
  }, [noteId]);

  useEffect(() => {
    if (!target || !ready || !root) return;
    const lines = readLines();
    if (!lines) return;
    const found = findPassageBlock(lines, target);
    setBlockId(found);
    setMissing(!found);
    if (!found) return;
    let moved = false;
    const stop = () => {
      moved = true;
    };
    const scroll = () => {
      if (moved) return;
      const el = root.querySelector(`[data-id="${CSS.escape(found)}"][data-node-type="blockOuter"]`);
      el?.scrollIntoView({ block: "center" });
    };
    // 利用者が自分で動かしたら、もう送らない
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) root.addEventListener(type, stop, { passive: true });
    const timers = SCROLL_AT_MS.map((ms) => window.setTimeout(scroll, ms));
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) root.removeEventListener(type, stop);
    };
    // readLines は毎回の描画で変わるが、読むのは頼みが来たときの 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, ready, root]);

  // id は CSS に入れるので、BlockNote の id の形だけを通す
  const css =
    blockId && /^[A-Za-z0-9_-]{1,100}$/.test(blockId)
      ? `[data-peek-passage] [data-id="${blockId}"][data-node-type="blockOuter"] { background: var(--amber-soft); border-radius: 4px; }`
      : "";
  return { css, missing, dismiss: () => setMissing(false) };
}
