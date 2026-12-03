// 外部ツール（MCP サーバー）を選んでつなぐまでの流れ。
//
// 1. McpPickView で厳選の接続先を選ぶか、公式レジストリを探して選ぶ
// 2. McpKeyView でキーなど要る欄だけを埋める
//    （このパソコンの中で動かすパッケージなら McpLocalView: 実行ファイルを探す → 環境変数 →
//    実行するコマンドを見せて確認）
// 3. 「つないで確かめる」で握手（接続テスト）を通し、通ったものだけを登録する
//
// 検索・接続テスト・登録は設定画面（modal.tsx）の経路を props で受けて使う。

import { useState } from "react";
import { useLocale } from "../../../i18n";
import type { McpServerEntry } from "../store";
import { confirmStdioCommands } from "../confirm-stdio";
import { CURATED_SERVERS, checkCuratedKey, curatedText, curatedToOption, type CuratedServer } from "./catalog";
import { McpKeyView, McpPickView, type McpKeyPhase, type RegistrySearchState } from "./McpConnectView";
import { McpLocalView, type McpRuntimeState } from "./McpLocalView";
import {
  buildLocalEntry,
  buildRemoteEntry,
  hasRequiredLocalValues,
  hasRequiredValues,
  toRegistryResults,
  type ConnectOption,
  type LocalOption,
} from "./registry";

/** パッケージの初回取得（npx / uvx）を待つ長さ。sidecar 側の上限と同じ 180 秒 */
export const LOCAL_TEST_TIMEOUT_MS = 180_000;

export type McpConnectFlowProps = {
  existingNames: readonly string[];
  /** 公式レジストリを探す（中身は API の servers 配列のまま返す） */
  searchRegistry: (query: string) => Promise<unknown[]>;
  /** 握手して道具の数を返す。通らなければ理由 */
  testServer: (
    entry: McpServerEntry,
    opts?: { timeoutMs?: number },
  ) => Promise<{ ok: true; count: number } | { ok: false; message: string }>;
  /** npx / uvx の場所（見つからなければ null） */
  getRuntimes: () => Promise<{ npx: string | null; uvx: string | null }>;
  /** 握手の通った 1 件を登録する */
  onAdded: (entry: McpServerEntry, toolCount: number) => void;
  onAdvanced: () => void;
  onCancel: () => void;
  openExternal: (url: string) => void;
};

/** 同じ名前が登録済みなら -2, -3 … を付ける（登録は名前で置き換えるので、別物を上書きしない） */
function uniqueName(base: string, existing: readonly string[]): string {
  if (!existing.includes(base)) return base;
  for (let i = 2; ; i++) {
    const name = `${base}-${i}`;
    if (!existing.includes(name)) return name;
  }
}

