import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setDataDir } from "../config/models.js";
import { createUvManager } from "./uv-manager.js";
import { UV_VERSION, managedUvDir, managedUvRoot, managedUvxPath } from "./uv-location.js";

let work: string;
let archive: Buffer;
let archiveSha: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "uv-mgr-"));
  setDataDir(join(work, "data"));
  // 「uv 0.13.13」と答えるだけの uv / uvx を、公式の配布物と同じく 1 階層下に入れて tar.gz にする
  const src = join(work, "src");
  mkdirSync(join(src, "uv-test-triple"), { recursive: true });
  writeFileSync(join(src, "uv-test-triple", "uv"), `#!/bin/sh\necho "uv ${UV_VERSION} (test)"\n`);
  writeFileSync(join(src, "uv-test-triple", "uvx"), "#!/bin/sh\nexit 0\n");
  execFileSync("tar", ["-czf", join(work, "a.tar.gz"), "-C", src, "uv-test-triple"]);
  archive = readFileSync(join(work, "a.tar.gz"));
  archiveSha = createHash("sha256").update(archive).digest("hex");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function okFetch(body: Buffer): typeof fetch {
  return (async () =>
    new Response(new Uint8Array(body), {
      headers: { "content-length": String(body.length) },
    })) as unknown as typeof fetch;
}

function makeManager(over: Parameters<typeof createUvManager>[0] = {}) {
  return createUvManager({
    platform: "linux",
    arch: "x64",
    assets: { "linux-x64": { asset: "uv-test.tar.gz", sha256: archiveSha } },
    baseUrl: "https://example.invalid/dl",
    fetch: okFetch(archive),
    ...over,
  });
}

/** 古い版の uv が入っている状態を作る */
function putOldVersion(version: string) {
  const dir = managedUvDir(version);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "uv"), "#!/bin/sh\n");
  writeFileSync(join(dir, "uvx"), "#!/bin/sh\n");
}

describe("uv-manager 取得", () => {
  it("正常に取得・展開し --version を確かめて uv と uvx を同じ版ディレクトリへ置く", async () => {
    const m = makeManager();
    expect(m.getStatus()).toMatchObject({ managed: null, installable: true, installing: false, version: UV_VERSION });
    m.startInstall();
    expect(m.getStatus().installing).toBe(true);
    await m.installDone();
    expect(existsSync(join(managedUvDir(), "uv"))).toBe(true);
    expect(existsSync(managedUvxPath(UV_VERSION, "linux"))).toBe(true);
    const st = m.getStatus();
    expect(st.managed).toBe(managedUvxPath(UV_VERSION, "linux"));
    expect(st.installError).toBeNull();
    // アーカイブ・一時ディレクトリは残らない
    expect(readdirSync(managedUvRoot())).toEqual([UV_VERSION]);
    expect(readdirSync(managedUvDir()).sort()).toEqual(["uv", "uvx"]);
  });

  it("URL は固定版のタグ（v なし）と配布物名から作る", async () => {
    const calls: string[] = [];
    const f: typeof fetch = (async (u: string) => {
      calls.push(String(u));
      return new Response(new Uint8Array(archive), { headers: { "content-length": String(archive.length) } });
    }) as unknown as typeof fetch;
    const m = makeManager({ fetch: f });
    m.startInstall();
    await m.installDone();
    expect(calls).toEqual([`https://example.invalid/dl/${UV_VERSION}/uv-test.tar.gz`]);
  });

  it("sha256 が合わなければ .part も残さずエラーにする", async () => {
    const m = makeManager({ assets: { "linux-x64": { asset: "x.tar.gz", sha256: "0".repeat(64) } } });
    m.startInstall();
    await m.installDone();
    expect(m.getStatus().installError).toMatch(/checksum/);
    expect(readdirSync(managedUvRoot())).toEqual([]);
  });

  it("HTTP 失敗はエラーにする", async () => {
    const m = makeManager({ fetch: (async () => new Response("no", { status: 503 })) as unknown as typeof fetch });
    m.startInstall();
    await m.installDone();
    expect(m.getStatus().installError).toMatch(/HTTP 503/);
    expect(readdirSync(managedUvRoot())).toEqual([]);
  });

  it("--version に版番号が無ければ置かずにエラーにする", async () => {
    const m = makeManager({ runVersion: async () => "something else 0.0.1" });
    m.startInstall();
    await m.installDone();
    expect(m.getStatus().installError).toMatch(/version/i);
    expect(existsSync(managedUvDir())).toBe(false);
  });

  it("アーカイブに uvx が無ければエラーにして何も残さない", async () => {
    const src = join(work, "src2");
    mkdirSync(src);
    writeFileSync(join(src, "uv"), "#!/bin/sh\n");
    execFileSync("tar", ["-czf", join(work, "b.tar.gz"), "-C", src, "uv"]);
    const buf = readFileSync(join(work, "b.tar.gz"));
    const sha = createHash("sha256").update(buf).digest("hex");
    const m = makeManager({ fetch: okFetch(buf), assets: { "linux-x64": { asset: "b.tar.gz", sha256: sha } } });
    m.startInstall();
    await m.installDone();
    expect(m.getStatus().installError).toMatch(/uvx was not found/);
    expect(readdirSync(managedUvRoot())).toEqual([]);
  });

  it("進捗（received / total）を状態に出す", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const half = Math.floor(archive.length / 2);
    const f: typeof fetch = (async () => {
      const body = new ReadableStream<Uint8Array>({
        async start(ctrl) {
          ctrl.enqueue(new Uint8Array(archive.subarray(0, half)));
          await gate;
          ctrl.enqueue(new Uint8Array(archive.subarray(half)));
          ctrl.close();
        },
      });
      return new Response(body, { headers: { "content-length": String(archive.length) } });
    }) as unknown as typeof fetch;
    const m = makeManager({ fetch: f });
    m.startInstall();
    await vi.waitFor(() => expect(m.getStatus().install).toEqual({ received: half, total: archive.length }));
    release();
    await m.installDone();
    expect(m.getStatus().install).toBeNull();
  });

  it("キャンセルは失敗扱いにせず状態を戻す。取得中の二重起動は断る", async () => {
    const hang: typeof fetch = ((_u: string, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
      })) as unknown as typeof fetch;
    const m = makeManager({ fetch: hang });
    m.startInstall();
    expect(() => m.startInstall()).toThrowError(/already/);
    m.cancelInstall();
    await m.installDone();
    const st = m.getStatus();
    expect(st.installing).toBe(false);
    expect(st.installError).toBeNull();
    expect(readdirSync(managedUvRoot())).toEqual([]);
  });

  it("配布物の無い OS は installable=false で取得を断る", () => {
    const m = makeManager({ arch: "ia32" });
    expect(m.getStatus().installable).toBe(false);
    expect(() => m.startInstall()).toThrowError(/cannot be downloaded/);
  });

  it("取得に成功したら古い版のディレクトリを消す", async () => {
    putOldVersion("0.12.0");
    putOldVersion("0.11.5");
    const m = makeManager();
    m.startInstall();
    await m.installDone();
    expect(readdirSync(managedUvRoot())).toEqual([UV_VERSION]);
  });

  it("取得に失敗したときは古い版を残す", async () => {
    putOldVersion("0.12.0");
    const m = makeManager({ assets: { "linux-x64": { asset: "x.tar.gz", sha256: "0".repeat(64) } } });
    m.startInstall();
    await m.installDone();
    expect(readdirSync(managedUvRoot())).toEqual(["0.12.0"]);
  });
});

