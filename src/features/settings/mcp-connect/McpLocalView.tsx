// 外部ツール（MCP サーバー）をつなぐ画面のうち、このパソコンの中で動かすパッケージ（npm / PyPI）の 1 枚。
//
// 1. 要る実行ファイル（npx / uvx）がこのパソコンにあるかを見る。無ければ入れ方のページを案内するだけ
//    （勝手には入れない）
// 2. あれば、環境変数の欄（あれば）を出す
// 3. 「つないで確かめる」で、実行するコマンドを見せて確かめ、握手が通ったものだけを登録する
//
// 見た目だけの部品。実行ファイルの確認・接続テストの状態は props で受けて描くだけ。

import { AlertCircle, ChevronLeft, ExternalLink, Loader2 } from "lucide-react";
import { Input } from "@ui/form-field";
import { useT } from "../../../i18n";
import { isTauri } from "../../../lib/platform";
import { sanitizeForDisplay } from "../mcp-command-confirm";
import { SETTINGS_CARD_CLASS } from "../SettingsGroup";
import type { McpKeyPhase } from "./McpConnectView";
import type { LocalEnvField, LocalOption } from "./registry";
import { ownGet } from "../../../lib/own-table";

const primaryButton =
  "shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50";
const linkButton = "inline-flex items-center gap-1 text-xs text-primary hover:opacity-80";

/** 実行ファイルの入れ方の公式ページ */
export const RUNTIME_INSTALL_URLS = {
  npx: "https://nodejs.org/",
  uvx: "https://docs.astral.sh/uv/getting-started/installation/",
} as const;

export type McpRuntimeState = { kind: "checking" } | { kind: "found" } | { kind: "missing" };

/**
 * Graphium 専用の uv を取ってこられるか（uv が無いときだけ使う）。
 * unavailable は取得できない（npx の側・Docker の Linux サーバーなど）で、今までの案内だけを出す
 */
export type McpUvInstallState =
  | { kind: "unavailable" }
  | { kind: "ready" }
  | { kind: "installing"; received: number; total: number }
  | { kind: "error"; message: string };

const MB = 1_000_000;

export type McpLocalViewProps = {
  option: LocalOption;
  runtime: McpRuntimeState;
  uvInstall: McpUvInstallState;
  values: Record<string, string>;
  phase: McpKeyPhase;
  canConnect: boolean;
  onValueChange: (name: string, value: string) => void;
  onOpenUrl: (url: string) => void;
  onBack: () => void;
  onConnect: () => void;
  /** 入れたあとに、もう一度探す */
  onRecheck: () => void;
  /** Graphium 専用の uv を取ってくる */
  onInstallUv: () => void;
  /** 取得をやめる */
  onCancelUvInstall: () => void;
};

function fieldLabel(f: LocalEnvField, t: ReturnType<typeof useT>): string {
  return `${f.name}${f.required ? "" : t("settings.mcp.connect.optional")}`;
}

