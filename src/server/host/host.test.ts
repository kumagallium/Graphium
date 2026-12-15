// 土台の口: Node.js の実装とメモリの実装が同じ約束を守ること、
// モデルの設定（config/models）が Node.js 無しの実装の上でも同じように動くこと。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryHost } from "./memory.js";
import { host as nodeHost } from "./node.js";
import type { Host } from "./types.js";

let dir: string;
let previousRoot: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graphium-host-test-"));
  previousRoot = nodeHost.privateFiles.getRoot();
});
afterEach(() => {
  nodeHost.privateFiles.setRoot(previousRoot);
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
  vi.doUnmock("./index.js");
});

/** どちらの実装でも成り立つ約束 */
function contract(name: string, make: () => Host) {
  describe(`${name}: 置き場の約束`, () => {
    it("無いものは null・書いたものは読める・上書きできる", () => {
      const h = make();
      expect(h.privateFiles.readText("a.json")).toBeNull();
      h.privateFiles.writeText("a.json", "1");
      expect(h.privateFiles.readText("a.json")).toBe("1");
      h.privateFiles.writeText("a.json", "2");
      expect(h.privateFiles.readText("a.json")).toBe("2");
      expect(h.privateFiles.readText("b.json")).toBeNull();
    });
    it("置き場を替えると別の中身になり、戻すと元の中身が見える", () => {
      const h = make();
      const first = h.privateFiles.getRoot();
      h.privateFiles.writeText("a.json", "first");
      h.privateFiles.setRoot(`${first}-other`);
      expect(h.privateFiles.readText("a.json")).toBeNull();
      h.privateFiles.writeText("a.json", "other");
      h.privateFiles.setRoot(first);
      expect(h.privateFiles.readText("a.json")).toBe("first");
    });
    it("表記は置き場と名前を含む", () => {
      const h = make();
      expect(h.privateFiles.describe("a.json")).toContain("a.json");
      expect(h.privateFiles.describe("a.json")).toContain(h.privateFiles.getRoot());
    });
  });
}

contract("node", () => {
  nodeHost.privateFiles.setRoot(join(dir, "nested", "data"));
  return nodeHost;
});
contract("memory", () => createMemoryHost());

describe("node: ファイルの扱い", () => {
  it("置き場が無ければ作り、本人だけが読める権限で書く。既存のファイルも締め直す", () => {
    const root = join(dir, "fresh");
    nodeHost.privateFiles.setRoot(root);
    expect(existsSync(root)).toBe(false);
    nodeHost.privateFiles.writeText("models.json", "[]");
    expect(readFileSync(join(root, "models.json"), "utf-8")).toBe("[]");
    if (process.platform !== "win32") {
      expect(statSync(root).mode & 0o777).toBe(0o700);
      expect(statSync(join(root, "models.json")).mode & 0o777).toBe(0o600);
      writeFileSync(join(root, "loose.json"), "x", { mode: 0o644 });
      nodeHost.privateFiles.writeText("loose.json", "y");
      expect(statSync(join(root, "loose.json")).mode & 0o777).toBe(0o600);
    }
  });
  it("あるのに読めないときは投げる（無いときだけ null）", () => {
    nodeHost.privateFiles.setRoot(dir);
    // ディレクトリをファイルとして読む = ENOENT 以外の失敗
    expect(() => nodeHost.privateFiles.readText(".")).toThrow();
  });
  it("秘密の置き場は、環境変数で有効にした macOS だけ", () => {
    const before = process.env.GRAPHIUM_USE_KEYCHAIN;
    try {
      delete process.env.GRAPHIUM_USE_KEYCHAIN;
      expect(nodeHost.secrets.isEnabled()).toBe(false);
      process.env.GRAPHIUM_USE_KEYCHAIN = "1";
      expect(nodeHost.secrets.isEnabled()).toBe(process.platform === "darwin");
    } finally {
      if (before === undefined) delete process.env.GRAPHIUM_USE_KEYCHAIN;
      else process.env.GRAPHIUM_USE_KEYCHAIN = before;
    }
  });
});

