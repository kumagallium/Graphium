// MCP の資料取得（get_source_text・手順の課題）が Web ページを取りに行くときの宛先の検査。
//
// MCP は外部の AI が宛先（登録済みの URL）を選ぶので、アプリの Reader と違って
// ループバック・LAN（プライベート）・リンクローカル（クラウドのメタデータ 169.254.169.254 など）宛は取りに行かない。
// 登録済みの URL がリダイレクトで内側へ飛ぶ場合に備え、リダイレクトは 1 段ずつ追って毎回検査する。
// 解決後の IP も見る（ホスト名が内側の IP に解決される DNS でも止まる）。
// 要求は確かめたアドレスにだけつなぐ（接続のときに名前を引き直さない。プロキシを通る要求では働かない）。

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

import { host as nodeHost } from "../server/host";
import { BodyTooLargeError, readTextCapped } from "../server/services/read-capped";

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15_000;
/** 読む HTML の上限。url-reader.ts の READER_MAX_HTML_BYTES と同じ値 */
const MAX_HTML_BYTES = 8 * 1024 * 1024;

/** 本文の取り出しに渡さない種類（画像・音声・動画・フォント・圧縮ファイル） */
const NON_TEXT_TYPE =
  /^\s*(?:(?:image|audio|video|font)\/|application\/(?:zip|gzip|x-gzip|x-tar|x-bzip2?|x-xz|zstd|x-7z-compressed|x-rar-compressed|vnd\.rar|wasm)\b)/i;

type LookupFn = (host: string) => Promise<{ address: string }[]>;

const defaultLookup: LookupFn = (host) => dnsLookup(host, { all: true });

/** IPv4（ドット表記）が外へ出してはいけない範囲か */
function isBlockedIPv4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8・プライベート・ループバック
  if (a === 169 && b === 254) return true; // リンクローカル（メタデータ）
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0 && p[2] === 0) return true; // 192.0.0.0/24
  // 198.18.0.0/15（ベンチマーク用）は断らない。Clash / Surge などの fake-IP 方式の DNS は
  // 全ホスト名をこの範囲に解決するので、断ると外のサイトが全部取れなくなる。内側への到達にはならない
  if (a >= 224) return true; // マルチキャスト・予約
  return false;
}

/** IP（v4 / v6）が外へ出してはいけない範囲か */
export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isBlockedIPv4(ip);
  if (kind !== 6) return true;
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  // 8 つの 16 ビット群に展開して、IPv4 を埋め込む形（射影・互換・NAT64・6to4・SIIT）は中の v4 で判定する
  const groups = expandIPv6(lower);
  if (!groups) return true;
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  const zeros = (n: number) => groups.slice(0, n).every((g) => g === 0);
  if (zeros(5) && g5 === 0xffff) return isBlockedIPv4(v4(g6, g7)); // ::ffff:a.b.c.d（IPv4 射影）
  if (zeros(6)) return isBlockedIPv4(v4(g6, g7)); // ::a.b.c.d（IPv4 互換）
  if (zeros(4) && g4 === 0xffff && g5 === 0) return isBlockedIPv4(v4(g6, g7)); // ::ffff:0:a.b.c.d（SIIT）
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return isBlockedIPv4(v4(g6, g7)); // 64:ff9b::/96（NAT64）
  if (g0 === 0x2002) return isBlockedIPv4(v4(g1, g2)); // 2002::/16（6to4。埋め込みは g1:g2）
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7（ユニークローカル）
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10（リンクローカル）
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10（サイトローカル）
  return false;
}

