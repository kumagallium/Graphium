// MCP の資料取得が、この PC 内・LAN・メタデータ宛（リダイレクト先を含む）へ出ないことの回帰テスト

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { host } from "../server/host";
import { assertPublicUrl, fetchPublicUrlHtml, fetchPublicUrlText, isBlockedIp } from "./public-url-fetch";

const publicLookup = async () => [{ address: "93.184.216.34" }];

describe("isBlockedIp", () => {
  it("ループバック・プライベート・リンクローカル・メタデータを止める", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.1", "192.168.0.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe"]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });
  it("IPv6 で v4 や内側を包む形も止める（互換・NAT64・6to4・SIIT・サイトローカル）", () => {
    for (const ip of ["::127.0.0.1", "::7f00:1", "64:ff9b::7f00:1", "64:ff9b::a00:1", "2002:7f00:1::", "2002:a9fe:a9fe::", "::ffff:0:127.0.0.1", "fec0::1", "192.0.0.1"]) {
      expect(isBlockedIp(ip), ip).toBe(true);
    }
  });
  it("IPv6 の公開アドレス（v4 を包む形を含む）は通す", () => {
    for (const ip of ["64:ff9b::5db8:d822", "2002:5db8:d822::", "::ffff:5db8:d822", "2001:db8::1"]) expect(isBlockedIp(ip), ip).toBe(false);
  });
  it("198.18.0.0/15（fake-IP 方式の DNS が使う範囲）は通す", () => {
    for (const ip of ["198.18.0.1", "198.19.255.1", "::ffff:198.18.0.1"]) expect(isBlockedIp(ip), ip).toBe(false);
  });
  it("公開アドレスは通す", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"]) expect(isBlockedIp(ip), ip).toBe(false);
  });
});

describe("assertPublicUrl", () => {
  it("IP リテラル・別表記・localhost を止める", async () => {
    for (const u of ["http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://localhost:3001/api", "http://2130706433/", "http://0x7f.0.0.1/", "http://192.168.0.1/", "http://foo.localhost/"]) {
      await expect(assertPublicUrl(u, publicLookup), u).rejects.toThrow();
    }
  });
  it("内側の IP に解決されるホスト名を止める", async () => {
    await expect(assertPublicUrl("https://evil.example/", async () => [{ address: "10.1.2.3" }])).rejects.toThrow();
    await expect(assertPublicUrl("https://evil.example/", async () => [{ address: "93.184.216.34" }, { address: "127.0.0.1" }])).rejects.toThrow();
  });
  it("公開のホストは通す", async () => {
    await expect(assertPublicUrl("https://example.com/a", publicLookup)).resolves.toEqual(["93.184.216.34"]);
    await expect(assertPublicUrl("http://93.184.216.34/", publicLookup)).resolves.toBeNull();
  });
});

describe("fetchPublicUrlText", () => {
  const html = "<html><head><title>T</title></head><body><article><p>" + "本文です。".repeat(120) + "</p></article></body></html>";

  it("リダイレクト先が内側なら、そこへは取りに行かない", async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
    }) as unknown as typeof fetch;
    await expect(fetchPublicUrlText("https://example.com/x", { fetchFn, lookup: publicLookup })).rejects.toThrow(/取得しません/);
    expect(calls).toEqual(["https://example.com/x"]);
  });

  it("公開の宛先どうしのリダイレクトは追って本文を返す", async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url) === "https://example.com/short") return new Response(null, { status: 301, headers: { location: "https://example.com/full" } });
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    const r = await fetchPublicUrlText("https://example.com/short", { fetchFn, lookup: publicLookup });
    expect(r.text).toContain("本文です");
  });

  it("リダイレクトの回数に上限がある", async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://example.com/loop" } })) as unknown as typeof fetch;
    await expect(fetchPublicUrlText("https://example.com/loop", { fetchFn, lookup: publicLookup })).rejects.toThrow(/多すぎ/);
  });
});