describe("memory: 秘密の置き場", () => {
  it("既定は無効。有効にすると読み書き・削除ができ、実体ごとに分かれる", () => {
    expect(createMemoryHost().secrets.isEnabled()).toBe(false);
    const a = createMemoryHost({ secretsEnabled: true });
    const b = createMemoryHost({ secretsEnabled: true });
    expect(a.secrets.isEnabled()).toBe(true);
    expect(a.secrets.get("m1")).toBeNull();
    a.secrets.set("m1", "k");
    expect(a.secrets.get("m1")).toBe("k");
    expect(b.secrets.get("m1")).toBeNull();
    a.secrets.delete("m1");
    a.secrets.delete("m1");
    expect(a.secrets.get("m1")).toBeNull();
  });
});

describe("config/models を Node.js 無しの土台で動かす", () => {
  async function loadModels(h: Host) {
    vi.resetModules();
    vi.doMock("./index.js", () => ({ host: h }));
    return import("../config/models.js");
  }
  const input = { name: "M", provider: "openai", modelId: "gpt", apiKey: "sk-1", apiBase: null };

  it("秘密の置き場が無効: 鍵は設定ファイルの側に入る。足す・直す・消す", async () => {
    const h = createMemoryHost();
    const models = await loadModels(h);
    expect(models.listModels()).toEqual([]);
    const added = models.addModel(input);
    expect(JSON.parse(h.privateFiles.readText("models.json")!)[0].apiKey).toBe("sk-1");
    expect(models.getModel(added.id)?.apiKey).toBe("sk-1");
    // 空の鍵は「変えない」
    expect(models.updateModel(added.id, { name: "N", apiKey: "" })?.apiKey).toBe("sk-1");
    expect(models.getDefaultModel()?.name).toBe("N");
    expect(models.removeModel(added.id)).toBe(true);
    expect(models.removeModel(added.id)).toBe(false);
    expect(models.listModels()).toEqual([]);
  });

  it("秘密の置き場が有効: 鍵は設定ファイルに書かず、秘密の置き場に入る。消すと秘密も消える", async () => {
    const h = createMemoryHost({ secretsEnabled: true });
    const models = await loadModels(h);
    const added = models.addModel(input);
    expect(h.privateFiles.readText("models.json")).not.toContain("sk-1");
    expect(h.secrets.get(added.id)).toBe("sk-1");
    expect(models.getModel(added.id)?.apiKey).toBe("sk-1");
    expect(models.updateModel(added.id, { apiKey: "sk-2" })?.apiKey).toBe("sk-2");
    expect(h.secrets.get(added.id)).toBe("sk-2");
    models.removeModel(added.id);
    expect(h.secrets.get(added.id)).toBeNull();
  });

  it("秘密の置き場が有効: 設定ファイルに残っていた平文の鍵を 1 度だけ移し、ファイルから消す", async () => {
    const h = createMemoryHost({ secretsEnabled: true });
    h.privateFiles.writeText("models.json", JSON.stringify([{ id: "old", ...input, createdAt: "2026-01-01T00:00:00.000Z" }]));
    const models = await loadModels(h);
    expect(models.listModels()[0].apiKey).toBe("sk-1");
    expect(h.secrets.get("old")).toBe("sk-1");
    expect(h.privateFiles.readText("models.json")).not.toContain("sk-1");
  });

  it("壊れた設定ファイルは、理由を残して空として扱う（無いときは黙って空）", async () => {
    const h = createMemoryHost();
    const models = await loadModels(h);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(models.listModels()).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
      h.privateFiles.writeText("models.json", "{broken");
      expect(models.listModels()).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("memory:/models.json");
    } finally {
      warn.mockRestore();
    }
  });

  it("置き場を替えると、getDataDir がそれを返す", async () => {
    const h = createMemoryHost();
    const models = await loadModels(h);
    models.setDataDir("/somewhere");
    expect(models.getDataDir()).toBe("/somewhere");
  });
});

