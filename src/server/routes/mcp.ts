// MCP サーバーの接続テスト API（と、公式レジストリの検索の中継）
//
// 設定画面で登録した MCP サーバーが「実際に使えるか」をユーザーが確かめるための口。
//
// 登録時に走る parseMcpServersJson は JSON の形しか見ないので、コマンドを打ち間違え
// ても登録は通ってしまう。従来はその失敗が AI チャットを使うまで分からず、しかも
// getMCPTools の graceful degradation で握りつぶされるため「ツールが出てこない」と
// しか見えなかった。ここを叩けば、繋がるか・何のツールが見えるかがその場で分かる。
//
// 検証範囲は MCP プロトコルの握手（initialize → tools/list）まで。プロトコルの規定
// なのでサーバーの中身に依存せず、stdio / SSE / streamable-http のどれでも、どんな
// MCP サーバーでも同じように効く。逆に「トークンのスコープが足りているか」「向き先の
// ワークスペースが正しいか」は繋がっても分からない — そこは実際にツールを呼ぶしかない。
//
// stdio の道具を動かす実行ファイル（npx / uvx）を探す口と uv の取得は、この端末のファイルと
// 子プロセスに触るので、routes/mcp-local-runtimes.ts に分けてある（同じ /api/mcp の下に付く）。

import { Hono } from "hono";
import { resolveTestTimeout, testMCPServer, type MCPServerInfo } from "../services/mcp.js";
import { host } from "../host/index.js";
import { toHeaderRecord } from "../services/env.js";
import { normalizeStdioCwd } from "../services/stdio-cwd-shape.js";
import { isValidPackageName, isValidPackageVersion, type PackageRegistry } from "../../lib/mcp-package-pin.js";

const app = new Hono();

/** リクエストボディを MCPServerInfo に正規化する。不正なら理由を返す */
function parseServer(raw: unknown): { server: MCPServerInfo } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "server object is required" };
  const s = raw as Record<string, unknown>;
  const name = typeof s.name === "string" && s.name.trim() ? s.name.trim() : "";
  if (!name) return { error: "name is required" };
  // id はプールを使わないテストでは使わないが、型を満たすために名前で代用する
  const id = typeof s.id === "string" && s.id ? s.id : name;

  if (s.type === "stdio") {
    const command = typeof s.command === "string" ? s.command.trim() : "";
    if (!command) return { error: "command is required for stdio servers" };
    const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
    const env =
      s.env && typeof s.env === "object" && !Array.isArray(s.env)
        ? Object.fromEntries(
            Object.entries(s.env as Record<string, unknown>)
              .filter(([, v]) => typeof v === "string")
              .map(([k, v]) => [k, v as string]),
          )
        : undefined;
    const cwd = normalizeStdioCwd(s.cwd);
    return { server: { id, type: "stdio", name, command, args, env, ...(cwd ? { cwd } : {}) } };
  }

  if (s.type === "remote") {
    const url = typeof s.url === "string" ? s.url.trim() : "";
    if (!url) return { error: "url is required for remote servers" };
    const transport = s.transport === "streamable-http" ? "streamable-http" : "sse";
    const apiKey = typeof s.apiKey === "string" && s.apiKey.trim() ? s.apiKey.trim() : undefined;
    return { server: { id, type: "remote", name, url, transport, apiKey, headers: toHeaderRecord(s.headers) } };
  }

  return { error: 'type must be "stdio" or "remote"' };
}

/**
 * POST /api/mcp/test — 1 サーバーに接続してツール一覧が取れるかを確かめる。
 *
 * 接続できなかったこと自体は「テストの失敗」であってサーバーエラーではないので、
 * HTTP は 200 のまま body の ok で伝える。400 になるのはリクエストが壊れている場合だけ。
 */
app.post("/test", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }

  const parsed = parseServer((body as Record<string, unknown>)?.server ?? body);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);

  // timeout_ms（任意）: 初回にパッケージを取ってくる npx / uvx のために待ちを延ばせる。上限 180 秒
  const timeoutMs = resolveTestTimeout((body as Record<string, unknown>)?.timeout_ms);
  const result = await testMCPServer(parsed.server, timeoutMs);
  return c.json(result);
});

/** 公式 MCP Registry。行き先はここだけに固定する（任意 URL を中継する口にしない） */
export const OFFICIAL_MCP_REGISTRY = "https://registry.modelcontextprotocol.io";
const REGISTRY_TIMEOUT_MS = 10_000;
/** 1 回の問い合わせで受け取る件数（レジストリの上限） */
const REGISTRY_PAGE_SIZE = 100;
/** レジストリが受け付ける語の長さの下限（短いと 422） */
const REGISTRY_MIN_SEARCH = 3;

/**
 * 1 つの語を、レジストリへの問い合わせに言い換える。
 *
 * レジストリの検索は「名前の部分一致・名前の順」だけなので、語をそのまま投げると
 * 「github」が io.github.* の全件に当たり、先頭の 100 件に本命が入らない。名前の形
 * （逆ドメイン/サーバー名）に合わせて、公開元がその語のもの（.github/）と、サーバー名が
 * その語で始まるもの（/github）も別に聞く。名前に空白は入らないので、空白は - に置き換える。
 */
