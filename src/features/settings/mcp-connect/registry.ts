// 公式 MCP Registry（registry.modelcontextprotocol.io）の 1 件を「キーを入れれば繋がる形」に読み替える。
//
// 方針:
// - 扱うのはリモート（streamable-http / sse）で繋ぐものと、パソコンの中で動かすパッケージ
//   （stdio の npm → npx、PyPI → uvx）。パッケージは版を必ず固定して起動する
//   （npm は厳密な semver だけ・公式の配布元だけ）。値の決まった引数だけを扱う。入力が要る引数・版の無いものは「詳しい設定から」に残す。
//   oci / nuget / mcpb など、ほかの種類は扱わない
// - 要る値は remotes[].headers が教えてくれる（isRequired / isSecret / 説明文）。欄はそこから作る
// - URL に {変数} を含むもの（接続ごとに URL を組み立てる型）はまだ扱わない
// - 公開元（名前の / より前）を必ず見せる。レジストリには第三者が作った中継サーバーも
//   混ざるので、キーを渡す前にどこが出しているかを読めるようにする

import { hasUnsafeChars } from "../mcp-command-confirm";
import type { McpRemoteServer, McpStdioServer, McpTransport } from "../store";
import { ownGet, ownSet } from "../../../lib/own-table";

/** レジストリの入力欄の定義（headers の 1 件） */
export type RegistryInput = {
  name: string;
  description?: string;
  isRequired?: boolean;
  isSecret?: boolean;
  placeholder?: string;
  default?: string;
  value?: string;
};

export type RegistryRemote = { type: string; url: string; headers?: RegistryInput[] };

/** server.json のうち、ここで読むところ */
export type RegistryServer = {
  name: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  remotes?: RegistryRemote[];
  packages?: RegistryPackage[];
};

/** runtimeArguments / packageArguments の引数 1 件 */
export type RegistryArgument = {
  type?: string;
  name?: string;
  value?: string;
  isRequired?: boolean;
};

/** server.json の packages の 1 件のうち、ここで読むところ */
export type RegistryPackage = {
  registryType?: string;
  identifier?: string;
  version?: string;
  runtimeHint?: string;
  registryBaseUrl?: string;
  transport?: { type?: string };
  runtimeArguments?: RegistryArgument[];
  packageArguments?: RegistryArgument[];
  environmentVariables?: RegistryInput[];
};

/** 接続の画面に出す 1 欄。header はそのまま送るヘッダー名 */
export type ConnectField = {
  header: string;
  description: string;
  required: boolean;
  secret: boolean;
  placeholder?: string;
  /** Authorization なら Bearer を付けて送る（貼った値に Bearer が付いていれば外す） */
  bearer: boolean;
  /** 利用者が触らなくてよい固定値（レジストリが value を決めている欄） */
  fixed?: string;
};

/** 繋ぎ方の分かった 1 件。厳選一覧の項目もこの形にそろえる */
export type ConnectOption = {
  /** サーバーの識別名（レジストリの name、厳選一覧なら id） */
  id: string;
  title: string;
  description: string;
  /** 公開元（例: github.com/tavily-ai、exa.ai） */
  publisher: string;
  /** 登録名の初期値（道具の名前空間になる） */
  serverName: string;
  url: string;
  transport: McpTransport;
  fields: ConnectField[];
  websiteUrl?: string;
  /** 登録時に「確認なしで動かしてよい道具」として入れる名前（厳選の接続先の検索道具） */
  approvalFreeTools?: string[];
};

/** パソコンの中で動かすパッケージが求める環境変数 1 件（入力欄になる。値は env に入る） */
export type LocalEnvField = {
  name: string;
  description: string;
  required: boolean;
  secret: boolean;
  placeholder?: string;
  /** 公式一覧が示す既定値。欄には入れず「例」として見せるだけ */
  default?: string;
};

