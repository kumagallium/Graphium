// 拡張子は .xls / .doc でも、中身がただの文字のファイルを読む
//
// 測定装置のソフトや Web の表の書き出しには、タブ区切りの文字や HTML の表を .xls の名前で保存する
// ものが多い（Excel は開けるので気づかれない）。旧形式の入れ物でなければ、文字として読んでみる。

import { decodeUtf16, tidyText } from "./binary";

/** 文字のファイルとして読む。文字でなければ null */
export function readDisguisedText(bytes: Uint8Array): string | null {
  const text = decodeText(bytes);
  // RTF は制御語だらけで、そのままでは本文にならない
  if (text === null || text.startsWith("{\\rtf")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text.slice(0, 4096))) return null;
  const isMarkup = /^\s*(?:<\?xml|<!doctype|<html|<table|<head|<meta|<body)/i.test(text.slice(0, 1024));
  return tidyText((isMarkup ? stripMarkup(text) : text).replace(/\r\n?/g, "\n"));
}

function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decodeUtf16(bytes);
  if (bytes.subarray(0, 4096).includes(0)) return null;
  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 2048));
  const declared = /charset\s*=\s*["']?([\w-]+)|encoding\s*=\s*["']([\w-]+)/i.exec(head);
  // 日本語の古いファイルを先に考える: UTF-8 として正しければ UTF-8、次に Shift_JIS
  for (const label of [declared?.[1] ?? declared?.[2], "utf-8", "shift_jis", "windows-1252"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes);
    } catch {
      // この文字コードではない（または知らない名前）。次を試す
    }
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** タグを外して文字だけにする。閉じ忘れたタグだらけのファイルでも 1 回の走査で終わる書き方にしてある */
function stripMarkup(html: string): string {
  const out: string[] = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      out.push(html.slice(at));
      break;
    }
    out.push(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close < 0) break;
    const name = /^<\/?([\w:]+)/.exec(html.slice(open, open + 32))?.[1].toLowerCase() ?? "";
    at = close + 1;
    if ((name === "style" || name === "script") && html[open + 1] !== "/") {
      const end = html.indexOf(`</${name}`, at);
      const endUpper = end < 0 ? html.indexOf(`</${name.toUpperCase()}`, at) : end;
      at = endUpper < 0 ? html.length : endUpper;
    } else if (/^(td|th|cell)$/.test(name)) {
      if (html[open + 1] !== "/") out.push("\t");
    }
    else if (/^(tr|row|p|br|div|h[1-6]|li|table)$/.test(name)) out.push("\n");
  }
  return out
    .join("")
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,6}));/gi, (whole, dec, hex, named) => {
      if (named) return ENTITIES[named.toLowerCase()] ?? whole;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/[ \t]*\n[ \t\n]*/g, "\n");
}
