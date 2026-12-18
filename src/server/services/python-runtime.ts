// Python ブロックの実行環境（Pyodide・公式配布物・固定版・SHA256 照合）
//
// 利用者が「Python を使えるようにする」を押したときだけ、公式の CDN から中核の 6 ファイルを
// <dataDir>/tools/pyodide/<版>/ へ置く。パッケージ（.whl など）は、照合済みの pyodide-lock.json に
// 載っている名前だけを、初回に要求されたときに取り、lock の sha256 で照合して置く。
// 取得元・版・中核のハッシュはこのファイルの固定値だけで、外から受け取る口は無い
// （配るファイル名は、中核の 6 つか lock の file_name に完全一致するものだけ）。

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "../config/models.js";
import { PYODIDE_VERSION } from "./pyodide-version.js";
import { downloadVerified } from "./verified-download.js";

export { PYODIDE_VERSION };

/** 取得元（固定。外から受け取らない） */
const DEFAULT_BASE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full`;

/** 中核のファイルと SHA256（GitHub の公式 pyodide-core-314.0.8.tar.bz2 の中身と照合済み） */
export const PYODIDE_CORE_FILES: Readonly<Record<string, string>> = {
  "pyodide.mjs": "1bb8cc14f9405aaa7cd4e00c12edd0a8539de9cc026618d6ee5a9663f367dc70",
  "pyodide.js": "d4e1e0f06c29162eadf0c3f323c746884242b257d1faa94760442a4ac929e9a1",
  "pyodide.asm.mjs": "22514b8be6980e28a02c8b1d6387ce8dfe666fc4edf8d547cff5dce29ff4d972",
  "pyodide.asm.wasm": "e14d49ceca9b4a0e274ea918f3a898de2d3880b6e5573a6cfe1a2267ecc70329",
  "python_stdlib.zip": "2bd3394a145bfbbe5bbc9d9d6ab9136abbb986c6fef6c142b3a2962227aa5c28",
  "pyodide-lock.json": "5dc2fc119108bc148c7457dc86e7675b5c87e1cafd420b9c34c1eaef7b36c010",
};

/** 置き場所: <dataDir>/tools/pyodide/<版> */
export function pyodideDir(version: string = PYODIDE_VERSION): string {
  return join(getDataDir(), "tools", "pyodide", version);
}

export type PythonRuntimeStatus = {
  installed: boolean;
  installing: boolean;
  progress: { received: number; total: number } | null;
  error: string | null;
  version: string;
};

export type PythonRuntimeDeps = {
  version: string;
  baseUrl: string;
  core: Readonly<Record<string, string>>;
  fetch: typeof fetch;
  /** 置き場所（テスト用。既定は <dataDir>/tools/pyodide/<版>） */
  dir?: () => string;
  /** パッケージの同時取得の上限（超えた分は待たせる） */
  maxConcurrent: number;
  /** 1 件の取得のタイムアウト（ms） */
  fetchTimeoutMs: number;
  /** 失敗した名前を覚えておく時間（ms） */
  failureTtlMs: number;
  now: () => number;
};

/** 直近に失敗した名前（覚えている間は取りに行かない） */
export class PackageFetchError extends Error {}

/** ファイル名として安全な形（パス区切り・.. を含まない） */
const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export function createPythonRuntime(overrides: Partial<PythonRuntimeDeps> = {}) {
  const deps: PythonRuntimeDeps = {
    version: PYODIDE_VERSION,
    baseUrl: DEFAULT_BASE_URL,
    core: PYODIDE_CORE_FILES,
    fetch: (...a) => fetch(...a),
    maxConcurrent: 4,
    fetchTimeoutMs: 60_000,
    failureTtlMs: 5 * 60_000,
    now: () => Date.now(),
    ...overrides,
  };
  const dir = () => (deps.dir ? deps.dir() : pyodideDir(deps.version));
  const coreNames = Object.keys(deps.core);

  let installing = false;
  let progress = { received: 0, total: 0 };
  let installError: string | null = null;
  let installPromise: Promise<void> = Promise.resolve();

  /** 中核が全部そろっているか（置くのは照合に通ったあとの rename だけなので、存在すれば照合済み） */
  function isInstalled(): boolean {
    const d = dir();
    return coreNames.every((n) => existsSync(join(d, n)));
  }

  // lock の packages[*].file_name → sha256（置き場所ごとに 1 回だけ読む）
  let lockCache: { dir: string; map: Map<string, string> } | null = null;
  function packageHashes(): Map<string, string> {
    const d = dir();
    if (lockCache && lockCache.dir === d) return lockCache.map;
    const map = new Map<string, string>();
    try {
      const lock = JSON.parse(readFileSync(join(d, "pyodide-lock.json"), "utf8")) as {
        packages?: Record<string, { file_name?: unknown; sha256?: unknown }>;
      };
      for (const pkg of Object.values(lock.packages ?? {})) {
        const name = pkg?.file_name;
        const sha = pkg?.sha256;
        if (typeof name === "string" && typeof sha === "string" && SAFE_NAME_RE.test(name) && SHA256_RE.test(sha)) {
          map.set(name, sha);
        }
      }
    } catch {
      return map; // 読めなければ空（キャッシュしない）
    }
    lockCache = { dir: d, map };
    return map;
  }

  /**
   * 配ってよいファイルか。中核の 6 つか、lock の file_name に完全一致する名前だけ。
   * 中核は「入っているか」も見る（未導入なら何も配らず、パッケージも取りに行かない）
   */
  function allowedKind(name: string): "core" | "package" | null {
    if (!SAFE_NAME_RE.test(name)) return null;
    if (!isInstalled()) return null;
    if (Object.prototype.hasOwnProperty.call(deps.core, name)) return "core";
    if (packageHashes().has(name)) return "package";
    return null;
  }

  // 同じパッケージの同時取得は 1 本にまとめる
  const inflight = new Map<string, Promise<void>>();
  // 同時に取りに行く本数の上限。超えた分は順番を待たせる
  let active = 0;
  const waiters: Array<() => void> = [];
  async function acquire(): Promise<void> {
    if (active < deps.maxConcurrent) {
      active += 1;
      return;
    }
    await new Promise<void>((r) => waiters.push(r));
  }
  function release(): void {
    const next = waiters.shift();
    if (next) next(); // 枠はそのまま次の待ちへ渡す
    else active -= 1;
  }
  // 失敗した名前を覚える（その間は取りに行かない。他サイトの <img> から取得を繰り返し起こされないように）
  const failures = new Map<string, number>();

  function fetchPackage(name: string): Promise<void> {
    const until = failures.get(name);
    if (until !== undefined) {
      if (deps.now() < until) return Promise.reject(new PackageFetchError("recent failure"));
      failures.delete(name);
    }
    const hit = inflight.get(name);
    if (hit) return hit;
    const sha = packageHashes().get(name)!;
    const d = dir();
    const dest = join(d, name);
    const part = `${dest}.part`;
    const p = (async () => {
      await acquire();
      try {
        await downloadVerified({
          fetch: deps.fetch,
          url: `${deps.baseUrl}/${name}`,
          sha256: sha,
          dest: part,
          signal: AbortSignal.timeout(deps.fetchTimeoutMs),
        });
        renameSync(part, dest);
      } catch (e) {
        failures.set(name, deps.now() + deps.failureTtlMs);
        throw e;
      } finally {
        rmSync(part, { force: true });
        release();
      }
    })().finally(() => inflight.delete(name));
    inflight.set(name, p);
    return p;
  }

  /**
   * 配るファイルの絶対パス。許可リスト外・未導入は null。
   * パッケージは無ければここで取って照合する（失敗は例外）
   */
  async function resolveFile(name: string): Promise<string | null> {
    const kind = allowedKind(name);
    if (!kind) return null;
    const path = join(dir(), name);
    if (kind === "package" && !existsSync(path)) await fetchPackage(name);
    return existsSync(path) ? path : null;
  }

  async function runInstall(signal: AbortSignal): Promise<void> {
    const d = dir();
    mkdirSync(d, { recursive: true });
    // 前回の取得が途中で止まった残りを片付ける
    try {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isFile() && e.name.endsWith(".part")) rmSync(join(d, e.name), { force: true });
      }
    } catch {
      /* 片付けられなくても続ける */
    }
    // 取得は 1 本ずつ。進捗は取り終えたぶん＋いまのファイルの受信量で数える（合計は不明な間は 0）
    let doneBytes = 0;
    for (const name of coreNames) {
      const final = join(d, name);
      if (existsSync(final)) continue;
      const part = `${final}.part`;
      try {
        await downloadVerified({
          fetch: deps.fetch,
          url: `${deps.baseUrl}/${name}`,
          sha256: deps.core[name],
          dest: part,
          signal,
          onProgress: (received) => {
            progress = { received: doneBytes + received, total: PYTHON_RUNTIME_APPROX_BYTES };
          },
        });
        signal.throwIfAborted();
        renameSync(part, final);
        doneBytes = progress.received;
      } finally {
        rmSync(part, { force: true });
      }
    }
    lockCache = null;
  }

  function startInstall(): void {
    if (installing) return;
    installing = true;
    installError = null;
    progress = { received: 0, total: PYTHON_RUNTIME_APPROX_BYTES };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15 * 60_000);
    installPromise = runInstall(ac.signal)
      .catch((err) => {
        installError = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        clearTimeout(timer);
        installing = false;
      });
  }

  function getStatus(): PythonRuntimeStatus {
    return {
      installed: isInstalled(),
      installing,
      progress: installing ? { ...progress } : null,
      error: installError,
      version: deps.version,
    };
  }

  return {
    getStatus,
    startInstall,
    resolveFile,
    version: deps.version,
    /** テスト用: 取得の完了を待つ */
    installDone: () => installPromise,
  };
}

/** 進捗の分母に使う中核のおよその大きさ（約 13 MB）。取得元の Content-Length は ファイルごとなので合計の目安を固定で持つ */
export const PYTHON_RUNTIME_APPROX_BYTES = 13 * 1024 * 1024;

/** 本番用のシングルトン */
export const pythonRuntime = createPythonRuntime();
