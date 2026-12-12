// MCP Apps の画面が宣言した通信先ドメイン（_meta.ui.csp）の検査規則。
// 隔離ページ（/mcp-app-sandbox）と、専用オリジンの画面用サーバー（panel-server.ts）が同じ規則を使う。
//
// 規則:
//   - https のみ（connect だけ wss も可）。パス・クエリ・認証情報は許さない
//   - ワイルドカードは先頭の "*." 1 段だけ。"*." の後ろは 2 ラベル以上（https://*.com のような広い許可を作らない）
//   - 落とす: localhost・*.localhost・ループバック・プライベートアドレス（IP リテラルは形を問わず全部）・
//     ipc / tauri（Tauri の予約名。単一ラベルなので落ちる）・内向きの名前になりやすい接尾辞・
//     ループバックへ解決する公開の名前（nip.io など）

import { parse as parseTld } from "tldts";

export const MAX_DOMAINS = 20;

// https://host[:port] / https://*.host[:port]（connect は wss://host[:port] も）。パスやクエリは許さない
const HOST_RE = "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HTTPS_RE = new RegExp(`^https://(?:\\*\\.)?${HOST_RE}(?::\\d{1,5})?$`, "i");
const WSS_RE = new RegExp(`^wss://${HOST_RE}(?::\\d{1,5})?$`, "i");

// 内向きの名前になりやすい接尾辞（社内・家庭内のホストへ出さない）
const INTERNAL_SUFFIXES = [".local", ".internal", ".lan", ".home.arpa", ".localhost", ".corp", ".home", ".intranet", ".localdomain", ".test", ".example", ".invalid"];

// 任意の IP（ループバック・プライベートを含む）へ解決する、公開のワイルドカード DNS。
// 宣言を許すと、https の名前のまま手元・社内のサービスへ届いてしまう
const LOOPBACK_RESOLVING_DOMAINS = ["nip.io", "sslip.io", "xip.io", "traefik.me", "localtest.me", "lvh.me", "vcap.me", "local.gd", "lacolhost.com", "localhost.run"];

/** 許してよいホストか（スキーム・ポートを除いた部分。先頭の "*." は付いたままでよい） */
export function isAllowedHost(hostWithWildcard: string): boolean {
  const wildcard = hostWithWildcard.startsWith("*.");
  const host = (wildcard ? hostWithWildcard.slice(2) : hostWithWildcard).toLowerCase();
  const labels = host.split(".");
  // 単一ラベル（localhost・ipc・tauri・社内ホスト名・10 進の IP など）は捨てる。
  // ワイルドカードも "*." の後ろが 2 ラベル以上必要になる
  if (labels.length < 2) return false;
  // IP リテラル（IPv4 は最後のラベルが数字だけ。IPv6 の [..] は正規表現の段階で通らない）
  if (/^\d+$/.test(labels[labels.length - 1])) return false;
  // 16 進・8 進の IPv4 形（0x7f.0.0.1 など）と、全ラベルが数字だけのもの
  if (labels.some((l) => /^0x/i.test(l)) || labels.every((l) => /^\d+$/.test(l))) return false;
  if (host === "localhost" || INTERNAL_SUFFIXES.some((suf) => host.endsWith(suf))) return false;
  if (LOOPBACK_RESOLVING_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return false;
  // 公開サフィックス直下のワイルドカード（*.co.uk・*.github.io など）は、無関係な他人の全サイトを許すので落とす。
  // 公開サフィックス自体（登録可能なドメインを持たない名前）が "*." の後ろに来る形。企業・個人のドメイン直下は通す
  if (wildcard) {
    const t = parseTld(host, { allowPrivateDomains: true });
    if (t.domain === null) return false;
  }
  return true;
}

/** ポートは 1〜65535 だけ */
function isValidPort(v: string): boolean {
  const m = /:(\d{1,5})$/.exec(v);
  if (!m) return true;
  const n = Number(m[1]);
  return n >= 1 && n <= 65535;
}

/** "https://host:port" / "wss://host" から先頭の "*." を含むホスト部分を取り出す */
function hostPart(v: string): string {
  return v.replace(/^[a-z]+:\/\//i, "").replace(/:\d{1,5}$/, "");
}

/** 1 件が許す形か */
export function isAllowedDomain(v: string, allowWss: boolean): boolean {
  return (HTTPS_RE.test(v) || (allowWss && WSS_RE.test(v))) && isValidPort(v) && isAllowedHost(hostPart(v));
}

/** 配列を検証して許す形だけ残す（それ以外は黙って捨てる。重複は 1 つに、上限は MAX_DOMAINS） */
export function sanitizeDomainList(raw: unknown, allowWss: boolean): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const part of raw) {
    if (typeof part !== "string") continue;
    const v = part.trim().toLowerCase();
    if (!v) continue;
    if (isAllowedDomain(v, allowWss) && !out.includes(v)) out.push(v);
    if (out.length >= MAX_DOMAINS) break;
  }
  return out;
}

/** カンマ区切り版（隔離ページのクエリ用） */
export function sanitizeDomains(raw: string | undefined, allowWss: boolean): string[] {
  if (!raw) return [];
  return sanitizeDomainList(raw.split(","), allowWss);
}

export type PanelDeclaration = { connectDomains: string[]; resourceDomains: string[] };

/** 親から渡された宣言（未検査）を、検査済みの形にする */
export function sanitizeDeclaration(raw: unknown): PanelDeclaration {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    connectDomains: sanitizeDomainList(o.connectDomains, true),
    resourceDomains: sanitizeDomainList(o.resourceDomains, false),
  };
}