/** IPv6 文字列を 8 つの 16 ビット群に展開する（不正なら null）。ドット表記の末尾 v4 も受ける */
function expandIPv6(ip: string): number[] | null {
  let s = ip.split("%")[0];
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const o = dotted[2].split(".").map(Number);
    if (o.some((n) => n > 255)) return null;
    s = `${dotted[1]}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill("0"), ...tail].map((h) => parseInt(h, 16));
  return all.length === 8 && all.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? all : null;
}

/**
 * 取りに行ってよい宛先か確かめる。だめなら Error。
 * 名前を引いたときは確かめたアドレスを返す（IP の字面のときは null）
 */
export async function assertPublicUrl(rawUrl: string, lookup: LookupFn = defaultLookup): Promise<string[] | null> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("URL が正しくありません");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("http / https 以外の URL は取得しません");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) {
    throw new Error("この PC 内・社内ネットワークの宛先は、MCP からは取得しません");
  }
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new Error("この PC 内・社内ネットワークの宛先は、MCP からは取得しません");
    return null;
  }
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host);
  } catch {
    throw new Error("宛先を解決できませんでした");
  }
  if (addrs.length === 0 || addrs.some((a) => isBlockedIp(a.address))) {
    throw new Error("この PC 内・社内ネットワークの宛先は、MCP からは取得しません");
  }
  return addrs.map((a) => a.address);
}

/**
 * 登録済みの Web ページを取り、本文テキストを返す。宛先は毎回（リダイレクト先も）検査する。
 * 本文の抽出は Reader と同じ（Readability）
 */
export async function fetchPublicUrlText(
  url: string,
  deps: { fetchFn?: typeof fetch; lookup?: LookupFn } = {},
): Promise<{ title: string; text: string }> {
  const { html, finalUrl } = await fetchPublicUrlHtml(url, deps);
  const { extractReaderFromHtml } = await import("../server/services/url-reader");
  const article = extractReaderFromHtml(html, finalUrl);
  return { title: article.title, text: article.textContent };
}

/** 本文を先頭から maxBytes まで読む。残りは読まずに接続を放す */
async function readTextHead(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8");
  let out = "";
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    const part = value.subarray(0, maxBytes - total);
    total += part.byteLength;
    out += decoder.decode(part, { stream: true });
  }
  await reader.cancel().catch(() => undefined);
  return out + decoder.decode();
}

/** 本文を使わない応答は、読まずに接続を放す */
function discardBody(res: Response): void {
  void res.body?.cancel().catch(() => undefined);
}

/**
 * 登録済みの Web ページの HTML を取る。宛先は毎回（リダイレクト先も）検査する。
 * headBytes を渡すと先頭のそこまでを読んで残りは捨てる。渡さなければ、上限を超えるページはエラー
 */
export async function fetchPublicUrlHtml(
  url: string,
  deps: { fetchFn?: typeof fetch; lookup?: LookupFn; headBytes?: number } = {},
): Promise<{ html: string; finalUrl: string }> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const addresses = await assertPublicUrl(current, deps.lookup);
    const init: RequestInit = {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: "manual",
    };
    const res = deps.fetchFn
      ? await deps.fetchFn(current, init)
      : addresses && nodeHost.net.fetchPinned
        ? await nodeHost.net.fetchPinned(current, init, addresses)
        : await fetch(current, init);
    if (res.status >= 300 && res.status < 400) {
      discardBody(res);
      const location = res.headers.get("location");
      if (!location) throw new Error(`Fetch failed: ${res.status}`);
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) {
      discardBody(res);
      throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/pdf")) {
      discardBody(res);
      throw new Error("PDF の URL は読めません");
    }
    // 画像・音声・動画・フォント・圧縮ファイルは本文の取り出しに渡さない（SVG などの XML は文字として読む）。
    // ほかの種類（HTML・テキスト・XML・JSON など）と、種類の無い応答は通す
    if (NON_TEXT_TYPE.test(contentType) && !/\+xml\b/i.test(contentType)) {
      discardBody(res);
      throw new Error("Web ページではない URL は読めません");
    }
    if (deps.headBytes !== undefined) return { html: await readTextHead(res, deps.headBytes), finalUrl: current };
    try {
      return { html: await readTextCapped(res, MAX_HTML_BYTES), finalUrl: current };
    } catch (e) {
      if (e instanceof BodyTooLargeError) throw new Error("ページが大きすぎます");
      throw e;
    }
  }
  throw new Error("リダイレクトが多すぎます");
}
