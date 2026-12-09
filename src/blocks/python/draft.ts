// Python ブロックの「AI の下書き」: 置き場（保存しない）と、届け先の判定・回答からの取り出し（純関数）
//
// AI が書き終えたコードは、まず頼んだブロックに下書きとして戻ってくる。利用者が「これにする」を押すまで、
// ノートには何も書かない（props.code は変わらない）。下書きはエディタごとのメモリの置き場にだけ持ち、
// ノートのファイルには書かない（読み直せば消える）。置き場の流儀は mcp-app/draft.ts と同じ。
// 下書きは信頼しない入力: 文字列だけを受け、PYTHON_MAX_CODE_CHARS で切る。実行は決して起こさない。

import { useSyncExternalStore } from "react";
import { PYTHON_MAX_CODE_CHARS } from "../../features/python-block/python";
import { findBlock, isStaleCompletion, type DraftEntry } from "../mcp-app/draft";

export type PythonDraft = { code: string };

const drafts = new WeakMap<object, Map<string, PythonDraft>>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of [...listeners]) l();
}

export function subscribePythonDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 下書きを置く（同じブロックにあれば上書き）。文字列でない・空（空白だけ）は置かず false。大きすぎれば上限で切る */
export function setPythonDraft(editor: object | null | undefined, blockId: string, code: unknown): boolean {
  if (!editor || !blockId || typeof code !== "string" || !code.trim()) return false;
  let map = drafts.get(editor);
  if (!map) {
    map = new Map();
    drafts.set(editor, map);
  }
  map.set(blockId, { code: code.slice(0, PYTHON_MAX_CODE_CHARS) });
  notify();
  return true;
}

export function getPythonDraft(editor: object | null | undefined, blockId: string | null | undefined): PythonDraft | undefined {
  if (!editor || !blockId) return undefined;
  return drafts.get(editor)?.get(blockId);
}

/** 下書きを消す。expected を渡したときは、まだその下書きのときだけ消す */
export function clearPythonDraft(editor: object | null | undefined, blockId: string, expected?: PythonDraft): void {
  if (!editor) return;
  const map = drafts.get(editor);
  const cur = map?.get(blockId);
  if (!map || !cur) return;
  if (expected && cur !== expected) return;
  map.delete(blockId);
  notify();
}

/** ブロックが無くなった下書きを捨てる。捨てた件数を返す */
export function prunePythonDrafts(editor: object | null | undefined, exists: (blockId: string) => boolean): number {
  const map = editor ? drafts.get(editor) : undefined;
  if (!map) return 0;
  let n = 0;
  for (const id of [...map.keys()]) {
    if (!exists(id)) {
      map.delete(id);
      n++;
    }
  }
  if (n > 0) notify();
  return n;
}

export function usePythonDraft(editor: object | null | undefined, blockId: string | null | undefined): PythonDraft | undefined {
  return useSyncExternalStore(
    subscribePythonDraft,
    () => getPythonDraft(editor, blockId),
    () => undefined,
  );
}

// ---- 回答からの取り出し ----

/**
 * 回答の中の ```python（python / python3 / py / py3）のコードを、出てくる順に。**閉じの囲みがあるものだけ**
 * （途中で切れた回答の断片を、下書き・ブロック化に使わない）。空（空白だけ）は含めない。上限で切る
 */
export function pythonFencesOf(markdown: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)[ \t]{0,3}(`{3,}|~{3,})[ \t]*(?:python3?|py3?)\b[^\n]*\n([\s\S]*?)(?:(\n[ \t]{0,3}\1[`~]*[ \t]*(?=\n|$))|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    if (m[3] === undefined) continue;
    const code = m[2].replace(/\n$/, "");
    if (code.trim()) out.push(code.slice(0, PYTHON_MAX_CODE_CHARS));
  }
  return out;
}

/** 回答の中の、最後の ```python のコード。無ければ null */
export function lastPythonCode(markdown: string): string | null {
  const all = pythonFencesOf(markdown);
  return all.length > 0 ? all[all.length - 1] : null;
}

// ---- 届け先の判定（純関数） ----

export type PythonDelivery =
  | { deliver: true; entry: DraftEntry }
  /** deliver が false のとき、entry は判定後に覚えておく入口（null なら忘れる） */
  | { deliver: false; entry: DraftEntry | null };

/**
 * 書き終えた回答のコードを、入口の Python ブロックへ下書きで届けるか。
 * - 読み取り専用: 届けない（入口はそのまま）
 * - ブロックが消えた・Python ブロックでなくなった: 届けない・入口を忘れる
 * - 待ち受け（chatId が null）は、この回答の会話に結びつける。結びついたあとは、その会話の回答だけ届ける
 */
export function resolvePythonDelivery(params: {
  entry: DraftEntry | null;
  runChatId: string | null;
  readOnly: boolean;
  document: unknown;
}): PythonDelivery {
  const { entry, runChatId, readOnly, document } = params;
  if (!entry) return { deliver: false, entry: null };
  if (readOnly) return { deliver: false, entry };
  if (findBlock(document, entry.blockId)?.type !== "python") return { deliver: false, entry: null };
  const bound: DraftEntry = entry.chatId === null ? { ...entry, chatId: runChatId } : entry;
  if (bound.chatId !== runChatId) return { deliver: false, entry: bound };
  return { deliver: true, entry: bound };
}

export { isStaleCompletion };

// ---- 「AI に頼む」でチャットの入力欄に入れる文 ----

/**
 * 入力欄に入れる書き出し。条件（実行環境の制約）と今のコードを添え、最後は利用者が頼みを書き足す所で終える。
 * labels は i18n から渡す（この関数は文言を持たない）
 */
export function buildPythonAskDraft(labels: { intro: string; rules: string; current: string; request: string }, code: string): string {
  const parts = [labels.intro, labels.rules];
  if (code.trim()) parts.push(`${labels.current}\n\`\`\`python\n${code.slice(0, PYTHON_MAX_CODE_CHARS)}\n\`\`\``);
  parts.push(labels.request);
  return parts.join("\n\n");
}
