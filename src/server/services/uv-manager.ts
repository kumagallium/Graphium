// uv（Python のパッケージ実行ツール）の取得（公式配布物・固定版・SHA256 検証）
//
// 設定 →「外部ツールをつなぐ」で uvx が要るのに無いとき、利用者がボタンを押したときだけ
// 公式 GitHub Releases から固定版を <dataDir>/tools/uv/<版>/ へ置く。Graphium の中だけで使い、
// パソコンの PATH やほかの設定は変えない。流れは copilot-cli-manager と同じ。
// 取得先・版・ハッシュはこのファイルの固定値だけで、外から受け取る口は無い。

import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { downloadVerified, extractTar, findBinary } from "./verified-download.js";
import {
  UV_VERSION,
  compareVersionsDesc,
  findManagedUvx,
  managedUvDir,
  managedUvRoot,
  uvBinNames,
} from "./uv-location.js";

/** 公式配布物 1 件の定義 */
export type UvAsset = { asset: string; sha256: string };

/** プラットフォーム（`<platform>-<arch>`）ごとの配布物。Graphium の配布対象だけ載せる */
export const UV_ASSETS: Record<string, UvAsset> = {
  // 14,775,736 バイト
  "darwin-arm64": {
    asset: "uv-aarch64-apple-darwin.tar.gz",
    sha256: "9e859ab62a9ad9a37ad8f33bb6982fd1529f1d6cd166355b77eb30fec703a5e5",
  },
  // 15,732,878 バイト
  "win32-x64": {
    asset: "uv-x86_64-pc-windows-msvc.zip",
    sha256: "b656d0fee47bfac6d2656743c74131b248aaadcfa7359fa0b0c05b07d8ed576a",
  },
};

const DEFAULT_BASE_URL = "https://github.com/astral-sh/uv/releases/download";

export type UvStatus = {
  /** 入っている Graphium 専用 uvx のパス（無ければ null） */
  managed: string | null;
  /** この OS / CPU の配布物があるか */
  installable: boolean;
  installing: boolean;
  install: { received: number; total: number } | null;
  installError: string | null;
  version: string;
};

/** code 付きのエラー（ルートが HTTP ステータスへ変換する） */
export class UvInstallError extends Error {
  readonly code: "UV_UNSUPPORTED_PLATFORM" | "ALREADY_INSTALLING";
  constructor(message: string, code: UvInstallError["code"]) {
    super(message);
    this.name = "UvInstallError";
    this.code = code;
  }
}

/** テストから差し替えられる依存 */
export type UvManagerDeps = {
  version: string;
  baseUrl: string;
  assets: Record<string, UvAsset>;
  platform: NodeJS.Platform;
  arch: string;
  fetch: typeof fetch;
  /** 取得後に実行する `--version` */
  runVersion: (bin: string) => Promise<string>;
};

function defaultRunVersion(bin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, ["--version"], { timeout: 15_000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve(`${stdout}${stderr}`);
    });
  });
}