/** パソコンの中で動かすパッケージ 1 件。起動するコマンド（runtime + args）まで決まっている */
export type LocalOption = {
  id: string;
  title: string;
  description: string;
  publisher: string;
  serverName: string;
  websiteUrl?: string;
  /** npm → npx、PyPI → uvx */
  runtime: "npx" | "uvx";
  registryType: "npm" | "pypi";
  /** 版を固定した引数（実行ファイルの絶対パスは含まない） */
  args: string[];
  envFields: LocalEnvField[];
};

/** レジストリに探した返事（API の形のまま）。more は、取り切れていないものがあるか */
export type RegistrySearchResponse = { servers: unknown[]; more: boolean };

/** 一覧の 1 行。繋げるもの・パソコンの中で動かせるもの・詳しい設定が要るもの・まだ扱えないもの */
export type RegistryResult = (
  | { kind: "remote"; option: ConnectOption }
  | { kind: "local"; option: LocalOption }
  | { kind: "needs-local"; id: string; title: string; description: string; publisher: string; websiteUrl?: string }
  | { kind: "unsupported"; id: string; title: string; description: string; publisher: string; websiteUrl?: string }
) & {
  /** 公開元が廃止としたもの（レジストリの status が deprecated） */
  deprecated?: boolean;
  /** 最新版をレジストリに出した日（YYYY-MM-DD）。読めなければ無し */
  releasedOn?: string;
};

/** レジストリが 1 件ごとに付ける状態（active / deprecated / deleted） */
const REGISTRY_META = "io.modelcontextprotocol.registry/official";

function registryMeta(raw: unknown): { status?: unknown; publishedAt?: unknown } | undefined {
  const meta = (raw as { _meta?: Record<string, { status?: unknown; publishedAt?: unknown } | undefined> } | null)?._meta;
  const official = meta?.[REGISTRY_META];
  return official && typeof official === "object" ? official : undefined;
}

function registryStatus(raw: unknown): string | undefined {
  const status = registryMeta(raw)?.status;
  return typeof status === "string" ? status : undefined;
}

/** 最新版の公開日。外から届いた値なので、日付として読めるものだけ YYYY-MM-DD にする */
function releasedOn(raw: unknown): string | undefined {
  const at = registryMeta(raw)?.publishedAt;
  if (typeof at !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(at)) return undefined;
  return Number.isNaN(Date.parse(at)) ? undefined : at.slice(0, 10);
}

/**
 * 終わった中継サービス。レジストリには「有効」のまま残っていて、選んでも繋がらない。
 * Smithery: server.smithery.ai と run.tools の URL は 2026-10-31 で停止（https://www.smithery.ai/future）
 */
function isRetiredHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "server.smithery.ai" || host === "run.tools" || host.endsWith(".run.tools");
  } catch {
    return false;
  }
}

/**
 * 名前の / より前（逆ドメイン）を読める形にする。
 * - io.github.tavily-ai → github.com/tavily-ai（GitHub で持ち主を確かめた名前）
 * - ai.exa → exa.ai（ドメインで持ち主を確かめた名前）
 */
export function publisherOf(name: string): string {
  const ns = name.split("/")[0] ?? name;
  const parts = ns.split(".");
  if (parts[0] === "io" && parts[1] === "github" && parts.length >= 3) {
    return `github.com/${parts.slice(2).join(".")}`;
  }
  return parts.reverse().join(".");
}

/**
 * 公開元の確かめ方。レジストリは名前の / より前を、公開するときに確かめている
 * （io.github.<名前> は GitHub のアカウントか組織の持ち主、それ以外は DNS かサイトでドメインの持ち主）。
 * https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/authentication.mdx
 */
export function publisherKind(name: string): "github" | "domain" {
  return name.startsWith("io.github.") ? "github" : "domain";
}

/** 道具の名前空間に使える短い名前（英数字・-・_ だけ） */
export function toServerName(raw: string): string {
  const last = raw.split("/").pop() ?? raw;
  const slug = last
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|(?<!-)-+$/g, "");
  return slug || "mcp";
}

