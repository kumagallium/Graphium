// ログに秘密と本文が残らないことの確認

import { describe, expect, it } from "vitest";
import { clipForLog, describeErrorForLog, maskSecrets } from "./log-redact.js";
import { connectionFailureLogLine } from "./mcp.js";

describe("maskSecrets", () => {
  it("鍵らしい文字列を *** にする", () => {
    const out = maskSecrets("Bearer abc.def sk-abcdefgh1234 ghp_abcdefgh1234 https://u:pw@h/x?t=1 api_key=zzz");
    for (const secret of ["abc.def", "sk-abcdefgh", "ghp_abcdefgh", "pw@", "t=1", "zzz"]) expect(out).not.toContain(secret);
  });

  it("合言葉の名前（passphrase・passcode）の値も伏せる", () => {
    expect(maskSecrets("GRAPHIUM_PASSPHRASE=open-sesame-123 ok")).toBe("GRAPHIUM_PASSPHRASE=*** ok");
    expect(maskSecrets('{"passcode":"987654"}')).not.toContain("987654");
    expect(maskSecrets("run --passphrase open-sesame-123")).not.toContain("open-sesame-123");
  });
  it("ふつうの文はそのまま", () => {
    expect(maskSecrets("connect ECONNREFUSED 127.0.0.1:11434")).toBe("connect ECONNREFUSED 127.0.0.1:11434");
  });
});

describe("describeErrorForLog", () => {
  it("要求の本文は出さず、メッセージは先頭 80 字と長さにする", () => {
    const err = Object.assign(new Error("m".repeat(200)), { statusCode: 401, requestBodyValues: { input: ["note body"] } });
    const out = describeErrorForLog(err);
    expect(out).toContain("status 401");
    expect(out).toContain("(length 200)");
    expect(out).not.toContain("note body");
    expect(out).not.toContain("m".repeat(81));
    expect(out).toMatch(/\n\s+at /);
  });

  it("短い文はそのまま", () => {
    expect(clipForLog("boom")).toBe("boom");
  });
});

describe("describeErrorForLog（原因と Error でない値）", () => {
  it("原因の名前・コード・メッセージを出し、値は伏せる", () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434 api_key=plainvalue123"), { code: "ECONNREFUSED" });
    const out = describeErrorForLog(Object.assign(new TypeError("fetch failed"), { cause }));
    expect(out).toContain("TypeError: fetch failed");
    expect(out).toContain("原因: Error (ECONNREFUSED): connect ECONNREFUSED 127.0.0.1:11434");
    expect(out).not.toContain("plainvalue123");
  });

  it("再試行の失敗は最後の原因まで出す。原因が自分を指しても止まる", () => {
    const last = new Error("Cannot connect to API");
    const retry = Object.assign(new Error(`Failed after 3 attempts. ${"p".repeat(200)}`), { lastError: last });
    expect(describeErrorForLog(retry)).toContain("原因: Error: Cannot connect to API");
    const loop = new Error("loop");
    Object.assign(loop, { cause: loop });
    expect(describeErrorForLog(loop).match(/原因:/g)).toHaveLength(3);
  });

  it("Error でない値は中身を短く出し、要求の本文は原因からも出さない", () => {
    expect(describeErrorForLog({ code: "E1", detail: "boom" })).toBe('{"code":"E1","detail":"boom"}');
    expect(describeErrorForLog({ message: "plain object" })).toBe("Error: plain object");
    expect(describeErrorForLog(undefined)).toBe("undefined");
    expect(describeErrorForLog(Object.create(null))).toBe("{}");
    const cause = Object.assign(new Error("bad request"), { requestBodyValues: { input: "note body" } });
    expect(describeErrorForLog(Object.assign(new Error("outer"), { cause }))).not.toContain("note body");
  });
});

describe("MCP の接続失敗のログ", () => {
  it("起動引数と環境変数の値は出さない", () => {
    const line = connectionFailureLogLine(
      { id: "1", type: "stdio", name: "srv", command: "/usr/local/bin/npx", args: ["pkg-name", "--api-key", "plainsecretvalue"], env: { MY_TOKEN: "anothersecretvalue" } },
      "exit: usage pkg-name --api-key plainsecretvalue anothersecretvalue",
    );
    expect(line).toContain("(npx, args: 3, env: MY_TOKEN)");
    expect(line).not.toContain("plainsecretvalue");
    expect(line).not.toContain("anothersecretvalue");
  });

  it("URL はオリジンだけ、ヘッダーは名前だけ", () => {
    const line = connectionFailureLogLine(
      { id: "1", type: "remote", name: "r", url: "https://h.example/s/pathsecretvalue?k=1", transport: "streamable-http", headers: { "X-Key": "headersecretvalue" } },
      "failed: headersecretvalue",
    );
    expect(line).toContain("(https://h.example, headers: X-Key)");
    expect(line).not.toContain("pathsecretvalue");
    expect(line).not.toContain("headersecretvalue");
  });
});

