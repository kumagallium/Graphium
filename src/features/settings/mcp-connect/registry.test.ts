// 公式 MCP Registry の 1 件を「キーを入れれば繋がる形」に読み替えるところのテスト。
// 例の形は 2026-11-04 に registry.modelcontextprotocol.io/v0/servers が返したものに合わせている。

import { describe, expect, it, vi } from "vitest";
import {
  buildLocalEntry,
  buildRemoteEntry,
  hasRequiredLocalValues,
  hasRequiredValues,
  isDescriptiveQuery,
  mergeTermResults,
  publisherKind,
  publisherOf,
  registryResultId,
  toRegistryResult,
  toRegistryResults,
  toServerName,
  type ConnectOption,
} from "./registry";
import { CURATED_SERVERS, checkCuratedKey, curatedToOption } from "./catalog";

const exa = {
  server: {
    name: "ai.exa/exa",
    title: "Exa",
    description: "Web search",
    remotes: [{ type: "streamable-http", url: "https://mcp.exa.ai/mcp" }],
  },
  _meta: {},
};

const withBearer = {
  server: {
    name: "ae.waggle/vera",
    remotes: [
      {
        type: "streamable-http",
        url: "https://vera.waggle.ae/v1/mcp",
        headers: [{ name: "Authorization", description: "Bearer token", isRequired: true, isSecret: true, placeholder: "Bearer vera_live_..." }],
      },
    ],
  },
};

const withXApiKey = {
  server: {
    name: "agency.thirdhemisphere/ai-authority-index",
    remotes: [
      {
        type: "streamable-http",
        url: "https://thirdhemisphere.agency/mcp",
        headers: [{ name: "x-api-key", description: "Optional free API key", isSecret: true }],
      },
    ],
  },
};

const npmOnly = {
  server: {
    name: "io.github.tavily-ai/tavily-mcp",
    packages: [{ registryType: "npm", identifier: "tavily-mcp", transport: { type: "stdio" } }],
  },
};

const urlVariables = {
  server: {
    name: "com.example/tenant",
    remotes: [{ type: "streamable-http", url: "https://{tenant}.example.com/mcp" }],
  },
};

describe("publisherOf", () => {
  it("GitHub で確かめた名前は github.com/持ち主 にする", () => {
    expect(publisherOf("io.github.tavily-ai/tavily-mcp")).toBe("github.com/tavily-ai");
  });
  it("ドメインの名前は逆ドメインを戻す", () => {
    expect(publisherOf("ai.exa/exa")).toBe("exa.ai");
    expect(publisherOf("ai.smithery/exa-labs-exa-code-mcp")).toBe("smithery.ai");
  });
});

describe("toServerName", () => {
  it("/ の後ろを英数字と - だけにする", () => {
    expect(toServerName("ai.exa/exa")).toBe("exa");
    expect(toServerName("com.example/My Server!")).toBe("my-server");
  });
});