function toTransport(type: string): McpTransport | null {
  if (type === "streamable-http" || type === "http") return "streamable-http";
  if (type === "sse") return "sse";
  return null;
}

function toField(h: RegistryInput): ConnectField {
  return {
    header: h.name,
    description: h.description ?? "",
    required: h.isRequired === true,
    secret: h.isSecret === true,
    placeholder: h.placeholder,
    bearer: h.name.toLowerCase() === "authorization",
    fixed: typeof h.value === "string" && !h.value.includes("{") ? h.value : undefined,
  };
}

/** API が返した 1 件（{ server, _meta }）を読み替える。形が崩れている・もう使えないものは null */
export function toRegistryResult(raw: unknown): RegistryResult | null {
  const status = registryStatus(raw);
  if (status === "deleted") return null;
  const result = readServer(raw);
  if (!result) return null;
  const date = releasedOn(raw);
  return {
    ...result,
    ...(status === "deprecated" ? { deprecated: true } : {}),
    ...(date ? { releasedOn: date } : {}),
  };
}

function readServer(raw: unknown): RegistryResult | null {
  const wrapped = raw && typeof raw === "object" ? (raw as { server?: unknown }).server ?? raw : null;
  if (!wrapped || typeof wrapped !== "object") return null;
  const s = wrapped as RegistryServer;
  if (typeof s.name !== "string" || !s.name) return null;

  // 外から届いた値なので、文字列でないものは無いものとして扱う
  const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  const base = {
    id: s.name,
    title: str(s.title)?.trim() || toServerName(s.name),
    description: str(s.description)?.trim() ?? "",
    publisher: publisherOf(s.name),
    websiteUrl: str(s.websiteUrl) ?? str(s.repository?.url),
  };

  const listed = (Array.isArray(s.remotes) ? s.remotes : []).filter((r) => r && typeof r.url === "string" && toTransport(r.type));
  const remotes = listed.filter((r) => !isRetiredHost(r.url));
  // 終わった中継でしか繋がらないものは、一覧に出さない
  if (listed.length > remotes.length && remotes.length === 0 && !(Array.isArray(s.packages) && s.packages.length > 0)) return null;
  // Streamable HTTP を先に（SSE は古い方式）
  remotes.sort((a, b) => (toTransport(a.type) === "streamable-http" ? 0 : 1) - (toTransport(b.type) === "streamable-http" ? 0 : 1));
  const usable = remotes.find((r) => !r.url.includes("{"));
  if (usable) {
    return {
      kind: "remote",
      option: {
        ...base,
        serverName: toServerName(s.name),
        url: usable.url,
        transport: toTransport(usable.type)!,
        fields: (usable.headers ?? []).filter((h) => typeof h?.name === "string" && h.name).map(toField),
      },
    };
  }

  // パッケージ（stdio の npm / PyPI）。読めたものがあれば local、候補はあるが読めなければ詳しい設定へ
  const candidates = (Array.isArray(s.packages) ? s.packages : []).filter(
    (p) => p && p.transport?.type === "stdio" && (p.registryType === "npm" || p.registryType === "pypi"),
  );
  for (const pkg of candidates) {
    const local = toLocalOption(pkg, { ...base, serverName: toServerName(s.name) });
    if (local) return { kind: "local", option: local };
  }
  if (remotes.length > 0) return { kind: "unsupported", ...base };
  if (candidates.length > 0) return { kind: "needs-local", ...base };
  return { kind: "unsupported", ...base };
}

// --- パソコンの中で動かすパッケージ -------------------------------------------------

