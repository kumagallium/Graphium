// stdio の MCP サーバーの作業フォルダ（Claude Desktop などの mcpServers 形式の `cwd`）。
//
// README の登録例は `"cwd": "/path/to/repo"` と `"args": ["run", "python", "-m", …]` の組で書かれることが多い。
// cwd を捨てて起動すると、子プロセスは Graphium の作業フォルダで動き、`uv run` などが
// プロジェクトを見つけられずにすぐ終わる（利用者には「Connection closed」としか見えない）。
//
// 起動するコマンドそのものは利用者が承認したもの（作業フォルダも確認ダイアログに出す）なので、
// ここで場所を絞ることはしない。存在しない・フォルダでない・相対パスのときは、
// 子プロセスを起動する前に、何が悪いかの分かる言葉で失敗させる。

import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { findExecutable } from "./mcp-runtimes.js";

/** エラー文に入れる cwd の長さの上限（ログ・画面を埋めないように） */
const CWD_IN_MESSAGE_MAX_CHARS = 300;

/** 受け取った値を作業フォルダの文字列に整える（文字列でない・空なら undefined） */
export function normalizeStdioCwd(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cwd = raw.trim();
  return cwd ? cwd : undefined;
}

/** エラー文用: 改行・制御文字を逃がした引用符つきの 1 行にする（ログに偽の行を混ぜられないように） */
function quoteForMessage(cwd: string): string {
  const short = cwd.length > CWD_IN_MESSAGE_MAX_CHARS ? `${cwd.slice(0, CWD_IN_MESSAGE_MAX_CHARS)}…` : cwd;
  return JSON.stringify(short).replace(/[\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * 作業フォルダを起動に使える絶対パスにする。未指定なら undefined（Graphium の作業フォルダで起動）。
 * 先頭の `~` / `~/` だけはホームフォルダに読み替える（README の例によく出るため）。
 * 相対パス・存在しない・フォルダでない・開けないときは、理由ごとの Error を投げる。
 */
export function resolveStdioCwd(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  let path = cwd;
  if (path === "~") path = homedir();
  else if (path.startsWith("~/")) path = join(homedir(), path.slice(2));
  const shown = quoteForMessage(cwd);
  if (!isAbsolute(path)) {
    throw new Error(`The working folder (cwd) must be a full path: ${shown}`);
  }
  let isDir = false;
  try {
    isDir = statSync(path).isDirectory();
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") throw new Error(`The working folder (cwd) was not found: ${shown}`);
    if (code === "ENOTDIR") throw new Error(`The working folder (cwd) is not a folder: ${shown}`);
    if (code === "EACCES" || code === "EPERM") {
      throw new Error(`The working folder (cwd) cannot be opened (no permission): ${shown}`);
    }
    throw new Error(`The working folder (cwd) cannot be used (${code ?? "error"}): ${shown}`);
  }
  if (!isDir) throw new Error(`The working folder (cwd) is not a folder: ${shown}`);
  return path;
}

/**
 * Windows で作業フォルダを付けて起動するとき、区切りの無いコマンド名（`uv`・`npx`）を PATH 上の絶対パスに固定する。
 *
 * Windows では、名前だけのコマンドを PATH より先に「子の作業フォルダ」から探す（cross-spawn・libuv とも）。
 * そのままだと、確認ダイアログで承認した `uv` ではなく、そのフォルダに置かれた `uv.exe` が動きうる。
 * 見つからないときは起動しない（作業フォルダの中のものを黙って動かさない）。
 * macOS・Linux は PATH だけを探すので、何もしない。
 */
export function pinCommandForCwd(
  command: string,
  cwd: string | undefined,
  env: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== "win32" || !cwd) return command;
  // 区切りを含むコマンドは、利用者がパスで指定したもの（ダイアログに出たとおりに解決される）
  if (/[\\/]/.test(command)) return command;
  const hasExt = /\.[^.]+$/.test(command);
  const exts = (env.PATHEXT ?? env.Pathext ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const names = hasExt ? [command] : exts.map((ext) => `${command}${ext.toLowerCase()}`);
  // PATH の相対の項目（"." など）は子の作業フォルダを指しうるので使わない
  const path = (env.PATH ?? env.Path ?? "")
    .split(";")
    .filter((dir) => dir && isAbsolute(dir))
    .join(";");
  const found = findExecutable(names, { platform, env: { ...env, PATH: path, Path: path } });
  if (!found) {
    throw new Error(
      `On Windows, "${command}" must be found on PATH when a working folder (cwd) is set. Write the command's full path instead.`,
    );
  }
  return found;
}
