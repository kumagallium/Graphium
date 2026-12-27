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
import {
  CURATED_SERVERS,
  MCP_PURPOSES,
  MCP_PURPOSES_CHECKED_AT,
  checkCuratedKey,
  curatedText,
  curatedToOption,
  purposeLabel,
  type CuratedServer,
  type McpPurpose,
} from "./catalog";
import { McpKeyView, McpPickView, type McpKeyPhase, type RegistrySearchState, type SearchHit } from "./McpConnectView";
import { McpLocalView, type McpRuntimeState, type McpUvInstallState } from "./McpLocalView";
import {
  buildLocalEntry,
  buildRemoteEntry,
  hasRequiredLocalValues,
  hasRequiredValues,
  isDescriptiveQuery,
  isMultiWordQuery,
  mergeTermResults,
  REGISTRY_SHOWN,
  registryResultId,
  toRegistryResults,
  type ConnectOption,
  type LocalOption,
  type RegistryResult,
  type RegistrySearchResponse,
} from "./registry";
import { ownHas } from "../../../lib/own-table";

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
  /**
   * 公式レジストリを探す（中身は API の servers 配列のまま返す）。
   * exact は語を言い換えず名前そのもので聞く（用途の入口で選んだ候補を引く）
   */
  searchRegistry: (query: string, opts?: { exact?: boolean }) => Promise<RegistrySearchResponse>;
  /**
   * 説明の言葉（「図を書くもの」など）を、名前に出やすい英語の語に AI で言い換える。
   * 無ければ説明の言葉では探さない（AI の設定を案内する）
   */
  suggestTerms?: (query: string) => Promise<{ terms: string[] } | { error: "no-model" | "failed" }>;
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
  suggestTerms,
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
    const visibleEnv = local.envFields.filter((f) => !f.secret && entry.env && ownHas(entry.env, f.name)).map((f) => f.name);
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

  // 検索: 打ち終わって少し待つと自動で探す。Enter とボタンは待たずに探す。
  // 説明の言葉（「図を書くもの」など）は名前に当たらないので自動では探さず、Enter で AI に
  // 名前の語へ言い換えてもらってから探す（AI のクレジットを打つたびに使わないように）。
  // 用途のボタンは、選んだ候補と決まった語で探す（AI は使わない）
  const [composing, setComposing] = useState(false);
  const searchSeq = useRef(0);
  /** 最後に探した言葉（名前ならそのまま、説明の言葉なら ai: を付ける） */
  const searched = useRef<string | null>(null);
  const found = useRef(new Map<string, SearchHit>());
  const term = toSearchTerm(query);
  const descriptive = isDescriptiveQuery(query);
  // 英語の数語を名前で探して 0 件だった（Enter で AI に言い換えて探せる）
  const describable =
    !descriptive &&
    isMultiWordQuery(query) &&
    search.kind === "done" &&
    !search.via &&
    search.results.length === 0 &&
    searched.current === term;

  /** いくつかの語で探して 1 つの一覧にする。exclude は上に別に出す選んだ候補 */
  const searchTerms = async (terms: readonly string[], exclude: ReadonlySet<string> = new Set()) => {
    const pages = await Promise.allSettled(terms.map((t) => searchRegistry(t)));
    const ok = pages.flatMap((p, i) => (p.status === "fulfilled" ? [{ term: terms[i], ...p.value }] : []));
    if (terms.length > 0 && ok.length === 0) throw new Error("registry");
    const all = mergeTermResults(
      ok.map((p) => toRegistryResults(p.servers, p.term)),
      exclude,
    );
    return {
      results: all.slice(0, REGISTRY_SHOWN),
      more: ok.length < terms.length || ok.some((p) => p.more) || all.length > REGISTRY_SHOWN,
    };
  };

  /** 選んだ候補を名前そのもので引く。見つからないもの（Registry から消えた等）は飛ばす */
  const fetchPicks = async (names: readonly string[]): Promise<RegistryResult[]> => {
    const pages = await Promise.allSettled(names.map((n) => searchRegistry(n, { exact: true })));
    return names.flatMap((n, i) => {
      const p = pages[i];
      if (p.status !== "fulfilled") return [];
      const hit = toRegistryResults(p.value.servers, n).find((r) => registryResultId(r) === n);
      return hit ? [hit] : [];
    });
  };

  /**
   * 探して出す。後から始めた検索の結果だけを出す（前の問い合わせが遅れて返っても捨てる）。
   * 同じ key は覚えた結果を出す（説明の言葉なら AI を呼び直さない）
   */
  const run = async (key: string, work: () => Promise<SearchHit | "noModel" | "aiFailed">) => {
    const seq = ++searchSeq.current;
    searched.current = key;
    const known = found.current.get(key);
    if (known) {
      setSearch({ kind: "done", ...known });
      return;
    }
    // 探している間も、前の候補は出したままにする（一覧がちらつかないように）
    setSearch((prev) =>
      prev.kind === "done" || prev.kind === "loading"
        ? { kind: "loading", results: prev.results, picks: prev.picks, via: prev.via }
        : { kind: "loading" },
    );
    try {
      const hit = await work();
      if (hit === "noModel" || hit === "aiFailed") {
        // 覚えない（AI の設定を直したら、同じ言葉でもう一度試せるように）
        searched.current = null;
        if (seq === searchSeq.current) setSearch({ kind: hit === "noModel" ? "noModel" : "aiError" });
        return;
      }
      found.current.set(key, hit);
      if (seq === searchSeq.current) setSearch({ kind: "done", ...hit });
    } catch {
      if (seq === searchSeq.current) {
        searched.current = null;
        setSearch({ kind: "error" });
      }
    }
  };

  const runSearch = (q: string) => {
    if (!searchable(q)) return;
    return run(q, async () => {
      const { servers, more } = await searchRegistry(q);
      const all = toRegistryResults(servers, q);
      return { results: all.slice(0, REGISTRY_SHOWN), more: more || all.length > REGISTRY_SHOWN };
    });
  };

  /** 説明の言葉を AI に名前の語へ言い換えてもらい、その語で探す */
  const runDescribed = (q: string) => {
    const text = q.trim();
    if (!text) return;
    if (!suggestTerms) {
      setSearch({ kind: "noModel" });
      return;
    }
    return run(`ai:${text}`, async () => {
      const res = await suggestTerms(text);
      // AI の失敗（キーが切れている等）は、一覧が取れないのとは別に知らせる
      if ("error" in res) return res.error === "no-model" ? "noModel" : "aiFailed";
      const via = { kind: "ai", terms: res.terms } as const;
      if (res.terms.length === 0) return { results: [], more: false, via };
      return { ...(await searchTerms(res.terms)), via };
    });
  };

  const runPurpose = (purpose: McpPurpose) => {
    // 打ちかけの言葉の自動検索が、あとから用途の結果を上書きしないように止める
    return run(`purpose:${purpose.id}`, async () => {
      const picks = await fetchPicks(purpose.picks);
      const rest = await searchTerms(purpose.terms, new Set(picks.map(registryResultId)));
      return { ...rest, picks, via: { kind: "purpose", id: purpose.id, terms: purpose.terms } };
    });
  };

  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  useEffect(() => {
    // 日本語などの変換中の文字では探さない
    if (composing) return;
    if (descriptive) {
      // 説明の言葉は Enter を待つ。言い換えて探し終えた言葉なら、結果をそのまま出しておく
      if (searched.current === `ai:${query.trim()}`) return;
      searchSeq.current++;
      searched.current = null;
      setSearch({ kind: "describe" });
      return;
    }
    if (!searchable(term)) {
      // 空にしただけなら、用途のボタンで出した結果は残す
      if (term === "" && searched.current?.startsWith("purpose:")) return;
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
    // query は descriptive と term に含まれる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, composing, descriptive]);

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
        // レジストリが値まで決めている欄は秘密でないので、入力し直してもらわず平文のまま
        const published = Object.fromEntries(
          selected.option.fields.flatMap((f) => (f.fixed === undefined ? [] : [[f.header, f.fixed.trim()]])),
        );
        const secured = await secureMcpEntry(built, published);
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
      purposes={MCP_PURPOSES.map((p) => ({ id: p.id, label: purposeLabel(p, locale) }))}
      purposesCheckedAt={MCP_PURPOSES_CHECKED_AT}
      canSearch={descriptive ? query.trim() !== "" : searchable(term)}
      onComposingChange={setComposing}
      onSearch={() => void (descriptive || describable ? runDescribed(query) : runSearch(term))}
      canDescribe={describable && suggestTerms !== undefined}
      onPickPurpose={(id) => {
        const purpose = MCP_PURPOSES.find((p) => p.id === id);
        if (purpose) void runPurpose(purpose);
      }}
      onPickCurated={(server: CuratedServer) => pick(curatedToOption(server, locale), server.signupUrl, server.keyCheckUrl)}
      onPickRegistry={(option) => pick(option)}
      onPickLocal={pickLocal}
      onOpenUrl={openExternal}
      onAdvanced={onAdvanced}
      onCancel={onCancel}
    />
  );
}
