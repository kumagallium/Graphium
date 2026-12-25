// 文字列からコードを作る入口が塞がること。組み込みを書き換えるので、別のプロセスで動かす
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

describe("Worker の中の締め付け", () => {
  it("文字列からコードを作れず、外へ出る入口も引けず、関数を渡すタイマーと instanceof は今までどおり", () => {
    const dir = mkdtempSync(join(tmpdir(), "calc-lockdown-"));
    try {
      const source = readFileSync(join(process.cwd(), "src/blocks/calc/worker-lockdown.ts"), "utf8");
      writeFileSync(join(dir, "lockdown.mjs"), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
      writeFileSync(
        join(dir, "run.mjs"),
        `import { lockdownWorker } from "./lockdown.mjs";
const had = ["fetch", "BroadcastChannel"].filter((name) => typeof globalThis[name] === "function");
if (had.length !== 2) throw new Error("this runtime has no fetch / BroadcastChannel to test with");
lockdownWorker();
const blocked = (f) => { try { f(); return false; } catch (e) { return /disabled/.test(e.message); } };
const out = [
  blocked(() => (function () {}).constructor("return 1")),
  blocked(() => (async () => {}).constructor("")),
  blocked(() => (function* () {}).constructor("")),
  blocked(() => (async function* () {}).constructor("")),
  blocked(() => Function("return 1")),
  blocked(() => eval("1")),
  blocked(() => setTimeout("x")),
  blocked(() => setInterval("x")),
  (() => {}) instanceof Function,
  // 評価に要らない入口は引けない（無い名前は足さない）
  ...["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "Worker", "SharedWorker", "BroadcastChannel", "indexedDB", "caches"].map((name) => globalThis[name] === undefined),
  had.every((name) => name in globalThis) && !("graphiumNeverDefined" in globalThis),
  typeof structuredClone === "function" && typeof setTimeout === "function",
];
setTimeout(() => process.stdout.write(JSON.stringify(out)), 0);
`,
      );
      const out = execFileSync(process.execPath, [join(dir, "run.mjs")], { encoding: "utf8" });
      expect(JSON.parse(out)).toEqual(Array(20).fill(true));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
