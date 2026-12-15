// stdio の MCP サーバー（子プロセス）を起動する、Node.js の実装。
//
// 中核（services/mcp.ts）からは土台の口（host.mcpStdio）を通して呼ばれる。ここは host/node.ts だけが読み込む。
// 子プロセス・PATH・作業フォルダに触るコードは、中核ではなくここと、ここが読むファイルに置く。

import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { HostMcpStdio } from "../host/types.js";
import { buildStdioEnv } from "./mcp-runtimes.js";
import { TrackedStdioTransport } from "./stdio-child.js";
import { pinCommandForCwd, resolveStdioCwd } from "./stdio-cwd.js";
import { remapManagedUvCommand } from "./uv-location.js";

/** stderr が閉じるまで（長くても ms）待つ。子が落ちた直後は、最後の出力がまだ届いていないことがある */
function waitForStreamEnd(stream: NodeJS.EventEmitter | null | undefined, ms: number): Promise<void> {
  if (!stream) return Promise.resolve();
  // すでに閉じていれば待たない
  const s = stream as { readableEnded?: boolean; destroyed?: boolean };
  if (s.readableEnded || s.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    stream.once("end", done);
    stream.once("close", done);
  });
}

/**
 * 子プロセスを起動する用意をする（実際の起動は transport の start()）。
 *
 * getDefaultEnvironment() は PATH 等の安全な既定環境を返す。npx / uvx を解決するために必須。
 * GUI アプリから起動した子プロセスの PATH は短いので、よくある置き場所（Homebrew・nvm・uv など）を
 * 後ろに足す（利用者が env で PATH を指定していればそれを優先）。
 * 作業フォルダが使えないときは、子プロセスを起動せずにその理由で投げる。
 */
export const openStdioChild: HostMcpStdio["open"] = (spec) => {
  const env = buildStdioEnv(getDefaultEnvironment(), spec.env);
  const cwd = resolveStdioCwd(spec.cwd);
  // 登録内容に残った古い版の uv の絶対パスを、いま入っている版へ読み替える。
  // Windows で作業フォルダがあるときは、名前だけのコマンドを PATH 上の絶対パスに固定する（フォルダの中の同名を動かさない）
  const command = pinCommandForCwd(remapManagedUvCommand(spec.command), cwd, env);
  const transport = new TrackedStdioTransport({
    command,
    args: spec.args,
    env,
    ...(cwd ? { cwd } : {}),
    // stderr は受け取って、ログ（sidecar の stderr）へ流しつつ、呼び出し側にも渡す。起動に失敗したときの理由に添える
    stderr: "pipe",
  });
  const stderrStream = transport.stderr;
  // ログへは pipe で流す（受け手が遅ければ子の側で待たせる。write を重ねてメモリを溜めない）
  (stderrStream as NodeJS.ReadableStream | null | undefined)?.pipe(process.stderr, { end: false });
  return {
    transport,
    onStderr: (listener) => {
      stderrStream?.on("data", (chunk: unknown) => listener(String(chunk)));
    },
    waitForStderrEnd: (ms) => waitForStreamEnd(stderrStream, ms),
    close: () => transport.close(),
    closeWithoutGrace: () => transport.closeWithoutGrace(),
  };
};
