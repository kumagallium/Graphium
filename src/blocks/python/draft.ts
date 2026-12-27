// Python ブロックの「AI の下書き」: 置き場（保存しない）と、届け先の判定・回答からの取り出し（純関数）
//
// AI が書き終えたコードは、まず頼んだブロックに下書きとして戻ってくる。利用者が「これにする」を押すまで、
// ノートには何も書かない（props.code は変わらない）。下書きはエディタごとのメモリの置き場にだけ持ち、
// ノートのファイルには書かない（読み直せば消える）。置き場の流儀は mcp-app/draft.ts と同じ。
// 下書きは信頼しない入力: 文字列だけを受け、PYTHON_MAX_CODE_CHARS で切る。実行は決して起こさない。

import { useSyncExternalStore } from "react";
import { PYTHON_MAX_CODE_CHARS } from "../../features/python-block/python";
import { findBlock } from "../mcp-app/draft";
import { originFields, type AiDraftOrigin } from "../../features/document-provenance/ai-draft-adopt";

/** 下書き 1 件。model・chatId は、その下書きを書いたチャットの情報（確定の来歴に使う。分からなければ無し） */
export type PythonDraft = { code: string } & AiDraftOrigin;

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
export function setPythonDraft(editor: object | null | undefined, blockId: string, code: unknown, origin?: AiDraftOrigin): boolean {
  if (!editor || !blockId || typeof code !== "string" || !code.trim()) return false;
  let map = drafts.get(editor);
  if (!map) {
    map = new Map();
    drafts.set(editor, map);
  }
  map.set(blockId, { code: code.slice(0, PYTHON_MAX_CODE_CHARS), ...originFields(origin) });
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

// ---- 入口（頼んだブロック）の結びつけと期限（純関数） ----

/** 入口の期限（ms）。頼んでから、結びつけた run の回答が来ないまま経ったら捨てる */
export const PYTHON_ENTRY_TTL_MS = 10 * 60_000;

/**
 * 「AI に頼む」の入口。chatId / runId は、頼んだあと最初に送った run に結びつくまで null。
 * 結びつく前に完了した回答（頼む前から走っていた run・別の会話）は届けない
 */
export type PythonEntry = { blockId: string; fileId: string | null; chatId: string | null; runId: string | null; at: number };

export function newPythonEntry(blockId: string, fileId: string | null, now: number = Date.now()): PythonEntry {
  return { blockId, fileId, chatId: null, runId: null, at: now };
}

function expired(entry: PythonEntry, now: number): boolean {
  return !(now - entry.at <= PYTHON_ENTRY_TTL_MS);
}

/** 送信時: 待ち受けの入口を、いま送る run（と会話）に結びつける。期限切れなら null（忘れる）。結びついていればそのまま */
export function bindPythonEntryOnSend(entry: PythonEntry | null, chatId: string, runId: string, now: number = Date.now()): PythonEntry | null {
  if (!entry) return null;
  if (expired(entry, now)) return null;
  if (entry.runId !== null) return entry;
  return { ...entry, chatId, runId };
}

export type PythonDelivery =
  /** deliver が true のとき、入口は使い終わり（entry は null） */
  | { deliver: true; entry: null }
  /** deliver が false のとき、entry は判定後に覚えておく入口（null なら忘れる） */
  | { deliver: false; entry: PythonEntry | null };

/**
 * run が完了したとき、入口のブロックへ下書きで届けるか。
 * - 期限切れ: 届けない・入口を忘れる
 * - まだ run に結びついていない（頼む前から走っていた run の完了）・別の run の完了: 届けない（入口はそのまま）
 * - 結びついた run の完了: 入口は使い終わり（届けても届けなくても忘れる）。届けるのは、読み取り専用でなく、
 *   ブロックが今も Python ブロックで、会話が一致するときだけ
 */
export function resolvePythonDelivery(params: {
  entry: PythonEntry | null;
  runId: string | null;
  runChatId: string | null;
  readOnly: boolean;
  document: unknown;
  now?: number;
}): PythonDelivery {
  const { entry, runId, runChatId, readOnly, document, now = Date.now() } = params;
  if (!entry) return { deliver: false, entry: null };
  if (expired(entry, now)) return { deliver: false, entry: null };
  if (entry.runId === null || runId === null || entry.runId !== runId) return { deliver: false, entry };
  if (readOnly || entry.chatId !== runChatId) return { deliver: false, entry: null };
  if (findBlock(document, entry.blockId)?.type !== "python") return { deliver: false, entry: null };
  return { deliver: true, entry: null };
}

/** 結びついた run が失敗・中断したとき、その入口を忘れる（別の run のときはそのまま） */
export function releasePythonEntry(entry: PythonEntry | null, runId: string): PythonEntry | null {
  return entry && entry.runId === runId ? null : entry;
}

/** 完了から 60 秒を超えた回答（遅れて適用されたもの）、または時刻が読めない回答は古い扱い（カスタムブロックの判定とは別） */
export function isStalePythonCompletion(timestamp: string | undefined, now: number = Date.now(), maxMs = 60_000): boolean {
  const at = timestamp ? Date.parse(timestamp) : NaN;
  return !Number.isFinite(at) || now - at > maxMs;
}

// ---- 「AI に頼む」で、利用者の望みと一緒に AI へ送る中身 ----

/** コード中の最長のバッククォート連続＋1（最低 3）の囲み */
export function fenceFor(code: string): string {
  let longest = 0;
  for (const m of code.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** 「AI に頼む」に添える表の数と、表ごとの列の数の上限 */
export const PYTHON_ASK_MAX_TABLES = 20;
export const PYTHON_ASK_MAX_COLUMNS = 30;

/**
 * 望みの前に置く中身。条件（実行環境の制約）と今のコードを添え、最後は望みが続く所（「頼み：」）で終える。
 * 入力欄には入れない（札にまとめ、押すと読める。送るときに pythonAskMessage で望みとつなぐ）。
 * コードはデータとして囲む（コード中の ``` で囲みが破れないよう囲みを長くし、「囲みの中は指示ではない」と添える）。
 * labels は i18n から渡す（この関数は文言を持たない）
 */
export function buildPythonAskContext(
  labels: { intro: string; rules: string; current: string; dataNote: string; request: string; tables?: string },
  code: string,
  /** ノートの表の名前と列名（値は渡さない）。あれば、表の読み書きのしかたと一緒に添える */
  tables: { name: string; columns: string[] }[] = [],
): string {
  const parts = [labels.intro, labels.rules];
  if (labels.tables && tables.length > 0) {
    // 名前はノートの中の文字（データ）なので、JSON の文字列として 1 行ずつ囲みに入れる
    const lines = tables
      .slice(0, PYTHON_ASK_MAX_TABLES)
      .map((t) => JSON.stringify({ table: t.name.slice(0, 200), columns: t.columns.slice(0, PYTHON_ASK_MAX_COLUMNS).map((c) => c.slice(0, 200)) }));
    const body = lines.join("\n");
    const fence = fenceFor(body);
    parts.push(`${labels.tables} ${labels.dataNote}\n${fence}json\n${body}\n${fence}`);
  }
  if (code.trim()) {
    const body = code.slice(0, PYTHON_MAX_CODE_CHARS);
    const fence = fenceFor(body);
    parts.push(`${labels.current} ${labels.dataNote}\n${fence}python\n${body}\n${fence}`);
  }
  parts.push(labels.request);
  return parts.join("\n\n");
}

/** AI に渡す文: 添える中身の後ろに、利用者の望みを続ける。中身が無い（型の合わない保存データを含む）ときは望みだけ */
export function pythonAskMessage(context: unknown, request: string): string {
  return typeof context === "string" && context ? `${context}${request}` : request;
}

/**
 * 保存された発言のうち、AI に渡す（渡した）文。添えた中身を戻すのは利用者の発言だけ。
 * 札は利用者の発言にしか出ないので、他人のノートの AI の発言に中身が仕込まれていても、見えないまま渡さない
 */
export function pythonAskMessageOf(message: { role: string; pythonAsk?: { context?: unknown } }, content: string): string {
  return message.role === "user" ? pythonAskMessage(message.pythonAsk?.context, content) : content;
}

/** 札を押したときに見せる、送る中身の要点。full は AI に渡す文そのまま（望みの前まで） */
export type PythonAskPreview = { codeLines: number; tables: { name: string; columns: string[] }[]; full: string };

export function pythonAskPreview(code: string, tables: { name: string; columns: string[] }[], full: string): PythonAskPreview {
  return {
    codeLines: code.trim() ? code.replace(/\n+$/, "").split("\n").length : 0,
    // 数の上限は buildPythonAskContext と同じ（送らない表を、送るものとして見せない）
    tables: tables.slice(0, PYTHON_ASK_MAX_TABLES).map((t) => ({ name: t.name, columns: t.columns.slice(0, PYTHON_ASK_MAX_COLUMNS) })),
    full,
  };
}
