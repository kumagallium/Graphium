// 確かめたアドレスにだけつなぐ fetch（Node.js 専用。host/node.ts から使う）。
//
// 呼び出し側が宛先を確かめたあと、接続のときに名前をもう一度引くと、確かめたものと違うアドレスに
// つながりうる。ここでは名前を引かず、渡されたアドレスを接続に使う。URL は書き換えないので、
// TLS の SNI・証明書の確かめ・Host ヘッダーは元の名前のまま。

import { isIP, type LookupFunction } from "node:net";
import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from "undici";

type Env = Record<string, string | undefined>;

/** この Node が、環境変数のプロキシ指定（NODE_USE_ENV_PROXY）に対応する版か（22.21 以降の 22 系と 24 以降） */
function supportsEnvProxy(nodeVersion: string): boolean {
  const [major, minor] = nodeVersion.split(".").map(Number);
  return major >= 24 || (major === 22 && minor >= 21);
}

/**
 * NO_PROXY がこの宛先を直結にするか（"*"・名前の完全一致・"." か "*" で始まる後方一致。
 * ポート付きはポートも一致するとき）。Node の版ごとの照合とずれても、固定しない直結にはならない
 * （プロキシ側と判定した要求は、下で ProxyAgent を明示して送る）
 */
function bypassesProxy(url: URL, noProxy: string): boolean {
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return noProxy.split(/[,\s]+/).some((raw) => {
    if (raw === "*") return true;
    const [, name, entryPort] = /^(.+?)(?::(\d+))?$/.exec(raw.toLowerCase()) ?? [];
    if (!name || (entryPort && entryPort !== port)) return false;
    const suffix = name.startsWith("*") ? name.slice(1) : name.startsWith(".") ? name : "";
    return suffix ? url.hostname.endsWith(suffix) : url.hostname === name;
  });
}

/**
 * この要求が通るべき、環境変数のプロキシ（方式ごとの指定と NO_PROXY で決まる）。直結なら undefined。
 * プロキシを通す要求は名前をプロキシが引くので固定せず、直結になる要求は固定する。
 */
export function envProxyFor(
  input: string,
  env: Env,
  execArgv: readonly string[],
  nodeVersion: string = process.versions.node,
): string | undefined {
  const enabled =
    env.NODE_USE_ENV_PROXY === "1" ||
    execArgv.includes("--use-env-proxy") ||
    (env.NODE_OPTIONS ?? "").split(/\s+/).includes("--use-env-proxy");
  if (!enabled || !supportsEnvProxy(nodeVersion)) return undefined;
  const url = new URL(input);
  // 小文字の指定が先（空文字でも大文字より優先）。https はプロキシの指定が無ければ http 用を使う
  const httpProxy = env.http_proxy ?? env.HTTP_PROXY;
  const proxy = url.protocol === "https:" ? (env.https_proxy ?? env.HTTPS_PROXY) || httpProxy : httpProxy;
  return proxy && !bypassesProxy(url, env.no_proxy ?? env.NO_PROXY ?? "") ? proxy : undefined;
}

/** 名前を見ずに、渡されたアドレスを返す lookup。アドレスが無い・IP でないものがあるときは投げる */
export function createPinnedLookup(addresses: readonly string[]): LookupFunction {
  const pinned = addresses.map((address) => ({ address, family: isIP(address) }));
  if (pinned.length === 0 || pinned.some((p) => p.family === 0)) {
    throw new Error("No verified address to connect to");
  }
  return (_hostname, options, callback) => {
    const wanted = options.family === 4 || options.family === "IPv4" ? 4 : options.family === 6 || options.family === "IPv6" ? 6 : 0;
    const usable = wanted ? pinned.filter((p) => p.family === wanted) : pinned;
    if (usable.length === 0) {
      const error: NodeJS.ErrnoException = new Error("No verified address for this family");
      error.code = "ENOTFOUND";
      callback(error, "");
      return;
    }
    if (options.all) callback(null, usable);
    else callback(null, usable[0].address, usable[0].family);
  };
}

/**
 * 要求 1 つごとの dispatcher で取り、後で閉じる（グローバルの dispatcher は変えない）。
 * 転送は辿らない（辿った先は、確かめていない宛先になる）。
 */
async function fetchThrough(input: string, init: RequestInit, dispatcher: Dispatcher): Promise<Response> {
  let res: Response;
  try {
    // undici の fetch と Node 標準の fetch は型の出どころが違うだけで、実体は同じ WHATWG fetch
    res = (await undiciFetch(input, {
      ...(init as Parameters<typeof undiciFetch>[1]),
      redirect: init.redirect === "error" ? "error" : "manual",
      dispatcher,
    })) as unknown as Response;
  } catch (e) {
    void dispatcher.destroy().catch(() => undefined);
    throw e;
  }
  // close は進行中の本文の読み取りを待ってから閉じる
  void dispatcher.close().catch(() => undefined);
  return res;
}

/** HostNet.fetchPinned の Node.js 実装 */
export async function fetchPinned(input: string, init: RequestInit, addresses: readonly string[]): Promise<Response> {
  const proxy = envProxyFor(input, process.env, process.execArgv);
  // プロキシは明示して指定する。標準の fetch に任せると、判定がずれたとき固定なしの直結になる。
  // 送り方は標準の fetch と同じ（http の宛先も https の宛先も、プロキシに CONNECT で中継を頼む）
  if (proxy) return fetchThrough(input, init, new ProxyAgent({ uri: proxy }));
  const lookup = createPinnedLookup(addresses);
  // IP の字面の URL は lookup を通らずにつながるので、確かめたアドレスに含まれないものは断る
  const literal = new URL(input).hostname.replace(/^\[|\]$/g, "");
  if (isIP(literal) && !addresses.includes(literal)) throw new Error("No verified address to connect to");
  return fetchThrough(input, init, new Agent({ connect: { lookup } }));
}
