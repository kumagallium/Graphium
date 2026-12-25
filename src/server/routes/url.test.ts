import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import urlApp, { isBlockedProxyTarget } from "./url.js";
import { setHostResolverForTest } from "../services/safe-fetch.js";
import { host } from "../host/index.js";

// guardedFetch は fetchPinned を持つ端末では標準の fetch を通らない。このファイルの試験は globalThis.fetch の
// 差し替えで応答を作るので、外しておく（アドレスの固定は safe-fetch.test.ts と pinned-fetch.test.ts で確かめる）
host.net.fetchPinned = undefined;

// Hono の app.request() でサーバ無しにルートを検証する。
// 外部 fetch は globalThis.fetch を spy して差し替える。
describe("url routes", () => {
  // 実際の DNS に出ないよう、名前解決は公開アドレスに固定する
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  describe("POST /reader — PDF シグナル", () => {
    it("content-type が application/pdf の URL は 200 { kind: 'pdf' } を返す（エラーにしない）", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("", {
          status: 200,
          headers: { "content-type": "application/pdf" },
        }) as Response,
      );
      const res = await urlApp.request("/reader", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/paper.pdf" }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ kind: "pdf", url: "https://example.com/paper.pdf" });
    });
  });

  describe("GET /pdf-proxy", () => {
    it("上流の PDF をそのまま application/pdf でストリームする", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("%PDF-1.7 mock body", {
          status: 200,
          headers: { "content-type": "application/pdf", "content-length": "18" },
        }) as Response,
      );
      const res = await urlApp.request(
        "/pdf-proxy?url=" + encodeURIComponent("https://example.com/paper.pdf"),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/pdf");
      expect(await res.text()).toContain("%PDF-1.7");
    });

    it("http(s) でない url クエリは 400 で弾く", async () => {
      const res = await urlApp.request(
        "/pdf-proxy?url=" + encodeURIComponent("ftp://example.com/paper.pdf"),
      );
      expect(res.status).toBe(400);
    });

    it("url クエリが無ければ 400", async () => {
      const res = await urlApp.request("/pdf-proxy");
      expect(res.status).toBe(400);
    });

    it("PDF でない content-type（HTML エラーページ等）は 415 で弾き、汎用プロキシへの転用を防ぐ", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("<html>not a pdf</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }) as Response,
      );
      const res = await urlApp.request(
        "/pdf-proxy?url=" + encodeURIComponent("https://example.com/notpdf"),
      );
      expect(res.status).toBe(415);
    });

    it("上流が non-2xx なら 502 を返す", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("", { status: 404 }) as Response,
      );
      const res = await urlApp.request(
        "/pdf-proxy?url=" + encodeURIComponent("https://example.com/missing.pdf"),
      );
      expect(res.status).toBe(502);
    });
  });

  describe("GET /image-proxy", () => {
    it("上流の画像をそのまま content-type を保ってストリームする", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("PNGDATA", {
          status: 200,
          headers: { "content-type": "image/png", "content-length": "7" },
        }) as Response,
      );
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("https://example.com/fig.png"),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("image/png");
      expect(await res.text()).toContain("PNGDATA");
    });

    it("http(s) でない url クエリは 400 で弾く", async () => {
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("data:image/png;base64,AAAA"),
      );
      expect(res.status).toBe(400);
    });

    it("url クエリが無ければ 400", async () => {
      const res = await urlApp.request("/image-proxy");
      expect(res.status).toBe(400);
    });

    it("画像でない content-type（HTML エラーページ等）は 415 で弾き、汎用プロキシへの転用を防ぐ", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("<html>not an image</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }) as Response,
      );
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("https://example.com/notimage"),
      );
      expect(res.status).toBe(415);
    });

    it("上流が non-2xx なら 502 を返す", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("", { status: 404 }) as Response,
      );
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("https://example.com/missing.png"),
      );
      expect(res.status).toBe(502);
    });

    it("content-length が上限超なら 413 で弾く", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("PNGDATA", {
          status: 200,
          headers: { "content-type": "image/png", "content-length": String(64 * 1024 * 1024) },
        }) as Response,
      );
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("https://example.com/huge.png"),
      );
      expect(res.status).toBe(413);
    });

    it("nosniff を付けて返す", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("PNGDATA", {
          status: 200,
          headers: { "content-type": "image/png" },
        }) as Response,
      );
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("https://example.com/fig.png"),
      );
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    });
  });

  // Reader 本文の <img> が自動で image-proxy を叩くようになったので、記事側が
  // LAN / メタデータエンドポイント宛の URL を仕込んでも sidecar が代理で叩かないこと。
  describe("GET /image-proxy — SSRF ガード", () => {
    it("プライベート宛はネットワークに出る前に 403 で弾く", async () => {
      const spy = vi.spyOn(globalThis, "fetch");
      for (const target of [
        "http://127.0.0.1:3001/api/url/image-proxy?url=x",
        "http://localhost:8080/x.png",
        "http://192.168.1.1/admin",
        "http://10.0.0.5/x.png",
        "http://172.16.3.4/x.png",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/x.png",
        // 10 進表記も WHATWG URL parser が 127.0.0.1 に正規化するので素通りしない
        "http://2130706433/x.png",
      ]) {
        const res = await urlApp.request("/image-proxy?url=" + encodeURIComponent(target));
        expect(res.status, target).toBe(403);
      }
      expect(spy).not.toHaveBeenCalled();
    });

    it("公開ホストからプライベート宛へリダイレクトされたら 403（fetch 後の最終 URL で判定）", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Object.defineProperty(
          new Response("PNGDATA", { status: 200, headers: { "content-type": "image/png" } }),
          "url",
          { value: "http://169.254.169.254/latest/meta-data/" },
        ) as Response,
      );
      const res = await urlApp.request(
        "/image-proxy?url=" + encodeURIComponent("https://redirector.example.com/x.png"),
      );
      expect(res.status).toBe(403);
    });
  });

  describe("isBlockedProxyTarget", () => {
    it("公開ホストは通す", () => {
      for (const ok of [
        "https://cdn.example.com/a.jpg",
        "https://1.1.1.1/a.jpg",
        "http://203.0.113.9/a.jpg",
        "https://[2606:4700::1111]/a.jpg",
      ]) {
        expect(isBlockedProxyTarget(ok), ok).toBe(false);
      }
    });

    it("ループバック / プライベート / リンクローカル / マルチキャストを弾く", () => {
      for (const ng of [
        "http://localhost/a",
        "http://app.localhost/a",
        "http://127.0.0.1/a",
        "http://0.0.0.0/a",
        "http://10.1.2.3/a",
        "http://100.64.0.1/a",
        "http://169.254.169.254/a",
        "http://172.31.255.255/a",
        "http://192.168.0.1/a",
        "http://239.1.1.1/a",
        "http://255.255.255.255/a",
        "http://[::1]/a",
        "http://[fd00::1]/a",
        "http://[fe80::1]/a",
        "http://[::ffff:127.0.0.1]/a",
      ]) {
        expect(isBlockedProxyTarget(ng), ng).toBe(true);
      }
    });

    it("URL として解釈できない文字列は弾く", () => {
      expect(isBlockedProxyTarget("")).toBe(true);
      expect(isBlockedProxyTarget("not a url")).toBe(true);
    });
  });
});