describe("ハッシュの約束（2 つの実装が同じ値を返す）", () => {
  const memory = createMemoryHost();
  // 境目（55・56・63・64 バイト）と、鍵が 1 ブロックを超える HMAC を含める
  const samples = ["", "abc", "日本語の合言葉 🔑", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(65), "x".repeat(1000), "\u0000\u0001ÿ"];

  it("SHA-256 は既知の値と一致する", () => {
    for (const h of [nodeHost, memory]) {
      expect(h.hashes.sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
      expect(h.hashes.sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
  });
  it("HMAC-SHA256 は既知の値と一致する（RFC 4231 の 2 番）", () => {
    for (const h of [nodeHost, memory]) {
      expect(h.hashes.hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
        "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
      );
    }
  });
  it("どの入力でも 2 つの実装が同じ値を返す", () => {
    for (const a of samples) {
      expect(memory.hashes.sha256Hex(a)).toBe(nodeHost.hashes.sha256Hex(a));
      for (const k of samples) {
        // Node.js の HMAC は空の鍵も受け付ける
        expect(memory.hashes.hmacSha256Hex(k, a)).toBe(nodeHost.hashes.hmacSha256Hex(k, a));
      }
    }
    // でたらめな長さでも
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (let i = 0; i < 200; i++) {
      const text = Array.from({ length: next() % 300 }, () => String.fromCharCode(32 + (next() % 2000))).join("");
      expect(memory.hashes.sha256Hex(text)).toBe(nodeHost.hashes.sha256Hex(text));
    }
  });
  it("秘密の比較は、同じなら true・違えば false（長さが違っても投げない）", () => {
    for (const h of [nodeHost, memory]) {
      expect(h.hashes.secretEquals("token-1", "token-1")).toBe(true);
      expect(h.hashes.secretEquals("token-1", "token-2")).toBe(false);
      expect(h.hashes.secretEquals("short", "a much longer value")).toBe(false);
      expect(h.hashes.secretEquals("", "")).toBe(true);
    }
  });
});

describe("プロファイルと使用量の記録（Node.js 無しの実装の上で）", () => {
  async function load(h: Host) {
    vi.resetModules();
    vi.doMock("./index.js", () => ({ host: h }));
    return { profiles: await import("../config/profiles.js"), usage: await import("../services/llm-usage.js") };
  }

  it("プロファイル: 無ければ初期の 2 つを書いて返し、あればそれを読む", async () => {
    const h = createMemoryHost();
    const { profiles } = await load(h);
    expect(profiles.listProfiles().map((p) => p.id)).toEqual(["general", "science"]);
    expect(JSON.parse(h.privateFiles.readText("profiles.json")!)).toHaveLength(2);
    h.privateFiles.writeText("profiles.json", JSON.stringify([{ id: "mine", name: "mine", description: "", content: "x" }]));
    expect(profiles.listProfiles().map((p) => p.id)).toEqual(["mine"]);
    expect(profiles.getProfile("mine")?.content).toBe("x");
  });

  it("プロファイル: 壊れたファイルは理由を残して初期の 2 つを返す（ファイルは書き換えない）", async () => {
    const h = createMemoryHost();
    const { profiles } = await load(h);
    h.privateFiles.writeText("profiles.json", "{broken");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(profiles.listProfiles().map((p) => p.id)).toEqual(["general", "science"]);
      expect(String(warn.mock.calls[0][0])).toContain("memory:/profiles.json");
      expect(h.privateFiles.readText("profiles.json")).toBe("{broken");
    } finally {
      warn.mockRestore();
    }
  });

  it("使用量の記録: 書いたものが置き場に残り、読み直せる", async () => {
    const h = createMemoryHost();
    const { usage } = await load(h);
    usage.setUsageDataDir("memory:usage");
    await usage.recordUsage({
      feature: "chat",
      provider: "openai",
      modelId: "m",
      modelConfigId: "c",
      inputTokens: 10,
      outputTokens: 5,
    } as never);
    const saved = JSON.parse(h.privateFiles.readText("ai-usage-log.json")!);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ feature: "chat", inputTokens: 10, outputTokens: 5 });
  });
});

