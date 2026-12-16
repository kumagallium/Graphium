// 外部ツール（MCP サーバー）をつなぐ画面。ストーリー

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useLocale } from "../../../i18n";
import { CURATED_SERVERS, curatedText, curatedToOption } from "./catalog";
import { McpKeyView, McpPickView, type McpKeyViewProps, type McpPickViewProps } from "./McpConnectView";
import { McpLocalView, type McpLocalViewProps } from "./McpLocalView";
import { toRegistryResults, type LocalOption } from "./registry";

const frame = (Story: () => React.ReactElement) => (
  <div className="w-[560px] rounded-lg border border-primary/30 bg-primary/5 p-4">
    <Story />
  </div>
);

const meta: Meta = {
  title: "Molecules/McpConnect",
  decorators: [frame],
};
export default meta;

const noop = () => {};
const pickArgs = {
  query: "",
  search: { kind: "idle" as const },
  existingNames: [],
  onQueryChange: noop,
  canSearch: true,
  onComposingChange: noop,
  onSearch: noop,
  onPickCurated: noop,
  onPickRegistry: noop,
  onPickLocal: noop,
  onOpenUrl: noop,
  onAdvanced: noop,
  onCancel: noop,
};

// 2026-11-04 に公式レジストリが返した形を縮めたもの
const results = toRegistryResults([
  { server: { name: "io.github.tavily-ai/tavily-mcp", title: "Tavily", description: "Search the web with Tavily.", packages: [{ registryType: "npm", identifier: "tavily-mcp", transport: { type: "stdio" } }] } },
  // パソコンで動かすパッケージ型の実例（2026-12-02 に公式レジストリが返した形）
  { server: { name: "io.github.chempane/chempane", title: "chempane", description: "Interactive chemistry panels for structures, 3D models, proteins, mechanisms, spectra and lab plots.", version: "0.12.0", packages: [{ registryType: "pypi", identifier: "chempane", version: "0.12.0", transport: { type: "stdio" } }] } },
  { server: { name: "ai.exa/exa", title: "Exa", description: "Search the web for any topic and get clean, ready-to-use content.", websiteUrl: "https://exa.ai", remotes: [{ type: "streamable-http", url: "https://mcp.exa.ai/mcp" }] } },
  { server: { name: "io.github.pipeworx-io/tavily", title: "Tavily", description: "Tavily MCP — wraps the Tavily API (tavily.com)", remotes: [{ type: "streamable-http", url: "https://gateway.pipeworx.io/tavily/mcp" }] } },
]);

/** 厳選の接続先の説明は画面の言語で出す（マニュアルの図は英語で撮る） */
function Pick(props: Partial<McpPickViewProps>) {
  const { locale } = useLocale();
  const curated = CURATED_SERVERS.map((server) => ({ server, text: curatedText(server, locale) }));
  return <McpPickView {...pickArgs} curated={curated} {...props} />;
}

/** 1 枚目: 厳選の接続先と、まだ探していない検索欄 */
export const PickStart: StoryObj = { render: () => <Pick /> };

/** 1 枚目: 公式レジストリを探したところ（繋げるもの → このパソコンで動かすもの → 詳しい設定が要るものの順） */
export const PickSearched: StoryObj = {
  render: () => <Pick query="search" search={{ kind: "done", results, more: true }} />,
};

/** 1 枚目: Tavily は追加済み */
export const PickAdded: StoryObj = { render: () => <Pick existingNames={["tavily"]} /> };

const tavily = CURATED_SERVERS.find((s) => s.id === "tavily")!;
const keyArgs = {
  signupUrl: tavily.signupUrl,
  values: {},
  phase: { kind: "idle" as const },
  canConnect: false,
  onValueChange: noop,
  onOpenUrl: noop,
  onBack: noop,
  onConnect: noop,
};

/** 厳選の接続先（Tavily）のキーの画面。説明は画面の言語で出す */
function Key(props: Partial<McpKeyViewProps>) {
  const { locale } = useLocale();
  return <McpKeyView {...keyArgs} option={curatedToOption(tavily, locale)} {...props} />;
}

/** 2 枚目: キーを貼る前 */
export const KeyStart: StoryObj = { render: () => <Key /> };

/** 2 枚目: 確かめている途中 */
export const KeyTesting: StoryObj = {
  render: () => <Key values={{ Authorization: "tvly-xxxxxxxx" }} canConnect phase={{ kind: "testing" }} />,
};

