// このプロセスが終わるとき、stdio の子プロセスを残さないことのテスト（実プロセス）。
// 親の役を別の node に任せ、stdin が閉じても終わらない子をつないだまま（または閉じている途中で）終了させる。

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 30 && alive(pid); i++) await new Promise((res) => setTimeout(res, 100));
  return !alive(pid);
}

describe("TrackedStdioTransport: 親の終了", () => {
  let dir = "";
  let bundle = "";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "graphium-stdio-child-"));
    bundle = join(dir, "transport.mjs");
    await build({
      entryPoints: [join(import.meta.dirname, "stdio-child.ts")],
      outfile: bundle,
      bundle: true,
      platform: "node",
      format: "esm",
      banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
      logLevel: "silent",
    });
  }, 30_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** 親を走らせ、親が終わったあとの子の pid を返す */
  function runParent(name: string, beforeExit: string): number {
    const script = join(dir, `${name}.mjs`);
    writeFileSync(
      script,
      `import { TrackedStdioTransport } from "./transport.mjs";
const t = new TrackedStdioTransport({ command: process.execPath, args: ["-e", "setInterval(()=>{},1000)"] });
await t.start();
console.log(t.pid);
${beforeExit}
process.exit(0);
`,
    );
    const r = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 10_000 });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const pid = Number(r.stdout.trim());
    expect(pid).toBeGreaterThan(0);
    return pid;
  }

  it("つないだまま親が終わっても、子は残らない", async () => {
    const pid = runParent("open", "");
    try {
      expect(await waitGone(pid)).toBe(true);
    } finally {
      if (alive(pid)) process.kill(pid, "SIGKILL");
    }
  }, 20_000);

  it("close() の待ち時間の途中で親が終わっても、子は残らない", async () => {
    const pid = runParent("closing", "void t.close();");
    try {
      expect(await waitGone(pid)).toBe(true);
    } finally {
      if (alive(pid)) process.kill(pid, "SIGKILL");
    }
  }, 20_000);
});
