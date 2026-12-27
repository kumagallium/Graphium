// 長い資料を抜き出しで読んでいる途中の控え。
//
// 抜き出しは区間ごとに進み、足した行の多くは全区間のあとでまとめてページに保存する。
// 控えが無いと、途中で終わった資料は「もうページが引いている資料」に見え、次は 1 区間目から
// 遅い書き方（ページごとの書き直し）で読み直すか、読み終えた資料として飛ばされる。読み終えた区間の
// 番号と、まだ保存していない行を残し、続きの区間から読む。最後まで読めたら消す。
//
// 資料ごとに 1 つのファイルに分ける。1 つの読み書きの失敗が、ほかの資料の控えを巻き込まないように。

import { cyrb53 } from "./asterism-knowledge";
import type { StorageProvider } from "../../lib/storage/types";

export const EXTRACT_PROGRESS_PREFIX = "topic-extract-progress_";

export type ExtractProgressTopic = {
  id: string;
  /** この資料から足した行。先頭の saved 行は、もうページに保存してある */
  lines: string[];
  saved: number;
  /** この控えを書いたときの、保存済みの本文の指紋。違えば、間にページが直されている */
  base: string;
  /** 書き終えたがまだ保存していない本文（整理の結果・回答ページ） */
  body?: string;
};

/** 行は決まったが、まだ作れていないページ */
export type ExtractProgressPending = { title: string; lines: string[]; type?: string; main?: boolean };

export type ExtractProgress = {
  /** 資料の本文の指紋。違えば使わない */
  fingerprint: string;
  /** URL の資料を、あとから読み直す経路で取り出したときの本文の指紋（取り込みと取り出し方が違う） */
  altFingerprint?: string;
  /** 読んでいる本文。取り出し方で本文が少し違っても、同じ区間の切り方で続けるために持つ */
  text: string;
  /** 区間の数。アプリの更新で切り方が変わったら使わない */
  windows: number;
  /** 読み終えた区間の番号（0 始まり） */
  done: number[];
  survey?: string;
  /** 主題のページの id */
  main?: string;
  /** 全区間を読み、整理まで済んだか */
  organized?: boolean;
  /** 資料の全文から組み直した（行を足さない）ページの id */
  migrated: string[];
  topics: ExtractProgressTopic[];
  pending: ExtractProgressPending[];
};

export type ExtractProgressStore = {
  /** 無ければ（形が違えば）null。読み取りの失敗は例外 */
  load: (sourceId: string) => Promise<ExtractProgress | null>;
  /** null を渡すと消す */
  save: (sourceId: string, progress: ExtractProgress | null) => Promise<void>;
  /** 途中の控えがある資料の id */
  unfinishedIds: () => Promise<Set<string>>;
};

/** 本文の指紋。取り込みと再開で前後の空白だけが違うことがあるので、そこは見ない */
export function extractProgressFingerprint(text: string): string {
  const t = text.trim();
  return `${t.length}:${cyrb53(t).toString(16)}`;
}

/**
 * 控えと同じ資料か。PDF・Word は id がファイルを指すので、id が同じなら中身も同じ
 * （読み取り方で文字が少し違っても、控えた本文のまま続ける）。ほかは本文で見る —
 * ノートは間に書き足されることがあり、そのときは読み直す
 */
export function isSameExtractSource(progress: ExtractProgress, sourceId: string, text: string): boolean {
  if (/^(pdf|document):/.test(sourceId)) return true;
  const fingerprint = extractProgressFingerprint(text);
  return progress.fingerprint === fingerprint || progress.altFingerprint === fingerprint;
}

/** 保存済みの本文の指紋 */
export function topicBodyHash(body: string): string {
  return `${body.length}:${cyrb53(body).toString(16)}`;
}

/** 資料の控えのキー。資料の id には URL など使えない文字が入るので、指紋にする（中の sourceId で確かめる） */
export function extractProgressKey(sourceId: string): string {
  return `${EXTRACT_PROGRESS_PREFIX}${sourceId.length}_${cyrb53(sourceId).toString(16)}`;
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
// 1 行が 1 つの文。改行を含む行はページの形を壊すので、控えごと使わない
const isLines = (v: unknown): v is string[] => isStrings(v) && !v.some((l) => /[\r\n]/.test(l));

function isTopic(v: unknown): v is ExtractProgressTopic {
  const t = v as Partial<ExtractProgressTopic> | null;
  return typeof t?.id === "string" && isLines(t.lines) && typeof t.base === "string"
    && Number.isInteger(t.saved) && t.saved! >= 0 && t.saved! <= t.lines.length
    && (t.body === undefined || typeof t.body === "string");
}

function isPending(v: unknown): v is ExtractProgressPending {
  const t = v as Partial<ExtractProgressPending> | null;
  return typeof t?.title === "string" && isLines(t.lines) && (t.type === undefined || typeof t.type === "string");
}

const optionalString = (v: unknown) => v === undefined || typeof v === "string";

/** 控えの中身を確かめる。形が違えば null（控えが無いときと同じ動きになる） */
export function parseExtractProgress(raw: unknown): { sourceId: string; progress: ExtractProgress } | null {
  const file = raw as { version?: unknown; sourceId?: unknown; progress?: Partial<ExtractProgress> | null } | null;
  if (file?.version !== 1 || typeof file.sourceId !== "string") return null;
  const p = file.progress;
  if (typeof p?.fingerprint !== "string" || typeof p.text !== "string" || !Number.isInteger(p.windows)) return null;
  if (!Array.isArray(p.done) || !p.done.every((n) => Number.isInteger(n) && n >= 0)) return null;
  if (!isStrings(p.migrated) || !Array.isArray(p.topics) || !p.topics.every(isTopic)) return null;
  if (!Array.isArray(p.pending) || !p.pending.every(isPending)) return null;
  if (!optionalString(p.survey) || !optionalString(p.main) || !optionalString(p.altFingerprint)) return null;
  return { sourceId: file.sourceId, progress: p as ExtractProgress };
}

type ProgressProvider = Pick<StorageProvider, "readAppData" | "readAppDataStrict" | "writeAppData" | "listAppDataKeys" | "deleteAppData">;

/** 保管庫のアプリ付随データに置く。一覧・削除ができない保管庫では控えない（undefined） */
export function createExtractProgressStore(provider: ProgressProvider): ExtractProgressStore | undefined {
  if (!provider.readAppData || !provider.writeAppData || !provider.listAppDataKeys || !provider.deleteAppData) return undefined;
  // 「無い」と「読めない」を分ける（読めないだけの控えを、無いものとして上書きしないため）
  const read = async (key: string) => parseExtractProgress(
    await (provider.readAppDataStrict ? provider.readAppDataStrict(key) : provider.readAppData!(key)),
  );
  return {
    load: async (sourceId) => {
      const found = await read(extractProgressKey(sourceId));
      return found?.sourceId === sourceId ? found.progress : null;
    },
    save: async (sourceId, progress) => {
      const key = extractProgressKey(sourceId);
      if (progress) await provider.writeAppData!(key, { version: 1, sourceId, progress });
      else await provider.deleteAppData!(key);
    },
    unfinishedIds: async () => {
      const ids = new Set<string>();
      for (const key of await provider.listAppDataKeys!(EXTRACT_PROGRESS_PREFIX)) {
        const found = await read(key).catch(() => null);
        if (found) ids.add(found.sourceId);
      }
      return ids;
    },
  };
}
