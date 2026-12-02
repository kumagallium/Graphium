// 握手は返すのに tools/list に答えない stdio の子が、接続テストの時間内に失敗を返し、残らないことのテスト（実プロセス）。

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testMCPServer } from "./mcp.js";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// initialize には答えるが、tools/list には答えない MCP サーバー（行区切り JSON-RPC）
const SERVER = `
const fs = require("fs");
fs.writeFileSync(process.argv[2], String(process.pid));
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } } }) + "\\n");
    }
  }
});
setInterval(() => {}, 1000);
`;

describe("testMCPServer: 道具の一覧の時間切れ", () => {
  it("tools/list に答えない子でも、時間内に失敗を返し、子が残らない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-list-timeout-"));
    const pidFile = join(dir, "pid");
    const script = join(dir, "server.js");
    writeFileSync(script, SERVER);
    try {
      const started = Date.now();
      const r = await testMCPServer({ id: "l", type: "stdio", name: "l", command: process.execPath, args: [script, pidFile] }, 2500);
      expect(r).toEqual({ ok: false, error: "Connection timeout" });
      expect(Date.now() - started).toBeLessThan(6000);
      const pid = Number(readFileSync(pidFile, "utf8"));
      for (let i = 0; i < 30 && alive(pid); i++) await new Promise((res) => setTimeout(res, 100));
      expect(alive(pid)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