// 名前と版は npm / PyPI の名前として妥当な文字だけ。起動の引数にそのまま入るので、
// 先頭が - のもの（オプションの注入）や、範囲指定・latest のような版の固定にならないものは扱わない
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
const PYPI_NAME = /^[a-z0-9][a-z0-9._-]*$/i;
// 版は固定できるものだけ。npm は厳密な semver（1・1.x・1.0・1e3・タグ・URL・tarball は通さない）。
// PyPI は数字で始まる版の文字だけ（* や範囲の記号は文字として通らない）
// （semver.org の文法どおり: 数値は先頭ゼロ不可・9 桁まで、識別子は空不可、数値の識別子は先頭ゼロ不可、全体 64 文字まで）
const SEMVER_NUM = "(?:0|[1-9]\\d{0,8})";
const SEMVER_PRE_ID = "(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)";
const SEMVER_BUILD_ID = "[0-9A-Za-z-]+";
const NPM_VERSION_RE = new RegExp(
  `^${SEMVER_NUM}\\.${SEMVER_NUM}\\.${SEMVER_NUM}(?:-${SEMVER_PRE_ID}(?:\\.${SEMVER_PRE_ID})*)?(?:\\+${SEMVER_BUILD_ID}(?:\\.${SEMVER_BUILD_ID})*)?$`,
);
const NPM_VERSION = { test: (v: string) => v.length <= 64 && NPM_VERSION_RE.test(v) };
const PYPI_VERSION = /^[0-9][0-9a-z.+_-]*$/i;
const TARBALL_SUFFIX = /\.(tgz|tar|tar\.gz|gz|zip)$/i;
const OFFICIAL_BASE_URLS = {
  npm: ["https://registry.npmjs.org"],
  pypi: ["https://pypi.org", "https://pypi.org/simple"],
} as const;

