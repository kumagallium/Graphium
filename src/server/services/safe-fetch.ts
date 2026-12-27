// サーバーが利用者・記事・同期されたデータの指定で外部 URL を取りに行くときの宛先検査。
//
// 方針は 2 段（policy）:
//   - "strict"        : ループバック・プライベート・リンクローカル・メタデータを止める。
//                       記事の本文などが自動で叩く口（image-proxy）に使う
//   - "metadata-only" : リンクローカル（169.254.0.0/16・fe80::/10）とクラウドのメタデータだけ止める。
//                       利用者が自分で指定する URL（PDF など）に使う。LAN の文書を読む正当な使い方があるので
//                       LAN は止めない（公開の通り道 host.net.fetchPublic を持つ端末では、つなぐ側が LAN も止める）
// 最初の宛先が公開のアドレスなら、リダイレクト先には "strict" を当てる（公開ページから内向きへ誘導させない）。
// ただし同じホスト・同じポート（http から https への切り替えを含む）の間は、元の方針のままにする。
// どちらも、リダイレクトは自動で辿らず 1 段ずつ（最大 5 回）、要求を送る前に宛先を検査する。
// ホスト名は DNS で解決した全アドレスも見る。名前を引けなかった（失敗・時間切れ・答えが空）ときは止める
// （確かめられない宛先へは行かせない）。ただし名前をプロキシが引く要求（host.net.namesResolvedByProxy）は、
// 端末で外の名前を引けない社内の環境があるので、字面の確認だけで通す（名前の先はプロキシの判断になる）。
// 検査した後に接続先が別の IP に変わる（DNS の答えが変わる）ことは、対応している経路では、
// 確かめたアドレスにだけつないで防ぐ（すべての経路ではない）。
//
// 名前を引くのは土台の口（host.net.resolveAddresses）。名前を引く手段が無い端末（null）では、
// つなぐ側で同じ確認をしていると端末が名乗っているとき（checksTargetsOnConnect）だけ字面の確認で通し、
// 名乗っていなければホスト名の宛先を止める（確かめられない宛先へは行かせない）。

import { host } from "../host/index.js";

export type TargetPolicy = "strict" | "metadata-only";

const METADATA_HOSTS = new Set(["metadata.google.internal", "metadata.goog"]);

/** URL の hostname を判定用に整える（小文字・末尾ドット除去） */
function normalizeHost(hostname: string): string {
  let h = hostname.toLowerCase();
  while (h.endsWith(".")) h = h.slice(0, -1);
  return h;
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [number, number, number, number];
  if (o.some((x) => x > 255)) return null; // IP リテラルとして不正 → ホスト名扱い
  return o;
}

function isLinkLocalOrMetadataIpv4(o: [number, number, number, number]): boolean {
  // 100.100.100.200 は Alibaba Cloud のメタデータ
  return (o[0] === 169 && o[1] === 254) || o.join(".") === "100.100.100.200";
}

/** GCE の IPv6 メタデータ（fd20:ce::254） */
function isGceMetadataIpv6(h: string): boolean {
  return expandIpv6(h)?.join(":") === [0xfd20, 0xce, 0, 0, 0, 0, 0, 0x254].join(":");
}

function isPrivateIpv4Octets(o: [number, number, number, number]): boolean {
  const [a, b] = o;
  return (
    a === 0 || // 0.0.0.0/8 ("this network")
    a === 10 ||
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local（169.254.169.254 = クラウドのメタデータ）
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224 // multicast / reserved / 255.255.255.255
  );
}

/** IPv6 文字列を 8 つの 16 ビット群に展開する（不正なら null）。ドット表記の末尾 v4 も受ける */
function expandIpv6(ip: string): number[] | null {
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
  const all = [...head, ...Array(fill).fill("0"), ...tail].map((x) => parseInt(x, 16));
  return all.length === 8 && all.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? all : null;
}

/**
 * IPv6 内に埋め込まれた IPv4 を取り出す（src/mcp/public-url-fetch.ts と同じ形）。
 * ::ffff:a.b.c.d（射影）・::a.b.c.d（互換）・::ffff:0:a.b.c.d（SIIT）・64:ff9b::/96（NAT64）・2002::/16（6to4）
 */
function embeddedIpv4(h: string): [number, number, number, number] | null {
  const g = expandIpv6(h);
  if (!g) return null;
  const v4 = (hi: number, lo: number): [number, number, number, number] => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];
  const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zeros(5) && g[5] === 0xffff) return v4(g[6], g[7]);
  if (zeros(6)) return v4(g[6], g[7]);
  if (zeros(4) && g[4] === 0xffff && g[5] === 0) return v4(g[6], g[7]);
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return v4(g[6], g[7]);
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  return null;
}