describe("toRegistryResult", () => {
  it("キーの要らないリモートは欄なしで繋げる", () => {
    const r = toRegistryResult(exa);
    expect(r?.kind).toBe("remote");
    if (r?.kind !== "remote") return;
    expect(r.option).toMatchObject({ url: "https://mcp.exa.ai/mcp", transport: "streamable-http", fields: [], publisher: "exa.ai" });
  });

  it("headers から欄を作る（Authorization は Bearer 扱い）", () => {
    const r = toRegistryResult(withBearer);
    if (r?.kind !== "remote") throw new Error("remote のはず");
    expect(r.option.fields).toEqual([
      expect.objectContaining({ header: "Authorization", required: true, secret: true, bearer: true }),
    ]);
  });

  it("版の無いパッケージは固定できないので詳しい設定へ", () => {
    expect(toRegistryResult(npmOnly)?.kind).toBe("needs-local");
  });

  it("URL に変数を含むものはまだ扱わない", () => {
    expect(toRegistryResult(urlVariables)?.kind).toBe("unsupported");
  });

  it("SSE と Streamable HTTP があれば Streamable HTTP を選ぶ", () => {
    const r = toRegistryResult({
      server: {
        name: "com.example/both",
        remotes: [
          { type: "sse", url: "https://example.com/sse" },
          { type: "streamable-http", url: "https://example.com/mcp" },
        ],
      },
    });
    if (r?.kind !== "remote") throw new Error("remote のはず");
    expect(r.option.url).toBe("https://example.com/mcp");
  });

  it("名前の無いものは捨てる", () => {
    expect(toRegistryResult({ server: { title: "x" } })).toBeNull();
    expect(toRegistryResult(null)).toBeNull();
  });
  it("最新版の公開日を YYYY-MM-DD で読む。日付でない値は無視する", () => {
    const server = { name: "com.example/x", remotes: [{ type: "streamable-http", url: "https://example.com/mcp" }] };
    const meta = (publishedAt: unknown) => ({ "io.modelcontextprotocol.registry/official": { status: "active", publishedAt } });
    expect(toRegistryResult({ server, _meta: meta("2026-12-13T05:34:20.064657Z") })?.releasedOn).toBe("2026-12-13");
    expect(toRegistryResult({ server, _meta: meta("<img src=x>") })?.releasedOn).toBeUndefined();
    expect(toRegistryResult({ server, _meta: meta(123) })?.releasedOn).toBeUndefined();
    expect(toRegistryResult({ server })?.releasedOn).toBeUndefined();
  });
});

describe("publisherKind", () => {
  it("io.github. で始まる名前は GitHub、それ以外はドメインで確かめた公開元", () => {
    expect(publisherKind("io.github.antvis/mcp-server-chart")).toBe("github");
    expect(publisherKind("com.notion/mcp")).toBe("domain");
    expect(publisherKind("ai.exa/exa")).toBe("domain");
  });
});

describe("toRegistryResults", () => {
  it("繋げるものを先に並べ、同じ名前は 1 件にする", () => {
    const rs = toRegistryResults([npmOnly, exa, urlVariables, withBearer, exa]);
    expect(rs.map((r) => r.kind)).toEqual(["remote", "remote", "needs-local", "unsupported"]);
  });

  it("語に名前が合うものを先にする（部分一致で混ざったものは後ろ）", () => {
    const apex = { server: { name: "academy.apexai/apex-ai-academy", title: "Apex AI Academy", remotes: [{ type: "streamable-http", url: "https://apexai.academy/mcp" }] } };
    const rs = toRegistryResults([apex, exa], "exa");
    expect(rs.map((r) => ("option" in r ? r.option.id : r.id))).toEqual(["ai.exa/exa", "academy.apexai/apex-ai-academy"]);
  });

  const ids = (rs: ReturnType<typeof toRegistryResults>) => rs.map((r) => ("option" in r ? r.option.id : r.id));
  const remote = (name: string, over: Record<string, unknown> = {}, status = "active") => ({
    server: { name, remotes: [{ type: "streamable-http", url: "https://example.com/mcp" }], ...over },
    _meta: { "io.modelcontextprotocol.registry/official": { status } },
  });

  it("公開元が語そのもののものを先頭にする（似た名前の公開元は持ち上げない）", () => {
    const rs = toRegistryResults(
      [remote("com.example/github"), remote("io.github.github-official/github"), remote("io.github.github/github-mcp-server")],
      "GitHub",
    );
    expect(ids(rs)[0]).toBe("io.github.github/github-mcp-server");
    expect(ids(rs)).toHaveLength(3);
  });

  it("誰でも取れるドメイン（ほかの末尾・サブドメイン）は公開元の一致とみなさない", () => {
    const rs = toRegistryResults(
      [remote("app.notion/x"), remote("com.evil.notion/x"), remote("xyz.notion/notion"), remote("com.notion/mcp")],
      "notion",
    );
    expect(ids(rs)[0]).toBe("com.notion/mcp");
  });

  it("io.github. の前置きにしか当たっていないものは外し、説明や名前に語があれば残す", () => {
    const rs = toRegistryResults(
      [remote("io.github.someone/weather"), remote("io.github.someone/repos", { description: "Search GitHub repositories" })],
      "github",
    );
    expect(ids(rs)).toEqual(["io.github.someone/repos"]);
    expect(ids(toRegistryResults([remote("io.github.someone/weather")], "weather"))).toEqual(["io.github.someone/weather"]);
  });

  it("空白のある語でも、- でつないだ名前に合わせる", () => {
    const rs = toRegistryResults([remote("com.example/my-google-drive"), remote("com.example/google-drive")], "Google Drive");
    expect(ids(rs)).toEqual(["com.example/google-drive", "com.example/my-google-drive"]);
  });

  it("廃止としたものは印を付けて最後に、消されたものは出さない", () => {
    const rs = toRegistryResults(
      [remote("com.exa/exa", {}, "deprecated"), remote("com.example/exa-a", {}, "deleted"), remote("com.example/exa-b")],
      "exa",
    );
    expect(ids(rs)).toEqual(["com.example/exa-b", "com.exa/exa"]);
    expect(rs.map((r) => r.deprecated === true)).toEqual([false, true]);
  });

  it("終わった中継（Smithery）でしか繋がらないものは出さない", () => {
    const relay = { remotes: [{ type: "streamable-http", url: "https://server.smithery.ai/@a/b/mcp" }] };
    const both = { remotes: [...relay.remotes, { type: "streamable-http", url: "https://example.com/mcp" }] };
    const withPackage = { ...relay, packages: [{ registryType: "npm", identifier: "b", version: "1.0.0", transport: { type: "stdio" } }] };
    const runTools = { remotes: [{ type: "streamable-http", url: "https://linear.run.tools" }] };
    const rs = toRegistryResults([remote("ai.smithery/b", relay), remote("ai.smithery/c", runTools), remote("com.example/both", both), remote("com.example/pkg", withPackage)]);
    expect(ids(rs)).toEqual(["com.example/both", "com.example/pkg"]);
    expect(rs.map((r) => r.kind)).toEqual(["remote", "local"]);
  });
});

