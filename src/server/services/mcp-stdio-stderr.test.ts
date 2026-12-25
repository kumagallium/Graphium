// stdio の子が起動直後に落ちたとき、その理由（stderr の最後の出力）が誤りに添わることのテスト（実プロセス）。
// cwd を付け忘れて `uv run python -m pkg` が `No module named pkg` で落ちる、という場面を node で真似る。

import { describe, expect, it } from "vitest";
import { lastStderrLines, listMcpToolDefinitions, testMCPServer, withStderrReason } from "./mcp.js";

const CRASH = `process.stderr.write("starting\\n"); process.stderr.write("python: No module named e4m_materials\\n"); process.exit(1)`;

describe("stdio の起動失敗に stderr を添える", () => {
  it("接続テストの誤りに、サーバーの最後の出力が入る", async () => {
    const r = await testMCPServer({ id: "crash-test", type: "stdio", name: "crash", command: process.execPath, args: ["-e", CRASH] }, 5000);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("No module named e4m_materials");
  }, 15_000);

  it("道具の一覧（ノートのブロックの経路）の誤りにも入る", async () => {
    await expect(
      listMcpToolDefinitions({ id: "crash-list", type: "stdio", name: "crash", command: process.execPath, args: ["-e", CRASH] }),
    ).rejects.toThrow(/No module named e4m_materials/);
  }, 15_000);
});

describe("lastStderrLines", () => {
  it("空行を除いた最後の数行を / でつなぐ", () => {
    expect(lastStderrLines("a\n\nb\nc\nd\n", 3)).toBe("b / c / d");
  });
  it("長すぎれば先頭を切る", () => {
    const s = lastStderrLines("x".repeat(1000), 3, 10);
    expect(s).toBe(`…${"x".repeat(10)}`);
  });
  it("何も出していなければ空", () => {
    expect(lastStderrLines("\n  \n")).toBe("");
  });
});

describe("withStderrReason", () => {
  it("出力が無ければ元の誤りのまま", () => {
    const e = new Error("Connection closed");
    expect(withStderrReason(e, "")).toBe(e);
  });
  it("URL のクエリは伏せる", () => {
    const e = withStderrReason(new Error("Connection closed"), "fetch https://x.example/a?key=secret failed");
    expect(e.message).not.toContain("secret");
  });
  it("長い行の末尾の URL でも、切り詰めの前に伏せる", () => {
    const e = withStderrReason(new Error("Connection closed"), `${"x".repeat(600)} https://api.example/v1?key=SECRET1`);
    expect(e.message).not.toContain("SECRET1");
  });
  it("Bearer・key=・URL の合言葉・sk- の形も伏せる", () => {
    const tail = [
      "Authorization: Bearer abcdef123456 api_key=AAA111 token: BBB222 password='CCC333'",
      "connect postgres://me:DDD444@db.example/x",
      "using sk-EEE555eee555eee",
    ].join("\n");
    const e = withStderrReason(new Error("Connection closed"), tail);
    for (const s of ["abcdef123456", "AAA111", "BBB222", "CCC333", "DDD444", "EEE555"]) expect(e.message).not.toContain(s);
  });
});

describe("理由の文の伏せ字（値の所に別の名前が続く形）", () => {
  it("内側の値まで伏せる", () => {
    for (const line of [
      "invalid token: api_key='plainvalue123'",
      'secret: password="plainvalue123"',
      "passcode :api_key='plainvalue123",
    ]) expect(lastStderrLines(line), line).not.toContain("plainvalue123");
    expect(lastStderrLines("token=secret=plainvalue123 ok")).toBe("token=… ok");
  });

  it("名前を何万回並べても時間がかからない", () => {
    const started = Date.now();
    lastStderrLines("token=secret=".repeat(50_000));
    lastStderrLines("token: ".repeat(50_000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
