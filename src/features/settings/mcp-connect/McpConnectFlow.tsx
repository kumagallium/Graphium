// 外部ツール（MCP サーバー）を選んでつなぐまでの流れ。
//
// 1. McpPickView で厳選の接続先を選ぶか、公式レジストリを探して選ぶ
// 2. McpKeyView でキーなど要る欄だけを埋める
//    （このパソコンの中で動かすパッケージなら McpLocalView: 実行ファイルを探す → 環境変数 →
//    実行するコマンドを見せて確認）
// 3. 「つないで確かめる」で握手（接続テスト）を通し、通ったものだけを登録する
//
// 検索・接続テスト・登録は設定画面（modal.tsx）の経路を props で受けて使う。

import { secureMcpEntry } from "../secure-mcp-entry";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../../i18n";
import type { McpServerEntry } from "../store";
import { confirmStdioCommands } from "../confirm-stdio";
import { CURATED_SERVERS, checkCuratedKey, curatedText, curatedToOption, type CuratedServer } from "./catalog";
import { McpKeyView, McpPickView, type McpKeyPhase, type RegistrySearchState } from "./McpConnectView";
import { McpLocalView, type McpRuntimeState, type McpUvInstallState } from "./McpLocalView";
import {
  buildLocalEntry,
  buildRemoteEntry,
  hasRequiredLocalValues,
  hasRequiredValues,
  REGISTRY_SHOWN,
  toRegistryResults,
  type ConnectOption,
  type LocalOption,
  type RegistryResult,
  type RegistrySearchResponse,
} from "./registry";

/** パッケージの初回取得（npx / uvx）を待つ長さ。sidecar 側の上限と同じ 180 秒 */
export const LOCAL_TEST_TIMEOUT_MS = 180_000;

/** Graphium 専用 uv の取得の状態（サーバーの GET /api/mcp/runtimes の uv） */
export type McpRuntimeUvStatus = {
  installable: boolean;
  installing: boolean;
  install: { received: number; total: number } | null;
  installError: string | null;
};

/** 取得の進み具合を読む間隔（Copilot の取得と同じ） */
export const UV_POLL_MS = 500;

/** 打ち終わりを待ってから探す間隔。1 文字ごとに外へ問い合わせないため */
export const SEARCH_DEBOUNCE_MS = 300;
/** 公式レジストリが受ける最短の文字数（これより短いと 422 が返る） */
const SEARCH_MIN_CHARS = 3;

/** レジストリへ送る形。名前の部分一致で探す作りで、空白を含む言葉では何も返らないので「-」にそろえる */
function toSearchTerm(query: string): string {
  return query.trim().replace(/\s+/g, "-");
}
const searchable = (term: string) => [...term].length >= SEARCH_MIN_CHARS;