describe("MCP の接続失敗のログ（値が分かれて写る形）", () => {
  const stdio = (command: string, args: string[]) => ({ id: "1", type: "stdio" as const, name: "srv", command, args, env: {} });

  it("コマンド欄に 1 行まるごと書いた場合も値は出さない", () => {
    const command = "nonexistent-bin-zz -y server --api-key abcdef123456";
    const line = connectionFailureLogLine(stdio(command, []), `spawn ${command} ENOENT`);
    expect(line).toContain("(nonexistent-bin-zz, args: 0)");
    expect(line).not.toContain("abcdef123456");
  });

  it("コマンド欄の先頭の「名前=値」はコマンド名として出さない", () => {
    const command = "MY_KEY=abcdef123456 nonexistent-bin-zz";
    const line = connectionFailureLogLine(stdio(command, []), `spawn ${command} ENOENT`);
    expect(line).not.toContain("abcdef123456");
  });

  it("--名前=値 の値だけが写っても出さない", () => {
    const line = connectionFailureLogLine(stdio("npx", ["--api-key=abcdef123456"]), "invalid key abcdef123456");
    expect(line).not.toContain("abcdef123456");
    expect(line).toContain("invalid key ***");
  });

  it("ヘッダー値の一部だけが写っても出さない", () => {
    const line = connectionFailureLogLine(
      { id: "1", type: "remote", name: "r", url: "https://h.example/", transport: "streamable-http", headers: { Authorization: "Token abcdef123456" } },
      "rejected abcdef123456",
    );
    expect(line).not.toContain("abcdef123456");
  });
});

describe("maskSecrets（名前つきの値）", () => {
  it("接頭辞つきの名前・JSON・Basic・空白区切りの引数も伏せる", () => {
    for (const text of [
      "OPENAI_API_KEY=plainvalue123",
      "GITHUB_TOKEN=plainvalue123",
      "client_secret=plainvalue123",
      '{"apiKey":"plainvalue123"}',
      "Authorization: Basic plainvalue123",
      "server --api-key plainvalue123",
    ]) expect(maskSecrets(text), text).not.toContain("plainvalue123");
  });

  it("長い 1 語でも時間がかからない", () => {
    const started = Date.now();
    maskSecrets("a-".repeat(100_000));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("値の所に別の「名前=」が続いても、内側の値まで伏せる", () => {
    for (const text of [
      "invalid token: api_key='plainvalue123'",
      'secret: password="plainvalue123"',
      "passcode :api_key='plainvalue123",
      '{"token":{"apiKey":"plainvalue123"}}',
    ]) expect(maskSecrets(text), text).not.toContain("plainvalue123");
    // 名前の並びだけなら、値は 1 つにまとめて伏せる
    expect(maskSecrets("token=secret=plainvalue123 ok")).toBe("token=*** ok");
  });

  it("名前を 10 万回並べても時間がかからない", () => {
    const started = Date.now();
    maskSecrets("token=secret=".repeat(100_000));
    maskSecrets("token: ".repeat(100_000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("maskSecrets（token 方式と鍵の誤りの文）", () => {
  it("値を伏せ、後ろの句点や引用符は残す", () => {
    expect(maskSecrets("Authorization: token abc123def456.")).toBe("Authorization: token ***.");
    expect(maskSecrets('{"Authorization":"token abc123def456"}')).toBe('{"Authorization":"token ***"}');
    expect(maskSecrets("Incorrect API key provided: abc123def456. You can find it")).toBe(
      "Incorrect API key provided: ***. You can find it",
    );
    expect(maskSecrets("Incorrect API key provided: 'abc123def456'.")).toBe("Incorrect API key provided: '***'.");
  });

  it("鍵でない token の語や URL はそのまま", () => {
    for (const text of ["unexpected token at position 3", "open https://h.example/docs/page#top"]) {
      expect(maskSecrets(text)).toBe(text);
    }
    expect(maskSecrets("GET https://h.example/a?x=1#f")).toBe("GET https://h.example/a?***#f");
  });

  it("20 万字の入力でも時間が伸びない", () => {
    const inputs = [
      "http://".repeat(30_000),
      " ".repeat(200_000),
      `Authorization: token ${".".repeat(200_000)}`,
      `Authorization${" ".repeat(200_000)}`,
      `Incorrect API key provided: ${".".repeat(200_000)}`,
      "Incorrect API key provided: ".repeat(7_000),
      "a-".repeat(100_000),
    ];
    for (const input of inputs) {
      const started = performance.now();
      clipForLog(input);
      // 目安は数十 ms。並走の負荷で落ちないよう、2 乗の時間なら必ず超える値で見る
      expect(performance.now() - started, input.slice(0, 30)).toBeLessThan(1000);
    }
  });
});

describe("describeErrorForLog（JSON の失敗の文）", () => {
  const failure = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch (err) {
      return err;
    }
  };

  it("引用された本文の断片は出さない", () => {
    for (const text of ["SECRETBODY", "{\"a\": SECRETBODY}", "[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, SECRETBODY and more text here]"]) {
      const out = describeErrorForLog(failure(text));
      expect(out.split("\n")[0]).toBe("SyntaxError: Unexpected token (not valid JSON)");
    }
    const outer = Object.assign(new Error("outer"), { cause: failure("SECRETBODY") });
    expect(describeErrorForLog(outer)).not.toContain("SECRET");
  });

  it("位置だけの文はそのまま", () => {
    const message = "Expected property name or '}' in JSON at position 1 (line 1 column 2)";
    expect(describeErrorForLog(new SyntaxError(message))).toContain(message);
  });
});
