// 土台の口の Node.js 実装（デスクトップ版の sidecar・セルフホスト・開発）。
// Node.js の組み込みモジュールに頼るコードは、中核ではなくここに置く。

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, Script, type Context } from "node:vm";
import { Agent, fetch as undiciFetch } from "undici";
import { deleteApiKey, getApiKey, isKeychainEnabled, setApiKey } from "../config/keychain.js";
import { openStdioChild } from "../services/mcp-stdio-node.js";
import { nodeSubscriptions } from "../services/subscriptions-node.js";
import { DeadlineExceededError } from "./deadline.js";
import { getNodeDataDir, setNodeDataDir } from "./node-data-dir.js";
import { envProxyFor, fetchPinned } from "./pinned-fetch.js";
import type { Host } from "./types.js";

function ensureDataDir(): void {
  if (!existsSync(getNodeDataDir())) {
    // 新しく作るときは本人だけが入れる権限で作る（Windows では無視される）
    mkdirSync(getNodeDataDir(), { recursive: true, mode: 0o700 });
  }
}

/**
 * 秘密を含みうるファイルを本人だけが読める権限（0o600）で書く。
 * 既存のファイルも書き込み時に chmod し直す（以前の既定の権限で作られたものを締める）。
 * Windows は POSIX の権限を持たない（保存先の ACL に任せる）ので何もしない。
 */
export function writePrivateFileSync(path: string, data: string | Uint8Array): void {
  writeFileSync(path, data, { mode: 0o600 });
  if (process.platform === "win32") return;
  try {
    chmodSync(path, 0o600);
  } catch {
    // 権限を変えられない保存先（一部のマウント）でも書き込み自体は成功させる
  }
}

// 時間の上限つきの実行に使う入れ物。vm の timeout は同期の処理を外から打ち切れる。
// 文脈とスクリプトは 1 回だけ作って使い回し、呼ぶたびに run を入れ替える
let deadlineRunner: { context: Context & { run?: () => unknown }; script: Script } | undefined;

function runWithDeadline<T>(fn: () => T, ms: number): T {
  if (!Number.isFinite(ms) || ms <= 0) return fn();
  const timeout = Math.min(Math.max(1, Math.round(ms)), 2 ** 31 - 1);
  deadlineRunner ??= { context: createContext(Object.create(null)), script: new Script("run()") };
  const { context, script } = deadlineRunner;
  // 入れ子のときに、外側の run を戻す
  const previous = context.run;
  context.run = fn;
  try {
    return script.runInContext(context, { timeout }) as T;
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new DeadlineExceededError();
    throw e;
  } finally {
    context.run = previous;
  }
}

export const host: Host = {
  compute: { runWithDeadline },
  privateFiles: {
    readText(name) {
      try {
        return readFileSync(join(getNodeDataDir(), name), "utf-8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return null;
        throw e;
      }
    },
    writeText(name, text) {
      ensureDataDir();
      writePrivateFileSync(join(getNodeDataDir(), name), text);
    },
    describe(name) {
      return join(getNodeDataDir(), name);
    },
    setRoot(root) {
      setNodeDataDir(root);
    },
    getRoot() {
      return getNodeDataDir();
    },
  },
  secrets: {
    isEnabled: isKeychainEnabled,
    get: getApiKey,
    set: setApiKey,
    delete: deleteApiKey,
  },
  hashes: {
    sha256Hex: (text) => createHash("sha256").update(text, "utf8").digest("hex"),
    hmacSha256Hex: (key, text) => createHmac("sha256", key).update(text, "utf8").digest("hex"),
    secretEquals: (a, b) =>
      timingSafeEqual(createHash("sha256").update(a, "utf8").digest(), createHash("sha256").update(b, "utf8").digest()),
  },
  net: {
    // 名前はここで引ける（resolveAddresses が null を返さない）。つなぐ側では宛先の判定をせず、
    // 中核が確かめたアドレスにだけつなぐ（fetchPinned）
    checksTargetsOnConnect: false,
    fetchPinned,
    namesResolvedByProxy: (url) => envProxyFor(url, process.env, process.execArgv) !== undefined,
    // Node 標準の fetch（undici）は、応答ヘッダーを既定で 300 秒しか待たない。上限だけを延ばした Agent を
    // この fetch に閉じ込める。グローバルの dispatcher は変えないので、ほかの通信の待ち時間は変わらない
    createLongWaitFetch(timeoutMs) {
      const agent = new Agent({ headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
      // undici の fetch と Node 標準の fetch は型の出どころが違うだけで、実体は同じ WHATWG fetch
      return ((input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) =>
        undiciFetch(input as Parameters<typeof undiciFetch>[0], {
          ...(init as Parameters<typeof undiciFetch>[1]),
          dispatcher: agent,
        }) as unknown as Promise<Response>) as typeof globalThis.fetch;
    },
    async resolveAddresses(hostname, timeoutMs) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          lookup(hostname, { all: true }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("lookup timeout")), timeoutMs);
            timer.unref();
          }),
        ]);
        return result.map((r) => r.address);
      } finally {
        clearTimeout(timer);
      }
    },
  },
  mcpStdio: { open: openStdioChild },
  subscriptions: nodeSubscriptions,
  env: {
    // 呼ばれるたびに process.env を読む（起動後に変わった値・テストが差し替えた値も見える）
    get: (name) => process.env[name],
    delete: (name) => {
      delete process.env[name];
    },
    processId: () => process.pid,
  },
};