export type McpConnectFlowProps = {
  existingNames: readonly string[];
  /** 公式レジストリを探す（中身は API の servers 配列のまま返す） */
  searchRegistry: (query: string) => Promise<RegistrySearchResponse>;
  /** 握手して道具の数を返す。通らなければ理由 */
  testServer: (
    entry: McpServerEntry,
    opts?: { timeoutMs?: number },
  ) => Promise<{ ok: true; count: number } | { ok: false; message: string }>;
  /** npx / uvx の場所（見つからなければ null） */
  getRuntimes: () => Promise<{ npx: string | null; uvx: string | null; uv?: McpRuntimeUvStatus }>;
  /** Graphium 専用の uv の取得を始める（進捗は getRuntimes の uv で読む） */
  installUv: () => Promise<void>;
  /** 取得をやめる */
  cancelUvInstall: () => Promise<void>;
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
  installUv,
  cancelUvInstall,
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
  const [uvInstall, setUvInstall] = useState<McpUvInstallState>({ kind: "unavailable" });

  const checkRuntime = async (option: LocalOption) => {
    setRuntime({ kind: "checking" });
    try {
      const runtimes = await getRuntimes();
      const found = runtimes[option.runtime];
      setRuntimePath(found);
      setRuntime(found ? { kind: "found" } : { kind: "missing" });
      // uv が無く、このパソコン用の配布物があるときだけ「uv を入れる」を出す
      const uv = runtimes.uv;
      if (!found && option.runtime === "uvx" && uv?.installable) {
        setUvInstall(
          uv.installing
            ? { kind: "installing", received: uv.install?.received ?? 0, total: uv.install?.total ?? 0 }
            : { kind: "ready" },
        );
      } else {
        setUvInstall({ kind: "unavailable" });
      }
    } catch {
      setRuntimePath(null);
      setRuntime({ kind: "missing" });
      setUvInstall({ kind: "unavailable" });
    }
  };

  const startUvInstall = async () => {
    setUvInstall({ kind: "installing", received: 0, total: 0 });
    try {
      await installUv();
    } catch (e) {
      setUvInstall({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const cancelUv = async () => {
    try {
      await cancelUvInstall();
    } catch {
      /* 次の読み取りで状態が分かる */
    }
  };

  // 取得中は 500ms ごとに状態を読む。見つかったら自動で次へ、失敗したらメッセージ、やめたら元の表示
  const uvInstalling = uvInstall.kind === "installing" && local?.runtime === "uvx";
  useEffect(() => {
    if (!uvInstalling) return;
    let cancelled = false;
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      getRuntimes()
        .then((runtimes) => {
          if (cancelled) return;
          if (runtimes.uvx) {
            setRuntimePath(runtimes.uvx);
            setRuntime({ kind: "found" });
            setUvInstall({ kind: "unavailable" });
          } else if (runtimes.uv?.installing) {
            setUvInstall({ kind: "installing", received: runtimes.uv.install?.received ?? 0, total: runtimes.uv.install?.total ?? 0 });
          } else if (runtimes.uv?.installError) {
            setUvInstall({ kind: "error", message: runtimes.uv.installError });
          } else {
            setUvInstall({ kind: "ready" });
          }
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    }, UV_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [uvInstalling, getRuntimes]);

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

  // 検索: 打ち終わって少し待つと自動で探す。Enter とボタンは待たずに探す
  const [composing, setComposing] = useState(false);
  const searchSeq = useRef(0);
  const searched = useRef<string | null>(null);
  const found = useRef(new Map<string, { results: RegistryResult[]; more: boolean }>());
  const term = toSearchTerm(query);

  const runSearch = async (q: string) => {
    if (!searchable(q)) return;
    // 後から打った言葉の結果だけを出す（前の問い合わせが遅れて返っても捨てる）
    const seq = ++searchSeq.current;
    searched.current = q;
    const known = found.current.get(q);
    if (known) {
      setSearch({ kind: "done", ...known });
      return;
    }
    // 探している間も、前の候補は出したままにする（一覧がちらつかないように）
    setSearch((prev) => ({ kind: "loading", results: prev.kind === "done" || prev.kind === "loading" ? prev.results : undefined }));
    try {
      const { servers, more } = await searchRegistry(q);
      const all = toRegistryResults(servers, q);
      const hit = { results: all.slice(0, REGISTRY_SHOWN), more: more || all.length > REGISTRY_SHOWN };
      found.current.set(q, hit);
      if (seq === searchSeq.current) setSearch({ kind: "done", ...hit });
    } catch {
      if (seq === searchSeq.current) {
        searched.current = null;
        setSearch({ kind: "error" });
      }
    }
  };

  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  useEffect(() => {
    // 日本語などの変換中の文字では探さない
    if (composing) return;
    if (!searchable(term)) {
      searchSeq.current++;
      searched.current = null;
      setSearch({ kind: "idle" });
      return;
    }
    if (searched.current === term) return;
    const timer = setTimeout(() => {
      // 待っている間に Enter で探し終えていたら、もう一度は探さない
      if (searched.current !== term) void runSearchRef.current(term);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term, composing]);

  const connect = async () => {
    if (!selected) return;
    const built = buildRemoteEntry(
      selected.option,
      values,
      crypto.randomUUID(),
      uniqueName(selected.option.serverName, existingNames),
    );
    let entry = built;
    if (__GRAPHIUM_IN_PROCESS_CORE__) {
      try {
        const secured = await secureMcpEntry(built);
        if (!secured || secured.type !== "remote") return;
        entry = secured;
      } catch (e) {
        setPhase({ kind: "error", message: e instanceof Error ? e.message : String(e) });
        return;
      }
    }
    setPhase({ kind: "testing" });
    // 握手はキーが違っても通ることがあるので、確かめる口のある接続先は先にキーを見る
    if (!__GRAPHIUM_IN_PROCESS_CORE__ && selected.keyCheckUrl && entry.apiKey) {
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
        uvInstall={uvInstall}
        values={values}
        phase={phase}
        canConnect={hasRequiredLocalValues(local, values)}
        onValueChange={(name, value) => {
          setValues((prev) => ({ ...prev, [name]: value }));
          if (phase.kind === "error") setPhase({ kind: "idle" });
        }}
        onOpenUrl={openExternal}
        onBack={() => {
          setLocal(null);
          setUvInstall({ kind: "unavailable" });
        }}
        onConnect={() => void connectLocal()}
        onRecheck={() => void checkRuntime(local)}
        onInstallUv={() => void startUvInstall()}
        onCancelUvInstall={() => void cancelUv()}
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
      canSearch={searchable(term)}
      onComposingChange={setComposing}
      onSearch={() => void runSearch(term)}
      onPickCurated={(server: CuratedServer) => pick(curatedToOption(server, locale), server.signupUrl, server.keyCheckUrl)}
      onPickRegistry={(option) => pick(option)}
      onPickLocal={pickLocal}
      onOpenUrl={openExternal}
      onAdvanced={onAdvanced}
      onCancel={onCancel}
    />
  );
}