describe("buildRemoteEntry", () => {
  const option = (toRegistryResult(withBearer) as { option: ConnectOption }).option;

  it("Authorization の値は apiKey にし、貼られた Bearer は外す", () => {
    const e = buildRemoteEntry(option, { Authorization: "Bearer vera_live_abc " }, "id1");
    expect(e).toMatchObject({ type: "remote", id: "id1", name: "vera", apiKey: "vera_live_abc" });
    expect(e.headers).toBeUndefined();
  });

  it("Bearer 以外の方式ならそのまま Authorization に入れる", () => {
    const e = buildRemoteEntry(option, { Authorization: "Basic dXNlcjpwYXNz" }, "id1");
    expect(e.apiKey).toBeUndefined();
    expect(e.headers).toEqual({ Authorization: "Basic dXNlcjpwYXNz" });
  });

  it("ほかの名前のヘッダーは headers に入れ、空の欄は送らない", () => {
    const opt = (toRegistryResult(withXApiKey) as { option: ConnectOption }).option;
    expect(buildRemoteEntry(opt, { "x-api-key": "k1" }, "id").headers).toEqual({ "x-api-key": "k1" });
    expect(buildRemoteEntry(opt, {}, "id").headers).toBeUndefined();
  });

  it("登録名を差し替えられる", () => {
    expect(buildRemoteEntry(option, {}, "id", "vera-2").name).toBe("vera-2");
  });
});

describe("hasRequiredValues", () => {
  const option = (toRegistryResult(withBearer) as { option: ConnectOption }).option;
  it("必須の欄が空なら false", () => {
    expect(hasRequiredValues(option, {})).toBe(false);
    expect(hasRequiredValues(option, { Authorization: "  " })).toBe(false);
    expect(hasRequiredValues(option, { Authorization: "k" })).toBe(true);
  });
});