/** IP アドレス（IPv6 は角括弧の有無どちらでも）が policy で止める宛先か */
export function isBlockedAddress(address: string, policy: TargetPolicy): boolean {
  const h = normalizeHost(address).replace(/^\[|\]$/g, "");
  const v4 = parseIpv4(h);
  if (v4) return policy === "strict" ? isPrivateIpv4Octets(v4) : isLinkLocalOrMetadataIpv4(v4);
  if (!h.includes(":")) return false;
  if (/^fe[89ab][0-9a-f]:/.test(h)) return true; // link-local fe80::/10
  if (h.startsWith("fd00:ec2:")) return true; // AWS の IPv6 メタデータ
  if (isGceMetadataIpv6(h)) return true;
  const emb = embeddedIpv4(h);
  if (emb) return policy === "strict" ? isPrivateIpv4Octets(emb) : isLinkLocalOrMetadataIpv4(emb);
  if (policy === "strict") {
    if (h === "::1" || h === "::") return true;
    if (/^fe[c-f][0-9a-f]:/.test(h)) return true; // 旧 site-local fec0::/10
    const g = expandIpv6(h);
    if (g && g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true; // 局所の NAT64 64:ff9b:1::/48
    if (/^f[cd][0-9a-f]{2}:/.test(h)) return true; // ULA fc00::/7
  }
  return false;
}

/** 公開の DNS には無い名前（ドットの無い名前・社内や家庭の中で使われる末尾。RFC 6762 の付録 G ほか） */
const INTERNAL_ONLY_NAME = /^[^.]+$|\.(?:local|localdomain|internal|intranet|private|corp|home|lan|home\.arpa)$/;

/** URL の字面（hostname）だけで見る判定。DNS は引かない */
export function isBlockedUrl(rawUrl: string, policy: TargetPolicy): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return true;
  }
  const host = normalizeHost(u.hostname);
  if (METADATA_HOSTS.has(host)) return true;
  if (policy === "strict" && (host === "localhost" || host.endsWith(".localhost"))) return true;
  return isBlockedAddress(host, policy);
}

/** null は「この端末では名前を引けない」 */
type Resolver = (hostname: string) => Promise<string[] | null>;

// 名前解決の失敗は「止める」ので、遅いだけの正当な名前解決を落とさない長さにする
const LOOKUP_TIMEOUT_MS = 5000;

const defaultResolver: Resolver = (hostname) => host.net.resolveAddresses(hostname, LOOKUP_TIMEOUT_MS);

let resolver: Resolver = defaultResolver;

/** テスト用: 名前解決を差し替える（引数なしで既定に戻す） */
export function setHostResolverForTest(fn?: Resolver): void {
  resolver = fn ?? defaultResolver;
}

/** "blocked" = 止める宛先 / "unresolved" = 名前を引けず、宛先を確かめられない */
export type BlockedReason = "blocked" | "unresolved";

/** 字面に加えて、DNS で解決した全アドレスも見る。通してよければ null */
async function checkTarget(rawUrl: string, policy: TargetPolicy): Promise<BlockedReason | null> {
  return (await inspectTarget(rawUrl, policy)).reason;
}

/**
 * checkTarget に加えて、公開の宛先か（内向きと言い切れないか）も返す。
 * 引いた答えに公開のアドレスが 1 つでもあれば公開とみなす（実際にはそこへつながりうる）。
 */
async function inspectTarget(
  rawUrl: string,
  policy: TargetPolicy,
): Promise<{ reason: BlockedReason | null; isPublic: boolean; internal: string[]; addresses: string[] | null }> {
  // addresses は名前を引いて確かめたアドレス（IP の字面・名前を引けない端末では null）
  const stop = (reason: BlockedReason) => ({ reason, isPublic: false, internal: [] as string[], addresses: null });
  if (isBlockedUrl(rawUrl, policy)) return stop("blocked");
  let name: string;
  try {
    name = normalizeHost(new URL(rawUrl).hostname);
  } catch {
    return stop("blocked");
  }
  // IP リテラルは字面で判定済み
  if (parseIpv4(name) || name.includes(":") || name.startsWith("[")) {
    return { reason: null, isPublic: !isBlockedUrl(rawUrl, "strict"), internal: [], addresses: null };
  }
  let addresses: string[] | null;
  try {
    addresses = await resolver(name);
  } catch {
    addresses = [];
  }
  // 名前を引けない端末: つなぐ側で確認していると名乗っていなければ、確かめられないので止める
  if (addresses === null) {
    if (!host.net.checksTargetsOnConnect) return stop("blocked");
    return { reason: null, isPublic: !isBlockedUrl(rawUrl, "strict"), internal: [], addresses: null };
  }
  if (addresses.length === 0) {
    // 要求はプロキシにしか渡らない（直結になるなら fetchPinned が断る）
    const internalOnly = INTERNAL_ONLY_NAME.test(name);
    if (host.net.namesResolvedByProxy?.(rawUrl) && !(internalOnly && policy === "strict")) {
      return { reason: null, isPublic: !internalOnly, internal: [], addresses: [] };
    }
    // 通すと、あとの接続が別の答えを引いたときに内向きの宛先へ届きうる
    return stop("unresolved");
  }
  if (addresses.some((a) => isBlockedAddress(a, policy))) return stop("blocked");
  const localName = name === "localhost" || name.endsWith(".localhost");
  const internal = addresses.filter((a) => isBlockedAddress(a, "strict"));
  return { reason: null, isPublic: !localName && internal.length < addresses.length, internal, addresses };
}

