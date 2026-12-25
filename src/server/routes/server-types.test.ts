// サーバーの API の入口の型と、秘密を URL・エラー文に出さないことの試験。外へは要求を出さない（fetch は差し替える）

import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDataDir, setServerMode } from "../config/models.js";
import { setUsageDataDir, loadUsageLog, loadUsageSummary } from "../services/llm-usage.js";
import { fetchAvailableModels } from "../services/llm.js";
import { refuseDownload, runTextToolsLoop } from "../services/agent-loop-text-tools.js";
import { resolveModelConfig } from "../services/header-model.js";
import { changedTools } from "../services/tool-approval.js";
import { detectLocalIssues, type WikiSnapshot } from "../services/wiki-linter.js";
import { createApp } from "../app.js";

// LLM の呼び出しは土台の undici を通るので、差し替えた fetch に向ける
vi.mock("../services/llm-fetch.js", () => ({ llmFetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) }));

let dir: string;
let originalDataDir: string | undefined;
const sent: { url: string; headers: Headers }[] = [];
let respond: (url: string) => Response;

beforeEach(() => {
  originalDataDir = process.env.DATA_DIR;
  dir = mkdtempSync(join(tmpdir(), "graphium-server-types-"));
  process.env.DATA_DIR = dir;
  setDataDir(dir);
  setUsageDataDir(dir);
  setServerMode("node");
  sent.length = 0;
  respond = () => Response.json({ models: [], data: [] });
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    sent.push({ url, headers: new Headers(init?.headers) });
    return respond(url);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
  rmSync(dir, { recursive: true, force: true });
});