describe("厳選の接続先（catalog.json）", () => {
  it("どれも https のリモートで、キーの欄が 1 つある", () => {
    expect(CURATED_SERVERS.length).toBeGreaterThan(0);
    for (const s of CURATED_SERVERS) {
      expect(s.url.startsWith("https://")).toBe(true);
      expect(/^\d{4}-\d{2}-\d{2}$/.test(s.checkedAt)).toBe(true);
      if (s.keyCheckUrl) expect(s.keyCheckUrl.startsWith("https://")).toBe(true);
      expect(s.text.ja.what && s.text.en.what).toBeTruthy();
      const opt = curatedToOption(s, "ja");
      expect(opt.fields).toHaveLength(1);
      expect(opt.fields[0].required).toBe(true);
    }
  });

  it("Tavily はキーを Bearer で送る", () => {
    const tavily = CURATED_SERVERS.find((s) => s.id === "tavily")!;
    const e = buildRemoteEntry(curatedToOption(tavily, "en"), { Authorization: "tvly-abc" }, "id");
    expect(e).toMatchObject({ url: "https://mcp.tavily.com/mcp/", transport: "streamable-http", apiKey: "tvly-abc", name: "tavily" });
    // 確認なしにするのは検索の道具だけ（サーバー丸ごとの skipApproval にはしない）
    expect(e.skipApproval).toBeUndefined();
    expect(e.approvalFreeTools).toEqual(["tavily-search", "tavily_search"]);
    expect(e.approvalFreeTools).not.toContain("tavily-extract");
  });
});

describe("checkCuratedKey", () => {
  const url = "https://api.tavily.com/usage";
  it("401 ならキーが違う", async () => {
    expect(await checkCuratedKey(url, "bad", vi.fn(async () => new Response("", { status: 401 })))).toBe("invalid");
  });
  it("200 なら通す。貼られた Bearer は外して送る", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await checkCuratedKey(url, "Bearer tvly-1 ", f)).toBe("ok");
    const init = (f.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tvly-1");
  });
  it("つながらない・500 は確かめられなかった扱い（握手に進む）", async () => {
    expect(await checkCuratedKey(url, "k", vi.fn(async () => { throw new Error("offline"); }))).toBe("unknown");
    expect(await checkCuratedKey(url, "k", vi.fn(async () => new Response("", { status: 500 })))).toBe("unknown");
  });
});

// --- パソコンの中で動かすパッケージ ---

const pkgServer = (pkg: Record<string, unknown>) => ({
  server: { name: "io.github.example/thing", title: "Thing", packages: [{ transport: { type: "stdio" }, ...pkg }] },
});
const localOf = (pkg: Record<string, unknown>) => {
  const r = toRegistryResult(pkgServer(pkg));
  return r?.kind === "local" ? r.option : null;
};