/** 止める宛先か（名前を引けないホストも止める） */
export async function isBlockedAfterResolve(rawUrl: string, policy: TargetPolicy): Promise<boolean> {
  return (await checkTarget(rawUrl, policy)) !== null;
}

/** 公開の Web を読む fetch。端末が専用の通り道を持っていればそれを使う */
export const publicFetch: typeof globalThis.fetch = (input, init) => (host.net.fetchPublic ?? globalThis.fetch)(input, init);

/**
 * 1 本の要求を送る。端末の公開の通り道があればそれ、無ければ確かめたアドレスにだけつなぐ fetch、
 * どちらも使えなければ標準の fetch
 */
function sendChecked(url: string, init: RequestInit, addresses: string[] | null): Promise<Response> {
  if (!host.net.fetchPublic && host.net.fetchPinned && addresses) return host.net.fetchPinned(url, init, addresses);
  return publicFetch(url, init);
}

/** 例外が「つなぐ側が宛先を止めた」ものか（undici は接続の失敗を TypeError に包み、元を cause に入れる） */
function isBlockedByConnector(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === "BlockedTargetError" || (e as { cause?: { name?: unknown } }).cause?.name === "BlockedTargetError";
}

export class BlockedTargetError extends Error {
  constructor(readonly reason: BlockedReason = "blocked") {
    super(reason === "unresolved" ? "This host could not be found" : "This host is not allowed");
    this.name = "BlockedTargetError";
  }
}

const MAX_REDIRECTS = 5;

/** 同じホストの中の転送か。ポートは同じか、http の既定から https の既定への切り替えだけ */
function isSameSite(first: string, next: string): boolean {
  try {
    const a = new URL(first);
    const b = new URL(next);
    if (normalizeHost(a.hostname) !== normalizeHost(b.hostname)) return false;
    return (a.protocol === b.protocol && a.port === b.port) || (a.protocol === "http:" && !a.port && b.protocol === "https:" && !b.port);
  } catch {
    return false;
  }
}

/**
 * リダイレクトを自動で辿らず、1 段ずつ宛先を検査してから要求を送る fetch。
 * 止めた宛先なら BlockedTargetError。リダイレクトが多すぎれば通常の Error。
 */
export async function guardedFetch(
  rawUrl: string,
  init: RequestInit,
  policy: TargetPolicy,
): Promise<Response> {
  let current = rawUrl;
  // 最初の宛先が公開なら、別のホストへのリダイレクトでは内向き（ループバック・LAN・リンクローカル）へ行かせない。
  // 同じホストの中の転送は、公開の IPv6 と LAN の IPv4 を両方持つ機器があるので、元の方針のまま通す。
  // ただし内向きのアドレスは、最初の名前解決にもあったものだけ（2 回目から内側を返す名前を通さない）
  let hopPolicy = policy;
  let publicStart = false;
  let firstInternal = new Set<string>();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // 一度よそへ出たあとは、戻ってきても緩めない
    if (publicStart && !isSameSite(rawUrl, current)) hopPolicy = "strict";
    const { reason, isPublic, internal, addresses } = await inspectTarget(current, hopPolicy);
    if (reason) throw new BlockedTargetError(reason);
    // 注: 転送先は最初の答えを基準に確かめる。最初の要求で届く範囲より広がらない
    if (hop === 0) {
      publicStart = isPublic;
      firstInternal = new Set(internal);
    } else if (publicStart && internal.some((a) => !firstInternal.has(a))) {
      throw new BlockedTargetError();
    }
    let res: Response;
    try {
      res = await sendChecked(current, { ...init, redirect: "manual" }, addresses);
    } catch (e) {
      // つなぐ側（端末の通り道）が宛先を止めた
      if (isBlockedByConnector(e)) throw new BlockedTargetError();
      throw e;
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return res;
      void res.body?.cancel();
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new Error("Invalid redirect");
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") throw new BlockedTargetError();
      current = next.href;
      continue;
    }
    // 実装によっては最終 URL が入る。想定外の宛先に変わっていたら捨てる
    if (res.url && res.url !== current && isBlockedUrl(res.url, hopPolicy)) {
      void res.body?.cancel();
      throw new BlockedTargetError();
    }
    return res;
  }
  throw new Error("Too many redirects");
}
