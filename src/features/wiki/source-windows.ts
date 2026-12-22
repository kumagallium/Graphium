// 資料テキストを窓（LLM に一度に渡す範囲）に分割する純関数。
// 長い資料（PDF 抽出で 80,000 字を超えるもの）をトピック段が窓ごとに読むために使う。
// 実測（窓 4,000 字・重ね 400 字）で裏づけのある文が大幅に増えたため、値は固定する
// （設定項目にはしない）。

/** 窓の大きさ・重なりは固定値。実測結果に基づくため設定項目にはしない */
export const WINDOW_SIZE = 4000;
export const WINDOW_OVERLAP = 400;

export type SourceWindow = { index: number; start: number; end: number; text: string };

export type SplitOptions = {
  size?: number;
  overlap?: number;
  /** size の手前何文字以内で文末を探すか（既定は overlap と同じ） */
  boundarySlack?: number;
};

// 文末とみなす区切り: 。．！？!? の直後 / 改行 / ". " の直後
const SENTENCE_END_RE = /[。．！？!?]|\n|\. /g;

/**
 * text[from, upperBound) の範囲で、upperBound に一番近い「文末の直後」の位置を探す。
 * 見つからなければ undefined。
 */
function findBoundary(text: string, from: number, upperBound: number, slack: number): number | undefined {
  const lowerBound = Math.max(from, upperBound - slack);
  if (upperBound <= from) return undefined;
  let best: number | undefined;
  SENTENCE_END_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SENTENCE_END_RE.exec(text)) !== null) {
    const endPos = m.index + m[0].length; // 区切り文字の直後
    if (endPos <= from) continue;
    if (endPos > upperBound) break;
    if (endPos >= lowerBound) best = endPos;
  }
  return best;
}

/**
 * 資料全文を窓に分割する。
 * - text.length が size 以下なら窓 1 枚（全文そのまま）
 * - 各窓は先頭から size 字を目安に区切るが、区切り位置は size の手前 boundarySlack 字以内で
 *   最後の文末に寄せる（見つからなければ size でそのまま切る）
 * - 次の窓は区切り位置から overlap 字戻って始める（ただし前の窓の開始より後ろ — 無限ループ防止）
 */
export function splitIntoWindows(text: string, options?: SplitOptions): SourceWindow[] {
  const size = options?.size ?? WINDOW_SIZE;
  const overlap = options?.overlap ?? WINDOW_OVERLAP;
  const slack = options?.boundarySlack ?? overlap;
  if (size <= 0) throw new Error("size must be > 0");
  if (overlap < 0 || overlap >= size) throw new Error("overlap must be in [0, size)");

  if (text.length <= size) {
    return [{ index: 0, start: 0, end: text.length, text }];
  }

  const windows: SourceWindow[] = [];
  let start = 0;
  let index = 0;
  while (start < text.length) {
    const targetEnd = Math.min(start + size, text.length);
    let end: number;
    if (targetEnd >= text.length) {
      end = text.length;
    } else {
      const boundary = findBoundary(text, start, targetEnd, slack);
      end = boundary ?? targetEnd;
      if (end <= start) end = targetEnd; // 保険（無限ループ防止）
    }
    windows.push({ index, start, end, text: text.slice(start, end) });
    index++;
    if (end >= text.length) break;
    const nextStart = Math.max(start + 1, end - overlap);
    start = nextStart;
  }
  return windows;
}

// ── 1 回の書き込みに入れる窓の数 ──
// 長い資料を窓ごとに 1 回ずつ書き直すと、同じトピックの本文を窓の数だけ丸ごと書き直す
// （31 窓で書き直し 210 回の実績）。そこで、トピックごとに触れた窓を N 枚ずつの束にして、
// 1 束 1 回の書き込みにする。N はモデルの 1 回の入力の枠に収まる数にする。