/** 取得の進み具合（Copilot の取得と同じ見た目: 文言 + やめる + 細い進捗バー） */
function UvProgress({ received, total, onCancel }: { received: number; total: number; onCancel: () => void }) {
  const t = useT();
  const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
  return (
    <div className="space-y-1" role="status">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {percent === null
            ? t("settings.mcp.connect.local.uvInstallingUnknown")
            : t("settings.mcp.connect.local.uvInstalling", {
                received: String(Math.round(received / MB)),
                total: String(Math.round(total / MB)),
              })}
        </span>
        <button type="button" className={linkButton} onClick={onCancel}>
          {t("settings.mcp.connect.local.uvCancel")}
        </button>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={percent ?? undefined}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full bg-primary transition-[width] duration-300 ${percent === null ? "animate-pulse" : ""}`}
          style={{ width: `${percent ?? 100}%` }}
        />
      </div>
    </div>
  );
}

export function McpLocalView({
  option,
  runtime,
  uvInstall,
  values,
  phase,
  canConnect,
  onValueChange,
  onOpenUrl,
  onBack,
  onConnect,
  onRecheck,
  onInstallUv,
  onCancelUvInstall,
}: McpLocalViewProps) {
  const t = useT();
  const needNode = option.runtime === "npx";
  // 動く場所の言い方: デスクトップ版は「このパソコン」、Web・セルフホストは「Graphium を動かしているサーバー」
  const sfx = isTauri() ? "" : "Server";
  // 外から届いた文字なので、見えない文字を除いて長さを切る
  const title = sanitizeForDisplay(option.title, 80);
  const publisher = sanitizeForDisplay(option.publisher, 80);
  const description = sanitizeForDisplay(option.description, 400);
  const installUrl = RUNTIME_INSTALL_URLS[option.runtime];

  return (
    <form
      className={`space-y-3 ${SETTINGS_CARD_CLASS} p-3`}
      onSubmit={(e) => {
        e.preventDefault();
        if (runtime.kind === "found" && canConnect && phase.kind !== "testing") onConnect();
      }}
    >
      <button type="button" className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground" onClick={onBack}>
        <ChevronLeft size={12} /> {t("settings.mcp.connect.back")}
      </button>
      <div>
        <p className="text-xs font-semibold text-foreground">{t(`settings.mcp.connect.local.title${sfx}`, { name: title })}</p>
        <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.publisher", { publisher })}</p>
        {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{t(`settings.mcp.connect.local.trust${sfx}`, { publisher })}</p>
      </div>

      {runtime.kind === "checking" && (
        <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 size={12} className="animate-spin" /> {t("settings.mcp.connect.local.checking")}
        </p>
      )}

      {runtime.kind === "missing" && uvInstall.kind === "unavailable" && (
        <div className="space-y-2">
          <p className="flex items-start gap-1 text-xs text-foreground">
            <AlertCircle size={12} className="mt-0.5 shrink-0 text-red-500" />{" "}
            {t(`settings.mcp.connect.local.${needNode ? "needNode" : "needUv"}${sfx}`)}
          </p>
          <div className="flex items-center justify-between gap-2">
            <button type="button" className={linkButton} onClick={() => onOpenUrl(installUrl)}>
              <ExternalLink size={11} /> {t(needNode ? "settings.mcp.connect.local.openNode" : "settings.mcp.connect.local.openUv")}
            </button>
            <button type="button" className={primaryButton} onClick={onRecheck}>
              {t("settings.mcp.connect.local.recheck")}
            </button>
          </div>
        </div>
      )}

      {runtime.kind === "missing" && uvInstall.kind !== "unavailable" && (
        <div className="space-y-2">
          {/* 取ってきている最中は「要ります」を出さない（もう入れている途中なので） */}
          {uvInstall.kind !== "installing" && (
            <p className="flex items-start gap-1 text-xs text-foreground">
              <AlertCircle size={12} className="mt-0.5 shrink-0 text-red-500" /> {t(`settings.mcp.connect.local.needUvAuto${sfx}`)}
            </p>
          )}

          {uvInstall.kind === "installing" ? (
            <UvProgress received={uvInstall.received} total={uvInstall.total} onCancel={onCancelUvInstall} />
          ) : (
            <>
              {uvInstall.kind === "error" && (
                <p className="text-xs text-destructive">{t("settings.mcp.connect.local.uvFailed", { reason: sanitizeForDisplay(uvInstall.message, 200) })}</p>
              )}
              <button type="button" className={`${primaryButton} w-full py-2`} onClick={onInstallUv}>
                {t(uvInstall.kind === "error" ? "settings.mcp.connect.local.uvRetry" : "settings.mcp.connect.local.uvInstall")}
              </button>
              <p className="text-xs text-muted-foreground">{t(`settings.mcp.connect.local.uvInstallNote${sfx}`)}</p>
              <div className="flex items-center justify-between gap-2">
                <button type="button" className={linkButton} onClick={() => onOpenUrl(installUrl)}>
                  <ExternalLink size={11} /> {t("settings.mcp.connect.local.openUv")}
                </button>
                <button type="button" className={linkButton} onClick={onRecheck}>
                  {t("settings.mcp.connect.local.recheck")}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {runtime.kind === "found" && (
        <>
          {option.envFields.map((f) => (
            <div key={f.name}>
              <label className="mb-1 block text-xs text-muted-foreground" htmlFor={`mcp-local-${f.name}`}>
                {fieldLabel(f, t)}
              </label>
              <Input
                id={`mcp-local-${f.name}`}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                value={ownGet(values, f.name) ?? ""}
                onChange={(e) => onValueChange(f.name, e.target.value)}
                placeholder={f.placeholder === undefined ? undefined : sanitizeForDisplay(f.placeholder, 80)}
              />
              {f.description && <p className="mt-1 text-xs text-muted-foreground">{sanitizeForDisplay(f.description, 400)}</p>}
              {f.default !== undefined && (
                <p className="mt-1 text-xs text-muted-foreground">{t("settings.mcp.connect.local.example", { value: sanitizeForDisplay(f.default, 120) })}</p>
              )}
            </div>
          ))}

          {option.envFields.some((f) => f.secret) && (
            <p className="text-xs text-muted-foreground">{t(`settings.mcp.connect.local.envNote${sfx}`)}</p>
          )}

          <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.local.confirmNote")}</p>

          {phase.kind === "error" && (
            <p className="flex items-start gap-1 text-xs text-red-500">
              <AlertCircle size={12} className="mt-0.5 shrink-0" /> {t("settings.mcp.connect.failed", { message: phase.message })}
            </p>
          )}

          {phase.kind === "testing" && <p className="text-xs text-muted-foreground">{t("settings.mcp.connect.local.firstRun")}</p>}

          <button type="submit" className={`${primaryButton} w-full py-2`} disabled={!canConnect || phase.kind === "testing"}>
            {phase.kind === "testing" ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 size={12} className="animate-spin" /> {t("settings.mcp.connect.testing")}
              </span>
            ) : (
              t("settings.mcp.connect.connect")
            )}
          </button>
        </>
      )}
    </form>
  );
}