/** registryBaseUrl が無いか、公式の配布元（末尾の / は同一視）なら true */
function isOfficialRegistry(kind: "npm" | "pypi", base: unknown): boolean {
  if (base === undefined) return true;
  if (typeof base !== "string") return false;
  return (OFFICIAL_BASE_URLS[kind] as readonly string[]).includes(base.trim().replace(/(?<!\/)\/+$/, "").toLowerCase());
}
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// 起動の仕方・通信・保存場所を変えてしまう環境変数は、系統ごと欄にしない（詳しい設定から）。大小文字は問わない
const RESERVED_ENV = new RegExp(
  "^(" +
    [
      "NODE", "NODE_.*", "NPM_.*", "YARN_.*", "PNPM_.*", "COREPACK_.*", "PIP_.*", "UV_.*", "PYTHON.*", "VIRTUAL_ENV", "CONDA.*",
      "LD_.*", "DYLD_.*", ".*_PROXY", "NO_PROXY", "SSL.*", "OPENSSL_.*", ".*_CA_BUNDLE", ".*CERT.*", "REQUESTS_.*", "CURL_.*",
      "XDG_.*", "GIT_.*", "HOME", "PATH", "PATHEXT", "SHELL.*", "BASH.*", "PS\\d", "PROMPT_COMMAND", "IFS", "CDPATH", "ZDOTDIR", "ENV",
      "COMSPEC", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES.*", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR",
      "PUBLIC", "ALLUSERSPROFILE", "TEMP", "TMP", "TMPDIR", "BROWSER", "EDITOR", "VISUAL", "PAGER",
      // LOC で始まる名前すべてではなく、libc のロケール・名前解決に効くものだけ（LOCATION_API_KEY などは通す）
      "LOCPATH", "LOCALDOMAIN", "LOCALE_ARCHIVE", "NLSPATH", "TZDIR", "GCONV_PATH", "HOSTALIASES", "RES_OPTIONS", "GLIBC_.*", "MALLOC_.*", "PREFIX",
      "PERL.*", "RUBY.*", "GEM_.*", "JAVA_.*", "_JAVA_.*", "JDK_.*", "CLASSPATH", "LUA_.*", "PHPRC", "MONO_.*", "DOTNET_.*", "ELECTRON_.*",
      "CARGO_.*", "RUSTUP_.*",
      // GOPATH・GOFLAGS など（GOOGLE_API_KEY のような別物は除く）
      "(?!GOOGLE)GO.*",
      "DENO_.*", "BUN_.*", "SSH_.*", "KUBECONFIG", "DOCKER_.*", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE",
      ".*_PATH", ".*_OPTIONS", ".*_CONF", ".*_CONFIG",
    ].join("|") +
    ")$",
  "i",
);
// 引数の値に出てはいけない文字: シェルが解釈する記号・引用符・バックスラッシュ・波括弧（{変数}）。
// 制御文字・改行・見えない文字は hasUnsafeChars で別に見る
const FORBIDDEN_ARG_CHARS = /[&|;%^"'<>`\\{}]/;
const ARG_NAME = /^--?[A-Za-z0-9_-]+$/;

function isSafeValue(v: string): boolean {
  return v !== "" && !FORBIDDEN_ARG_CHARS.test(v) && !hasUnsafeChars(v);
}

/** パッケージに渡す引数: 値が決まっているものだけ並べる。入力が要るもの・読めないものが 1 つでもあれば null */
function readPackageArguments(list: RegistryArgument[] | undefined): string[] | null {
  const out: string[] = [];
  for (const a of list ?? []) {
    if (!a || typeof a !== "object") return null;
    const value = typeof a.value === "string" ? a.value : undefined;
    if (value === undefined || !isSafeValue(value)) return null;
    if (a.type === "positional") {
      out.push(value);
    } else if (a.type === "named") {
      if (typeof a.name !== "string" || !ARG_NAME.test(a.name)) return null;
      out.push(a.name, value);
    } else {
      return null;
    }
  }
  return out;
}

function toLocalOption(
  pkg: RegistryPackage,
  base: { id: string; title: string; description: string; publisher: string; websiteUrl?: string; serverName: string },
): LocalOption | null {
  const npm = pkg.registryType === "npm";
  const identifier = pkg.identifier;
  const version = pkg.version;
  if (typeof identifier !== "string" || typeof version !== "string") return null;
  if (!(npm ? NPM_NAME : PYPI_NAME).test(identifier)) return null;
  if (npm ? !NPM_VERSION.test(version) || TARBALL_SUFFIX.test(version) : !PYPI_VERSION.test(version)) return null;
  // 公式以外の配布元（registryBaseUrl）は扱わない
  if (!isOfficialRegistry(npm ? "npm" : "pypi", pkg.registryBaseUrl)) return null;
  // runtimeHint が別の実行ファイル（docker など）を指しているものは扱わない
  if (pkg.runtimeHint !== undefined && pkg.runtimeHint !== (npm ? "npx" : "uvx")) return null;

  // 起動のオプション（runtimeArguments）は受け付けない。例外は Graphium が自分で付ける npx の -y（と --yes）だけ。
  // -c・-yc・--registry・--package・--shell、uvx の --from・--index-url・--with などはここで全部落ちる
  for (const r of pkg.runtimeArguments ?? []) {
    const isYes = r && r.type === "positional" && npm && (r.value === "-y" || r.value === "--yes") && r.name === undefined;
    if (!isYes) return null;
  }
  const packageArgs = readPackageArguments(pkg.packageArguments);
  if (!packageArgs) return null;

  const args: string[] = npm
    ? ["-y", `${identifier}@${version}`, ...packageArgs]
    : [`${identifier}==${version}`, ...packageArgs];

  const envFields: LocalEnvField[] = [];
  for (const e of pkg.environmentVariables ?? []) {
    if (!e || typeof e.name !== "string" || !ENV_NAME.test(e.name) || RESERVED_ENV.test(e.name)) return null;
    // 既定値は欄に入れず、「例」として見せるだけ。見えない文字を含むものは扱わない
    const def = e.default ?? (typeof e.value === "string" && !e.value.includes("{") ? e.value : undefined);
    if (def !== undefined && (typeof def !== "string" || hasUnsafeChars(def))) return null;
    envFields.push({
      name: e.name,
      description: e.description ?? "",
      required: e.isRequired === true,
      secret: e.isSecret === true,
      placeholder: e.placeholder,
      default: def,
    });
  }

  return { ...base, runtime: npm ? "npx" : "uvx", registryType: npm ? "npm" : "pypi", args, envFields };
}

/** 入れ物の自分の値だけを読む（constructor・toString のような名前で、継承されたものを拾わない） */
function ownValue(values: Record<string, string>, name: string): string {
  const v = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : "";
  return typeof v === "string" ? v : "";
}

/** 環境変数の必須の欄が埋まっているか */
export function hasRequiredLocalValues(option: LocalOption, values: Record<string, string>): boolean {
  return option.envFields.every((f) => !f.required || ownValue(values, f.name).trim() !== "");
}

/** 見つけた実行ファイルの絶対パスと入れた値から、登録する stdio の 1 件を作る。空の欄は env に入れない */
export function buildLocalEntry(
  option: LocalOption,
  values: Record<string, string>,
  command: string,
  id: string,
  serverName: string = option.serverName,
): McpStdioServer {
  // __proto__ などの名前でも普通の値として入るよう、継承を持たない入れ物に入れる
  const env: Record<string, string> = Object.create(null);
  for (const f of option.envFields) {
    const v = ownValue(values, f.name).trim();
    if (v) env[f.name] = v;
  }
  return {
    type: "stdio",
    id,
    name: serverName,
    command,
    args: [...option.args],
    ...(Object.keys(env).length > 0 ? { env } : {}),
    enabled: true,
  };
}

/** 探す語をレジストリの名前の形にそろえる（空白は -。サーバー側の registrySearchTerms と同じ） */
function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, "-");
}