/** 2 枚目: つながらなかった */
export const KeyError: StoryObj = {
  render: () => (
    <Key values={{ Authorization: "tvly-xxxxxxxx" }} canConnect phase={{ kind: "error", message: "Connection timeout" }} />
  ),
};

/** 2 枚目: 確かめる口でキーが違うと分かった */
export const KeyInvalid: StoryObj = {
  render: () => <Key values={{ Authorization: "tvly-wrong" }} canConnect phase={{ kind: "invalidKey" }} />,
};

/** 2 枚目: キーの要らない接続先（公式レジストリの Exa） */
export const KeyNotNeeded: StoryObj = {
  render: () => {
    const exa = results.find((r) => r.kind === "remote");
    return exa?.kind === "remote" ? <Key option={exa.option} signupUrl={undefined} canConnect /> : <></>;
  },
};

// --- このパソコンの中で動かすパッケージ（npm / PyPI） ---

const localNpm: LocalOption = {
  id: "io.github.example/search-tools",
  title: "Search Tools",
  description: "Web search from your own computer.",
  publisher: "github.com/example",
  serverName: "search-tools",
  runtime: "npx",
  registryType: "npm",
  args: ["-y", "search-tools-mcp@1.2.0"],
  envFields: [],
};
const localPypi: LocalOption = {
  ...localNpm,
  title: "Chempane",
  id: "io.github.example/chempane",
  serverName: "chempane",
  runtime: "uvx",
  registryType: "pypi",
  args: ["chempane==0.12.0"],
};
const localWithEnv: LocalOption = {
  ...localNpm,
  envFields: [
    { name: "SEARCH_API_KEY", description: "API key for the search service.", required: true, secret: true, placeholder: "sk-…" },
    { name: "SEARCH_REGION", description: "Region to search in.", required: false, secret: false, default: "jp" },
  ],
};
const localArgs = {
  runtime: { kind: "found" as const },
  uvInstall: { kind: "unavailable" as const },
  values: {},
  phase: { kind: "idle" as const },
  canConnect: true,
  onValueChange: noop,
  onOpenUrl: noop,
  onBack: noop,
  onConnect: noop,
  onRecheck: noop,
  onInstallUv: noop,
  onCancelUvInstall: noop,
};
function Local(props: Partial<McpLocalViewProps> & Pick<McpLocalViewProps, "option">) {
  return <McpLocalView {...localArgs} {...props} />;
}

/** パッケージ型: 確認の前（実行ファイルがあり、環境変数も無い。押すと実行するコマンドを見せる） */
export const LocalBeforeConfirm: StoryObj = { render: () => <Local option={localNpm} /> };

/** パッケージ型: 環境変数の欄（必須のキー + 初期値のある任意の欄） */
export const LocalEnvFields: StoryObj = {
  render: () => <Local option={localWithEnv} canConnect={false} />,
};

/** パッケージ型: Node.js が無いとき（入れ方のページを案内するだけ） */
export const LocalMissingNode: StoryObj = { render: () => <Local option={localNpm} runtime={{ kind: "missing" }} /> };

/** パッケージ型: uv が無いとき */
export const LocalMissingUv: StoryObj = { render: () => <Local option={localPypi} runtime={{ kind: "missing" }} /> };

/** パッケージ型: uv が無く、Graphium 専用の uv を入れられるとき（主ボタン「uv を入れる」） */
export const LocalMissingUvInstallable: StoryObj = {
  render: () => <Local option={localPypi} runtime={{ kind: "missing" }} uvInstall={{ kind: "ready" }} />,
};

/** パッケージ型: uv を取得している途中（進捗とやめる） */
export const LocalUvInstalling: StoryObj = {
  render: () => (
    <Local option={localPypi} runtime={{ kind: "missing" }} uvInstall={{ kind: "installing", received: 6_200_000, total: 14_775_736 }} />
  ),
};

/** パッケージ型: uv の取得に失敗（理由と再試行） */
export const LocalUvInstallFailed: StoryObj = {
  render: () => (
    <Local option={localPypi} runtime={{ kind: "missing" }} uvInstall={{ kind: "error", message: "Download failed (HTTP 503)" }} />
  ),
};

/** パッケージ型: 確かめている途中（初回は 1〜2 分かかる案内つき） */
export const LocalTesting: StoryObj = {
  render: () => <Local option={localNpm} phase={{ kind: "testing" }} />,
};

/** パッケージ型: つながらなかった */
export const LocalError: StoryObj = {
  render: () => <Local option={localNpm} phase={{ kind: "error", message: "Connection timeout" }} />,
};