describe("値を固定する（土台の口に乗せ替える前と同じ値のまま）", () => {
  it("道具の指紋: 利用者が確認済みにした道具が「変わった」扱いにならない", async () => {
    vi.resetModules();
    const { toolFingerprint } = await import("../services/mcp.js");
    // 2026-12-15 に、乗せ替える前の main で計算した値
    expect(
      toolFingerprint({
        name: "open",
        title: "Open",
        description: "開く 🔑",
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        annotations: { readOnlyHint: true },
      }),
    ).toBe("a049e448dd351d02");
    expect(toolFingerprint({ name: "x" })).toBe("3b1f1656b9a1a8b5");
  });

  it("合言葉の Cookie の値と証明は、node:crypto で直接計算した値と同じ", async () => {
    const { createHash, createHmac } = await import("node:crypto");
    vi.resetModules();
    const auth = await import("../auth-token.js");
    for (const token of ["test-token", "日本語の合言葉", "a".repeat(200), "x\ud800y"]) {
      expect(auth.authCookieValue(token)).toBe(createHash("sha256").update(`graphium-auth-cookie:${token}`, "utf8").digest("hex"));
      expect(auth.authTokenMatches(token, token)).toBe(true);
      expect(auth.authTokenMatches(token + "x", token)).toBe(false);
    }
    expect(auth.authTokenMatches("", "t")).toBe(false);
    expect(auth.authTokenMatches(undefined, "t")).toBe(false);
    const before = { desktop: process.env.GRAPHIUM_DESKTOP, token: process.env.GRAPHIUM_AUTH_TOKEN };
    try {
      process.env.GRAPHIUM_DESKTOP = "1";
      process.env.GRAPHIUM_AUTH_TOKEN = "k".repeat(64);
      const challenge = "0f".repeat(32);
      expect(auth.desktopSidecarProof(challenge)).toBe(
        createHmac("sha256", "k".repeat(64)).update(auth.SIDECAR_PROOF_PREFIX + challenge, "utf8").digest("hex"),
      );
    } finally {
      if (before.desktop === undefined) delete process.env.GRAPHIUM_DESKTOP;
      else process.env.GRAPHIUM_DESKTOP = before.desktop;
      if (before.token === undefined) delete process.env.GRAPHIUM_AUTH_TOKEN;
      else process.env.GRAPHIUM_AUTH_TOKEN = before.token;
    }
  });

  it("孤立サロゲートを含む文字列でも 2 つの実装が同じ値を返す", () => {
    const memory = createMemoryHost();
    for (const text of ["\ud800", "a\udc00b", "\ud83d", "ok🔑"]) {
      expect(memory.hashes.sha256Hex(text)).toBe(nodeHost.hashes.sha256Hex(text));
      expect(memory.hashes.hmacSha256Hex(text, text)).toBe(nodeHost.hashes.hmacSha256Hex(text, text));
      expect(memory.hashes.secretEquals(text, text)).toBe(nodeHost.hashes.secretEquals(text, text));
    }
  });
});

describe("外への通信の約束", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("node:dns/promises");
  });

  it("node: 名前を引いて全アドレスを返す。IP の字面はそのまま返る", async () => {
    expect(await nodeHost.net.resolveAddresses("127.0.0.1", 3000)).toEqual(["127.0.0.1"]);
    const local = await nodeHost.net.resolveAddresses("localhost", 3000);
    expect(local).not.toBeNull();
    expect(local!.some((a) => a === "127.0.0.1" || a === "::1")).toBe(true);
  });

  it("node: 引けない名前は投げる", async () => {
    // .invalid は「引けない」と決められている名前（RFC 6761）
    await expect(nodeHost.net.resolveAddresses("graphium-no-such-host.invalid", 3000)).rejects.toThrow();
  });

  it("node: 待っても返らなければ時間切れで投げる", async () => {
    vi.resetModules();
    vi.doMock("node:dns/promises", () => ({ lookup: () => new Promise(() => {}) }));
    const { host: h } = await import("./node.js");
    const startedAt = Date.now();
    // IP の字面は、本物の名前解決ならすぐ返る。時間切れになるのは差し替えが効いているときだけ
    await expect(h.net.resolveAddresses("127.0.0.1", 50)).rejects.toThrow("lookup timeout");
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it("memory: 名前を引く手段が無いので null を返す。つなぐ側の確認も名乗らない", async () => {
    expect(await createMemoryHost().net.resolveAddresses("example.com", 3000)).toBeNull();
    expect(createMemoryHost().net.checksTargetsOnConnect).toBe(false);
    expect(nodeHost.net.checksTargetsOnConnect).toBe(false);
  });

  it("memory: 長く待つ fetch は、呼ぶ時点の標準の fetch に同じ引数で渡す", async () => {
    const longWait = createMemoryHost().net.createLongWaitFetch(1000);
    const calls: unknown[][] = [];
    vi.stubGlobal("fetch", async (...args: unknown[]) => {
      calls.push(args);
      return new Response("ok", { status: 201 });
    });
    const init = { method: "POST", body: "{}" };
    const res = await longWait("https://example.com/v1", init);
    expect(res.status).toBe(201);
    expect(calls).toEqual([["https://example.com/v1", init]]);
  });
  // node の長く待つ fetch（上限で打ち切る・中断できる）は services/llm-fetch.test.ts が実際のサーバー相手に見る
});

