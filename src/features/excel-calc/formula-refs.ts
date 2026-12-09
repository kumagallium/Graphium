// Excel の式の中のセル参照を扱う（純粋な関数。DOM に触らない）
//
// - 共有式（Excel が「下へコピーした式」を縮めて保存する形）を、各セルの式に戻す: shiftFormula
// - 式を「同じ行」の形に書き直す（=O3/((N3/2)^2*PI()*H3) → O{r}/((N{r}/2)^2*PI()*H{r})）: toRowRelative
//   列ごとの式の規則をまとめ、例外の行を見つけるのに使う
//
// 決め事:
// - 文字列（"…"）の中は参照として扱わない
// - シート名つきの参照（相対密度!H3・'My Sheet'!A1）はシート名ごと残す
// - LOG10( のような関数名は参照として扱わない（後ろが「(」のもの）
// - 列全体（A:A）・名前付き範囲・R1C1 形式は扱わない（そのまま残す）

// シート名の部分は 64 文字まで（上限が無いと、参照にならない長い文字の並びで二乗の時間がかかる）
const REF = /(?:('(?:[^']|''){1,64}'|[^\s=+\-*/^&(),:;<>!"'{}[\]%]{1,64})!)?(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.])/y;

export type CellRef = {
  /** シート名（引用符を外したもの）。同じシートなら undefined */
  sheet?: string;
  col: number;
  row: number;
  absCol: boolean;
  absRow: boolean;
};

function lettersToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function indexToLetters(index: number): string {
  let s = "";
  let n = index;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * 式の中のセル参照を順に置き換える。replace が返した文字列で、参照（シート名を含む）を差し替える
 */
export function mapRefs(formula: string, replace: (ref: CellRef, sheetText: string | undefined) => string): string {
  let out = "";
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i];
    // 文字列の中は飛ばす（"" は引用符 1 つ）
    if (ch === '"') {
      let j = i + 1;
      while (j < formula.length) {
        if (formula[j] === '"') {
          if (formula[j + 1] === '"') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out += formula.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // 直前が英数字・_・. なら、名前の途中なので参照の始まりではない
    const prev = i > 0 ? formula[i - 1] : "";
    if (!/[A-Za-z0-9_.]/.test(prev)) {
      REF.lastIndex = i;
      const m = REF.exec(formula);
      if (m) {
        const sheetText = m[1];
        const sheet = sheetText ? (sheetText.startsWith("'") ? sheetText.slice(1, -1).replace(/''/g, "'") : sheetText) : undefined;
        out += replace(
          { sheet, col: lettersToIndex(m[3]), row: Number(m[5]), absCol: m[2] === "$", absRow: m[4] === "$" },
          sheetText,
        );
        i = REF.lastIndex;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

const refText = (ref: CellRef, sheetText: string | undefined, col: string, row: string) =>
  `${sheetText ? `${sheetText}!` : ""}${ref.absCol ? "$" : ""}${col}${ref.absRow ? "$" : ""}${row}`;

/** 共有式を、別のセルの式に直す（相対参照だけを行・列ずらす） */
export function shiftFormula(formula: string, dRow: number, dCol: number): string {
  return mapRefs(formula, (ref, sheetText) => {
    const col = ref.absCol ? ref.col : ref.col + dCol;
    const row = ref.absRow ? ref.row : ref.row + dRow;
    if (col < 1 || row < 1) return "#REF!";
    return refText(ref, sheetText, indexToLetters(col), String(row));
  });
}

/**
 * 式を、そのセルの行から見た形に書き直す。同じ行は {r}、ほかの行は {r+1} / {r-2}、
 * 行を固定した参照（$3）はそのまま。下へコピーした式は、どの行でも同じ文字列になる
 */
export function toRowRelative(formula: string, row: number): string {
  return mapRefs(formula, (ref, sheetText) => {
    const col = indexToLetters(ref.col);
    if (ref.absRow) return refText(ref, sheetText, col, String(ref.row));
    const d = ref.row - row;
    return refText(ref, sheetText, col, d === 0 ? "{r}" : `{r${d > 0 ? "+" : ""}${d}}`);
  });
}

/** 式が読んでいるシート名（自分のシートは含めない） */
export function referencedSheets(formula: string): string[] {
  const out = new Set<string>();
  mapRefs(formula, (ref, sheetText) => {
    if (ref.sheet) out.add(ref.sheet);
    return sheetText ?? "";
  });
  return [...out];
}