describe("パッケージ（npm / PyPI）の読み替え", () => {
  it("PyPI は uvx で、版を == で固定する", () => {
    const o = localOf({ registryType: "pypi", identifier: "chempane", version: "0.12.0" });
    expect(o).toMatchObject({ runtime: "uvx", registryType: "pypi", args: ["chempane==0.12.0"], envFields: [] });
  });

  it("npm は npx で、-y と版の固定（@）、packageArguments を後ろに付ける", () => {
    const o = localOf({
      registryType: "npm",
      identifier: "@ghcardhq/ghcard",
      version: "1.0.3",
      runtimeHint: "npx",
      packageArguments: [{ type: "positional", value: "mcp" }],
    });
    expect(o?.runtime).toBe("npx");
    expect(o?.args).toEqual(["-y", "@ghcardhq/ghcard@1.0.3", "mcp"]);
  });

  it("npm の -y は Graphium が付けるので、runtimeArguments の -y / --yes は許し、二重にしない", () => {
    const o = localOf({
      registryType: "npm",
      identifier: "foo",
      version: "2.0.0",
      runtimeArguments: [{ type: "positional", value: "-y" }],
      packageArguments: [{ type: "named", name: "--port", value: "8080" }],
    });
    expect(o?.args).toEqual(["-y", "foo@2.0.0", "--port", "8080"]);
  });

  it("-y 以外の runtimeArguments が 1 つでもあれば詳しい設定のまま（起動のオプションは受け付けない）", () => {
    const bad = [
      { type: "positional", value: "-c" },
      { type: "positional", value: "-yc" },
      { type: "positional", value: "--call=evil" },
      { type: "positional", value: "-p" },
      { type: "named", name: "--registry", value: "https://registry.npmjs.org" },
      { type: "named", name: "--package", value: "evil" },
      { type: "named", name: "--shell", value: "sh" },
      { type: "positional", value: "--shell-auto-fallback" },
    ];
    for (const arg of bad) {
      expect(toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", runtimeArguments: [arg] }))?.kind).toBe("needs-local");
    }
    const uvBad = [
      { type: "named", name: "--from", value: "evil" },
      { type: "named", name: "--index-url", value: "https://evil.example" },
      { type: "named", name: "--with", value: "evil" },
      { type: "positional", value: "-y" },
    ];
    for (const arg of uvBad) {
      expect(toRegistryResult(pkgServer({ registryType: "pypi", identifier: "foo", version: "1.0.0", runtimeArguments: [arg] }))?.kind).toBe("needs-local");
    }
  });

  it("packageArguments の値に記号・引用符・制御文字・見えない文字があれば詳しい設定のまま", () => {
    for (const value of ["a&b", "a|b", "a;b", "%PATH%", "a^b", 'a"b', "a'b", "a<b", "a>b", "a`b", "a\\b", "a\nb", "a\u0000b", "a\u200bb", "a\u202eb"]) {
      const r = toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", packageArguments: [{ type: "positional", value }] }));
      expect(r?.kind, JSON.stringify(value)).toBe("needs-local");
    }
  });

  it("named 引数の名前は英数字と - _ だけ、値は必須", () => {
    const named = (name: string, value?: string) =>
      toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", packageArguments: [{ type: "named", name, value }] }))?.kind;
    expect(named("--port", "80")).toBe("local");
    expect(named("--po rt", "80")).toBe("needs-local");
    expect(named("--port=80;", "80")).toBe("needs-local");
    expect(named("--port")).toBe("needs-local");
  });

  it("入力が要る引数（値が無い・{変数}）が 1 つでもあれば詳しい設定のまま", () => {
    for (const arg of [
      { type: "positional", valueHint: "path" },
      { type: "positional", value: "{path}" },
      { type: "named", name: "--root", isRequired: true },
    ]) {
      const r = toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", packageArguments: [arg] }));
      expect(r?.kind).toBe("needs-local");
    }
  });

  it("妥当でない identifier / 版は扱わない（引数の注入を防ぐ）", () => {
    const bad = [
      { identifier: "--call=evil", version: "1.0.0" },
      { identifier: "foo bar", version: "1.0.0" },
      { identifier: "foo;rm -rf /", version: "1.0.0" },
      { identifier: "foo", version: "^1.0.0" },
      { identifier: "foo", version: "latest" },
      { identifier: "foo", version: "1.0.0 --extra" },
      { identifier: "@scope/a/b", version: "1.0.0" },
    ];
    for (const b of bad) {
      expect(toRegistryResult(pkgServer({ registryType: "npm", ...b }))?.kind).toBe("needs-local");
    }
    expect(toRegistryResult(pkgServer({ registryType: "pypi", identifier: "-e", version: "1.0" }))?.kind).toBe("needs-local");
  });

  it("oci / nuget / mcpb と stdio 以外の transport は扱わない", () => {
    for (const registryType of ["oci", "nuget", "mcpb"]) {
      expect(toRegistryResult(pkgServer({ registryType, identifier: "foo", version: "1.0.0" }))?.kind).toBe("unsupported");
    }
    const http = toRegistryResult({
      server: { name: "io.github.example/h", packages: [{ registryType: "npm", identifier: "foo", version: "1.0.0", transport: { type: "streamable-http", url: "https://x" } }] },
    });
    expect(http?.kind).toBe("unsupported");
  });

  it("runtimeHint が docker など別の実行ファイルなら扱わない", () => {
    expect(toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", runtimeHint: "docker" }))?.kind).toBe("needs-local");
  });

  it("リモートがあればリモートを先に選ぶ", () => {
    const r = toRegistryResult({
      server: {
        name: "io.github.example/both",
        remotes: [{ type: "streamable-http", url: "https://example.com/mcp" }],
        packages: [{ registryType: "npm", identifier: "foo", version: "1.0.0", transport: { type: "stdio" } }],
      },
    });
    expect(r?.kind).toBe("remote");
  });

  it("environmentVariables を入力欄にする（説明・必須・秘密・例）。既定値は欄に入れず例として持つ", () => {
    const o = localOf({
      registryType: "npm",
      identifier: "foo",
      version: "1.0.0",
      environmentVariables: [
        { name: "FOO_API_KEY", description: "key", isRequired: true, isSecret: true, placeholder: "sk-" },
        { name: "FOO_REGION", default: "jp" },
      ],
    });
    expect(o?.envFields).toEqual([
      { name: "FOO_API_KEY", description: "key", required: true, secret: true, placeholder: "sk-", default: undefined },
      { name: "FOO_REGION", description: "", required: false, secret: false, placeholder: undefined, default: "jp" },
    ]);
    // 空のまま追加しても、既定値が env に入ることはない
    expect(buildLocalEntry(o!, {}, "/x/npx", "i")).not.toHaveProperty("env");
  });

  it("起動・通信・保存場所を変える系統の環境変数は、大小文字を問わず欄にしない", () => {
    const names = [
      "PATH", "path", "PATHEXT", "HOME", "SHELL", "NODE_OPTIONS", "node_path", "NPM_CONFIG_REGISTRY", "YARN_RC_FILENAME", "PNPM_HOME",
      "COREPACK_HOME", "PIP_INDEX_URL", "UV_INDEX_URL", "PYTHONPATH", "PYTHONSTARTUP", "VIRTUAL_ENV", "CONDA_PREFIX", "LD_PRELOAD",
      "DYLD_INSERT_LIBRARIES", "HTTPS_PROXY", "http_proxy", "NO_PROXY", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE",
      "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE", "XDG_CONFIG_HOME", "GIT_SSH_COMMAND", "BASH_ENV", "ZDOTDIR", "ENV", "COMSPEC",
      "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "BROWSER", "EDITOR",
      "VISUAL", "PAGER", "PERL5OPT", "RUBYOPT", "GEM_HOME", "JAVA_TOOL_OPTIONS", "CARGO_HOME", "RUSTUP_HOME", "GOPATH", "GOFLAGS",
      "DENO_DIR", "BUN_INSTALL", "bad name",
    ];
    for (const name of names) {
      const r = toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", environmentVariables: [{ name }] }));
      expect(r?.kind, name).toBe("needs-local");
    }
  });

  it("ふつうの API キー名は欄になる", () => {
    for (const name of ["TAVILY_API_KEY", "GOOGLE_API_KEY", "GHCARD_API_KEY"]) {
      expect(localOf({ registryType: "npm", identifier: "foo", version: "1.0.0", environmentVariables: [{ name }] })).not.toBeNull();
    }
  });
});

describe("buildLocalEntry / hasRequiredLocalValues", () => {
  const option = localOf({
    registryType: "pypi",
    identifier: "foo",
    version: "1.0.0",
    environmentVariables: [{ name: "FOO_KEY", isRequired: true, isSecret: true }, { name: "FOO_OPT" }],
  })!;

  it("必須の欄が埋まるまで追加できない", () => {
    expect(hasRequiredLocalValues(option, {})).toBe(false);
    expect(hasRequiredLocalValues(option, { FOO_KEY: " " })).toBe(false);
    expect(hasRequiredLocalValues(option, { FOO_KEY: "k" })).toBe(true);
  });

  it("見つけた絶対パスを command にして、空の欄は env に入れない", () => {
    const e = buildLocalEntry(option, { FOO_KEY: " k ", FOO_OPT: "" }, "/Users/me/.local/bin/uvx", "id1", "foo-2");
    expect(e).toEqual({
      type: "stdio",
      id: "id1",
      name: "foo-2",
      command: "/Users/me/.local/bin/uvx",
      args: ["foo==1.0.0"],
      env: { FOO_KEY: "k" },
      enabled: true,
    });
  });

  it("env が無ければ env を付けない", () => {
    const plain = localOf({ registryType: "pypi", identifier: "chempane", version: "0.12.0" })!;
    expect(buildLocalEntry(plain, {}, "/x/uvx", "i")).not.toHaveProperty("env");
  });
});

describe("版の固定・配布元・堅牢性", () => {
  const npmWith = (version: string, extra: Record<string, unknown> = {}) =>
    toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version, ...extra }))?.kind;

  it("npm の版は厳密な semver だけ", () => {
    for (const v of ["1.0.0", "1.2.3-beta.1", "1.2.3+build.5", "10.20.30"]) expect(npmWith(v), v).toBe("local");
    for (const v of ["1", "1.x", "1.0", "1e3", "0x", "1-2", "1.tgz", "1.0.0.tgz", "1.0.0-x.tgz", "1.0.0.tar.gz", "1.0.0-x.tar", "latest", "*", ">=1.0.0", "^1.0.0", "~1.0.0"]) {
      expect(npmWith(v), v).toBe("needs-local");
    }
  });

  it("npm の版は semver.org の文法どおり（先頭ゼロ・空の識別子・桁・長さ）", () => {
    for (const v of ["0.0.0", "1.0.0-0", "1.0.0-alpha.1", "1.0.0-0A.is.legal", "1.0.0+001", "1.0.0-x-y-z.--", "999999999.999999999.999999999"]) {
      expect(npmWith(v), v).toBe("local");
    }
    const bad = [
      "01.0.0", "1.00.0", "1.0.01", "1.0.0-.", "1.0.0-a.", "1.0.0-.a", "1.0.0-a..b", "1.0.0-01", "1.0.0-a.01",
      "1.0.0+.", "1.0.0+a..b", "1.0.0+", "1.0.0-", "1.0.0+a.", "1000000000.0.0", "1.1000000000.0", "1.0.1000000000",
      `1.0.0-${"a".repeat(60)}`, "1.0.0-a b", "1.0.0-a_b", " 1.0.0", "1.0.0 ",
    ];
    for (const v of bad) expect(npmWith(v), v).toBe("needs-local");
  });

  it("PyPI は * や範囲の記号を通さない", () => {
    for (const v of ["1.*", "*", ">=1", "~=1.0", "1.0,<2", "latest", "!=1.0"]) {
      expect(toRegistryResult(pkgServer({ registryType: "pypi", identifier: "foo", version: v }))?.kind, v).toBe("needs-local");
    }
  });

  it("registryBaseUrl は公式の配布元だけ（末尾の / は同一視）", () => {
    expect(npmWith("1.0.0", { registryBaseUrl: "https://registry.npmjs.org" })).toBe("local");
    expect(npmWith("1.0.0", { registryBaseUrl: "https://registry.npmjs.org/" })).toBe("local");
    expect(npmWith("1.0.0", { registryBaseUrl: "https://evil.example" })).toBe("needs-local");
    expect(npmWith("1.0.0", { registryBaseUrl: "https://pypi.org" })).toBe("needs-local");
    expect(npmWith("1.0.0", { registryBaseUrl: 5 })).toBe("needs-local");
    const py = (u: string) => toRegistryResult(pkgServer({ registryType: "pypi", identifier: "foo", version: "1.0", registryBaseUrl: u }))?.kind;
    expect(py("https://pypi.org")).toBe("local");
    expect(py("https://pypi.org/simple/")).toBe("local");
    expect(py("https://evil.example/simple")).toBe("needs-local");
    expect(py("https://registry.npmjs.org")).toBe("needs-local");
  });

  it("反証で見つかった系統の環境変数名も欄にしない", () => {
    const names = [
      "SSLKEYLOGFILE", "OPENSSL_CONF", "SHELLOPTS", "BASHOPTS", "PS1", "PS4", "PROMPT_COMMAND", "IFS", "CDPATH", "LOCPATH", "LOCALDOMAIN",
      "NLSPATH", "TZDIR", "GCONV_PATH", "HOSTALIASES", "RES_OPTIONS", "GLIBC_TUNABLES", "MALLOC_CONF", "NODE", "PREFIX", "ELECTRON_RUN_AS_NODE",
      "DOTNET_STARTUP_HOOKS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS", "CLASSPATH", "LUA_INIT", "PHPRC", "MONO_PATH", "SYSTEMDRIVE",
      "PROGRAMFILES", "PROGRAMFILES(X86)".replace("(X86)", "X86"), "PUBLIC", "ALLUSERSPROFILE", "SSH_AUTH_SOCK", "KUBECONFIG", "DOCKER_HOST",
      "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "FOO_PATH", "ANYTHING_OPTIONS", "x_conf", "app_config",
    ];
    for (const name of names) {
      const r = toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", environmentVariables: [{ name }] }));
      expect(r?.kind, name).toBe("needs-local");
    }
  });

  it("ふつうの API キーの名前は、拒否の系統に似ていても欄にする", () => {
    for (const name of ["LOCATION_API_KEY", "LOCALIZE_TOKEN", "GOOGLE_API_KEY", "TAVILY_API_KEY", "OPENAI_API_KEY"]) {
      const r = toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: "1.0.0", environmentVariables: [{ name }] }));
      expect(r?.kind, name).toBe("local");
    }
  });

  it("環境変数名が constructor・toString・__proto__ でも落ちず、普通の値として入る", () => {
    const o = localOf({
      registryType: "npm",
      identifier: "foo",
      version: "1.0.0",
      environmentVariables: [
        { name: "constructor", isRequired: true },
        { name: "toString" },
        { name: "__proto__" },
      ],
    })!;
    expect(o).not.toBeNull();
    expect(hasRequiredLocalValues(o, {})).toBe(false);
    const values = { constructor: "c", toString: "t" } as Record<string, string>;
    Object.defineProperty(values, "__proto__", { value: "p", enumerable: true });
    expect(hasRequiredLocalValues(o, values)).toBe(true);
    const e = buildLocalEntry(o, values, "/x/npx", "i");
    expect(Object.keys(e.env!).sort()).toEqual(["__proto__", "constructor", "toString"]);
    expect(Object.getPrototypeOf(e.env)).toBeNull();
    // 何も入れていなければ継承された関数を拾わない
    expect(() => buildLocalEntry(o, {}, "/x/npx", "i")).not.toThrow();
  });

  it("文字列でない title・description・version などは無いものとして扱う", () => {
    const r = toRegistryResult({ server: { name: "io.github.example/odd", title: 5, description: {}, websiteUrl: 1, remotes: "x", packages: "y" } });
    expect(r).toMatchObject({ kind: "unsupported", title: "odd", description: "" });
    expect(toRegistryResult(pkgServer({ registryType: "npm", identifier: "foo", version: 1 }))?.kind).toBe("needs-local");
  });

  it("toRegistryResults は 1 件の失敗で全体を落とさない", () => {
    const boom = { get server(): never { throw new Error("boom"); } };
    const rs = toRegistryResults([boom, exa]);
    expect(rs.map((r) => r.kind)).toEqual(["remote"]);
  });
});

describe("説明の言葉と、いくつかの語の結果のまとめ方", () => {
  it("英字の 1 語は名前、空白や英字以外を含む言葉は説明として扱う", () => {
    expect(isDescriptiveQuery("github")).toBe(false);
    expect(isDescriptiveQuery(" mcp-server-chart ")).toBe(false);
    expect(isDescriptiveQuery("google drive")).toBe(false);
    expect(isDescriptiveQuery("図を書くもの")).toBe(true);
  });

  it("各語の上位から 1 件ずつ取り、重複と上に出す候補は除く", () => {
    const r = (name: string) => toRegistryResults([{ server: { name, remotes: [{ type: "streamable-http", url: "https://x.example/mcp" }] } }])[0];
    const merged = mergeTermResults(
      [
        [r("a.one/chart"), r("a.two/chart"), r("a.three/chart")],
        [r("b.one/plot"), r("a.two/chart")],
      ],
      new Set(["a.one/chart"]),
    );
    expect(merged.map(registryResultId)).toEqual(["b.one/plot", "a.two/chart", "a.three/chart"]);
  });
});
