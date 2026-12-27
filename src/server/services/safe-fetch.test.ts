// 宛先検査（safe-fetch）の回帰テスト: IPv6 に埋め込まれた IPv4 も IPv4 と同じ判定に掛かること

import { afterEach, describe, expect, it, vi } from "vitest";

import { host } from "../host/index";
import { createMemoryHost } from "../host/memory";
import { fetchPublicUrlHtml } from "../../mcp/public-url-fetch";
import { guardedFetch, isBlockedAddress, isBlockedUrl, setHostResolverForTest } from "./safe-fetch";

// globalThis.fetch の差し替えで応答を作る試験のため、アドレスを固定する口は外しておく
// （固定する口を渡すかどうかは、下の「確かめたアドレスにだけつなぐ」で確かめる）
const nodeFetchPinned = host.net.fetchPinned;
host.net.fetchPinned = undefined;

describe("IPv6 に埋め込まれた IPv4", () => {
  it("メタデータ宛（169.254.169.254）は strict / metadata-only どちらでも止まる", () => {
    for (const u of [
      "http://[::ffff:169.254.169.254]/",
      "http://[::ffff:a9fe:a9fe]/",
      "http://[64:ff9b::a9fe:a9fe]/",
      "http://[2002:a9fe:a9fe::]/",
      "http://[::ffff:0:a9fe:a9fe]/",
    ]) {
      expect(isBlockedUrl(u, "strict"), u).toBe(true);
      expect(isBlockedUrl(u, "metadata-only"), u).toBe(true);
    }
  });
  it("LAN・ループバック宛は strict だけ止まり、metadata-only は通す", () => {
    for (const a of ["::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:c0a8:1::", "::ffff:127.0.0.1"]) {
      expect(isBlockedAddress(a, "strict"), a).toBe(true);
      expect(isBlockedAddress(a, "metadata-only"), a).toBe(false);
    }
  });
  it("公開アドレスを包む形は通す", () => {
    for (const a of ["64:ff9b::5db8:d822", "2002:5db8:d822::", "::ffff:93.184.216.34", "2001:db8::1"]) {
      expect(isBlockedAddress(a, "strict"), a).toBe(false);
    }
  });
});

