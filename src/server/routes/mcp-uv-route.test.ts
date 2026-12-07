// POST /api/mcp/runtimes/uv/install（と取り消し）と GET /api/mcp/runtimes の uv。
// 実際には取得せず、uv-manager を差し替えて呼ばれ方だけを見る。Origin の関所は createApp 越しに確かめる。

import { beforeEach, describe, expect, it, vi } from "vitest";

const status = {
  managed: null as string | null,
  installable: true,
  installing: false,
  install: null,
  installError: null,
  version: "0.13.13",
};
const startInstall = vi.fn();
const cancelInstall = vi.fn();

vi.mock("../services/uv-manager.js", async (orig) => ({
  ...(await orig<typeof import("../services/uv-manager.js")>()),
  uvManager: {
    getStatus: () => ({ ...status }),
    startInstall: () => startInstall(),
    cancelInstall: () => cancelInstall(),
  },
}));
vi.mock("../services/mcp-runtimes.js", async (orig) => ({
  ...(await orig<typeof import("../services/mcp-runtimes.js")>()),
  findRuntimes: () => ({ npx: "/x/npx", uvx: null }),
}));

import { createApp } from "../app.js";
import { UvInstallError } from "../services/uv-manager.js";

const app = createApp({ mode: "node" });
const url = "http://127.0.0.1:3001/api/mcp/runtimes";
const post = (path: string, headers: Record<string, string> = {}) =>
  app.request(`${url}${path}`, {
    method: "POST",
    headers: { Host: "127.0.0.1:3001", "Content-Type": "application/json", ...headers },
    body: "{}",
  });

beforeEach(() => {
  startInstall.mockReset();
  cancelInstall.mockReset();
  status.installing = false;
});

describe("GET /api/mcp/runtimes", () => {
  it("npx / uvx に加えて uv の状態を返す", async () => {
    const res = await app.request(url, { headers: { Host: "127.0.0.1:3001" } });
    expect(await res.json()).toEqual({ npx: "/x/npx", uvx: null, uv: status });
  });
});

describe("POST /api/mcp/runtimes/uv/install", () => {
  it("取得を始めて 202 で今の状態を返す", async () => {
    const res = await post("/uv/install");
    expect(res.status).toBe(202);
    expect(startInstall).toHaveBeenCalledTimes(1);
  });

  it("配布物が無い OS は 400", async () => {
    startInstall.mockImplementation(() => {
      throw new UvInstallError("uv cannot be downloaded on this platform", "UV_UNSUPPORTED_PLATFORM");
    });
    const res = await post("/uv/install");
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("UV_UNSUPPORTED_PLATFORM");
  });

  it("すでに取得中なら今の状態を返す", async () => {
    status.installing = true;
    startInstall.mockImplementation(() => {
      throw new UvInstallError("uv is already being downloaded", "ALREADY_INSTALLING");
    });
    const res = await post("/uv/install");
    expect(res.status).toBe(202);
    expect((await res.json()).installing).toBe(true);
  });

  it("application/json 以外は 415", async () => {
    const res = await post("/uv/install", { "Content-Type": "text/plain" });
    expect(res.status).toBe(415);
    expect(startInstall).not.toHaveBeenCalled();
  });

  it("他サイトの Origin が付いた POST は 403（取得は始まらない）", async () => {
    const res = await post("/uv/install", { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(startInstall).not.toHaveBeenCalled();
  });

  it("Tauri の WebView からの POST は通る", async () => {
    const res = await post("/uv/install", { Origin: "tauri://localhost" });
    expect(res.status).toBe(202);
  });
});

describe("POST /api/mcp/runtimes/uv/install/cancel", () => {
  it("取得をやめる", async () => {
    const res = await post("/uv/install/cancel");
    expect(res.status).toBe(200);
    expect(cancelInstall).toHaveBeenCalledTimes(1);
  });

  it("他サイトの Origin が付いた POST は 403", async () => {
    const res = await post("/uv/install/cancel", { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(cancelInstall).not.toHaveBeenCalled();
  });
});