describe("uv-manager 自動の更新", () => {
  it("専用の uv が古い版で入っているときだけ、新しい版を取りに行く", async () => {
    putOldVersion("0.12.0");
    const f = vi.fn(okFetch(archive));
    const m = makeManager({ fetch: f as unknown as typeof fetch });
    await m.upgradeIfStale();
    expect(f).toHaveBeenCalledTimes(1);
    expect(readdirSync(managedUvRoot())).toEqual([UV_VERSION]);
    expect(m.getStatus().managed).toBe(managedUvxPath(UV_VERSION, "linux"));
  });

  it("専用の uv が無い端末では何もしない（外へ取りに行かない）", async () => {
    const f = vi.fn(okFetch(archive));
    const m = makeManager({ fetch: f as unknown as typeof fetch });
    await m.upgradeIfStale();
    expect(f).not.toHaveBeenCalled();
    expect(existsSync(managedUvRoot())).toBe(false);
  });

  it("すでに固定版が入っていれば取りに行かない", async () => {
    putOldVersion(UV_VERSION);
    const f = vi.fn(okFetch(archive));
    const m = makeManager({ fetch: f as unknown as typeof fetch });
    await m.upgradeIfStale();
    expect(f).not.toHaveBeenCalled();
  });

  it("入っている版のほうが新しければ取りに行かない（古いアプリが新しい版を下げない）", async () => {
    putOldVersion("0.99.0");
    const f = vi.fn(okFetch(archive));
    const m = makeManager({ fetch: f as unknown as typeof fetch });
    await m.upgradeIfStale();
    expect(f).not.toHaveBeenCalled();
    expect(readdirSync(managedUvRoot())).toEqual(["0.99.0"]);
  });

  it("手で取り直しても、固定版より新しい版は消さない", async () => {
    putOldVersion("0.99.0");
    putOldVersion("0.12.0");
    const m = makeManager();
    m.startInstall();
    await m.installDone();
    expect(readdirSync(managedUvRoot()).sort()).toEqual([UV_VERSION, "0.99.0"].sort());
  });

  it("前回の取得が途中で止まった残り（.extract-* と .part）を、次の取得の始めに片付ける", async () => {
    mkdirSync(join(managedUvRoot(), ".extract-old"), { recursive: true });
    writeFileSync(join(managedUvRoot(), "stale.tar.gz.part"), "x");
    const m = makeManager();
    m.startInstall();
    await m.installDone();
    expect(readdirSync(managedUvRoot())).toEqual([UV_VERSION]);
  });

  it("更新に失敗しても例外にせず、古い版は残る", async () => {
    putOldVersion("0.12.0");
    const m = makeManager({ fetch: (async () => new Response("no", { status: 500 })) as unknown as typeof fetch });
    await expect(m.upgradeIfStale()).resolves.toBeUndefined();
    expect(readdirSync(managedUvRoot())).toEqual(["0.12.0"]);
    expect(m.getStatus().installError).toMatch(/HTTP 500/);
  });
});