async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await createApp({ mode: "node" }).request(path, {
    method,
    headers: { "content-type": "application/json", host: "localhost", ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  return { status: res.status, text: await res.text() };
}

const MODEL = { model_name: "m", provider: "openai-compatible", model_id: "x", api_key: "sk-saved-secret", api_base: "http://127.0.0.1:9/v1" };
const create = async (over: Record<string, unknown> = {}) =>
  JSON.parse((await send("POST", "/api/models", { ...MODEL, ...over })).text).id as string;
const stored = () => readFileSync(join(dir, "models.json"), "utf-8");

describe("モデル一覧の取得", () => {
  it("Google のキーはヘッダーで送り、URL に載せない", async () => {
    await fetchAvailableModels("google", "AIzaSECRETSECRET");
    expect(sent[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100");
    expect(sent[0].headers.get("x-goog-api-key")).toBe("AIzaSECRETSECRET");
  });

  it("読めない Base URL は、URL を含まない文で断り、何も送らない", async () => {
    for (const provider of ["openai", "anthropic", "google"]) {
      await expect(fetchAvailableModels(provider, "k", "https://u:p@example.invalid")).rejects.toThrow(/^Invalid API Base URL$/);
    }
    expect(sent).toEqual([]);
  });

  it("ページ送りは 100 ページまで。終わりの印が型違いなら 1 ページで止める", async () => {
    let n = 0;
    respond = () => Response.json({ data: [{ id: `a${n++}` }, { id: 5 }], has_more: true, last_id: "z" });
    expect(await fetchAvailableModels("anthropic", "k")).toHaveLength(100);
    sent.length = 0;
    respond = () => Response.json({ data: [{ id: "a" }], has_more: "false", last_id: "z" });
    await fetchAvailableModels("anthropic", "k");
    respond = () => Response.json({ models: [], nextPageToken: { a: 1 } });
    await fetchAvailableModels("google", "k");
    expect(sent).toHaveLength(2);
  });

  it("id は 10,000 件まで", async () => {
    respond = () => Response.json({ data: Array.from({ length: 10_050 }, (_, i) => ({ id: `m${i}` })) });
    expect(await fetchAvailableModels("openai", "k")).toHaveLength(10_000);
  });

  it("応答のエラー文に保存済みのキーを出さない", async () => {
    const id = await create({ api_key: "sk-saved/secret+1" });
    respond = () => new Response("bad sk-saved/secret+1 sk-saved%2Fsecret%2B1", { status: 500 });
    const r = await send("POST", "/api/models/available", { source_model_id: id });
    expect(r.status).toBe(502);
    expect(r.text).not.toContain("secret");
    expect(r.text).toContain("***");
  });
});

describe("モデルの登録・更新の入力", () => {
  it("型の違う値は 400 で、保存しない", async () => {
    const id = await create();
    const before = stored();
    for (const bad of [{ model_id: { a: 1 } }, { model_name: ["z"] }, { provider: ["openai"] }, { api_key: 1 }, { api_base: [] },
      { rate: { input: 1, output: 1, cache_read: {} } }, { rate: { input: "1", output: 1 } }, { vision: "true" }]) {
      expect((await send("PUT", `/api/models/${id}`, bad)).status, JSON.stringify(bad)).toBe(400);
      // POST は単価を受け取らない（保存もしない）
      if ("rate" in bad) continue;
      expect((await send("POST", "/api/models", { ...MODEL, model_name: "n", ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    for (const body of ["[]", "null", "{"]) {
      expect((await send("POST", "/api/models", body)).status).toBe(400);
      expect((await send("POST", "/api/models/available", body)).status).toBe(400);
    }
    expect(stored()).toBe(before);
  });

  it("空白・制御文字のあるキーは断り、前後の空白は落として保存する", async () => {
    for (const api_key of ["a b", "a\nb", "a\u0000"]) {
      expect((await send("POST", "/api/models", { ...MODEL, api_key })).status).toBe(400);
    }
    await create({ api_key: "  sk-padded-key\n" });
    expect(JSON.parse(stored())[0].apiKey).toBe("sk-padded-key");
  });

  it("読めない api_base は 400。前後の空白は落として保存する", async () => {
    for (const api_base of ["ftp://x", "http://u:p@h/v1", "localhost:1234/v1", "http://h/a b"]) {
      const r = await send("POST", "/api/models", { ...MODEL, api_base });
      expect(r.status, api_base).toBe(400);
      expect(r.text).toContain("Invalid API Base URL");
    }
    await create({ api_base: " http://127.0.0.1:9/v1/ " });
    expect(JSON.parse(stored())[0].apiBase).toBe("http://127.0.0.1:9/v1/");
  });

  it("保存済みの読めない api_base は、送らない更新でも、そのまま送り直す更新でも通る", async () => {
    const id = await create();
    const models = JSON.parse(stored());
    models[0].apiBase = "localhost:1234/v1";
    writeFileSync(join(dir, "models.json"), JSON.stringify(models));
    expect((await send("PUT", `/api/models/${id}`, { model_name: "a" })).status).toBe(200);
    expect((await send("PUT", `/api/models/${id}`, { model_name: "b", api_base: "localhost:1234/v1" })).status).toBe(200);
  });
});

describe("X-LLM-API-Key の型", () => {
  const read = (over: Record<string, unknown>) => {
    const header = JSON.stringify({ provider: "openai", modelId: "m", apiKey: "k", ...over });
    return resolveModelConfig({ req: { header: () => header } } as never);
  };

  it("型の違う値は設定なしにする", () => {
    for (const bad of [{ provider: "" }, { provider: ["openai"] }, { modelId: { a: 1 } }, { name: 1 }, { apiBase: [] },
      { apiKey: "a\nb" }, { rate: { input: 1, output: 1, cacheRead: "1" } }]) {
      expect(read(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it("画面が送る形は通る", () => {
    expect(read({ apiKey: " k ", apiBase: null, name: "n", rate: { input: 1, output: 2, currency: "jpy" } })?.apiKey).toBe("k");
  });

  it("残った型の違う記録は unknown にして返し、ファイルは書き換えない", () => {
    const log = JSON.stringify([{ ts: "2026-12-01T00:00:00Z", feature: 1, provider: ["a"], modelId: { boom: 1 }, totalTokens: 3 }]);
    writeFileSync(join(dir, "ai-usage-log.json"), log);
    writeFileSync(join(dir, "ai-usage-summary.json"), JSON.stringify([{ month: "2026-01", modelId: {}, costByCurrency: {} }]));
    setUsageDataDir(dir);
    expect(loadUsageLog()[0]).toMatchObject({ feature: "unknown", provider: "unknown", modelId: "unknown", totalTokens: 3 });
    expect(loadUsageSummary()[0].modelId).toBe("unknown");
    expect(readFileSync(join(dir, "ai-usage-log.json"), "utf-8")).toBe(log);
  });
});

describe("チャットの入力と URL の取得", () => {
  const header = { "X-LLM-API-Key": JSON.stringify({ provider: "openai-compatible", modelId: "m", apiKey: "k", apiBase: "http://127.0.0.1:9/v1" }) };

  it("型の違う値は 400 で、何も送らない", async () => {
    const part = [{ type: "image", image: "https://outside.example/a.png" }];
    for (const bad of [{ message: part }, { messages: "x", message: "x" }, { messages: [null] }, { message: "x", disabled_tools: "a" },
      { message: "x", custom_instructions: {} }, { message: "x", options: { model: ["a"] } }]) {
      const r = await send("POST", "/api/agent/run", { knowledge_schema: "s", ...bad }, header);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await send("POST", "/api/agent/sessions/title", { first_message: part }, header)).status).toBe(400);
    expect((await send("POST", "/api/agent/notes/title", { text: ["a"] }, header)).status).toBe(400);
    expect(sent).toEqual([]);
  });

  it("モデルが無いときの題は質問の先頭 25 字。絵文字の途中では切らない", async () => {
    const title = async (first_message: string) =>
      JSON.parse((await send("POST", "/api/agent/sessions/title", { first_message })).text).title;
    expect(await title("パンの焼き色")).toBe("パンの焼き色");
    expect(await title(`${"あ".repeat(24)}🍞の焼き色`)).toBe(`${"あ".repeat(24)}…`);
    expect(sent).toEqual([]);
  });

  it("URL の画像は取りに行かない", async () => {
    await expect(refuseDownload([{ url: new URL("https://outside.example/a.png") }])).rejects.toThrow();
    await expect(refuseDownload([])).resolves.toEqual([]);
    const model = { specificationVersion: "v3", provider: "t", modelId: "m", supportedUrls: {}, doGenerate: vi.fn() };
    await expect(
      runTextToolsLoop({
        model: model as never,
        modelId: "m",
        systemPrompt: "s",
        messages: [{ role: "user", content: [{ type: "image", image: new URL("https://outside.example/a.png") }] }],
      } as never),
    ).rejects.toThrow(/not allowed/);
    expect(model.doGenerate).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
});

describe("点検（localOnly）", () => {
  const wiki = (id: string, over: Record<string, unknown> = {}) =>
    ({ id, title: id, kind: "claim", derivedFromNotes: [], relatedClaims: [], bodyPreview: "", modifiedAt: "2026-01-01", ...over }) as WikiSnapshot;

  it("題で引く結果は変わらない（同じ題は先の 1 件）", () => {
    const issues = detectLocalIssues([
      wiki("a", { title: "T" }),
      wiki("b", { title: "T" }),
      wiki("c", { relatedClaims: ["T", "無い題"] }),
    ]);
    expect(issues.map((i) => i.affectedWikiIds[0])).toEqual(["b"]);
  });

  it("配列でない欄は空、文字列でない要素は見ない", () => {
    const issues = detectLocalIssues([
      wiki("a", { relatedClaims: "qqqq", derivedFromNotes: { length: 3 } }),
      wiki("b", { kind: "atom", conflictsWith: 5 }),
      wiki("c", { kind: "topic", derivedFromClaims: "x", derivedFromNotes: [1] }),
    ]);
    expect(issues.map((i) => i.affectedWikiIds[0])).toEqual(["a", "c"]);
  });
});

describe("素材の API", () => {
  const up = (id: string, name: string, body: string) =>
    createApp({ mode: "node" }).request(`/api/storage/media?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": "image/png", host: "localhost" },
      body,
    });
  const media = () => join(dir, "media");

  it("点を含む id は受けない。UUID は通る", async () => {
    for (const id of ["victim.meta", "a/b", "x".repeat(129)]) expect((await up(id, "z.json", "1")).status).toBe(400);
    expect((await up(crypto.randomUUID(), "a.png", "1")).status).toBe(200);
  });

  it("拡張子は英数字だけ。.tmp は読める拡張子にする", async () => {
    await up("a", "data.tmp", "BODY");
    await up("b", "x.\u0000", "NEW");
    expect(readdirSync(media()).filter((n) => !n.endsWith(".meta.json")).sort()).toEqual(["a.bin", "b"]);
    expect((await send("GET", "/api/storage/media/a")).text).toBe("BODY");
  });

  it("上げ直しで拡張子が変わっても本体は 1 つ。書けなければ古い本体が残る", async () => {
    await up("k", "a.PNG", "OLD");
    await up("k", "a.png", "NEW");
    expect((await send("GET", "/api/storage/media/k")).text).toBe("NEW");
    // フォルダを書き込み不可にして、新しい本体を書けなくする
    chmodSync(media(), 0o500);
    try {
      expect((await up("k", "a.jpg", "LOST")).status).toBe(400);
    } finally {
      chmodSync(media(), 0o700);
    }
    expect((await send("GET", "/api/storage/media/k")).text).toBe("NEW");
  });

  it("名前の前が同じだけのファイルは本体にしない", async () => {
    await up("v", "a.png", "ORIGINAL");
    writeFileSync(join(media(), "v.other.jpg"), "OTHER");
    await send("DELETE", "/api/storage/media/v");
    expect(existsSync(join(media(), "v.other.jpg"))).toBe(true);
    expect((await send("GET", "/api/storage/media/v")).status).toBe(404);
  });

  it("壊れたメタデータが 1 件あっても一覧と取得ができる", async () => {
    await up("ok", "a.png", "1");
    await up("bad", "memo.txt", "hello");
    const broken = '{"name":{"x":1},"mimeType":5,"createdTime":0}';
    writeFileSync(join(media(), "bad.meta.json"), broken);
    const list = await send("GET", "/api/storage/media");
    expect(list.status).toBe(200);
    expect(JSON.parse(list.text).find((m: { id: string }) => m.id === "bad")).toMatchObject({ name: "bad.txt", mimeType: "application/octet-stream" });
    expect((await send("GET", "/api/storage/media/bad")).text).toBe("hello");
    expect(readFileSync(join(media(), "bad.meta.json"), "utf-8")).toBe(broken);
  });
});

describe("道具の定義の変化", () => {
  it("201 字の名前のサーバーの道具は毎回「変わった」", () => {
    const long = "s".repeat(201);
    const info = { t: { server: long, fingerprint: "f" }, u: { server: "s".repeat(200), fingerprint: "f" } } as never;
    expect([...changedTools(info, {})]).toEqual(["t"]);
    expect([...changedTools(info, { [long]: { t: "f" }, ["s".repeat(200)]: { u: "f" } })]).toEqual(["t"]);
  });
});

describe("保存済みキーを返さない", () => {
  const KEY = `sk-${"k".repeat(160)}`;
  const KNOWLEDGE = { knowledge_schema: "s" };

  it("接続先の本文を 200 字で切っても、キーの一部が残らない", async () => {
    const id = await create({ api_key: KEY });
    for (const pad of [0, 60, 180]) {
      respond = () => new Response(`${"x".repeat(pad)}${KEY} rejected`, { status: 400 });
      const res = await send("POST", "/api/models/available", { source_model_id: id });
      expect(res.status).toBe(502);
      expect(res.text).not.toContain("sk-k");
    }
  });

  it("AI の呼び出しの失敗は、応答にもログにもキーを出さない", async () => {
    await create({ api_key: KEY });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    respond = () => Response.json({ error: { message: `bad key ${KEY}` } }, { status: 400 });
    for (const [path, body] of [
      ["/api/agent/run", { message: "hi", ...KNOWLEDGE }],
      ["/api/agent/notes/title", { text: "hi" }],
      ["/api/embeddings/test", {}],
    ] as const) {
      const res = await send("POST", path, body);
      expect(res.text).toContain("***");
      expect(res.text).not.toContain(KEY);
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    vi.restoreAllMocks();
  });

  it("モデル一覧は、別のオリジンへの転送を辿らない", async () => {
    respond = (url) =>
      url.includes("/moved")
        ? Response.json({ data: [{ id: "a" }] })
        : new Response(null, { status: 302, headers: { location: "http://other.invalid/moved" } });
    await expect(fetchAvailableModels("anthropic", "k", "http://127.0.0.1:9")).rejects.toThrow("302");
    expect(sent).toHaveLength(1);
    respond = (url) =>
      url.includes("/moved")
        ? Response.json({ data: [{ id: "a" }] })
        : new Response(null, { status: 307, headers: { location: "/moved" } });
    expect(await fetchAvailableModels("openai", "k", "http://127.0.0.1:9/v1")).toEqual(["a"]);
  });
});

describe("型の違う値", () => {
  it("保存済みの api_base が文字列でなくても、直せる", async () => {
    const id = await create();
    const data = JSON.parse(stored());
    (Array.isArray(data) ? data : data.models)[0].apiBase = ["x"];
    writeFileSync(join(dir, "models.json"), JSON.stringify(data));
    const res = await send("PUT", `/api/models/${id}`, { api_base: "http://127.0.0.1:9/v1", api_key: "sk-new-key-123" });
    expect(res.status).toBe(200);
  });

  it("Object の持ち物と同じ名前の provider でも、一覧は配列", async () => {
    respond = () => Response.json({ data: [{ id: "a" }] });
    for (const provider of ["constructor", "toString", "__proto__"]) {
      expect(await fetchAvailableModels(provider, "k", "http://127.0.0.1:9/v1")).toEqual(["a"]);
      await expect(fetchAvailableModels(provider, "k")).rejects.toThrow("requires an API Base URL");
    }
  });

  it("会話と点検の型違いは 500 にしない", async () => {
    await create();
    for (const body of [
      { message: "hi", messages: [] },
      { messages: [{ role: "constructor", content: "a" }] },
      { messages: [{ role: "user", content: [{ type: "text", text: { toString: 1 } }] }] },
    ]) {
      expect((await send("POST", "/api/agent/run", { ...body, knowledge_schema: "s" })).status).toBe(400);
    }
    for (const kind of ["topic", "claim"]) {
      const res = await send("POST", "/api/wiki/lint", {
        localOnly: true,
        wikis: [{ id: "a", kind, title: { toString: 1 }, derivedFromNotes: [], modifiedAt: "" }],
      });
      expect(res.status).toBe(200);
    }
    expect(sent).toEqual([]);
  });

  it("拡張子なしの点入り id は読める。大文字小文字だけ違う id は受けない", async () => {
    const media = join(dir, "media");
    await send("POST", "/api/storage/media?id=abc&name=a.txt", "one", { "content-type": "text/plain" });
    expect((await send("POST", "/api/storage/media?id=ABC&name=a.txt", "two", { "content-type": "text/plain" })).status).toBe(400);
    expect(readFileSync(join(media, "abc.txt"), "utf-8")).toBe("one");
    writeFileSync(join(media, "scan.v2"), "body");
    writeFileSync(join(media, "scan.v2.meta.json"), JSON.stringify({ name: "scan", mimeType: "text/plain", createdTime: "" }));
    expect((await send("GET", "/api/storage/media/scan.v2")).text).toBe("body");
  });

  it("点検は、更新日時が型違いでも本文が読めなくても 500 にしない", async () => {
    const topic = (id: string, modifiedAt: unknown) => ({ id, kind: "topic", title: "同じ題", derivedFromNotes: [], modifiedAt });
    const res = await send("POST", "/api/wiki/lint", { localOnly: true, wikis: [topic("a", { toString: 1 }), topic("b", "2026-01-01")] });
    expect(res.status).toBe(200);
    for (const body of ["null", "{broken"]) expect((await send("POST", "/api/wiki/lint", body)).status).toBe(400);
  });

  it("大文字小文字だけ違う id の DELETE・PATCH は、別の素材に触れない", async () => {
    const meta = join(dir, "media", "abc.meta.json");
    await send("POST", "/api/storage/media?id=abc&name=a.png", "one", { "content-type": "image/png" });
    const before = readFileSync(meta, "utf-8");
    expect((await send("PATCH", "/api/storage/media/ABC", { name: "other" })).status).toBe(404);
    expect((await send("DELETE", "/api/storage/media/ABC")).status).toBe(200);
    expect(readFileSync(meta, "utf-8")).toBe(before);
    expect((await send("DELETE", "/api/storage/media/abc")).status).toBe(200);
    expect(existsSync(meta)).toBe(false);
  });

  it("名前の変更は、メタデータのほかの欄を残す", async () => {
    const media = join(dir, "media");
    await send("POST", "/api/storage/media?id=rec&name=a.wav", "one", { "content-type": "audio/wav" });
    // デスクトップ版や MCP が書く欄（録音のトラック・無音の区間など）
    const extra = { id: "rec", channels: 2, startOffsetMs: 12, tracks: ["system", "mic"], silentRangesMs: [[0, 5]] };
    const before = JSON.parse(readFileSync(join(media, "rec.meta.json"), "utf-8"));
    writeFileSync(join(media, "rec.meta.json"), JSON.stringify({ ...before, ...extra }));
    expect((await send("PATCH", "/api/storage/media/rec", { name: " b.wav " })).status).toBe(200);
    expect(JSON.parse(readFileSync(join(media, "rec.meta.json"), "utf-8"))).toEqual({ ...before, ...extra, name: "b.wav" });
    // 壊れたメタデータ（オブジェクトでない）は、読めた形で書き直す
    writeFileSync(join(media, "rec.meta.json"), "[1]");
    expect((await send("PATCH", "/api/storage/media/rec", { name: "c.wav" })).status).toBe(200);
    expect(JSON.parse(readFileSync(join(media, "rec.meta.json"), "utf-8")).name).toBe("c.wav");
    expect((await send("PATCH", "/api/storage/media/rec", "null")).status).toBe(200);
  });

  it("別の素材の本体のファイル名を id として渡しても、その本体は消えない・読めない", async () => {
    const media = join(dir, "media");
    await send("POST", "/api/storage/media?id=victim&name=a.png", "one", { "content-type": "image/png" });
    expect((await send("DELETE", "/api/storage/media/victim.png")).status).toBe(200);
    expect(readFileSync(join(media, "victim.png"), "utf-8")).toBe("one");
    expect(existsSync(join(media, "victim.meta.json"))).toBe(true);
    expect((await send("GET", "/api/storage/media/victim.png")).status).toBe(404);
    expect((await send("GET", "/api/storage/media/victim")).text).toBe("one");
  });

  it("点検は id が型違いでも 500 にしない。tool の発言は配列の content だけ受ける", async () => {
    const claim = { id: { toString: 1 }, kind: "atom", title: "a", derivedFromNotes: [], conflictsWith: ["x"], modifiedAt: "" };
    expect((await send("POST", "/api/wiki/lint", { localOnly: true, wikis: [claim, { ...claim, id: "x" }] })).status).toBe(200);
    expect((await send("POST", "/api/agent/run", { messages: [{ role: "tool", content: "x" }] })).status).toBe(400);
    expect(sent).toEqual([]);
  });
});

describe("モデル一覧の転送", () => {
  it("同じホストの https への引き上げは辿り、ほかのホストへは辿らない", async () => {
    const to = (location: string) => (url: string) =>
      url.startsWith("http:") ? new Response(null, { status: 301, headers: { location } }) : Response.json({ data: [{ id: "a" }] });
    respond = to("https://models.invalid/v1/models");
    expect(await fetchAvailableModels("openai", "k", "http://models.invalid/v1")).toEqual(["a"]);
    respond = to("https://other.invalid/v1/models");
    await expect(fetchAvailableModels("openai", "k", "http://models.invalid/v1")).rejects.toThrow("301");
    respond = to("https://models.invalid/v1/models");
    await expect(fetchAvailableModels("openai", "k", "http://models.invalid:8080/v1")).rejects.toThrow("301");
  });
});
