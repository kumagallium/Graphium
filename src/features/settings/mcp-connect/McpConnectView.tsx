// 外部ツール（MCP サーバー）をつなぐ画面。「外部ツールを追加」の最初の 1 枚と、キーの 1 枚。
//
// JSON やコマンドから始めず、「何をつなぐか」を選んでキーを貼るだけにする。
// - 上: Graphium が確かめた厳選の接続先
// - 中: 公式 MCP Registry を探す。リモートで繋がるものと、パソコンの中で動かすパッケージ
//   （npm / PyPI）に「設定する」を出し、入力が要る設定のものは理由を添えて並べるだけにする
// - 下: 今の JSON・手入力・レジストリのフォーム（詳しい人の使い方は変えない）
//
// 見た目だけの部品。検索・接続テストの状態は props で受けて描くだけ。

import { ApiKeyInput } from "../ApiKeyInput";
import { AlertCircle, ChevronLeft, ExternalLink, Loader2, Search } from "lucide-react";
import { Input } from "@ui/form-field";
import { useT } from "../../../i18n";
import { sanitizeForDisplay as clip } from "../mcp-command-confirm";
import { isTauri } from "../../../lib/platform";
import type { CuratedServer, CuratedText } from "./catalog";
import type { ConnectField, ConnectOption, LocalOption, RegistryResult } from "./registry";
import { publisherKind } from "./registry";
import { SETTINGS_CARD_CLASS, SETTINGS_INNER_CARD_CLASS } from "../SettingsGroup";
import { ownGet } from "../../../lib/own-table";

const primaryButton =
  "shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50";
const linkButton = "inline-flex items-center gap-1 text-xs text-primary hover:opacity-80";

/** どう探したか。用途のボタン（選んだ候補と決まった語）か、AI が言い換えた語か */
export type SearchVia =
  | { kind: "purpose"; id: string; terms: readonly string[] }
  | { kind: "ai"; terms: readonly string[] };

/** 探した結果。picks は用途の入口で Graphium が選んだ候補（上に別に出す） */
export type SearchHit = { results: RegistryResult[]; more: boolean; picks?: RegistryResult[]; via?: SearchVia };

export type RegistrySearchState =
  | { kind: "idle" }
  /** 説明の言葉を打っている（Enter で AI に言い換えて探す） */
  | { kind: "describe" }
  /** 説明の言葉で探すのに要る AI が設定されていない */
  | { kind: "noModel" }
  /** AI で言い換えられなかった（キーが切れている・応答が無い等） */
  | { kind: "aiError" }
  /** results などは、前に見つかっていた候補 */
  | ({ kind: "loading" } & Partial<SearchHit>)
  | { kind: "error" }
  /** more: ここに出し切れていないものがある */
  | ({ kind: "done" } & SearchHit);

export type McpPickViewProps = {
  curated: readonly { server: CuratedServer; text: CuratedText }[];
  query: string;
  search: RegistrySearchState;
  /** 用途の入口（「図を描く」など） */
  purposes: readonly { id: string; label: string }[];
  /** 用途の候補を選んだ日（YYYY-MM-DD） */
  purposesCheckedAt?: string;
  /** 登録済みのサーバー名（同じものに「追加済み」を出す） */
  existingNames: readonly string[];
  onQueryChange: (value: string) => void;
  /** 名前で見つからなかった英語の数語を、Enter で AI に言い換えて探せるか */
  canDescribe?: boolean;
  /** 探せる長さになっているか */
  canSearch: boolean;
  /** 日本語などの変換中かどうか（変換中の文字では探さない） */
  onComposingChange: (composing: boolean) => void;
  onSearch: () => void;
  onPickPurpose: (id: string) => void;
  onPickCurated: (server: CuratedServer) => void;
  onPickRegistry: (option: ConnectOption) => void;
  onPickLocal: (option: LocalOption) => void;
  onOpenUrl: (url: string) => void;
  onAdvanced: () => void;
  onCancel: () => void;
};