export function createUvManager(overrides: Partial<UvManagerDeps> = {}) {
  const deps: UvManagerDeps = {
    version: UV_VERSION,
    baseUrl: DEFAULT_BASE_URL,
    assets: UV_ASSETS,
    platform: process.platform,
    arch: process.arch,
    fetch: (...a) => fetch(...a),
    runVersion: defaultRunVersion,
    ...overrides,
  };

  const currentAsset = (): UvAsset | undefined => deps.assets[`${deps.platform}-${deps.arch}`];

  let installing = false;
  let installProgress = { received: 0, total: 0 };
  let installError: string | null = null;
  let installAbort: AbortController | null = null;
  let installPromise: Promise<void> = Promise.resolve();

  /** 版が a < b か（compareVersionsDesc は新しい順の並べ替え用なので、正なら a のほうが古い） */
  const isOlder = (a: string, b: string): boolean => compareVersionsDesc(a, b) > 0;

  /**
   * 固定版より古い版を消す。新しい版には触れない（新旧のアプリが同じデータフォルダを使うと、
   * 古いアプリが新しい版を消してしまうため）。失敗は無視（Windows は実行中だと消せない）
   */
  function removeOldVersions(): void {
    const root = managedUvRoot();
    try {
      for (const e of readdirSync(root, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith(".") || !isOlder(e.name, deps.version)) continue;
        try {
          rmSync(join(root, e.name), { recursive: true, force: true });
        } catch {
          /* 消せなければそのまま */
        }
      }
    } catch {
      /* ルートが読めなければ何もしない */
    }
  }

  async function runInstall(asset: UvAsset, signal: AbortSignal): Promise<void> {
    const root = managedUvRoot();
    mkdirSync(root, { recursive: true });
    // 前回の取得が途中で止まった（強制終了など）ときの残りを片付ける。取得は 1 本ずつなので、今あるものは全部残り物
    try {
      for (const e of readdirSync(root, { withFileTypes: true })) {
        if ((e.isDirectory() && e.name.startsWith(".extract-")) || (e.isFile() && e.name.endsWith(".part"))) {
          rmSync(join(root, e.name), { recursive: true, force: true });
        }
      }
    } catch {
      /* 片付けられなくても取得は続ける */
    }
    const finalDir = managedUvDir(deps.version);
    const archive = join(root, `${asset.asset}.part`);
    const tmpDir = mkdtempSync(join(root, ".extract-"));
    try {
      await downloadVerified({
        fetch: deps.fetch,
        url: `${deps.baseUrl}/${deps.version}/${asset.asset}`,
        sha256: asset.sha256,
        dest: archive,
        signal,
        onProgress: (received, total) => {
          installProgress = { received, total };
        },
      });
      signal.throwIfAborted();
      await extractTar(deps.platform, archive, tmpDir);
      rmSync(archive, { force: true });
      signal.throwIfAborted();
      // 名前が一致する実行ファイルだけを拾う（アーカイブ内のパスは信用しない）。
      // uvx は隣の uv を呼ぶので、uv と uvx は必須。uvw.exe は Windows にあれば
      const names = uvBinNames(deps.platform);
      const required = [names.uv, names.uvx];
      const found: Record<string, string> = {};
      for (const n of [...required, ...(names.uvw ? [names.uvw] : [])]) {
        const p = findBinary(tmpDir, n);
        if (p) found[n] = p;
        else if (required.includes(n)) throw new Error(`${n} was not found in the archive`);
      }
      signal.throwIfAborted();
      // 途中で失敗しても半端な版ディレクトリを残さない
      rmSync(finalDir, { recursive: true, force: true });
      mkdirSync(finalDir, { recursive: true });
      try {
        for (const [n, p] of Object.entries(found)) {
          if (deps.platform !== "win32") chmodSync(p, 0o755);
          renameSync(p, join(finalDir, n));
        }
        signal.throwIfAborted();
        const out = await deps.runVersion(join(finalDir, names.uv));
        signal.throwIfAborted();
        if (!out.includes(deps.version)) {
          throw new Error(`Unexpected version output: ${out.trim().slice(0, 120)}`);
        }
      } catch (err) {
        rmSync(finalDir, { recursive: true, force: true });
        throw err instanceof Error ? err : new Error(String(err));
      }
      removeOldVersions();
    } finally {
      rmSync(archive, { force: true });
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /** 取得を始める。完了は installDone() で待てる（ルートは待たない） */
  function startInstall(): void {
    const asset = currentAsset();
    if (!asset) {
      throw new UvInstallError("uv cannot be downloaded on this platform", "UV_UNSUPPORTED_PLATFORM");
    }
    if (installing) {
      throw new UvInstallError("uv is already being downloaded", "ALREADY_INSTALLING");
    }
    installing = true;
    installError = null;
    installProgress = { received: 0, total: 0 };
    const ac = new AbortController();
    installAbort = ac;
    installPromise = runInstall(asset, ac.signal)
      .catch((err) => {
        // キャンセルは失敗扱いにせず、状態を戻すだけ
        if (ac.signal.aborted) return;
        installError = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        installing = false;
        installAbort = null;
      });
  }

  function cancelInstall(): void {
    installAbort?.abort();
  }

  /**
   * アプリの更新で固定版が上がったとき、Graphium 専用の uv が入っている端末だけ新しい版を取り直す。
   * 専用の uv が無い端末（利用者が自分で入れた・まだ押していない）では何もしない。
   * 失敗は installError に残るだけで例外にしない。完了まで待つ promise を返す
   */
  function upgradeIfStale(): Promise<void> {
    if (installing || !currentAsset()) return Promise.resolve();
    const have = findManagedUvx({ version: deps.version, platform: deps.platform });
    if (!have) return Promise.resolve();
    // 入っている版が固定版と同じか新しければ何もしない（古いアプリが、新しい版を下げに行かない）
    const haveVersion = basename(dirname(have));
    if (!isOlder(haveVersion, deps.version)) return Promise.resolve();
    try {
      startInstall();
    } catch {
      return Promise.resolve();
    }
    return installPromise;
  }

  function getStatus(): UvStatus {
    return {
      managed: findManagedUvx({ version: deps.version, platform: deps.platform }),
      installable: currentAsset() !== undefined,
      installing,
      install: installing ? { ...installProgress } : null,
      installError,
      version: deps.version,
    };
  }

  return {
    getStatus,
    startInstall,
    cancelInstall,
    upgradeIfStale,
    /** テスト用: 取得の完了を待つ */
    installDone: () => installPromise,
  };
}

/** 本番用のシングルトン */
export const uvManager = createUvManager();

/** サーバー起動後に 1 回、背後で呼ぶ。失敗しても落ちない */
export function upgradeManagedUvIfStale(): Promise<void> {
  return uvManager.upgradeIfStale().catch(() => {});
}
