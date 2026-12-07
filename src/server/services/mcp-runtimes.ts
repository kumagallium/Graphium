// stdio の MCP サーバーを起動する実行ファイル（npx / uvx）の探し方と、起動時の PATH の補い。
//
// GUI アプリ（Tauri の sidecar など）から起動された子プロセスの PATH は、ターミナルより短い。
// Homebrew・nvm・uv の入れ場所が入っておらず、入っているのに「npx が見つからない」になる。
// そこで PATH に加えて、よくある置き場所も探す。副作用は無い（探すだけ・入れない）。

import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter as pathDelimiter, dirname, join } from "node:path";
import { findManagedUvx } from "./uv-location.js";

export type RuntimeLookup = { npx: string | null; uvx: string | null };

/** テストで差し替える入口。省略すれば実環境 */
export type RuntimeOptions = {
  home?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** home の外にある置き場所（macOS / Linux）。省略は Homebrew と /usr/local/bin */
  systemDirs?: string[];
  /**
   * Graphium 専用 uv のルート（<dataDir>/tools/uv）。省略は実環境のもの。
   * home を差し替えている（テスト）ときは、これも明示しない限り専用の uv は探さない
   */
  managedUvRoot?: string;
};

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isExecutable(p: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    if (platform !== "win32") accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** nvm の「現在の版」の bin。NVM_BIN があればそれ、無ければ alias/default が指す版 */
function nvmCurrentBin(home: string, env: NodeJS.ProcessEnv): string | null {
  if (env.NVM_BIN && isDir(env.NVM_BIN)) return env.NVM_BIN;
  const versions = join(home, ".nvm", "versions", "node");
  if (!isDir(versions)) return null;
  try {
    const alias = readFileSync(join(home, ".nvm", "alias", "default"), "utf8").trim();
    if (!alias) return null;
    const want = alias.replace(/^v/, "");
    const names = readdirSync(versions).filter((n) => n.replace(/^v/, "") === want || n.replace(/^v/, "").startsWith(`${want}.`));
    // 辞書順の最後（同じ系列で一番新しいとみなす）
    const hit = names.sort().pop();
    if (!hit) return null;
    const bin = join(versions, hit, "bin");
    return isDir(bin) ? bin : null;
  } catch {
    return null;
  }
}

/** よくある置き場所（存在するものだけ。順序は探す優先順） */
export function commonBinDirs(opts: RuntimeOptions = {}): string[] {
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? homedir();
  const env = opts.env ?? process.env;
  const candidates: string[] = [];
  if (platform === "win32") {
    const profile = env.USERPROFILE ?? home;
    candidates.push(join(profile, ".local", "bin"), join(profile, ".cargo", "bin"));
    if (env.APPDATA) candidates.push(join(env.APPDATA, "npm"));
    candidates.push(join(env.ProgramFiles ?? "C:\\Program Files", "nodejs"));
  } else {
    candidates.push(
      join(home, ".local", "bin"),
      join(home, ".cargo", "bin"),
      ...(opts.systemDirs ?? ["/opt/homebrew/bin", "/usr/local/bin"]),
      join(home, ".volta", "bin"),
    );
    const nvm = nvmCurrentBin(home, env);
    if (nvm) candidates.push(nvm);
  }
  return [...new Set(candidates)].filter(isDir);
}

function searchDirs(opts: RuntimeOptions): string[] {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const delim = platform === "win32" ? ";" : ":";
  const fromPath = (env.PATH ?? env.Path ?? "").split(delim).filter(Boolean);
  return [...new Set([...fromPath, ...commonBinDirs(opts)])];
}

/** 名前の実行ファイルを PATH とよくある置き場所から探す。見つからなければ null */
export function findExecutable(names: readonly string[], opts: RuntimeOptions = {}): string | null {
  const platform = opts.platform ?? process.platform;
  for (const dir of searchDirs(opts)) {
    for (const name of names) {
      const full = join(dir, name);
      if (isExecutable(full, platform)) return full;
    }
  }
  return null;
}

/** Graphium 専用の uvx（いまの固定版、無ければ入っている別の版）。無ければ null */
function findManagedUvxPath(opts: RuntimeOptions): string | null {
  const platform = opts.platform ?? process.platform;
  if (opts.managedUvRoot === undefined && opts.home !== undefined) return null;
  const p = findManagedUvx({ root: opts.managedUvRoot, platform });
  return p && isExecutable(p, platform) ? p : null;
}

/**
 * npx / uvx の絶対パス（無ければ null）。
 * uvx は PATH とよくある置き場所を先に探し、無いときだけ Graphium 専用のものを返す
 * （利用者が自分で入れた uv が常に優先）
 */
export function findRuntimes(opts: RuntimeOptions = {}): RuntimeLookup {
  const platform = opts.platform ?? process.platform;
  return {
    npx: findExecutable(platform === "win32" ? ["npx.cmd", "npx.exe"] : ["npx"], opts),
    uvx:
      findExecutable(platform === "win32" ? ["uvx.exe", "uvx.cmd"] : ["uvx"], opts) ??
      findManagedUvxPath(opts),
  };
}

/**
 * 子プロセスに渡す PATH を補う。もとの PATH の後ろに、よくある置き場所と、見つけた npx / uvx の
 * dir（npx は中で node を探すので、npx の隣の node が見えるように）を足す。重複は足さない
 */
export function augmentPath(basePath: string | undefined, opts: RuntimeOptions = {}): string {
  const platform = opts.platform ?? process.platform;
  const delim = platform === "win32" ? ";" : pathDelimiter;
  const current = (basePath ?? "").split(delim).filter(Boolean);
  const extra = [...commonBinDirs(opts)];
  const found = findRuntimes(opts);
  for (const p of [found.npx, found.uvx]) if (p) extra.push(dirname(p));
  const out = [...current];
  for (const dir of extra) if (!out.includes(dir) && existsSync(dir)) out.push(dir);
  return out.join(delim);
}

/**
 * stdio の子プロセスの環境変数。利用者が env で PATH を指定していればそれを優先し、
 * 無ければ既定の PATH を補ったものにする
 */
export function buildStdioEnv(
  base: Record<string, string>,
  userEnv: Record<string, string> | undefined,
  opts: RuntimeOptions = {},
): Record<string, string> {
  const merged: Record<string, string> = { ...base, ...(userEnv ?? {}) };
  const userSetPath = userEnv && Object.keys(userEnv).some((k) => k.toLowerCase() === "path");
  if (!userSetPath) {
    const key = Object.keys(base).find((k) => k.toLowerCase() === "path") ?? "PATH";
    merged[key] = augmentPath(base[key], opts);
  }
  return merged;
}
