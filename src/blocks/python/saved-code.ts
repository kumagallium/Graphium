// 保存した Python コード（純ロジック）
//
// よく使うコードに名前と説明を付けて保存し、ほかのノートの Python ブロックへ写して使う。
//
// 決まり（計算の式 = blocks/calc/shelf.ts と同じ考え方）:
// - 保存するのは名前・コード・説明だけ。実行結果は保存しない（結果は、どの表・どの版で動かしたかとともにノートに残すもの）
// - 写すだけで、つながりは持たない。保存したコードを直しても、写した先のノートは変わらない
// - 写しただけでは動かさない（実行は利用者が「実行」を押す）
// - 名前は 1 つ。同じ名前で保存すると置き換える
// - 保存は saved-code-store.ts（appData の `python-snippets`）

export type SavedPythonCode = {
  /** 保存したものの中で 1 つ */
  name: string;
  /** 説明。無ければ空 */
  note: string;
  code: string;
  /** 保存した日時（ISO 8601） */
  addedAt: string;
};

export type SavedPythonCodeDraft = Omit<SavedPythonCode, "addedAt">;

export const SAVED_CODE_NAME_MAX = 80;
export const SAVED_CODE_NOTE_MAX = 200;
/** 1 件のコードの長さの上限（文字数）。全件が 1 つのファイルに入るので、ブロックの上限より小さくする */
export const SAVED_CODE_MAX = 50_000;

/** 前後の空の行と、行末の空白を落とす（字下げは残す） */
function tidyCode(code: string): string {
  const lines = code.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd());
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === "") start++;
  while (end > start && lines[end - 1] === "") end--;
  return lines.slice(start, end).join("\n");
}

const oneLine = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/** 保存できる形に整える。名前が無い・コードが無い・長すぎるものは null */
export function normalizeSavedCode(raw: { name?: unknown; note?: unknown; code?: unknown }): SavedPythonCodeDraft | null {
  // 整える前にも長さを見る（巨大な文字列を整えようとして固まらないように）
  if (typeof raw.name !== "string" || raw.name.length > SAVED_CODE_NAME_MAX * 4) return null;
  if (typeof raw.code !== "string" || raw.code.length > SAVED_CODE_MAX * 2) return null;
  const name = oneLine(raw.name);
  const code = tidyCode(raw.code);
  if (name === "" || name.length > SAVED_CODE_NAME_MAX || code === "" || code.length > SAVED_CODE_MAX) return null;
  const note = typeof raw.note === "string" ? oneLine(raw.note.slice(0, SAVED_CODE_NOTE_MAX * 4)).slice(0, SAVED_CODE_NOTE_MAX) : "";
  return { name, note, code };
}

/** 保存してあった 1 件を読む。形が違うもの・名前が整っていないもの（消せなくなるため）は null */
export function parseSavedCode(raw: unknown): SavedPythonCode | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const item = normalizeSavedCode(raw as Record<string, unknown>);
  const { name, addedAt } = raw as Record<string, unknown>;
  if (!item || item.name !== name) return null;
  return { ...item, addedAt: typeof addedAt === "string" ? addedAt.slice(0, 40) : "" };
}

export function isTooLongToSave(code: string): boolean {
  return code.length > SAVED_CODE_MAX && tidyCode(code).length > SAVED_CODE_MAX;
}

/** 同じコードで保存してあるもの（前後の空行の違いは同じとみなす） */
export function findSameCode(code: string, saved: readonly SavedPythonCode[]): SavedPythonCode | undefined {
  const text = tidyCode(code);
  return text === "" ? undefined : saved.find((s) => s.code === text);
}

/** その名前で保存してあるもの */
export function findByName(name: string, saved: readonly SavedPythonCode[]): SavedPythonCode | undefined {
  const text = oneLine(name);
  return saved.find((s) => s.name === text);
}

export function codeLineCount(code: string): number {
  return code.split("\n").filter((l) => l.trim() !== "").length;
}

/** 絞り込み（名前・説明・コードのどこかに、空白で区切った語がすべて含まれるもの） */
export function filterSavedCode(saved: readonly SavedPythonCode[], query: string): SavedPythonCode[] {
  const words = query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...saved];
  return saved.filter((s) => {
    const hay = `${s.name}\n${s.note}\n${s.code}`.normalize("NFKC").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
