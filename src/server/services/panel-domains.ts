// MCP Apps の画面が宣言した通信先ドメイン（_meta.ui.csp）の検査規則。
//
// 2 段の規則:
//   - 基本の規則（旧 /mcp-app-sandbox が使う。移す前から変えない）
//   - 厳しい規則（strict。専用オリジンの画面用サーバー panel-server.ts の CSP だけに効かせる）
//     基本の規則に、次の 2 つを足す:
//       * 公開サフィックス直下のワイルドカード（*.co.uk・*.github.io など）
//       * 任意の IP へ解決する公開のワイルドカード DNS（nip.io など）
//
// 基本の規則:
//   - https のみ（connect だけ wss も可）。パス・クエリ・認証情報は許さない
//   - ワイルドカードは先頭の "*." 1 段だけ。"*." の後ろは 2 ラベル以上
//   - 落とす: localhost・*.localhost・IP リテラル（形を問わず）・ipc / tauri（単一ラベル）・内向きの名前になりやすい接尾辞

import { parse as parseTld } from "tldts";

export const MAX_DOMAINS = 20;

// https://host[:port] / https://*.host[:port]（connect は wss://host[:port] も）。パスやクエリは許さない
const HOST_RE = "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HTTPS_RE = new RegExp(`^https://(?:\\*\\.)?${HOST_RE}(?::\\d{1,5})?$`, "i");
const WSS_RE = new RegExp(`^wss://${HOST_RE}(?::\\d{1,5})?$`, "i");

// 内向きの名前になりやすい接尾辞（社内・家庭内のホストへ出さない）
const INTERNAL_SUFFIXES = [".local", ".internal", ".lan", ".home.arpa", ".localhost", ".corp", ".home", ".intranet", ".localdomain", ".test", ".example", ".invalid"];

// 任意の IP（ループバック・プライベートを含む）へ解決する、公開のワイルドカード DNS（strict のみ）
const LOOPBACK_RESOLVING_DOMAINS = ["nip.io", "sslip.io", "xip.io", "traefik.me", "localtest.me", "lvh.me", "vcap.me", "local.gd", "lacolhost.com", "localhost.run"];

// CSP がもともと許しているスキーム（img-src・font-src などに data: blob: が入っている）。
// リソース側の宣言にあっても害は無いので、落とさず警告も出さず、受け取ったものとして扱う
// （CSP に入っているので重ねて足さない）。大文字小文字・前後の空白は問わない。
// 'self'・*・http:・https:（スキームだけ）・filesystem:・javascript: などは対象外（今までどおり落とす）
const AMBIENT_SCHEMES = ["data:", "blob:"];
export function isAmbientScheme(v: string): boolean {
  return AMBIENT_SCHEMES.includes(v.trim().toLowerCase());
}

/** 落とした理由 */
export type DropReason = "format" | "port" | "single-label" | "ip-literal" | "internal-name" | "loopback-dns" | "public-suffix-wildcard" | "duplicate" | "limit";
export type DroppedDomain = { value: string; reason: DropReason };