describe("宛先検査の穴（リダイレクト・末尾ドット・DNS 解決）", () => {
  // 実際の DNS に出ないよう、名前解決は公開アドレスに固定する
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

  it("image-proxy: 公開ホストから LAN・メタデータへの 302 は、その GET を送らずに 403", async () => {
    for (const to of ["http://192.168.1.1/reboot", "http://169.254.169.254/latest/meta-data/", "http://localhost:3001/api/models"]) {
      const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(redirect(to));
      const res = await urlApp.request("/image-proxy?url=" + encodeURIComponent("https://public.example.com/x.png"));
      expect(res.status, to).toBe(403);
      expect(spy).toHaveBeenCalledTimes(1); // 最初の公開ホストへだけ。リダイレクト先へは送らない
      vi.restoreAllMocks();
    }
  });

  it("image-proxy: 公開ホスト同士のリダイレクトは辿る（上限 5 回）", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    spy.mockResolvedValueOnce(redirect("https://cdn.example.net/y.png"));
    spy.mockResolvedValueOnce(new Response("PNG", { status: 200, headers: { "content-type": "image/png" } }));
    const ok = await urlApp.request("/image-proxy?url=" + encodeURIComponent("https://public.example.com/x.png"));
    expect(ok.status).toBe(200);
    spy.mockReset();
    spy.mockImplementation(async () => redirect("https://loop.example.net/z.png"));
    const loop = await urlApp.request("/image-proxy?url=" + encodeURIComponent("https://public.example.com/x.png"));
    expect(loop.status).toBe(502);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it("末尾ドットの localhost. も止める", () => {
    expect(isBlockedProxyTarget("http://localhost./x.png")).toBe(true);
    expect(isBlockedProxyTarget("http://127.0.0.1./x.png")).toBe(true);
    expect(isBlockedProxyTarget("http://foo.localhost./x")).toBe(true);
  });

  it("image-proxy: プライベート IP に解決されるホスト名は送らずに 403", async () => {
    setHostResolverForTest(async () => ["10.0.0.7"]);
    const spy = vi.spyOn(globalThis, "fetch");
    const res = await urlApp.request("/image-proxy?url=" + encodeURIComponent("https://innocent.example.com/x.png"));
    expect(res.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
  });

  it("pdf-proxy: LAN は通す（利用者が指定した URL）が、メタデータ・リンクローカル・そこへのリダイレクトは止める", async () => {
    const pdf = () => new Response("%PDF", { status: 200, headers: { "content-type": "application/pdf" } });
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => pdf());
    const lan = await urlApp.request("/pdf-proxy?url=" + encodeURIComponent("http://192.168.1.20/doc.pdf"));
    expect(lan.status).toBe(200);
    spy.mockClear();
    for (const target of ["http://169.254.169.254/latest/meta-data/", "http://metadata.google.internal./computeMetadata/v1/", "http://[fe80::1]/x.pdf"]) {
      const r = await urlApp.request("/pdf-proxy?url=" + encodeURIComponent(target));
      expect(r.status, target).toBe(403);
    }
    expect(spy).not.toHaveBeenCalled();
    spy.mockResolvedValueOnce(redirect("http://169.254.169.254/latest/meta-data/"));
    const viaRedirect = await urlApp.request("/pdf-proxy?url=" + encodeURIComponent("https://public.example.com/a.pdf"));
    expect(viaRedirect.status).toBe(403);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("url routes — 文書としての遷移は、外へ取りに行く前に断る", () => {
  beforeEach(() => {
    setHostResolverForTest(async () => ["93.184.216.34"]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setHostResolverForTest();
  });

  const target = encodeURIComponent("https://example.com/x");
  const navigations: Record<string, string>[] = [
    { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" },
    { "sec-fetch-dest": "document" },
    { "sec-fetch-dest": "frame" },
    { "sec-fetch-dest": "embed" },
    { "sec-fetch-dest": "object" },
    { "sec-fetch-mode": "navigate" },
    { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
  ];

  it.each(["/image-proxy", "/pdf-proxy"])("%s: 遷移の形では 403 で、取得は 1 回も起きない", async (path) => {
    const spy = vi.spyOn(globalThis, "fetch");
    for (const headers of navigations) {
      const res = await urlApp.request(`${path}?url=${target}`, { headers });
      expect(res.status, JSON.stringify(headers)).toBe(403);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("<img>・fetch・pdf.js の形は今までどおり通る", async () => {
    const forms: [string, string, Record<string, string>][] = [
      ["/image-proxy", "image/png", { "sec-fetch-dest": "image", "sec-fetch-mode": "no-cors" }],
      ["/image-proxy", "image/png", { accept: "image/webp,*/*" }],
      ["/pdf-proxy", "application/pdf", { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", accept: "*/*" }],
    ];
    for (const [path, type, headers] of forms) {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response("x", { status: 200, headers: { "content-type": type } }),
      );
      const res = await urlApp.request(`${path}?url=${target}`, { headers });
      expect(res.status, JSON.stringify(headers)).toBe(200);
    }
  });
});