describe("名前を引いたあとの確認（土台の口を通す）", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("../host/index.js");
  });

  /** 名前解決だけを差し替えた土台で safe-fetch を読み込む */
  async function loadWith(
    resolveAddresses: (hostname: string, timeoutMs: number) => Promise<string[] | null>,
    checksTargetsOnConnect = false,
    namesResolvedByProxy?: (url: string) => boolean,
  ) {
    vi.resetModules();
    const h = createMemoryHost();
    h.net.resolveAddresses = resolveAddresses;
    h.net.namesResolvedByProxy = namesResolvedByProxy;
    h.net.checksTargetsOnConnect = checksTargetsOnConnect;
    vi.doMock("../host/index.js", () => ({ host: h }));
    return import("./safe-fetch");
  }

  it("引いた先が LAN なら strict だけ止まり、メタデータなら両方止まる", async () => {
    const asked: [string, number][] = [];
    const lan = await loadWith(async (hostname, timeoutMs) => {
      asked.push([hostname, timeoutMs]);
      return ["93.184.216.34", "10.0.0.5"];
    });
    expect(await lan.isBlockedAfterResolve("http://Internal.Example.com./x", "strict")).toBe(true);
    expect(await lan.isBlockedAfterResolve("http://internal.example.com/x", "metadata-only")).toBe(false);
    // 小文字・末尾ドットなしのホスト名と、待つ上限（5 秒）を渡す
    expect(asked).toEqual([
      ["internal.example.com", 5000],
      ["internal.example.com", 5000],
    ]);

    const metadata = await loadWith(async () => ["169.254.169.254"]);
    expect(await metadata.isBlockedAfterResolve("http://rebind.example.com/", "strict")).toBe(true);
    expect(await metadata.isBlockedAfterResolve("http://rebind.example.com/", "metadata-only")).toBe(true);
  });

  it("引いた先が公開アドレスだけなら通す", async () => {
    const open = await loadWith(async () => ["93.184.216.34"]);
    expect(await open.isBlockedAfterResolve("http://example.com/", "strict")).toBe(false);
  });

  it("名前を引けない（失敗・時間切れ・答えが空）ホストは止め、要求を送らない", async () => {
    const resolvers = [
      async () => {
        throw new Error("ENOTFOUND");
      },
      async () => {
        throw new Error("DNS lookup timed out");
      },
      async () => [] as string[],
    ];
    let sent = 0;
    vi.stubGlobal("fetch", async () => {
      sent++;
      return new Response("x");
    });
    try {
      for (const r of resolvers) {
        const m = await loadWith(r);
        for (const policy of ["strict", "metadata-only"] as const) {
          expect(await m.isBlockedAfterResolve("http://slow.example.com/", policy)).toBe(true);
          await expect(m.guardedFetch("http://slow.example.com/", {}, policy)).rejects.toMatchObject({
            name: "BlockedTargetError",
            reason: "unresolved",
          });
        }
      }
      expect(sent).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("名前をプロキシが引く要求は、端末で引けなくても字面の確認だけで通す", async () => {
    const unresolvable = async () => {
      throw new Error("ENOTFOUND");
    };
    const m = await loadWith(unresolvable, false, (url) => !url.includes("direct"));
    for (const policy of ["strict", "metadata-only"] as const) {
      expect(await m.isBlockedAfterResolve("https://arxiv.org/abs/1", policy)).toBe(false);
      // プロキシを通らない要求は、確かめられないので止める
      expect(await m.isBlockedAfterResolve("https://direct.example.com/", policy)).toBe(true);
      // 字面で分かるものは今までどおり止まる
      expect(await m.isBlockedAfterResolve("http://169.254.169.254/", policy)).toBe(true);
      expect(await m.isBlockedAfterResolve("http://metadata.google.internal/", policy)).toBe(true);
    }
    // 公開の DNS に無い名前は、記事などが自動で叩く口では止め、利用者が自分で入れた URL では通す
    const inside = ["local", "localdomain", "internal", "intranet", "private", "corp", "home", "lan", "home.arpa"];
    for (const url of ["http://intranet/", "http://db.internal./", ...inside.map((end) => `http://wiki.${end}/`)]) {
      expect(await m.isBlockedAfterResolve(url, "strict"), url).toBe(true);
      expect(await m.isBlockedAfterResolve(url, "metadata-only"), url).toBe(false);
    }
    // 末尾の語が似ているだけの公開の名前は通す
    for (const url of ["https://example.homes/", "https://corp.example.com/", "https://home.example.org/"]) {
      expect(await m.isBlockedAfterResolve(url, "strict"), url).toBe(false);
    }
  });

  it("端末で引けた名前は、プロキシを通る要求でも引いた先を見る", async () => {
    const m = await loadWith(async () => ["10.0.0.5"], false, () => true);
    expect(await m.isBlockedAfterResolve("https://wiki.example.com/", "strict")).toBe(true);
    expect(await m.isBlockedAfterResolve("https://wiki.example.com/", "metadata-only")).toBe(false);
  });

  it("IP の字面と、字面で止まる宛先では名前を引かない", async () => {
    let asked = 0;
    const m = await loadWith(async () => {
      asked++;
      return ["93.184.216.34"];
    });
    expect(await m.isBlockedAfterResolve("http://10.0.0.1/", "strict")).toBe(true);
    expect(await m.isBlockedAfterResolve("http://93.184.216.34/", "strict")).toBe(false);
    expect(await m.isBlockedAfterResolve("http://[2001:db8::1]/", "strict")).toBe(false);
    expect(await m.isBlockedAfterResolve("http://localhost/", "strict")).toBe(true);
    expect(await m.isBlockedAfterResolve("http://metadata.google.internal/", "metadata-only")).toBe(true);
    expect(asked).toBe(0);
  });

  it("名前を引けない土台（null）: つなぐ側の確認を名乗らなければ、ホスト名の宛先を止める", async () => {
    const m = await loadWith(async () => null);
    for (const policy of ["strict", "metadata-only"] as const) {
      expect(await m.isBlockedAfterResolve("http://internal.example.com/", policy)).toBe(true);
      expect(await m.isBlockedAfterResolve("https://example.com/", policy)).toBe(true);
      await expect(m.guardedFetch("https://example.com/", {}, policy)).rejects.toThrow("This host is not allowed");
    }
    // IP の字面は、字面の確認で決まる（名前を引く必要が無い）
    expect(await m.isBlockedAfterResolve("http://93.184.216.34/", "strict")).toBe(false);
    expect(await m.isBlockedAfterResolve("http://127.0.0.1/", "strict")).toBe(true);
  });

  it("名前を引けない土台（null）: つなぐ側の確認を名乗っていれば、字面の確認だけで通す", async () => {
    const m = await loadWith(async () => null, true);
    expect(await m.isBlockedAfterResolve("http://internal.example.com/", "strict")).toBe(false);
    // 字面で分かるものは今までどおり止まる
    expect(await m.isBlockedAfterResolve("http://127.0.0.1/", "strict")).toBe(true);
    expect(await m.isBlockedAfterResolve("http://169.254.169.254/", "metadata-only")).toBe(true);
    expect(await m.isBlockedAfterResolve("http://localhost/", "strict")).toBe(true);
  });

  it("名前を引ける土台では、つなぐ側の確認を名乗っていても引いた先を見る", async () => {
    const m = await loadWith(async () => ["10.0.0.5"], true);
    expect(await m.isBlockedAfterResolve("http://internal.example.com/", "strict")).toBe(true);
  });

  it("guardedFetch は、引いた先が止める宛先なら要求を送らない", async () => {
    const m = await loadWith(async () => ["169.254.169.254"]);
    let sent = 0;
    vi.stubGlobal("fetch", async () => {
      sent++;
      return new Response("x");
    });
    try {
      await expect(m.guardedFetch("http://rebind.example.com/", {}, "metadata-only")).rejects.toThrow(
        "This host is not allowed",
      );
      expect(sent).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("クラウドのメタデータの宛先", () => {
  it.each(["http://100.100.100.200/", "http://[::ffff:100.100.100.200]/", "http://[fd20:ce::254]/", "http://[fd20:ce:0::254]/"])(
    "%s はどちらの方針でも止まる",
    (u) => {
      expect(isBlockedUrl(u, "strict")).toBe(true);
      expect(isBlockedUrl(u, "metadata-only")).toBe(true);
    },
  );
});

describe("公開の宛先から内向きへのリダイレクト", () => {
  afterEach(() => {
    setHostResolverForTest();
    vi.unstubAllGlobals();
  });

  /** 名前解決と応答を差し替えて辿り、要求を送った URL を返す */
  async function follow(start: string, location: string, names: Record<string, string[]>) {
    const sent: string[] = [];
    setHostResolverForTest(async (h) => names[h] ?? ["93.184.216.34"]);
    vi.stubGlobal("fetch", async (input: unknown) => {
      sent.push(String(input));
      return String(input) === start ? new Response(null, { status: 302, headers: { location } }) : new Response("ok");
    });
    const blocked = await guardedFetch(start, {}, "metadata-only").then(
      () => false,
      (e: Error) => e.name === "BlockedTargetError",
    );
    return { blocked, sent };
  }

  it.each([
    "http://127.0.0.1:3001/x",
    "http://localhost:3001/x",
    "http://[::1]/x",
    "http://192.168.0.1/x",
    "http://[fd00::1]/x",
    "http://inside.example/x",
  ])("%s へは要求を送らない", async (location) => {
    const r = await follow("http://pub.example/a", location, { "inside.example": ["10.0.0.5"] });
    expect(r).toEqual({ blocked: true, sent: ["http://pub.example/a"] });
  });

  it("引いた答えに公開のアドレスが混じる宛先も、公開とみなす", async () => {
    const r = await follow("http://mixed.example/a", "http://127.0.0.1/x", { "mixed.example": ["127.0.0.1", "93.184.216.34"] });
    expect(r.blocked).toBe(true);
  });

  it("公開から公開へは辿る", async () => {
    expect((await follow("http://pub.example/a", "https://other.example/x", {})).blocked).toBe(false);
  });

  it.each(["http://192.168.0.1/a", "http://localhost:8080/a", "http://nas.example/a"])(
    "利用者が入力した内向きの %s は、内向きへのリダイレクトも辿る",
    async (start) => {
      const r = await follow(start, "http://127.0.0.1:9000/x", { "nas.example": ["192.168.0.2"], localhost: ["127.0.0.1"] });
      expect(r.blocked).toBe(false);
      expect(r.sent).toHaveLength(2);
    },
  );
});

describe("guardedFetch（同じホストの中の転送と、追加の内向きの範囲）", () => {
  afterEach(() => {
    setHostResolverForTest();
    vi.unstubAllGlobals();
  });

  const follow = async (start: string, routes: Record<string, string>) => {
    setHostResolverForTest(async (name) =>
      name === "nas.example" ? ["2400:4050:1234::10", "192.168.0.10"] : ["93.184.216.34"],
    );
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      sent.push(input);
      const location = routes[input];
      return location ? new Response(null, { status: 302, headers: { location } }) : new Response("ok");
    });
    return guardedFetch(start, {}, "metadata-only").then(
      () => "reached",
      () => "stopped",
    );
  };

  it.each([
    ["末尾の / の転送", "http://nas.example/docs", "/docs/"],
    ["http から https", "http://nas.example/a", "https://nas.example/a"],
  ])("公開の IPv6 と LAN の IPv4 を持つ機器の %s は辿る", async (_name, start, location) => {
    expect(await follow(start, { [start]: location })).toBe("reached");
  });

  it.each(["127.0.0.1", "192.168.1.1"])("同じホストでも、あとの名前解決だけが返す %s へは辿らない", async (inner) => {
    let lookups = 0;
    setHostResolverForTest(async () => (++lookups === 1 ? ["93.184.216.34"] : [inner]));
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "/next" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(guardedFetch("http://evil.example/", {}, "metadata-only")).rejects.toThrow("not allowed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("同じホストでも別のポートへは、内向きに辿らない", async () => {
    const start = "http://nas.example/a";
    expect(await follow(start, { [start]: "http://nas.example:11434/x" })).toBe("stopped");
  });

  it("別のホストへ出たあとに戻ってきても、緩めない", async () => {
    const routes = { "http://nas.example/a": "http://other.example/b", "http://other.example/b": "http://nas.example/c" };
    expect(await follow("http://nas.example/a", routes)).toBe("stopped");
  });

  it.each(["http://[64:ff9b:1::a00:1]/", "http://[fec0::1]/"])("公開のページから %s へは辿らない", async (location) => {
    expect(await follow("http://pub.example/a", { "http://pub.example/a": location })).toBe("stopped");
  });
});

describe("公開だけの方針と、答えが変わる同じホストの転送", () => {
  afterEach(() => {
    setHostResolverForTest();
    vi.unstubAllGlobals();
  });
  const answers = () => {
    let lookups = 0;
    return () => (++lookups === 1 ? ["93.184.216.34", "192.168.1.1"] : ["192.168.1.1"]);
  };
  const redirect = () => vi.fn(async () => new Response(null, { status: 302, headers: { location: "/next" } }));

  it("MCP の資料取得は、内向きが混じる最初の答えで止まり、要求を出さない", async () => {
    const next = answers();
    const fetchMock = redirect();
    await expect(
      fetchPublicUrlHtml("http://evil.example/", {
        fetchFn: fetchMock as unknown as typeof fetch,
        lookup: async () => next().map((address) => ({ address })),
      }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("strict は 2 本目の要求を出さない", async () => {
    const next = answers();
    setHostResolverForTest(async () => next());
    const fetchMock = redirect();
    vi.stubGlobal("fetch", fetchMock);
    await expect(guardedFetch("http://evil.example/", {}, "strict")).rejects.toThrow("not allowed");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("確かめたアドレスにだけつなぐ", () => {
  afterEach(() => {
    setHostResolverForTest();
    host.net.fetchPinned = undefined;
    host.net.fetchPublic = undefined;
    vi.unstubAllGlobals();
  });

  /** 1 回目は公開のアドレス、2 回目からは内向きを返す名前 */
  function rebinding() {
    let lookups = 0;
    setHostResolverForTest(async () => (++lookups === 1 ? ["203.0.113.10"] : ["127.0.0.1"]));
    return () => lookups;
  }

  it("node の土台は固定する口を持つ", () => {
    expect(typeof nodeFetchPinned).toBe("function");
  });

  it("確かめたアドレスだけを渡し、名前を引き直さない（標準の fetch に名前を渡さない）", async () => {
    const lookups = rebinding();
    const pinned: [string, RequestRedirect | undefined, readonly string[]][] = [];
    host.net.fetchPinned = async (input, init, addresses) => {
      pinned.push([input, init.redirect, addresses]);
      return new Response("ok");
    };
    const plain = vi.fn(async () => new Response("x"));
    vi.stubGlobal("fetch", plain);
    await guardedFetch("http://rebind.test/", {}, "strict");
    expect(pinned).toEqual([["http://rebind.test/", "manual", ["203.0.113.10"]]]);
    expect(lookups()).toBe(1);
    expect(plain).not.toHaveBeenCalled();
  });

  it("転送の 1 段ごとに、その段で確かめたアドレスを渡す", async () => {
    setHostResolverForTest(async (name) => (name === "a.test" ? ["203.0.113.1"] : ["203.0.113.2"]));
    const pinned: (readonly string[])[] = [];
    host.net.fetchPinned = async (input, _init, addresses) => {
      pinned.push(addresses);
      return input === "http://a.test/" ? new Response(null, { status: 302, headers: { location: "http://b.test/" } }) : new Response("ok");
    };
    await guardedFetch("http://a.test/", {}, "strict");
    expect(pinned).toEqual([["203.0.113.1"], ["203.0.113.2"]]);
  });

  it("IP の字面の宛先は、固定する口を通らない", async () => {
    const pinned = vi.fn(async () => new Response("x"));
    host.net.fetchPinned = pinned;
    vi.stubGlobal("fetch", async () => new Response("ok"));
    await guardedFetch("http://203.0.113.10/", {}, "strict");
    expect(pinned).not.toHaveBeenCalled();
  });

  it("端末の公開の通り道があれば、そちらを使う", async () => {
    setHostResolverForTest(async () => ["203.0.113.10"]);
    const pinned = vi.fn(async () => new Response("x"));
    const open = vi.fn(async () => new Response("ok"));
    host.net.fetchPinned = pinned;
    host.net.fetchPublic = open;
    await guardedFetch("http://a.test/", {}, "strict");
    expect(open).toHaveBeenCalledTimes(1);
    expect(pinned).not.toHaveBeenCalled();
  });

  it("包まれた例外でも、つなぐ側が止めたことを見分ける", async () => {
    setHostResolverForTest(async () => ["203.0.113.10"]);
    host.net.fetchPinned = async () => {
      const cause = Object.assign(new Error("blocked"), { name: "BlockedTargetError" });
      throw Object.assign(new TypeError("fetch failed"), { cause });
    };
    await expect(guardedFetch("http://a.test/", {}, "strict")).rejects.toMatchObject({ name: "BlockedTargetError" });
  });
});
