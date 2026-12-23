// チャットの「Python ブロックを足す」提案（propose_python）の純ロジック
//
// AI が書いたコードを、新しい Python ブロックとして足す案にする。案はコードだけを持つ。
// - その場では動かさない。反映しても動かさない（Python は利用者が「実行」を押したときだけ動く）
// - 保存された案は信頼しない入力: 文字列のコードだけを受け、上限で止める。実行結果（props.output）は
//   決して持ち込まない（結果があると、表への書き込みを「確かめ済み」と取り違える余地が生まれる）
// - 表は tables["名前"] で読む・書く。名前は計算ブロックと同じ表の名前（computeTableDisplayNames）

import { PYTHON_MAX_CODE_CHARS } from "../../python-block/python";

export const PYTHON_BLOCK_TYPE = "python";

/** 1 つの案のコードの上限（ブロックの上限より小さく、カードで読み切れる量に抑える） */
export const PYTHON_PROPOSAL_MAX_CHARS = Math.min(20_000, PYTHON_MAX_CODE_CHARS);
/** 1 つの案のコードの行数の上限 */
export const PYTHON_PROPOSAL_MAX_LINES = 400;

/** 正規化の前に受ける長さの上限（これを超える入力は正規化せずに断る） */
const PYTHON_PROPOSAL_MAX_RAW_CHARS = PYTHON_PROPOSAL_MAX_CHARS * 2;
/** 続けて置ける空行の上限（空行でコードの本体をカードの下に隠させない） */
export const PYTHON_PROPOSAL_MAX_BLANK_RUN = 5;

/**
 * 改行を揃え、末尾の空白を落とす（照合と表示を安定させる）。
 * 長すぎる入力は正規化せずに空を返す（呼び手の checkPythonCode が「無い」として断る）。
 * 末尾の空白は trimEnd で落とす（/\s+$/ は空白の長い連続で二次時間になる）
 */
export function normalizePythonCode(code: string): string {
  if (code.length > PYTHON_PROPOSAL_MAX_RAW_CHARS) return "\u0000too-long";
  return code.replace(/\r\n?/g, "\n").trimEnd();
}

/** コードとして受けられるか。だめなら理由（AI に返す英文）、よければ null */
export function checkPythonCode(code: string): string | null {
  if (code === "\u0000too-long") return `code is too long (at most ${PYTHON_PROPOSAL_MAX_CHARS} characters).`;
  if (!code.trim()) return "code is required.";
  if (code.length > PYTHON_PROPOSAL_MAX_CHARS) return `code is too long (at most ${PYTHON_PROPOSAL_MAX_CHARS} characters).`;
  if (code.split("\n").length > PYTHON_PROPOSAL_MAX_LINES) return `code is too long (at most ${PYTHON_PROPOSAL_MAX_LINES} lines).`;
  // NUL などの制御文字（タブ・改行以外）は受けない
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(code)) return "code contains control characters.";
  // 表示の向きを変える文字・見えない文字は受けない（カードの見た目と動く中身をずらさせない）
  if (/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/.test(code)) {
    return "code contains invisible or text-direction characters; remove them.";
  }
  if (new RegExp(`(?:\\n[ \\t]*){${PYTHON_PROPOSAL_MAX_BLANK_RUN + 2}}`).test(code)) {
    return `code has more than ${PYTHON_PROPOSAL_MAX_BLANK_RUN} blank lines in a row.`;
  }
  return null;
}

/**
 * コードに出てくる表の名前（tables["…"] / tables['…']）。文書順でなく、出てきた順・重複なし。
 * 読むか書くかは区別しない（書けば新しい表になり、読めば無い表は例外になる）
 */
export function pythonTableNamesInCode(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/tables\s*\[\s*(["'])((?:(?!\1)[^\\\n]|\\.)*)\1\s*\]/g)) {
    const name = m[2].replace(/\\(.)/g, "$1");
    if (name && !out.includes(name)) out.push(name);
  }
  return out.slice(0, 50);
}

/** コードが名前で指す、今のノートにある表のブロック ID（文書順の名前表から引く） */
export function pythonReadTableIds(code: string, names: Map<string, string>): string[] {
  const wanted = new Set(pythonTableNamesInCode(code));
  const ids: string[] = [];
  for (const [id, name] of names) if (wanted.has(name)) ids.push(id);
  return ids;
}

/**
 * 保存された案から、足すブロックの props を作る。コードと、空の実行結果だけ。通らなければ null。
 * output は明示して空にする（過去の実行結果を持ち込ませない。エディタの既定値と揃え、二重反映の照合も効かせる）
 */
export function buildPythonProps(props: Record<string, unknown>): { code: string; output: "" } | null {
  if (typeof props.code !== "string") return null;
  const code = normalizePythonCode(props.code);
  if (checkPythonCode(code) !== null) return null;
  return { code, output: "" };
}

/**
 * 案が読む表の ID（信頼しない入力なので文字列だけ）。blocks を渡すと、今の文書にある
 * 表・データ表のブロックだけに絞る（表でない場所を「表の直後」と偽らせない）
 */
export function pythonPayloadRefs(props: Record<string, unknown>, blocks?: any[]): string[] {
  const ids = Array.isArray(props.tables) ? props.tables.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  if (!blocks) return ids;
  const tableIds = new Set<string>();
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if ((b?.type === "table" || b?.type === "dataTable") && typeof b.id === "string") tableIds.add(b.id);
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return ids.filter((id) => tableIds.has(id));
}
