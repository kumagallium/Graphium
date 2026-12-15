// 宛先検査（safe-fetch）の回帰テスト: IPv6 に埋め込まれた IPv4 も IPv4 と同じ判定に掛かること

import { afterEach, describe, expect, it, vi } from "vitest";

import { createMemoryHost } from "../host/memory";
import { isBlockedAddress, isBlockedUrl } from "./safe-fetch";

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
  ) {
    vi.resetModules();
    const h = createMemoryHost();
    h.net.resolveAddresses = resolveAddresses;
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
    // 小文字・末尾ドットなしのホスト名と、待つ上限（3 秒）を渡す
    expect(asked).toEqual([
      ["internal.example.com", 3000],
      ["internal.example.com", 3000],
    ]);

    const metadata = await loadWith(async () => ["169.254.169.254"]);
    expect(await metadata.isBlockedAfterResolve("http://rebind.example.com/", "strict")).toBe(true);
    expect(await metadata.isBlockedAfterResolve("http://rebind.example.com/", "metadata-only")).toBe(true);
  });

  it("引いた先が公開アドレスだけなら通す。引けないホストも通す（接続も失敗する）", async () => {
    const open = await loadWith(async () => ["93.184.216.34"]);
    expect(await open.isBlockedAfterResolve("http://example.com/", "strict")).toBe(false);
    const failing = await loadWith(async () => {
      throw new Error("ENOTFOUND");
    });
    expect(await failing.isBlockedAfterResolve("http://example.com/", "strict")).toBe(false);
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