describe("fetchPublicUrlHtml の取得の上限と種類", () => {
  const originalPinned = host.net.fetchPinned;
  afterEach(() => {
    host.net.fetchPinned = originalPinned;
    vi.unstubAllGlobals();
  });

  /** 固定する口を、127.0.0.1 の一時サーバーへ向ける代役にする（実際の宛先へは出ない） */
  async function serve(handler: Parameters<typeof createServer>[1]) {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const asked: [string, readonly string[]][] = [];
    host.net.fetchPinned = (input, init, addresses) => {
      asked.push([input, addresses]);
      return originalPinned!(`http://pinned.test:${port}${new URL(input).pathname}`, init, ["127.0.0.1"]);
    };
    const close = () => {
      server.closeAllConnections();
      server.close();
    };
    return { asked, close };
  }

  const MiB = 1024 * 1024;

  /** 9 MiB を流す。読み手が放したかを返す */
  async function serveLarge() {
    const state = { dropped: false, sent: 0 };
    const s = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.on("close", () => {
        state.dropped = !res.writableFinished;
      });
      const chunk = Buffer.alloc(64 * 1024, "a");
      const push = () => {
        while (!res.destroyed && state.sent < 9 * MiB) {
          state.sent += chunk.length;
          if (!res.write(chunk)) return;
        }
        // 終わらせない（読み手が放すまで開いたままにする）
      };
      res.on("drain", push);
      push();
    });
    return { ...s, state };
  }

  it("上限を超える応答はエラーにし、読み切らずに接続を放す", async () => {
    const s = await serveLarge();
    try {
      await expect(fetchPublicUrlHtml("http://big.test/", { lookup: publicLookup })).rejects.toThrow("ページが大きすぎます");
      await vi.waitFor(() => expect(s.state.dropped).toBe(true));
    } finally {
      s.close();
    }
  });

  it("headBytes を渡すと、先頭だけを読んで接続を放す", async () => {
    const s = await serveLarge();
    try {
      const r = await fetchPublicUrlHtml("http://big.test/", { lookup: publicLookup, headBytes: 2 * MiB });
      expect(r.html.length).toBe(2 * MiB);
      await vi.waitFor(() => expect(s.state.dropped).toBe(true));
    } finally {
      s.close();
    }
  });

  it("画像・音声・動画・フォント・圧縮ファイルの応答はエラー", async () => {
    const s = await serve((req, res) => res.writeHead(200, { "content-type": req.url!.slice(1) }).end("bin"));
    try {
      for (const type of ["image/png", "audio/mpeg", "video/mp4", "font/woff2", "application/zip", "application/gzip", "Application/X-7Z-Compressed"]) {
        await expect(fetchPublicUrlHtml(`http://bin.test/${type}`, { lookup: publicLookup }), type).rejects.toThrow("Web ページではない");
      }
    } finally {
      s.close();
    }
  });

  it("文字の種類・XML・JSON と、決めつけられない種類は通す", async () => {
    const s = await serve((req, res) => res.writeHead(200, { "content-type": req.url!.slice(1) }).end("body"));
    try {
      for (const type of [
        "text/markdown; charset=utf-8",
        "text/csv",
        "application/rss+xml",
        "application/xml",
        "application/json",
        "application/ld+json",
        "application/vnd.api+json",
        "application/javascript",
        "application/octet-stream",
        "image/svg+xml",
      ]) {
        const r = await fetchPublicUrlHtml(`http://text.test/${type.split(";")[0]}`, { lookup: publicLookup });
        expect(r.html, type).toBe("body");
      }
    } finally {
      s.close();
    }
  });

  it("種類の無い応答は通す", async () => {
    const s = await serve((_req, res) => res.writeHead(200).end("plain"));
    try {
      expect((await fetchPublicUrlHtml("http://none.test/", { lookup: publicLookup })).html).toBe("plain");
    } finally {
      s.close();
    }
  });

  it("転送のたびにアドレスを確かめ直し、その段のアドレスにだけつなぐ", async () => {
    const s = await serve((req, res) => {
      if (req.url === "/a") res.writeHead(302, { location: "http://second.test/b" }).end();
      else res.writeHead(200, { "content-type": "text/html" }).end("done");
    });
    const looked: string[] = [];
    const lookup = async (name: string) => {
      looked.push(name);
      return [{ address: name === "first.test" ? "203.0.113.1" : "203.0.113.2" }];
    };
    const plain = vi.fn();
    vi.stubGlobal("fetch", plain);
    try {
      const r = await fetchPublicUrlHtml("http://first.test/a", { lookup });
      expect(r).toEqual({ html: "done", finalUrl: "http://second.test/b" });
      expect(looked).toEqual(["first.test", "second.test"]);
      expect(s.asked).toEqual([
        ["http://first.test/a", ["203.0.113.1"]],
        ["http://second.test/b", ["203.0.113.2"]],
      ]);
      expect(plain).not.toHaveBeenCalled();
    } finally {
      s.close();
    }
  });
});
