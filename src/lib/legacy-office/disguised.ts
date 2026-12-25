// 拡張子は .xls / .doc でも、中身がただの文字のファイルを読む
//
// 測定装置のソフトや Web の表の書き出しには、タブ区切りの文字や HTML の表を .xls の名前で保存する
// ものが多い（Excel は開けるので気づかれない）。旧形式の入れ物でなければ、文字として読んでみる。
// 検索の索引は、CSV・TSV などのデータ素材もここで読む（文字コードの見分け方をそろえるため）。

import { searchableRows } from "../searchable-rows";
import { decodeUtf16, tidyText } from "./binary";
import { ownTable } from "../own-table";

export type DisguisedTextOptions = {
  maxChars: number;
  /** 言葉の無い行（測定値だけの行）などを省く（lib/searchable-rows） */
  linesWithWordsOnly?: boolean;
};

/** 文字のファイルとして読む。文字でなければ null */
export function readDisguisedText(bytes: Uint8Array, options: DisguisedTextOptions): string | null {
  const text = decodeText(bytes);
  // RTF は制御語だらけで、そのままでは本文にならない
  if (text === null || text.startsWith("{\\rtf")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text.slice(0, 4096))) return null;
  const isMarkup = /^\s*(?:<\?xml|<!doctype|<html|<table|<head|<meta|<body)/i.test(text.slice(0, 1024));
  const plain = isMarkup ? stripMarkup(text, options.maxChars) : text;
  const kept = options.linesWithWordsOnly ? searchableRows(plain) : plain.slice(0, options.maxChars);
  return tidyText(kept.replace(/\r\n?/g, "\n"));
}

function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decodeUtf16(bytes);
  if (bytes.subarray(0, 4096).includes(0)) return null;
  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 2048));
  const declared = /charset\s*=\s*["']?([\w-]+)|encoding\s*=\s*["']([\w-]+)/i.exec(head);
  // 日本語の古いファイルを先に考える: UTF-8 として正しければ UTF-8、次に Shift_JIS
  for (const label of [declared?.[1] ?? declared?.[2], "utf-8", "shift_jis"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes);
    } catch {
      // この文字コードではない（または知らない名前）。次を試す
    }
  }
  // 途中で切れた・数バイトだけ壊れた日本語のファイル。読めない字がごくわずかなら、その文字コードとみなす
  for (const label of ["utf-8", "shift_jis"]) {
    const loose = new TextDecoder(label).decode(bytes);
    const japanese = loose.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
    if ((loose.match(/\ufffd/g)?.length ?? 0) * 20 < japanese) return loose;
  }
  return new TextDecoder("windows-1252").decode(bytes);
}

/** 測定値の表や欧文でよく使う、名前つきの文字（大文字と小文字は区別する） */
const ENTITIES: Record<string, string> = ownTable({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  deg: "°", plusmn: "±", micro: "µ", times: "×", divide: "÷", middot: "·", permil: "‰", minus: "−", le: "≤", ge: "≥",
  ne: "≠", asymp: "≈", infin: "∞", radic: "√", sup1: "¹", sup2: "²", sup3: "³", frac12: "½", frac14: "¼", frac34: "¾",
  hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", larr: "←", rarr: "→",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν",
  pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω", eta: "η", zeta: "ζ",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  aring: "å", Aring: "Å", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é",
  egrave: "è", ecirc: "ê", agrave: "à", ccedil: "ç", ntilde: "ñ", oslash: "ø", Oslash: "Ø", yen: "¥", copy: "©", reg: "®",
});

/** タグを外して文字だけにする。閉じ忘れたタグだらけのファイルでも、1 回の走査で終わる書き方にしてある */
function stripMarkup(html: string, maxChars: number): string {
  const out: string[] = [];
  // タグも 1 文字と数える（文字の無いタグだけが続くファイルでも止まるように）
  let total = 0;
  const push = (part: string) => {
    const s = part.slice(0, maxChars - total);
    if (s) out.push(s);
    total += s.length + 1;
  };
  /** 閉じタグがもう無いと分かった要素。同じものを何度も最後まで探さない */
  const unclosed = new Set<string>();
  let at = 0;
  while (at < html.length && total < maxChars) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      push(html.slice(at));
      break;
    }
    push(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close < 0) break;
    const name = /^<\/?([\w:]+)/.exec(html.slice(open, open + 32))?.[1].toLowerCase() ?? "";
    const opening = html[open + 1] !== "/";
    at = close + 1;
    if (opening && (name === "style" || name === "script")) {
      if (unclosed.has(name)) continue;
      const end = name === "style" ? /<\/style/gi : /<\/script/gi;
      end.lastIndex = at;
      const found = end.exec(html);
      if (found) at = found.index;
      else unclosed.add(name);
    } else if (/^(td|th|cell)$/.test(name)) {
      if (opening) push("\t");
    } else if (/^(tr|row|p|br|div|h[1-6]|li|table)$/.test(name)) push("\n");
  }
  return out
    .join("")
    .replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|(\w{2,8}));/g, (whole, dec, hex, named) => {
      if (named) return ENTITIES[named] ?? whole;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
}
