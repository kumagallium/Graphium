// 画面の中で動く中核の通し試験のページ。src-tauri/examples/core_host_probe が WebView で開く。
// 実際の入口（installApiAuthFetch → 置き場 → 中核 → 土台 → Rust）を通して、偽の AI サーバーとやり取りする。
import { Channel, invoke } from "@tauri-apps/api/core";
import { installApiAuthFetch } from "../../src/lib/api-auth-fetch";
import { setInProcessBackend } from "../../src/lib/in-process-backend";
import { createTauriFetch, flushStore, refreshCredentials } from "../../src/in-process/host-tauri";
import { startInProcessCore } from "../../src/in-process/start";

declare const __CORE_PROBE_LIVE__: boolean;
type Check = { name: string; ok: boolean; detail?: string };
const checks: Check[] = [];
const check = (name: string, ok: boolean, detail = "") => checks.push({ name, ok, detail: detail.slice(0, 400) });
const post = (path: string, body: unknown, signal?: AbortSignal) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
const refused = async (name: string, run: () => Promise<unknown>) => {
  try {
    const res = (await run()) as Response | null;
    check(name, false, `status ${res?.status ?? "ok"}`);
  } catch (e) {
    check(name, true, String(e));
  }
};

(async () => {
  try {
    installApiAuthFetch();
    const core = startInProcessCore();
    setInProcessBackend(async (r) => (await core).fetch(r));

    const health = await fetch("/api/health");
    check("health", health.status === 200, await health.text());

    // 起動のあとに札を作る（起動時の片付けは、どのモデルも指さない札を消す）
    const { ticket, base, secret } = await invoke<{ ticket: string; base: string; secret: string }>("probe_setup");
    await refreshCredentials();

    const avail = await post("/api/models/available", { provider: "openai-compatible", api_key: ticket, api_base: base });
    check("モデル一覧", avail.status === 200, await avail.text());

    const rawKey = await post("/api/models", { model_name: "raw", provider: "openai-compatible", model_id: "m", api_key: "sk-raw-key", api_base: base });
    check("本物の鍵らしい値は保存できない", rawKey.status >= 400, `${rawKey.status}`);

    const add = await post("/api/models", { model_name: "probe", provider: "openai-compatible", model_id: "probe-model", api_key: ticket, api_base: base });
    check("モデル登録", add.status === 201, await add.text());

    for (const stream of [false, true]) {
      const started = performance.now();
      const res = await post("/api/agent/run", { message: "こんにちは", ...(stream ? { client_tools: ["search_my_knowledge"] } : {}), options: { model: "probe" }, language: "ja", knowledge_schema: "probe", no_mcp: true });
      const text = await res.text();
      check(`チャット stream=${stream}`, res.status === 200 && text.includes("PROBE-REPLY") && (!stream || text.trim().split("\n").length > 1 || !/json$/.test(res.headers.get("content-type") ?? "")), `${res.status} ${Math.round(performance.now() - started)}ms ${text}`);
      check(`応答に鍵が出ない stream=${stream}`, !text.includes(secret));
    }

    const net = createTauriFetch(10_000);
    const auth = { authorization: `Bearer ${ticket}`, "content-type": "application/json" };
    const echo = await net(`${base}/chat/completions`, { method: "POST", headers: auth, body: JSON.stringify({ echo: true }) });
    const echoed = await echo.text();
    check("応答に混ざった鍵を消す", echoed.includes("[key]") && !echoed.includes(secret), echoed);
    const bad = await net(`${base}/chat/completions`, { method: "POST", headers: auth, body: JSON.stringify({ fail: true }) });
    const badText = await bad.text();
    check("誤りの本文を返さない", bad.status === 401 && !badText.includes("leak"), `${bad.status} ${badText}`);
    const ac = new AbortController();
    const slow = await net(`${base}/chat/completions`, { method: "POST", headers: auth, body: JSON.stringify({ slow: true }), signal: ac.signal });
    setTimeout(() => ac.abort(), 200);
    const t0 = performance.now();
    const cut = await slow.text().then(() => "read", (e) => (e as Error).name);
    check("途中で止められる", cut === "AbortError" && performance.now() - t0 < 2000, `${cut} ${Math.round(performance.now() - t0)}ms`);

    const origin = new URL(base).origin;
    await refused("別の口へ送れない", () => net(`${base}/files`, { method: "POST", headers: auth, body: "{}" }));
    await refused("別の宛先へ送れない", () => net("https://example.com/v1/chat/completions", { method: "POST", headers: auth, body: "{}" }));
    await refused("札のパスの外へ送れない", () => net(`${origin}/v1evil/chat/completions`, { method: "POST", headers: auth, body: "{}" }));
    await refused("別の置き場所では送れない", () => net(`${base}/chat/completions`, { method: "POST", headers: { "x-api-key": ticket }, body: "{}" }));
    await refused("鍵の無い要求は出ない", () => net(`${base}/models`));
    // ── 点検で見つかった道（2026-12-16） ──
    for (const name of ["credentials.json", "Credentials.json", "CREDENTIALS.JSON"]) {
      await refused(`札のファイルを書き換えられない ${name}`, () => invoke("core_store_write", { name, text: "[]" }));
    }
    const rawFetch = (id: string) =>
      invoke("net_fetch", {
        request: { id, method: "GET", url: `${base}/models`, headers: [["authorization", `Bearer ${ticket}`]], body: null, timeoutMs: 5000 },
        onEvent: new Channel(),
      });
    await invoke("net_fetch_cancel", { id: "early-1" });
    await refused("要求より先に届いた中断も効く", () => rawFetch("early-1"));
    // ── URL でつなぐ MCP ──
    const site = new URL(base).origin;
    const mcpSecret = "mcp-probe-fedcba9876543210";
    const ticketFor = (target: object) => invoke<string>("probe_mcp_ticket", { target: { kind: "mcp", ...target } });
    const http = { type: "remote", transport: "streamable-http" };
    const servers = [
      { label: "Bearer", s: { ...http, id: "b", name: "b", url: `${site}/mcp`, apiKey: await ticketFor({ base: `${site}/mcp` }) } },
      { label: "ヘッダー名を決めた鍵", s: { ...http, id: "h", name: "h", url: `${site}/keyed/mcp`, headers: { "X-API-Key": await ticketFor({ base: `${site}/keyed/mcp`, header: "X-API-Key" }) } } },
      { label: "鍵なし", s: { ...http, id: "o", name: "o", url: `${site}/open/mcp`, apiKey: await ticketFor({ base: `${site}/open/mcp`, keyless: true }) } },
      { label: "SSE", s: { type: "remote", transport: "sse", id: "s", name: "s", url: `${site}/sse`, apiKey: await ticketFor({ base: `${site}/sse`, sse: true }) } },
    ];
    for (const { label, s } of servers) {
      const started = performance.now();
      const text = await (await post("/api/mcp/test", { server: s })).text();
      check(`MCP 接続テスト ${label}`, text.includes("probe_add"), `${Math.round(performance.now() - started)}ms ${text}`);
      const run = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "content-type": "application/json", "X-MCP-Servers": JSON.stringify([s]) },
        body: JSON.stringify({ message: "足して", options: { model: "probe" }, language: "ja", knowledge_schema: "probe" }),
      });
      const reply = await run.text();
      check(`チャットが MCP の道具を使う ${label}`, reply.includes("TOOL-RESULT 41") && reply.includes("PROBE-REPLY") && (s.id === "o" || !reply.includes(mcpSecret)), reply); // 鍵なしの接続先には鍵を渡していないので、消す対象が無い
    }
    const sseTicket = `Bearer ${servers[3].s.apiKey}`;
    await refused("SSE の鍵を、知らされていない口へ送れない", () =>
      net(`${site}/admin`, { method: "POST", headers: { authorization: sseTicket }, body: "{}" }));
    const bare = await (await post("/api/mcp/test", { server: { ...http, id: "x", name: "x", url: `${site}/open/mcp` } })).text();
    check("登録していない MCP にはつながない", bare.includes("not registered"), bare);
    const moved = await (await post("/api/mcp/test", { server: { ...servers[0].s, url: `${site}/keyed/mcp` } })).text();
    check("URL を変えた MCP に鍵を送らない", moved.includes("cannot be sent"), moved);

    // ── 公開の Web を読む通り道（P2） ──
    for (const url of [`${site}/open/mcp`, "http://localhost:3001/api/health", "http://169.254.169.254/latest/meta-data", "http://[::ffff:127.0.0.1]/"]) {
      const res = await post("/api/url/reader", { url: url });
      check(`内向きの番地を読まない ${new URL(url).hostname}`, res.status === 403, `${res.status} ${await res.text()}`);
    }
    const rawPublic = (over: object) =>
      invoke("net_fetch", { request: { id: crypto.randomUUID(), method: "GET", url: "https://example.com/", headers: [], body: null, timeoutMs: 5000, public: true, ...over }, onEvent: new Channel() });
    await refused("公開の読み取りで送信はできない", () => rawPublic({ method: "POST", body: "eA==" }));
    await refused("公開の読み取りに引換券は付かない", () => rawPublic({ headers: [["authorization", `Bearer ${ticket}`]] }));
    await refused("公開の読み取りで内向きの番地へ行かない", () => rawPublic({ url: `${site}/open/mcp` }));
    const tr = await post("/api/translate", { text: "Hello", language: "ja", model: "probe" });
    const trText = await tr.text();
    check("翻訳の口が動く", tr.status === 200 && trText.includes("PROBE-REPLY"), `${tr.status} ${trText}`);

    // 本物の公開 MCP（鍵なし）。外へ出るので、CORE_PROBE_LIVE を付けて束ねたときだけ
    if (__CORE_PROBE_LIVE__) {
      for (const url of ["https://mcp.deepwiki.com/mcp", "https://learn.microsoft.com/api/mcp"]) {
        const s = { ...http, id: url, name: url, url, apiKey: await ticketFor({ base: url, keyless: true }) };
        const text = await (await post("/api/mcp/test", { server: s })).text();
        check(`本物の MCP ${url}`, text.includes('"ok":true'), text);
      }
      const read = await post("/api/url/reader", { url: "https://www.nist.gov/si-redefinition/kelvin-introduction" });
      const article = await read.text();
      check("公開ページを記事として読める", read.status === 200 && article.includes("kelvin"), `${read.status} ${article.length} 字 ${article}`);
      const { textContent } = JSON.parse(article) as { textContent?: string };
      check("記事の本文の文字が取れる", (textContent ?? "").length > 500, `${textContent?.length} 字`);
      const steps = await post("/api/prov/ingest-url", { url: "https://www.nist.gov/si-redefinition/kelvin-introduction", language: "ja", model: "probe" });
      const stepsText = await steps.text();
      check("手順の抽出が本文を読んで AI まで届く", steps.status === 502, `${steps.status} ${stepsText}`); // 偽の AI は手順の形で返さないので 502
      const pdfUrl = "https://arxiv.org/pdf/1706.03762";
      const pdfReader = await (await post("/api/url/reader", { url: pdfUrl })).text();
      const pdfSteps = await post("/api/prov/ingest-url", { url: pdfUrl, language: "ja", model: "probe" });
      check("PDF の URL の返り方（参考）", true, `${pdfReader} / ${pdfSteps.status} ${await pdfSteps.text()}`);
      const image = /\/api\/url\/image-proxy\?url=[^"\\]+/.exec(article)?.[0];
      const img = image ? await fetch(image) : null;
      check("記事の画像を取れる", (img?.headers.get("content-type") ?? "").startsWith("image/"), `${img?.status} ${image}`);
      const pdf = await fetch(`/api/url/pdf-proxy?url=${encodeURIComponent("http://arxiv.org/pdf/1706.03762")}`);
      const pdfBytes = pdf.ok ? (await pdf.arrayBuffer()).byteLength : 0;
      check("転送された先の PDF を取れる", pdfBytes > 100_000, `${pdf.status} ${pdfBytes} bytes`);
      const found = await (await fetch("/api/mcp/registry?q=github")).text();
      check("公式の一覧を検索できる", found.includes('"servers":[{'), found);
    }
    await flushStore();
    const stored = JSON.stringify(await invoke("core_store_load"));
    check("保存したファイルに鍵が無い", stored.includes("probe-model") && !stored.includes(secret), stored);
  } catch (e) {
    check("通し", false, e instanceof Error ? `${e.message}\n${e.stack}` : String(e));
  }
  await invoke("probe_done", { checks });
})();
