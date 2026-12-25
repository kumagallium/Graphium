// 確かめたアドレスにだけつなぐ fetch。通信は 127.0.0.1 / ::1 の一時サーバーだけ

import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { Agent } from "undici";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { guardedFetch, setHostResolverForTest } from "../services/safe-fetch";
import { createPinnedLookup, envProxyFor, fetchPinned } from "./pinned-fetch";

const hosts: string[] = [];
let closedByClient = 0;

function listen(address: string): Promise<Server> {
  const server = createServer((req, res) => {
    hosts.push(req.headers.host ?? "");
    res.on("close", () => {
      if (!res.writableFinished) closedByClient++;
    });
    if (req.url === "/endless") {
      // 読み手が放すまで流し続ける
      const chunk = Buffer.alloc(64 * 1024, "a");
      const push = () => {
        while (!res.destroyed && res.write(chunk));
      };
      res.on("drain", push);
      push();
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://other.test/" }).end();
      return;
    }
    res.end("hello".repeat(10_000));
  });
  return new Promise((resolve) => server.listen(0, address, () => resolve(server)));
}

const port = (s: Server) => (s.address() as AddressInfo).port;

let v4: Server;
let v6: Server;

beforeAll(async () => {
  for (const name of ["NODE_USE_ENV_PROXY", "NODE_OPTIONS"]) vi.stubEnv(name, "");
  v4 = await listen("127.0.0.1");
  v6 = await listen("::1");
});
afterAll(() => {
  vi.unstubAllEnvs();
  v4.closeAllConnections();
  v6.closeAllConnections();
  v4.close();
  v6.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** fetchPinned が作った Agent を、close の呼び出しで捕まえる */
function captureAgents() {
  const agents: Agent[] = [];
  const close = Agent.prototype.close;
  vi.spyOn(Agent.prototype, "close").mockImplementation(function (this: Agent, ...args: unknown[]) {
    agents.push(this);
    return (close as (...a: unknown[]) => Promise<void>).apply(this, args);
  } as never);
  return agents;
}

describe("fetchPinned", () => {
  it("実在しない名前でも、渡したアドレスに届く。Host ヘッダーは元の名前", async () => {
    const res = await fetchPinned(`http://pinned.test:${port(v4)}/`, {}, ["127.0.0.1"]);
    expect(await res.text()).toBe("hello".repeat(10_000));
    expect(hosts[hosts.length - 1]).toBe(`pinned.test:${port(v4)}`);
  });

  it("IPv6 のアドレスにつなぐ", async () => {
    const res = await fetchPinned(`http://pinned.test:${port(v6)}/`, {}, ["::1"]);
    expect(res.status).toBe(200);
    await res.text();
    expect(hosts[hosts.length - 1]).toBe(`pinned.test:${port(v6)}`);
  });

  it("アドレスが空・IP でないときは例外", async () => {
    await expect(fetchPinned(`http://pinned.test:${port(v4)}/`, {}, [])).rejects.toThrow("No verified address");
    await expect(fetchPinned(`http://pinned.test:${port(v4)}/`, {}, ["localhost"])).rejects.toThrow("No verified address");
    await expect(fetchPinned(`http://pinned.test:${port(v4)}/`, {}, ["127.0.0.1", ""])).rejects.toThrow("No verified address");
  });

  it("IP の字面の URL は、確かめたアドレスに含まれなければ断る", async () => {
    await expect(fetchPinned(`http://127.0.0.1:${port(v4)}/`, {}, ["203.0.113.10"])).rejects.toThrow("No verified address");
  });

  it("転送は辿らない（follow を渡されても）", async () => {
    const res = await fetchPinned(`http://pinned.test:${port(v4)}/redirect`, { redirect: "follow" }, ["127.0.0.1"]);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://other.test/");
    await res.body?.cancel();
  });

  it("本文を読み終えると Agent は片付く", async () => {
    const agents = captureAgents();
    const res = await fetchPinned(`http://pinned.test:${port(v4)}/`, {}, ["127.0.0.1"]);
    await res.text();
    expect(new Set(agents).size).toBe(1);
    await vi.waitFor(() => expect(agents[0].destroyed).toBe(true));
  });

  it("本文を途中で cancel しても Agent は残らず、接続を放す", async () => {
    const agents = captureAgents();
    const before = closedByClient;
    const res = await fetchPinned(`http://pinned.test:${port(v4)}/endless`, {}, ["127.0.0.1"]);
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(agents[0].destroyed).toBe(true));
    await vi.waitFor(() => expect(closedByClient).toBe(before + 1));
  });

  it("つながらないときは Agent を破棄する", async () => {
    const destroy = vi.spyOn(Agent.prototype, "destroy");
    const spare = await listen("127.0.0.1");
    const closedPort = port(spare);
    await new Promise((resolve) => spare.close(resolve));
    await expect(fetchPinned(`http://pinned.test:${closedPort}/`, {}, ["127.0.0.1"])).rejects.toThrow("fetch failed");
    expect(destroy).toHaveBeenCalled();
  });

  // プロキシの判定は Node の版にも依るので、試験では版を差し替える
  async function withNodeVersion(version: string, run: () => Promise<void>) {
    const original = Object.getOwnPropertyDescriptor(process, "versions")!;
    Object.defineProperty(process, "versions", { ...original, value: { ...process.versions, node: version } });
    try {
      await run();
    } finally {
      Object.defineProperty(process, "versions", original);
    }
  }

  function stubProxy(env: Record<string, string>) {
    for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"]) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv("NODE_USE_ENV_PROXY", "1");
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  }

  /** 一時のプロキシを立てて run を呼ぶ。seen には、プロキシと中継先に届いた要求が順に入る */
  async function withProxy(run: (url: string, seen: string[]) => Promise<void>) {
    const seen: string[] = [];
    // 中継先の役（プロキシが http の宛先へつないだ先）
    const upstream = createServer((req, res) => {
      seen.push(`GET ${req.headers.host}${req.url}`);
      res.end("via");
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const proxy = createServer((req, res) => {
      // 中継を頼まずに届いた要求（標準の fetch はこの送り方をしない）
      seen.push(`PLAIN ${req.url}`);
      res.end("plain");
    });
    proxy.on("connect", (req, socket) => {
      seen.push(`CONNECT ${req.url}`);
      // http の宛先だけ中継する。https の宛先は断る
      if (!req.url?.endsWith(":80")) {
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }
      const tunnel = connect(port(upstream), "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        tunnel.pipe(socket);
        socket.pipe(tunnel);
      });
      tunnel.on("error", () => socket.destroy());
      socket.on("error", () => tunnel.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    try {
      await withNodeVersion("24.13.0", () => run(`http://127.0.0.1:${port(proxy)}`, seen));
    } finally {
      vi.unstubAllEnvs();
      proxy.closeAllConnections();
      proxy.close();
      upstream.closeAllConnections();
      upstream.close();
    }
  }

  // NO_PROXY の照合が Node とずれても、標準の fetch（固定なしの直結）には渡さない
  it("プロキシを通る要求は、指定のプロキシへ送る（標準の fetch には渡さない）", async () => {
    const plain = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("plain fetch must not be used"));
    await withProxy(async (url, seen) => {
      for (const noProxy of ["", "example.test", ".example.test", "*.example.test"]) {
        stubProxy({ HTTP_PROXY: url, HTTPS_PROXY: url, NO_PROXY: noProxy });
        // 後方一致でない指定と、サブドメイン・ドメインの組
        const host = noProxy === "example.test" ? "sub.example.test" : noProxy ? "example.test" : "pinned.test";
        seen.length = 0;
        const res = await fetchPinned(`http://${host}/page`, {}, ["127.0.0.1"]);
        expect(await res.text(), noProxy).toBe("via");
        // 標準の fetch と同じく、http の宛先もプロキシに中継を頼む（Host は元の名前のまま）
        expect(seen, noProxy).toEqual([`CONNECT ${host}:80`, `GET ${host}/page`]);
        await expect(fetchPinned(`https://${host}/`, {}, ["127.0.0.1"])).rejects.toThrow("fetch failed");
        expect(seen[seen.length - 1], noProxy).toBe(`CONNECT ${host}:443`);
      }
    });
    expect(plain).not.toHaveBeenCalled();
  });

  it("端末で名前を引けない宛先も、プロキシを通る要求なら名前のまま届く。直結になる要求は止まる", async () => {
    setHostResolverForTest(async () => {
      throw new Error("ENOTFOUND");
    });
    try {
      await withProxy(async (url, seen) => {
        stubProxy({ HTTP_PROXY: url });
        const res = await guardedFetch("http://outside.example/page", {}, "strict");
        expect(await res.text()).toBe("via");
        expect(seen).toEqual(["CONNECT outside.example:80", "GET outside.example/page"]);

        stubProxy({ HTTP_PROXY: url, NO_PROXY: "outside.example" });
        await expect(guardedFetch("http://outside.example/page", {}, "strict")).rejects.toMatchObject({
          reason: "unresolved",
        });
        expect(seen).toHaveLength(2);
      });
    } finally {
      setHostResolverForTest();
    }
  });

  it("プロキシの指定があっても、直結になる要求は固定する", async () => {
    const plain = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("plain fetch must not be used"));
    const url = `http://pinned.test:${port(v4)}/`;
    const cases: [string, Record<string, string>][] = [
      // http の要求に、https 用の指定だけ
      ["24.13.0", { HTTPS_PROXY: "http://127.0.0.1:9" }],
      // NO_PROXY に一致
      ["24.13.0", { HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "pinned.test" }],
      // 先頭が "*" で点の無い指定
      ["24.13.0", { HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "*ned.test" }],
      // 環境変数のプロキシに対応しない版
      ["22.14.0", { HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9" }],
    ];
    for (const [version, env] of cases) {
      stubProxy(env);
      await withNodeVersion(version, async () => {
        const res = await fetchPinned(url, {}, ["127.0.0.1"]);
        expect(res.status).toBe(200);
        await res.text();
      });
    }
    expect(plain).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe("createPinnedLookup", () => {
  type Answer = [unknown, unknown, unknown?];
  const ask = (addresses: string[], options: { all?: boolean; family?: number }) =>
    new Promise<Answer>((resolve) => {
      createPinnedLookup(addresses)("ignored.test", options, (...args: unknown[]) => resolve(args as Answer));
    });

  it("all の真偽の両方の形で返す", async () => {
    const list = ["203.0.113.10", "2001:db8::1"];
    expect(await ask(list, { all: true })).toEqual([
      null,
      [
        { address: "203.0.113.10", family: 4 },
        { address: "2001:db8::1", family: 6 },
      ],
    ]);
    expect(await ask(list, {})).toEqual([null, "203.0.113.10", 4]);
  });

  it("family の指定があれば絞り、無ければエラー", async () => {
    expect(await ask(["203.0.113.10", "2001:db8::1"], { family: 6 })).toEqual([null, "2001:db8::1", 6]);
    const [error] = await ask(["203.0.113.10"], { family: 6 });
    expect((error as NodeJS.ErrnoException).code).toBe("ENOTFOUND");
  });
});

describe("envProxyFor", () => {
  const proxied = (url: string, env: Record<string, string>, execArgv: string[] = [], version = "24.13.0") =>
    Boolean(envProxyFor(url, { NODE_USE_ENV_PROXY: "1", ...env }, execArgv, version));
  const P = "http://p:1";

  it("有効の指定と対応する版があるときだけ真", () => {
    expect(proxied("http://a.test/", { HTTP_PROXY: P })).toBe(true);
    expect(envProxyFor("http://a.test/", { HTTP_PROXY: P }, ["--use-env-proxy"], "24.13.0")).toBe(P);
    expect(envProxyFor("http://a.test/", { HTTP_PROXY: P, NODE_OPTIONS: "--use-env-proxy" }, [], "24.13.0")).toBe(P);
    expect(envProxyFor("http://a.test/", { HTTP_PROXY: P }, [], "24.13.0")).toBe(undefined);
    expect(proxied("http://a.test/", { HTTP_PROXY: P, NODE_USE_ENV_PROXY: "0" })).toBe(false);
    expect(proxied("http://a.test/", {})).toBe(false);
    for (const [version, expected] of [["22.14.0", false], ["22.20.0", false], ["22.21.0", true], ["23.11.0", false], ["24.3.0", true]] as const) {
      expect(proxied("http://a.test/", { HTTP_PROXY: P }, [], version), version).toBe(expected);
    }
  });

  it("方式ごとのプロキシで決まる（https は http 用に落ちる。小文字が先）", () => {
    expect(proxied("http://a.test/", { HTTPS_PROXY: P })).toBe(false);
    expect(proxied("https://a.test/", { HTTPS_PROXY: P })).toBe(true);
    expect(proxied("https://a.test/", { HTTP_PROXY: P })).toBe(true);
    expect(proxied("https://a.test/", { https_proxy: "", HTTP_PROXY: P })).toBe(true);
    expect(proxied("http://a.test/", { http_proxy: "", HTTP_PROXY: P })).toBe(false);
    expect(proxied("http://a.test/", { http_proxy: P })).toBe(true);
  });

  it("NO_PROXY に一致する宛先は直結", () => {
    const via = (url: string, noProxy: string) => proxied(url, { HTTP_PROXY: P, NO_PROXY: noProxy });
    expect(via("http://a.test/", "*")).toBe(false);
    expect(via("http://a.test/", "x,*")).toBe(false);
    expect(via("http://a.test/", "x, A.TEST")).toBe(false);
    expect(via("http://sub.a.test/", ".a.test")).toBe(false);
    expect(via("http://sub.a.test/", "*.a.test")).toBe(false);
    for (const host of ["a.test", "sub.a.test", "xa.test"]) expect(via(`http://${host}/`, "*a.test"), host).toBe(false);
    expect(via("http://a.test/", ".a.test")).toBe(true);
    expect(via("http://sub.a.test/", "a.test")).toBe(true);
    expect(via("http://xa.test/", "a.test")).toBe(true);
    expect(via("http://a.test/", "a.test:80")).toBe(false);
    expect(via("http://a.test:8080/", "a.test:80")).toBe(true);
    expect(via("https://a.test/", "a.test:443")).toBe(false);
    expect(via("http://[::1]/", "[::1]")).toBe(false);
    expect(proxied("http://a.test/", { HTTP_PROXY: P, no_proxy: "", NO_PROXY: "a.test" })).toBe(true);
  });
});