describe("stdio の MCP サーバーの約束", () => {
  it("memory: 子プロセスを起こせないので、使えないと分かる言葉で投げる", () => {
    expect(() => createMemoryHost().mcpStdio.open({ command: "npx", args: [] })).toThrow(/not available on this device/);
  });

  it("node: 作業フォルダが使えないときは、子プロセスを起こす前に理由で投げる", () => {
    expect(() => nodeHost.mcpStdio.open({ command: process.execPath, args: [], cwd: "relative/dir" })).toThrow(
      /must be a full path/,
    );
    expect(() =>
      nodeHost.mcpStdio.open({ command: process.execPath, args: [], cwd: "/graphium-no-such-dir-for-test" }),
    ).toThrow(/was not found/);
  });

  it("node: 用意しただけでは子プロセスを起こさない。start で起き、env・cwd が渡り、stderr が届き、待たずに止められる", async () => {
    const { mkdtempSync, realpathSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "graphium-stdio-")));
    // 子は、渡された env・作業フォルダ・PATH の有無を stderr に 1 行で書いて、そのまま居座る
    const script =
      'process.stderr.write(JSON.stringify({ v: process.env.GRAPHIUM_STDIO_TEST, cwd: process.cwd(), path: Boolean(process.env.PATH) }) + "\\n"); setInterval(() => {}, 1000)';
    const child = nodeHost.mcpStdio.open({
      command: process.execPath,
      args: ["-e", script],
      env: { GRAPHIUM_STDIO_TEST: "yes" },
      cwd: dir,
    });
    const pidOf = () => (child.transport as unknown as { pid: number | null }).pid;
    let said = "";
    child.onStderr((text) => {
      said += text;
    });
    try {
      // 用意しただけでは起きていない
      expect(pidOf()).toBeNull();
      await child.transport.start();
      const pid = pidOf();
      expect(typeof pid).toBe("number");
      // stderr の 1 行が届くまで待つ
      const deadline = Date.now() + 5000;
      while (!said.includes("\n") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      expect(JSON.parse(said.trim().split("\n")[0])).toEqual({ v: "yes", cwd: dir, path: true });
      // 握手の前（子は答えない）でも、待たずに止まる
      const startedAt = Date.now();
      await child.closeWithoutGrace();
      expect(Date.now() - startedAt).toBeLessThan(1500);
      // 止まった子の stderr は閉じているので、待ちはすぐ返る
      const waitedAt = Date.now();
      await child.waitForStderrEnd(3000);
      expect(Date.now() - waitedAt).toBeLessThan(1500);
      expect(() => process.kill(pid!, 0)).toThrow();
    } finally {
      await child.closeWithoutGrace().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});

describe("サブスク型の接続先の約束", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("memory: Copilot も ChatGPT のサインインも、使えないと分かる言葉で断る", async () => {
    const s = createMemoryHost().subscriptions;
    expect(s.copilotCliPathProblem("/usr/local/bin/copilot")).toMatch(/not available on this device/);
    await expect(s.loadCopilot()).rejects.toThrow(/GitHub Copilot is not available on this device/);
    await expect(s.chatGptPlanAccessToken()).rejects.toThrow(/Sign in with ChatGPT is not available on this device/);
  });

  it("node: CLI のパスの確認は cli-binary-resolver と同じ答えを返す", async () => {
    const resolver = await import("../services/cli-binary-resolver.js");
    for (const path of ["relative/copilot", "/graphium-no-such-file-for-test", process.execPath]) {
      expect(nodeHost.subscriptions.copilotCliPathProblem(path)).toBe(resolver.copilotCliPathProblem(path));
    }
    expect(nodeHost.subscriptions.copilotCliPathProblem("relative/copilot")).not.toBeNull();
  });

  it("node: Copilot の部品は、呼ばれた時点のモジュールの関数へ渡す", async () => {
    // 前のテストがモジュールを作り直していても同じ実体を見るように、土台ごと読み込み直す
    vi.resetModules();
    const { host: h } = await import("./node.js");
    const resolver = await import("../services/cli-binary-resolver.js");
    const copilot = await import("../services/copilot-subscription.js");
    vi.spyOn(resolver, "resolveCopilotBinaryPath").mockReturnValue("/fake/copilot");
    const list = vi.spyOn(copilot, "listCopilotModels").mockResolvedValue(["default", "m1"]);
    const parts = await h.subscriptions.loadCopilot();
    expect(parts.resolveBinaryPath("/configured")).toBe("/fake/copilot");
    expect(resolver.resolveCopilotBinaryPath).toHaveBeenCalledWith("/configured");
    expect(await parts.listModels("/fake/copilot")).toEqual(["default", "m1"]);
    expect(list).toHaveBeenCalledWith("/fake/copilot");
    const create = vi.spyOn(copilot, "createCopilotModel").mockReturnValue("MODEL" as never);
    expect(parts.createModel({ cliPath: "/fake/copilot", modelId: "m1" })).toBe("MODEL");
    expect(create).toHaveBeenCalledWith({ cliPath: "/fake/copilot", modelId: "m1" });
    const run = vi.spyOn(copilot, "runCopilotWithTools").mockResolvedValue("RESULT" as never);
    const params = { settings: { cliPath: "/fake/copilot", modelId: "m1" } } as never;
    expect(await parts.runWithTools(params)).toBe("RESULT");
    expect(run).toHaveBeenCalledWith(params);
  });

  it("node: ChatGPT のトークンは、サインインの管理役からもらう", async () => {
    vi.resetModules();
    const { host: h } = await import("./node.js");
    const { chatgptPlanManager } = await import("../services/chatgpt-plan/manager.js");
    const spy = vi.spyOn(chatgptPlanManager, "getAccessToken").mockResolvedValue("TOKEN-X");
    expect(await h.subscriptions.chatGptPlanAccessToken()).toBe("TOKEN-X");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("プロセスの環境の約束", () => {
  const NAME = "GRAPHIUM_HOST_ENV_TEST";
  afterEach(() => {
    delete process.env[NAME];
  });

  it("node: 呼ぶたびに process.env を読む。無ければ undefined、空文字は空文字のまま", () => {
    expect(nodeHost.env.get(NAME)).toBeUndefined();
    process.env[NAME] = "a";
    expect(nodeHost.env.get(NAME)).toBe("a");
    process.env[NAME] = "";
    expect(nodeHost.env.get(NAME)).toBe("");
  });

  it("node: delete は process.env から消す（あとで起こす子プロセスへ渡らない）", () => {
    process.env[NAME] = "secret";
    nodeHost.env.delete(NAME);
    expect(NAME in process.env).toBe(false);
    expect(nodeHost.env.get(NAME)).toBeUndefined();
  });

  it("node: processId はこのプロセスの番号", () => {
    expect(nodeHost.env.processId()).toBe(process.pid);
  });

  it("memory: 環境変数は無い。process.env は読まない。渡されたものだけを持ち、消せる", () => {
    process.env[NAME] = "from-process";
    const empty = createMemoryHost();
    expect(empty.env.get(NAME)).toBeUndefined();
    expect(empty.env.processId()).toBe(0);
    const given = createMemoryHost({ env: { [NAME]: "given" } });
    expect(given.env.get(NAME)).toBe("given");
    given.env.delete(NAME);
    expect(given.env.get(NAME)).toBeUndefined();
    expect(process.env[NAME]).toBe("from-process");
  });
});
