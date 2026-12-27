// MCP の子プロセスの stderr を、伏せ字にしてからログへ流すことの確認

import { describe, expect, it } from "vitest";
import { createStderrRedactor, openStdioChild, STDERR_LINE_MAX } from "./mcp-stdio-node.js";

const run = (chunks: (string | Buffer)[]) =>
  new Promise<string>((resolve) => {
    const t = createStderrRedactor();
    let out = "";
    t.on("data", (c) => (out += String(c)));
    t.on("end", () => resolve(out));
    for (const c of chunks) t.write(c);
    t.end();
  });

describe("createStderrRedactor", () => {
  it("出力の切れ目で分かれた鍵も伏せる", async () => {
    const out = await run(["using sk-abcd", "efgh12345678 now\nAuthorization: Bea", "rer zzz999zzz"]);
    expect(out).toBe("using *** now\nAuthorization: Bearer ***");
  });

  it("ふつうの出力は改行ごとそのまま（分かれた日本語も壊れない）", async () => {
    const ja = Buffer.from("起動しました\r\n次の行\n");
    expect(await run([ja.subarray(0, 4), ja.subarray(4)])).toBe("起動しました\r\n次の行\n");
  });

  it("長すぎる行は切り、切れ目にかかった語は出さず、次の行は出る", async () => {
    const head = "x ".repeat((STDERR_LINE_MAX - 10) / 2);
    const out = await run([`${head}postgres://me:secretpw`, "@db.example/x\nnext\n"]);
    expect(out).not.toContain("postgres");
    expect(out).toContain("(truncated)\nnext\n");
    expect(out.length).toBeLessThan(STDERR_LINE_MAX + 40);
  });

  it("空白の無い長い行は、行ごと消さずに先頭を残す", async () => {
    const out = await run([`ERROR {"k":"${"v".repeat(9000)}"}\n`]);
    expect(out.startsWith('ERROR {"k":"vvvv')).toBe(true);
    expect(out).toContain("(truncated)\n");
    expect(out.length).toBeGreaterThan(STDERR_LINE_MAX - 600);
  });

  it("空白の無い長い行でも、切れ目にかかった値は出さない", async () => {
    const head = `{"a":"${"v".repeat(STDERR_LINE_MAX - 30)}","u":"`;
    const out = await run([`${head}postgres://me:secretpw@db.example/x"}\n`]);
    expect(out).not.toContain("secretpw".slice(0, 4));
    expect(out).not.toContain("postgres");
  });

  it.each([
    ["空白のある行", "x ".repeat(3600)],
    ["空白の無い行", `{"a":"${"v".repeat(7200)}","u":"`],
  ])("URL の長い認証情報が切れ目をまたいでも出さず、先頭側は残す: %s", async (_label, head) => {
    const out = await run([`${head}postgres://me:${"Q".repeat(1200)}@db.example/x\n`]);
    expect(out).not.toContain("QQQQ");
    expect(out.startsWith(head.slice(0, 100))).toBe(true);
    expect(out).toContain("(truncated)\n");
    expect(out.length).toBeGreaterThan(7000);
  });

  it.each([
    ["パスつきの URL がある詰めた JSON", `{"url":"https://api.example.com/v1/items","body":"${"x".repeat(9000)}"}`],
    ["名前空間の宣言がある詰めた XML", `<r xmlns="http://www.w3.org/2000/svg">${"<p/>".repeat(3000)}`],
  ])("先の方に URL があるだけの長い行は、中身を残す: %s", async (_label, line) => {
    const out = await run([`${line}\n`]);
    expect(out.startsWith(line.slice(0, 7000))).toBe(true);
    expect(out).toContain("(truncated)\n");
  });

  it("認証情報に @ があって切れ目をまたぐ場合も、後ろの部分を出さない", async () => {
    const head = "x ".repeat(3600);
    const out = await run([`${head}postgres://me:p@${"Q".repeat(1200)}@db.example/x\n`]);
    expect(out).not.toContain("QQQQ");
  });

  it("切っていない行の URL はそのまま", async () => {
    expect(await run(["see https://example.com/docs/page\n"])).toBe("see https://example.com/docs/page\n");
  });

  it("子プロセスの出力は、ログには伏せて流し、呼び出し側にはそのまま渡す", async () => {
    const original = process.stderr.write;
    let logged = "";
    process.stderr.write = ((chunk: unknown) => {
      logged += String(chunk);
      return true;
    }) as typeof process.stderr.write;
    let heard = "";
    try {
      const child = openStdioChild({
        command: process.execPath,
        args: ["-e", `process.stderr.write("key sk-abcdefgh12345678\\n")`],
      });
      child.onStderr((s) => (heard += s));
      await child.transport.start();
      await child.waitForStderrEnd(5000);
      await new Promise((r) => setTimeout(r, 50));
      await child.close();
    } finally {
      process.stderr.write = original;
    }
    expect(logged).toContain("key ***");
    expect(logged).not.toContain("abcdefgh");
    expect(heard).toContain("sk-abcdefgh12345678");
  }, 15_000);
});
