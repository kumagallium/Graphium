// stdio の MCP サーバー（子プロセス）を起動する、Node.js の実装。
//
// 中核（services/mcp.ts）からは土台の口（host.mcpStdio）を通して呼ばれる。ここは host/node.ts だけが読み込む。
// 子プロセス・PATH・作業フォルダに触るコードは、中核ではなくここと、ここが読むファイルに置く。

import { Transform } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { HostMcpStdio } from "../host/types.js";
import { maskSecrets } from "./log-redact.js";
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

/** ログに流す stderr の 1 行の長さの上限 */
export const STDERR_LINE_MAX = 8000;

/** 長すぎる行を切ったとき、切れ目の手前で捨てる長さの上限 */
const STDERR_CUT_MARGIN = 512;

/**
 * 切った行の末尾を落とす。切れ目で形が崩れて伏せ損ねた値を出さないため。
 * 前提: 形に合わないまま残る断片は短い。空白の無い長い行は、全部は捨てずに末尾の上限分だけを落とす。
 * 例外は URL の認証情報で、終わりの目印が切れ目の後ろにあると長くても伏せ損ねる。
 * そのため、"://" の後ろが空白も "/" も無いまま行末に達するとき（認証情報の途中かもしれない）は、そこから後ろを伏せる。
 * "/" が出ていれば認証情報の部分は終わっているので、行の中身は残す。
 */
function dropCutTail(masked: string): string {
  const lastWord = /(?<!\S)\S+$/.exec(masked)?.[0] ?? "";
  const kept = masked.slice(0, masked.length - Math.min(lastWord.length, STDERR_CUT_MARGIN));
  const scheme = lastWord.search(/:\/\/[^\s/]*$/);
  if (scheme < 0) return kept;
  const afterScheme = masked.length - lastWord.length + scheme + "://".length;
  return kept.length > afterScheme ? `${masked.slice(0, afterScheme)}***` : kept;
}

/**
 * 子の stderr を、行ごとに鍵らしい文字列を伏せてからログへ流す変換。
 * 出力の切れ目で鍵が分かれても伏せられるよう、改行まで溜めてから通す。
 * 長すぎる行は上限で切り、残りは次の改行まで捨てる。切れ目の手前も少し落とす（dropCutTail）。
 */
export function createStderrRedactor(): Transform {
  const decoder = new StringDecoder("utf8");
  let line = "";
  let cut = false;
  const append = (part: string) => {
    if (cut) return;
    line += part;
    if (line.length > STDERR_LINE_MAX) {
      cut = true;
      line = line.slice(0, STDERR_LINE_MAX);
    }
  };
  const take = (): string => {
    const out = cut ? `${dropCutTail(maskSecrets(line))}… (truncated)` : maskSecrets(line);
    line = "";
    cut = false;
    return out;
  };
  return new Transform({
    transform(chunk, _encoding, callback) {
      // 区切りも配列に残る（奇数番目）。進捗表示の \r だけの更新も 1 行として扱う
      const parts = decoder.write(chunk as Buffer).split(/(\r\n|\r|\n)/);
      let out = "";
      for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 0) append(parts[i]);
        else out += take() + parts[i];
      }
      callback(null, out || undefined);
    },
    flush(callback) {
      append(decoder.end());
      callback(null, line ? take() : undefined);
    },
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
  // ログへは pipe で流す（受け手が遅ければ子の側で待たせる。write を重ねてメモリを溜めない）。
  // ログは人に渡すことがあるので、伏せ字を通してから出す
  (stderrStream as NodeJS.ReadableStream | null | undefined)
    ?.pipe(createStderrRedactor())
    .pipe(process.stderr, { end: false });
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