/**
 * 公開元が「語.com」か、GitHub の「語」というアカウントか（notion → com.notion、github → io.github.github）。
 * ほかの末尾（notion.xyz・github.locker）やサブドメイン（notion.example.com）は誰でも取れるので、
 * 先頭には持ち上げない。これも本人である保証ではなく並べ方の手がかりなので、公開元は必ず画面に出す
 */
function isPublisherMatch(id: string, q: string): boolean {
  const ns = id.split("/")[0].toLowerCase();
  return q !== "" && (ns === `com.${q}` || ns === `io.github.${q}`);
}

/** 語が io.github.（GitHub で公開した全員に付く前置き）にしか当たっていないか */
function matchesOnlyGithubPrefix(r: RegistryResult, q: string): boolean {
  if (!q || !"io.github.".includes(q)) return false;
  const head = "option" in r ? r.option : r;
  const id = head.id.toLowerCase();
  if (!id.startsWith("io.github.")) return false;
  return ![id.slice("io.github.".length), head.title, head.description].some((s) => s.toLowerCase().includes(q));
}

/**
 * 名前が語とどれだけ合うか（小さいほど上）。レジストリの検索は部分一致なので、
 * 「exa」で「apexai」のようなものが先に来る。名前・題がそのものか、語で始まるものを先にする
 */
function matchRank(r: RegistryResult, query: string): number {
  const q = normalizeQuery(query);
  if (!q) return 0;
  const head = "option" in r ? r.option : r;
  const names = [normalizeQuery(head.title), toServerName(head.id)];
  if (names.some((n) => n === q)) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  return 2;
}

/** 一覧に出す件数の上限 */
export const REGISTRY_SHOWN = 50;

/**
 * 一覧に出す順: 公開元が「語.com」か GitHub の「語」のもの → 繋げるもの → パソコンの中で動かせるもの → 詳しい設定が要るもの → まだ扱えないもの。
 * それぞれの中は名前が語に合うものを先に、あとは届いた順。公開元が廃止としたものは最後
 */