export function registrySearchTerms(query: string): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "-");
  if (!q) return [];
  return [`.${q}/`, `/${q}`, q].filter((s) => s.length >= REGISTRY_MIN_SEARCH);
}

/** レジストリに 1 回聞く。続きのページがあるかも返す */
async function fetchRegistryPage(search: string): Promise<{ servers: unknown[]; more: boolean }> {
  const url = new URL("/v0/servers", OFFICIAL_MCP_REGISTRY);
  url.searchParams.set("search", search);
  url.searchParams.set("version", "latest");
  url.searchParams.set("limit", String(REGISTRY_PAGE_SIZE));
  const res = await (host.net.fetch ?? fetch)(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`registry returned ${res.status}`);
  const data = (await res.json()) as { servers?: unknown; metadata?: { nextCursor?: unknown } } | null;
  return { servers: Array.isArray(data?.servers) ? data.servers : [], more: Boolean(data?.metadata?.nextCursor) };
}

/**
 * GET /api/mcp/registry?q=<語> — 公式 MCP Registry をサーバーの名前で探す。
 *
 * レジストリは CORS を返さないので、ブラウザから直接は読めない。ここで代わりに
 * 取りに行き、各版の最新だけ（version=latest）を返す。言い換え（registrySearchTerms）の
 * 結果は絞った問い合わせのものから順につなぐ。重複の除去・並べ方・中身の解釈（リモートで
 * 繋がるか・どのキーが要るか）はアプリ側の mcp-connect/registry.ts が持つ。
 * more は、取り切れていないものがあるか（続きのページがある・一部の問い合わせが失敗した）。
 * exact=1 のときは語を言い換えず 1 回だけ聞く（用途の入口で選んだ候補を名前そのもので引く。
 * 言い換えると io.github.* の全件のような別物が混ざる）。
 */
app.get("/registry", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  const exact = c.req.query("exact") === "1";
  const terms = exact ? (q.length >= REGISTRY_MIN_SEARCH ? [q] : []) : registrySearchTerms(q);
  if (terms.length === 0) return c.json({ servers: [], more: false });
  const pages = await Promise.allSettled(terms.map(fetchRegistryPage));
  const ok = pages.flatMap((p) => (p.status === "fulfilled" ? [p.value] : []));
  const failed = pages.find((p) => p.status === "rejected");
  if (ok.length === 0) {
    const reason: unknown = failed?.reason;
    return c.json({ error: reason instanceof Error ? reason.message : String(reason) }, 502);
  }
  return c.json({ servers: ok.flatMap((p) => p.servers), more: failed !== undefined || ok.some((p) => p.more) });
});

/** 配布元の最新の版を聞く先。行き先はこの 2 つに固定する（任意 URL を中継する口にしない） */
const PACKAGE_INDEX = { pypi: "https://pypi.org", npm: "https://registry.npmjs.org" } as const;
const PACKAGE_INDEX_TIMEOUT_MS = 10_000;

/** 配布元に最新の版を聞く。読めない・版の形でないときは null */
async function fetchLatestPackageVersion(registry: PackageRegistry, name: string): Promise<string | null> {
  const url =
    registry === "pypi"
      ? new URL(`/pypi/${encodeURIComponent(name)}/json`, PACKAGE_INDEX.pypi)
      : // @scope/name の / は %2F にする（npm の取り決め）
        new URL(`/${name.startsWith("@") ? "@" + encodeURIComponent(name.slice(1)) : encodeURIComponent(name)}/latest`, PACKAGE_INDEX.npm);
  const res = await (host.net.fetch ?? fetch)(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(PACKAGE_INDEX_TIMEOUT_MS),
    redirect: "error",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`package index returned ${res.status}`);
  const data = (await res.json()) as { info?: { version?: unknown }; version?: unknown } | null;
  const version = registry === "pypi" ? data?.info?.version : data?.version;
  return typeof version === "string" && isValidPackageVersion(version) ? version : null;
}

/**
 * GET /api/mcp/package-latest?registry=pypi|npm&name=<パッケージ名> — 配布元（pypi.org / registry.npmjs.org）の
 * 最新の版を返す。版を固定して起動する MCP サーバーに「新しい版があります」と出すためだけに使う。
 * 名前は登録の入口と同じ文字の決まりで確かめ、返す版も版の文字だけに絞る。何も書き換えない
 * （更新は画面で利用者が押し、起動するコマンドを確かめてから設定に書く）。
 * { version: null } は、配布元に無い・版が読めないとき。
 */
app.get("/package-latest", async (c) => {
  const registry = c.req.query("registry");
  const name = (c.req.query("name") ?? "").trim();
  if ((registry !== "pypi" && registry !== "npm") || !isValidPackageName(registry, name)) {
    return c.json({ error: "registry and a valid package name are required" }, 400);
  }
  try {
    return c.json({ version: await fetchLatestPackageVersion(registry, name) });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

export default app;