export function McpPickView({
  curated,
  query,
  search,
  purposes,
  purposesCheckedAt,
  existingNames,
  onQueryChange,
  canSearch,
  canDescribe = false,
  onComposingChange,
  onSearch,
  onPickPurpose,
  onPickCurated,
  onPickRegistry,
  onPickLocal,
  onOpenUrl,
  onAdvanced,
  onCancel,
}: McpPickViewProps) {
  const t = useT();
  const added = (name: string) => existingNames.includes(name);
  const shown: Partial<SearchHit> = search.kind === "done" || search.kind === "loading" ? search : {};
  const results = shown.results ?? [];
  const picks = shown.picks ?? [];
  const via = shown.via;
  const activePurpose = via?.kind === "purpose" ? via.id : null;

  const renderResult = (r: RegistryResult) => {
    const head = "option" in r ? r.option : r;
    return (
      <li key={head.id} className={`flex items-start gap-3 ${SETTINGS_INNER_CARD_CLASS} px-3 py-2`}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-foreground">{clip(head.title, 80)}</p>
          <p className="truncate text-xs text-muted-foreground">
            {t("settings.mcp.connect.publisher", { publisher: clip(head.publisher, 80) })}
          </p>
          {/* 信頼の手がかり: 公開元の確かめ方と最新版の日付（どちらもレジストリの中身だけで分かる） */}
          <p className="text-xs text-muted-foreground">
            {t(publisherKind(head.id) === "github" ? "settings.mcp.connect.verifiedGithub" : "settings.mcp.connect.verifiedDomain")}
            {r.releasedOn && <> · {t("settings.mcp.connect.releasedOn", { date: r.releasedOn })}</>}
          </p>
          {head.description && (
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{clip(head.description, 400)}</p>
          )}
          {r.deprecated && (
            <p className="mt-0.5 text-xs text-muted-foreground">{t("settings.mcp.connect.deprecated")}</p>
          )}
          {r.kind === "local" && !__GRAPHIUM_IN_PROCESS_CORE__ && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(isTauri() ? "settings.mcp.connect.localBadge" : "settings.mcp.connect.localBadgeServer", { kind: r.option.registryType === "npm" ? "npm" : "PyPI" })}
            </p>
          )}
          {head.websiteUrl && (
            <button type="button" className={`${linkButton} mt-0.5`} onClick={() => onOpenUrl(head.websiteUrl!)}>
              <ExternalLink size={11} /> {t("settings.mcp.connect.about")}
            </button>
          )}
        </div>
        {__GRAPHIUM_IN_PROCESS_CORE__ && (r.kind === "local" || r.kind === "needs-local") ? (
          // iPad ではプログラムを起動できないので、選ばせない
          <span className="max-w-[9rem] shrink-0 text-right text-xs text-muted-foreground">
            {t("settings.mcp.connect.notOnThisDevice")}
          </span>
        ) : r.kind === "remote" || r.kind === "local" ? (
          added(r.option.serverName) ? (
            <span className="shrink-0 text-xs text-muted-foreground">{t("settings.mcp.added")}</span>
          ) : (
            <button
              type="button"
              className={primaryButton}
              onClick={() => (r.kind === "remote" ? onPickRegistry(r.option) : onPickLocal(r.option))}
            >
              {t("settings.mcp.connect.pick")}
            </button>
          )
        ) : (
          <span className="max-w-[9rem] shrink-0 text-right text-xs text-muted-foreground">
            {t(r.kind === "needs-local" ? "settings.mcp.connect.needsLocal" : "settings.mcp.connect.unsupported")}
          </span>
        )}
      </li>
    );
  };

  return (
    <div className={`space-y-3 ${SETTINGS_CARD_CLASS} p-3`}>
      <p className="text-xs font-semibold text-foreground">{t("settings.mcp.connect.title")}</p>

      {/* 厳選の接続先 */}
      <ul className="space-y-2">
        {curated.map(({ server, text }) => (
          <li key={server.id} className={`flex items-start gap-3 ${SETTINGS_INNER_CARD_CLASS} p-3`}>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-foreground">
                {server.name}
                <span className="ml-2 font-normal text-muted-foreground">{server.publisher}</span>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{text.what}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{text.free}</p>
            </div>
            {added(server.serverName) ? (
              <span className="shrink-0 text-xs text-muted-foreground">{t("settings.mcp.added")}</span>
            ) : (
              <button type="button" className={primaryButton} onClick={() => onPickCurated(server)}>
                {t("settings.mcp.connect.pick")}
              </button>
            )}
          </li>
        ))}
      </ul>

      {/* 公式レジストリを探す */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-foreground">{t("settings.mcp.connect.searchTitle")}</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch();
          }}
        >
          <Input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onCompositionStart={() => onComposingChange(true)}
            onCompositionEnd={() => onComposingChange(false)}
            placeholder={t("settings.mcp.connect.searchPlaceholder")}
            aria-label={t("settings.mcp.connect.searchTitle")}
            className="flex-1"
          />
          <button type="submit" className={primaryButton} disabled={!canSearch || search.kind === "loading"}>
            {search.kind === "loading" ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
            <span className="sr-only">{t("settings.mcp.connect.search")}</span>
          </button>
        </form>

        {/* 用途の入口: 名前を知らなくても探せるように */}
        {purposes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("settings.mcp.connect.purposeTitle")}>
            <span className="text-xs text-muted-foreground">{t("settings.mcp.connect.purposeTitle")}</span>
            {purposes.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={activePurpose === p.id}
                className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                  activePurpose === p.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-foreground hover:bg-muted"
                }`}
                onClick={() => onPickPurpose(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
        {purposes.length > 0 && (
          // ボタンが用途の全部に見えないように。ここに無いものは自分の言葉で探せる
          <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.purposeElse")}</p>
        )}

        <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.searchHelp")}</p>

        {search.kind === "describe" && (
          <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.describeHint")}</p>
        )}
        {search.kind === "noModel" && (
          <p className="flex items-start gap-1 text-xs text-muted-foreground">
            <AlertCircle size={12} className="mt-0.5 shrink-0" /> {t("settings.mcp.connect.describeNoModel")}
          </p>
        )}
        {search.kind === "aiError" && (
          <p className="flex items-start gap-1 text-xs text-red-500">
            <AlertCircle size={12} className="mt-0.5 shrink-0" /> {t("settings.mcp.connect.describeAiError")}
          </p>
        )}
        {search.kind === "error" && (
          <p className="flex items-center gap-1 text-xs text-red-500">
            <AlertCircle size={12} /> {t("settings.mcp.connect.searchError")}
          </p>
        )}
        {via?.kind === "ai" && via.terms.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("settings.mcp.connect.aiTerms", { terms: via.terms.join(", ") })}
          </p>
        )}
        {search.kind === "done" && via?.kind === "ai" && via.terms.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.aiNoTerms")}</p>
        )}

        {/* 用途の入口で Graphium が選んだ候補 */}
        {picks.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">{t("settings.mcp.connect.picksTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.picksNote", { date: purposesCheckedAt ?? "" })}</p>
            <ul className="space-y-1.5">{picks.map(renderResult)}</ul>
          </div>
        )}
        {via?.kind === "purpose" && (results.length > 0 || search.kind === "done") && (
          <p className="pt-1 text-xs font-medium text-foreground">
            {t("settings.mcp.connect.purposeOthers", { terms: via.terms.join(", ") })}
          </p>
        )}

        {search.kind === "done" && search.results.length === 0 && !(via?.kind === "ai" && via.terms.length === 0) && (
          <p className="text-xs text-muted-foreground">
            {t(canDescribe ? "settings.mcp.connect.noResultsDescribe" : "settings.mcp.connect.noResults")}
          </p>
        )}
        {results.length > 0 && <ul className="max-h-72 space-y-1.5 overflow-y-auto">{results.map(renderResult)}</ul>}
        {search.kind === "done" && search.results.length > 0 && search.more && (
          <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.moreResults")}</p>
        )}
      </div>

      <div className="flex items-center justify-between pt-2">
        <button type="button" className={linkButton} onClick={onAdvanced}>
          {t("settings.mcp.connect.advanced")}
        </button>
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

export type McpKeyPhase =
  | { kind: "idle" }
  | { kind: "testing" }
  /** 握手が通らなかった（message はサーバーの言葉のまま） */
  | { kind: "error"; message: string }
  /** 確かめる口でキーが違うと分かった */
  | { kind: "invalidKey" };

export type McpKeyViewProps = {
  option: ConnectOption;
  /** キーを作るページ（厳選の接続先だけ） */
  signupUrl?: string;
  values: Record<string, string>;
  phase: McpKeyPhase;
  canConnect: boolean;
  onValueChange: (header: string, value: string) => void;
  onOpenUrl: (url: string) => void;
  onBack: () => void;
  onConnect: () => void;
};

function fieldLabel(f: ConnectField, t: ReturnType<typeof useT>): string {
  const name = f.bearer ? t("settings.mcp.connect.apiKey") : clip(f.header, 80);
  return `${name}${f.required ? "" : t("settings.mcp.connect.optional")}`;
}

export function McpKeyView({
  option,
  signupUrl,
  values,
  phase,
  canConnect,
  onValueChange,
  onOpenUrl,
  onBack,
  onConnect,
}: McpKeyViewProps) {
  const t = useT();
  const inputs = option.fields.filter((f) => f.fixed === undefined);

  return (
    <form
      className={`space-y-3 ${SETTINGS_CARD_CLASS} p-3`}
      onSubmit={(e) => {
        e.preventDefault();
        if (canConnect && phase.kind !== "testing") onConnect();
      }}
    >
      <button type="button" className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground" onClick={onBack}>
        <ChevronLeft size={12} /> {t("settings.mcp.connect.back")}
      </button>
      <div>
        <p className="text-xs font-semibold text-foreground">{t("settings.mcp.connect.keyTitle", { name: clip(option.title, 80) })}</p>
        <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.publisher", { publisher: clip(option.publisher, 80) })}</p>
        {option.description && <p className="mt-1 text-xs text-muted-foreground">{clip(option.description, 400)}</p>}
      </div>

      {inputs.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.noKey")}</p>
      ) : (
        inputs.map((f) => (
          <div key={f.header}>
            <label className="mb-1 block text-xs text-muted-foreground" htmlFor={`mcp-connect-${f.header}`}>
              {fieldLabel(f, t)}
            </label>
            {__GRAPHIUM_IN_PROCESS_CORE__ && f.secret ? (
              <ApiKeyInput
                value={ownGet(values, f.header) ?? ""}
                onChange={(v) => onValueChange(f.header, v)}
                provider="mcp"
                apiBase={option.url}
                header={f.bearer ? undefined : f.header}
                sse={option.transport === "sse"}
              />
            ) : (
              <Input
                id={`mcp-connect-${f.header}`}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                value={ownGet(values, f.header) ?? ""}
                onChange={(e) => onValueChange(f.header, e.target.value)}
                placeholder={f.placeholder === undefined ? undefined : clip(f.placeholder, 80)}
              />
            )}
            {f.description && <p className="mt-1 text-xs text-muted-foreground">{clip(f.description, 400)}</p>}
          </div>
        ))
      )}

      {signupUrl && (
        <button type="button" className={linkButton} onClick={() => onOpenUrl(signupUrl)}>
          <ExternalLink size={11} /> {t("settings.mcp.connect.getKey", { name: clip(option.title, 80) })}
        </button>
      )}

      {inputs.some((f) => f.secret) && (
        <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.keyNote", { publisher: clip(option.publisher, 80) })}</p>
      )}

      {(phase.kind === "error" || phase.kind === "invalidKey") && (
        <p className="flex items-start gap-1 text-xs text-red-500">
          <AlertCircle size={12} className="mt-0.5 shrink-0" />{" "}
          {phase.kind === "invalidKey"
            ? t("settings.mcp.connect.invalidKey")
            : t("settings.mcp.connect.failed", { message: phase.message })}
        </p>
      )}

      <button type="submit" className={`${primaryButton} w-full py-2`} disabled={!canConnect || phase.kind === "testing"}>
        {phase.kind === "testing" ? (
          <span className="inline-flex items-center gap-1">
            <Loader2 size={12} className="animate-spin" /> {t("settings.mcp.connect.testing")}
          </span>
        ) : (
          t("settings.mcp.connect.connect")
        )}
      </button>
    </form>
  );
}
