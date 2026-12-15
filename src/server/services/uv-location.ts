// Graphium が取得した uv（uv / uvx）の置き場所（固定版・パス計算だけ）
//
// uv-manager（取得）・mcp-runtimes（探す）・mcp（起動時の読み替え）が参照するため、
// 循環 import を避けて依存の無い小さなモジュールに分けている（copilot-cli-location と同じ理由）。

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { getNodeDataDir } from "../host/node-data-dir.js";

/** 取得する uv の固定版（公式 GitHub Releases のタグは v を付けない） */
export const UV_VERSION = "0.13.13";

/** 取得物をまとめて置くルート: <dataDir>/tools/uv */
export function managedUvRoot(): string {
  return join(getNodeDataDir(), "tools", "uv");
}

/** 版ごとのディレクトリ。uvx は隣の uv を呼ぶので、uv と uvx は必ずここに一緒に置く */
export function managedUvDir(version: string = UV_VERSION): string {
  return join(managedUvRoot(), version);
}

/** 実行ファイル名（Windows は .exe） */
export function uvBinNames(platform: NodeJS.Platform = process.platform): { uv: string; uvx: string; uvw?: string } {
  return platform === "win32"
    ? { uv: "uv.exe", uvx: "uvx.exe", uvw: "uvw.exe" }
    : { uv: "uv", uvx: "uvx" };
}

/** 取得した uvx の実行ファイルのパス（存在するとは限らない） */
export function managedUvxPath(
  version: string = UV_VERSION,
  platform: NodeJS.Platform = process.platform,
): string {
  return join(managedUvDir(version), uvBinNames(platform).uvx);
}

/** 取得した uv の実行ファイルのパス（存在するとは限らない） */
export function managedUvPath(
  version: string = UV_VERSION,
  platform: NodeJS.Platform = process.platform,
): string {
  return join(managedUvDir(version), uvBinNames(platform).uv);
}

/** パスが Graphium の取得した uv の置き場所配下か */
export function isManagedUvPath(p: string, root: string = managedUvRoot()): boolean {
  return resolve(p).startsWith(resolve(root) + sep);
}

/** 版ディレクトリ名の比較（数字の並びで新しい順）。数字以外の名前は後ろへ */
export function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10));
  const pb = b.split(".").map((n) => Number.parseInt(n, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isNaN(pa[i] ?? 0) ? -1 : (pa[i] ?? 0);
    const y = Number.isNaN(pb[i] ?? 0) ? -1 : (pb[i] ?? 0);
    if (x !== y) return y - x;
  }
  return 0;
}

/**
 * いま入っている uvx のパス。いまの固定版を先に、無ければ入っている別の版（新しい順）。
 * 何も入っていなければ null
 */
export function findManagedUvx(
  opts: { root?: string; platform?: NodeJS.Platform; version?: string } = {},
): string | null {
  const root = opts.root ?? managedUvRoot();
  const platform = opts.platform ?? process.platform;
  const version = opts.version ?? UV_VERSION;
  const name = uvBinNames(platform).uvx;
  const current = join(root, version, name);
  if (existsSync(current)) return current;
  let dirs: string[];
  try {
    dirs = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort(compareVersionsDesc);
  } catch {
    return null;
  }
  for (const d of dirs) {
    const p = join(root, d, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * 起動直前の読み替え: command が Graphium 専用 uv の配下なら、いま入っている版の同名の実行ファイルへ。
 * 配下でない command・読み替え先が無い場合は元のまま返す（他の command には触れない）
 */
export function remapManagedUvCommand(
  command: string,
  opts: { root?: string; platform?: NodeJS.Platform; version?: string } = {},
): string {
  const root = opts.root ?? managedUvRoot();
  if (!isManagedUvPath(command, root)) return command;
  const name = basename(command);
  const platform = opts.platform ?? process.platform;
  // 版ディレクトリ直下の uv / uvx 以外は触らない
  const known = Object.values(uvBinNames(platform));
  if (!known.includes(name)) return command;
  const found = findManagedUvx(opts);
  if (!found) return command;
  const target = join(dirname(found), name);
  return existsSync(target) ? target : command;
}