export function toRegistryResults(raws: readonly unknown[], query = ""): RegistryResult[] {
  const rank = { remote: 0, local: 1, "needs-local": 2, unsupported: 3 } as const;
  const q = normalizeQuery(query);
  const seen = new Set<string>();
  const out: RegistryResult[] = [];
  for (const raw of raws) {
    // 1 件の形が崩れていても、一覧全体は落とさない（その 1 件を飛ばす）
    let r: RegistryResult | null = null;
    try {
      r = toRegistryResult(raw);
    } catch {
      r = null;
    }
    if (!r) continue;
    const id = "option" in r ? r.option.id : r.id;
    if (seen.has(id) || matchesOnlyGithubPrefix(r, q)) continue;
    seen.add(id);
    out.push(r);
  }
  return out
    .map((r, i) => ({
      r,
      i,
      d: r.deprecated ? 1 : 0,
      p: isPublisherMatch("option" in r ? r.option.id : r.id, q) ? 0 : 1,
      m: matchRank(r, query),
    }))
    .sort((a, b) => a.d - b.d || a.p - b.p || rank[a.r.kind] - rank[b.r.kind] || a.m - b.m || a.i - b.i)
    .map(({ r }) => r);
}

/** 1 件の名前（公式 Registry の name。例: io.github.antvis/mcp-server-chart） */
export function registryResultId(r: RegistryResult): string {
  return "option" in r ? r.option.id : r.id;
}

/**
 * 説明の言葉か（「図を書くもの」など）。Registry の名前は英字・数字・記号だけなので、
 * それ以外の文字を含む言葉は名前の検索に流しても当たらない。英語の数語（google drive）は
 * 名前として探す（- でつないで当たることが多い）。当たらなかったときだけ AI に回す
 */
export function isDescriptiveQuery(query: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[^\x00-\x7F]/.test(query.trim());
}

/** 英語の数語か（名前で探して 0 件なら、Enter で AI に言い換えて探す） */
export function isMultiWordQuery(query: string): boolean {
  return /\s/.test(query.trim());
}

/**
 * いくつかの語で探した結果を 1 つの一覧にする。語ごとに並べ方（toRegistryResults）を
 * 済ませたものを受け取り、各語の上位から順に 1 件ずつ取る（1 語の結果だけで埋まらないように）。
 * 同じものは 1 度だけ。exclude（上に別に出す選んだ候補）は入れない
 */
export function mergeTermResults(perTerm: readonly (readonly RegistryResult[])[], exclude: ReadonlySet<string> = new Set()): RegistryResult[] {
  const seen = new Set(exclude);
  const out: RegistryResult[] = [];
  const longest = Math.max(0, ...perTerm.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const list of perTerm) {
      const r = list[i];
      if (!r) continue;
      const id = registryResultId(r);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(r);
    }
  }
  return out;
}

/** 必須の欄が埋まっているか（固定値の欄は埋まっているとみなす） */
export function hasRequiredValues(option: ConnectOption, values: Record<string, string>): boolean {
  return option.fields.every((f) => !f.required || f.fixed !== undefined || (ownGet(values, f.header) ?? "").trim() !== "");
}

/** 入れた値から登録する 1 件を作る。空の欄は送らない */
export function buildRemoteEntry(
  option: ConnectOption,
  values: Record<string, string>,
  id: string,
  serverName: string = option.serverName,
): McpRemoteServer {
  let apiKey: string | undefined;
  const headers: Record<string, string> = {};
  for (const f of option.fields) {
    const v = (f.fixed ?? ownGet(values, f.header)! ?? "").trim();
    if (!v) continue;
    // Bearer 以外の方式（Basic など）を貼られたら、そのまま Authorization に入れる
    if (f.bearer && !/^(basic|token|digest)\s/i.test(v)) apiKey = v.replace(/^Bearer\s+/i, "");
    else ownSet(headers, f.header, v);
  }
  return {
    type: "remote",
    id,
    name: serverName,
    url: option.url,
    transport: option.transport,
    ...(apiKey ? { apiKey } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    enabled: true,
    ...(option.approvalFreeTools?.length ? { approvalFreeTools: [...option.approvalFreeTools] } : {}),
  };
}