/**
 * 1 回の書き込みの窓数の上限（文脈が分からないときの値でもある）。
 * 8 窓を 1 回で渡すと、資料全体にまたがるトピックの本文が圧縮され、資料の内容の拾い上げが落ちた
 * （2026-12-22 の測定）。2 窓なら窓ごとに書く方式と並んだので 2 にする。
 */
export const MAX_WINDOWS_PER_WRITE = 2;
/** 出力に取っておく余白（トークン） */
export const WRITE_OUTPUT_MARGIN_TOKENS = 4096;
/** 見積もりの安全率（枠いっぱいまで詰めない） */
export const WRITE_CONTEXT_SAFETY = 0.9;
/**
 * 指示文と「現在の本文」の取り分（トークン）。資料に使えるのはこれを引いた残り。
 * 限界: 本文が長くなったトピックでは、現在の本文だけでこれを超えうる。そのとき束の改訂は失敗するので、
 * 呼び出し側（topic-stage の reviseWindowsInBundles）が束を割ってやり直して受ける。
 */
export const WRITE_FIXED_PROMPT_TOKENS = 6000;
/** 1 字あたりのトークンの見積もり。日本語の実測寄りの上限（英語はもっと小さいので安全側） */
export const TOKENS_PER_CHAR_ESTIMATE = 1.3;
/** 窓 1 枚が資料に進める歩幅（字）。重なりは次の窓と二重になるので 1 枚あたりはこれだけ */
export const WINDOW_STRIDE_CHARS = WINDOW_SIZE - WINDOW_OVERLAP;

/**
 * 1 回の書き込みに入れる窓の数 N。
 * contextTokens（モデルの 1 回の入力の枠）が分からなければ MAX_WINDOWS_PER_WRITE。
 * 分かっても上限は MAX_WINDOWS_PER_WRITE（32,768 でも 2）。枠が小さく 2 枚入らないモデルでは 1。
 * （資料に使えるトークン ÷ 窓 1 枚の見積もりを 1〜MAX_WINDOWS_PER_WRITE に収める）
 */
export function windowsPerWrite(contextTokens: number | undefined): number {
  if (typeof contextTokens !== "number" || !Number.isFinite(contextTokens) || contextTokens <= 0) {
    return MAX_WINDOWS_PER_WRITE;
  }
  const usable =
    Math.floor((contextTokens - WRITE_OUTPUT_MARGIN_TOKENS) * WRITE_CONTEXT_SAFETY) - WRITE_FIXED_PROMPT_TOKENS;
  const perWindow = WINDOW_STRIDE_CHARS * TOKENS_PER_CHAR_ESTIMATE;
  return Math.min(MAX_WINDOWS_PER_WRITE, Math.max(1, Math.floor(usable / perWindow)));
}

/** 書き込みに渡す 1 つながりの範囲（窓 fromIndex〜toIndex を重なりなしでつないだ文字） */
export type WindowPart = { fromIndex: number; toIndex: number; text: string };

/**
 * 窓の列（index の昇順）を、n 枚ずつの束にして、各束を「かたまり」の列にする。
 * 束の中で index が連続する窓は、重なりを二重に送らないよう text.slice(最初の start, 最後の end) の
 * 1 つながりにする。離れた窓は別のかたまりにする。
 */
export function bundleWindowParts(windows: SourceWindow[], sourceText: string, n: number): WindowPart[][] {
  const size = Math.max(1, Math.floor(n));
  const sorted = [...windows].sort((a, b) => a.index - b.index);
  const bundles: WindowPart[][] = [];
  for (let i = 0; i < sorted.length; i += size) {
    const parts: WindowPart[] = [];
    let run: SourceWindow[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const first = run[0];
      const last = run[run.length - 1];
      parts.push({ fromIndex: first.index, toIndex: last.index, text: sourceText.slice(first.start, last.end) });
      run = [];
    };
    for (const w of sorted.slice(i, i + size)) {
      if (run.length > 0 && w.index !== run[run.length - 1].index + 1) flush();
      run.push(w);
    }
    flush();
    bundles.push(parts);
  }
  return bundles;
}
