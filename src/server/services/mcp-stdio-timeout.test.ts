// 握手に答えない stdio の子プロセスが、接続テストの時間切れのあとに残らないことのテスト（実プロセス）。

import { writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

describe("testMCPServer: stdio の時間切れ", () => {
  it("initialize に答えない子は、時間切れのあとに終わっている", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-stdio-timeout-"));
    const pidFile = join(dir, "pid");
    try {
      const r = await testMCPServer(
        {
          id: "s",
          type: "stdio",
          name: "s",
          command: process.execPath,
          args: ["-e", `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`],
        },
        1500,
      );
      expect(r).toEqual({ ok: false, error: "Connection timeout" });
      const pid = Number(readFileSync(pidFile, "utf8"));
      expect(pid).toBeGreaterThan(0);
      // kill のあと終了が見えるまで短く待つ
      for (let i = 0; i < 30 && alive(pid); i++) await new Promise((res) => setTimeout(res, 100));
      expect(alive(pid)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