export function McpConnectFlow({
  existingNames,
  searchRegistry,
  testServer,
  getRuntimes,
  onAdded,
  onAdvanced,
  onCancel,
  openExternal,
}: McpConnectFlowProps) {
  const { locale } = useLocale();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<RegistrySearchState>({ kind: "idle" });
  const [selected, setSelected] = useState<{ option: ConnectOption; signupUrl?: string; keyCheckUrl?: string } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<McpKeyPhase>({ kind: "idle" });
  // このパソコンの中で動かすパッケージ（npm / PyPI）
  const [local, setLocal] = useState<LocalOption | null>(null);
  const [runtime, setRuntime] = useState<McpRuntimeState>({ kind: "checking" });
  const [runtimePath, setRuntimePath] = useState<string | null>(null);

  const checkRuntime = async (option: LocalOption) => {
    setRuntime({ kind: "checking" });
    try {
      const found = (await getRuntimes())[option.runtime];
      setRuntimePath(found);
      setRuntime(found ? { kind: "found" } : { kind: "missing" });
    } catch {
      setRuntimePath(null);
      setRuntime({ kind: "missing" });
    }
  };

  const pickLocal = (option: LocalOption) => {
    setLocal(option);
    setValues({});
    setPhase({ kind: "idle" });
    void checkRuntime(option);
  };

  const connectLocal = async () => {
    if (!local || !runtimePath) return;
    const entry = buildLocalEntry(local, values, runtimePath, crypto.randomUUID(), uniqueName(local.serverName, existingNames));
    // 実行されるコマンドを見せて確かめる。断られたら何もしない
    // 秘密でない環境変数は値も見せる（秘密のものは名前だけ）
    const visibleEnv = local.envFields.filter((f) => !f.secret && entry.env && f.name in entry.env).map((f) => f.name);
    if (!(await confirmStdioCommands([entry], { visibleEnv }))) return;
    // 初回はパッケージを取ってくるので長く待つ
    setPhase({ kind: "testing" });
    const result = await testServer(entry, { timeoutMs: LOCAL_TEST_TIMEOUT_MS });
    if (!result.ok) {
      setPhase({ kind: "error", message: result.message });
      return;
    }
    onAdded(entry, result.count);
  };

  const pick = (option: ConnectOption, signupUrl?: string, keyCheckUrl?: string) => {
    setSelected({ option, signupUrl, keyCheckUrl });
    setValues({});
    setPhase({ kind: "idle" });
  };

  const runSearch = async () => {
    const q = query.trim();
    if (!q) return;
    setSearch({ kind: "loading" });
    try {
      setSearch({ kind: "done", results: toRegistryResults(await searchRegistry(q), q) });
    } catch {
      setSearch({ kind: "error" });
    }
  };

  const connect = async () => {
    if (!selected) return;
    const entry = buildRemoteEntry(
      selected.option,
      values,
      crypto.randomUUID(),
      uniqueName(selected.option.serverName, existingNames),
    );
    setPhase({ kind: "testing" });
    // 握手はキーが違っても通ることがあるので、確かめる口のある接続先は先にキーを見る
    if (selected.keyCheckUrl && entry.apiKey) {
      if ((await checkCuratedKey(selected.keyCheckUrl, entry.apiKey)) === "invalid") {
        setPhase({ kind: "invalidKey" });
        return;
      }
    }
    const result = await testServer(entry);
    if (!result.ok) {
      setPhase({ kind: "error", message: result.message });
      return;
    }
    onAdded(entry, result.count);
  };

  if (local) {
    return (
      <McpLocalView
        option={local}
        runtime={runtime}
        values={values}
        phase={phase}
        canConnect={hasRequiredLocalValues(local, values)}
        onValueChange={(name, value) => {
          setValues((prev) => ({ ...prev, [name]: value }));
          if (phase.kind === "error") setPhase({ kind: "idle" });
        }}
        onOpenUrl={openExternal}
        onBack={() => setLocal(null)}
        onConnect={() => void connectLocal()}
        onRecheck={() => void checkRuntime(local)}
      />
    );
  }

  if (selected) {
    return (
      <McpKeyView
        option={selected.option}
        signupUrl={selected.signupUrl}
        values={values}
        phase={phase}
        canConnect={hasRequiredValues(selected.option, values)}
        onValueChange={(header, value) => {
          setValues((prev) => ({ ...prev, [header]: value }));
          if (phase.kind === "error" || phase.kind === "invalidKey") setPhase({ kind: "idle" });
        }}
        onOpenUrl={openExternal}
        onBack={() => setSelected(null)}
        onConnect={() => void connect()}
      />
    );
  }

  return (
    <McpPickView
      curated={CURATED_SERVERS.map((server) => ({ server, text: curatedText(server, locale) }))}
      query={query}
      search={search}
      existingNames={existingNames}
      onQueryChange={setQuery}
      onSearch={() => void runSearch()}
      onPickCurated={(server: CuratedServer) => pick(curatedToOption(server, locale), server.signupUrl, server.keyCheckUrl)}
      onPickRegistry={(option) => pick(option)}
      onPickLocal={pickLocal}
      onOpenUrl={openExternal}
      onAdvanced={onAdvanced}
      onCancel={onCancel}
    />
  );
}