/** ホスト（スキーム・ポートを除く。先頭の "*." は付いたままでよい）を許してよいか。落とすなら理由、許すなら null */
export function hostDropReason(hostWithWildcard: string, strict = false): DropReason | null {
  const wildcard = hostWithWildcard.startsWith("*.");
  const host = (wildcard ? hostWithWildcard.slice(2) : hostWithWildcard).toLowerCase();
  const labels = host.split(".");
  // 単一ラベル（localhost・ipc・tauri・社内ホスト名・10 進の IP など）は捨てる。
  // ワイルドカードも "*." の後ろが 2 ラベル以上必要になる
  if (labels.length < 2) return "single-label";
  // IP リテラル（IPv4 は最後のラベルが数字だけ。IPv6 の [..] は正規表現の段階で通らない）
  if (/^\d+$/.test(labels[labels.length - 1])) return "ip-literal";
  // 16 進・8 進の IPv4 形（0x7f.0.0.1 など）と、全ラベルが数字だけのもの
  if (labels.some((l) => /^0x/i.test(l)) || labels.every((l) => /^\d+$/.test(l))) return "ip-literal";
  if (host === "localhost" || INTERNAL_SUFFIXES.some((suf) => host.endsWith(suf))) return "internal-name";
  if (strict) {
    if (LOOPBACK_RESOLVING_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return "loopback-dns";
    // 公開サフィックス直下のワイルドカードは、無関係な他人の全サイトを許すので落とす。
    // 企業・個人のドメイン直下は通す
    if (wildcard && parseTld(host, { allowPrivateDomains: true }).domain === null) return "public-suffix-wildcard";
  }
  return null;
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

/** 1 件を検査する。許すなら null、落とすなら理由 */
export function domainDropReason(v: string, allowWss: boolean, strict = false): DropReason | null {
  if (!(HTTPS_RE.test(v) || (allowWss && WSS_RE.test(v)))) return "format";
  if (!isValidPort(v)) return "port";
  return hostDropReason(hostPart(v), strict);
}

/** 配列を検査して、残すものと落としたもの（理由つき）を返す。重複は 1 つに、上限は MAX_DOMAINS */
export function sanitizeDomainListDetailed(raw: unknown, allowWss: boolean, strict: boolean, acceptAmbient = false): { kept: string[]; dropped: DroppedDomain[] } {
  const kept: string[] = [];
  const dropped: DroppedDomain[] = [];
  if (!Array.isArray(raw)) return { kept, dropped };
  for (const part of raw) {
    if (typeof part !== "string") continue;
    const v = part.trim().toLowerCase();
    if (!v) continue;
    // CSP にもともとある data: / blob:（リソース側だけ）。kept にも dropped にも入れない
    if (acceptAmbient && isAmbientScheme(v)) continue;
    if (kept.length >= MAX_DOMAINS) {
      dropped.push({ value: v.slice(0, 200), reason: "limit" });
      continue;
    }
    const reason = domainDropReason(v, allowWss, strict);
    if (reason) dropped.push({ value: v.slice(0, 200), reason });
    else if (kept.includes(v)) dropped.push({ value: v, reason: "duplicate" });
    else kept.push(v);
  }
  return { kept, dropped };
}

/** 基本の規則で残すものだけ返す（旧 /mcp-app-sandbox 用。strict ではない） */
export function sanitizeDomainList(raw: unknown, allowWss: boolean, strict = false, acceptAmbient = false): string[] {
  return sanitizeDomainListDetailed(raw, allowWss, strict, acceptAmbient).kept;
}

/** カンマ区切り版（旧 /mcp-app-sandbox のクエリ用。基本の規則のまま） */
export function sanitizeDomains(raw: string | undefined, allowWss: boolean): string[] {
  if (!raw) return [];
  // 通信先（wss を許す側）に data: は関係しないので、リソース側（allowWss=false）だけ受け取る
  return sanitizeDomainList(raw.split(","), allowWss, false, !allowWss);
}

export type PanelDeclaration = { connectDomains: string[]; resourceDomains: string[] };

/** 親から渡された宣言（未検査）を、厳しい規則で検査済みの形にする。落としたものも返す */
export function sanitizeDeclarationDetailed(raw: unknown): { declaration: PanelDeclaration; dropped: DroppedDomain[] } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const c = sanitizeDomainListDetailed(o.connectDomains, true, true);
  const r = sanitizeDomainListDetailed(o.resourceDomains, false, true, true);
  return { declaration: { connectDomains: c.kept, resourceDomains: r.kept }, dropped: [...c.dropped, ...r.dropped] };
}

export function sanitizeDeclaration(raw: unknown): PanelDeclaration {
  return sanitizeDeclarationDetailed(raw).declaration;
}
