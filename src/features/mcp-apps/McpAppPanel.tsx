// チャットの MCP Apps のパネル（外の MCP サーバーの道具が持つ ui:// の HTML を、隔離した枠で描く）
//
// 流れ: リソースを取る → 枠（sandbox="allow-scripts"・隔離ページ）を出す → AppBridge で枠と話す
//       → 隔離ページが ready を送ってきたら HTML を渡す → パネルの初期化後に道具の入力と結果を渡す。
// 枠はアプリと別のオリジンになる（allow-same-origin を付けない）。パネルからの要求は
// 下のハンドラで受けたものだけ叶え、未対応のものはエラーで返す（黙って成功にしない）。

import { useLayoutEffect, useEffect, useState } from "react";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Loader2 } from "lucide-react";
import pkg from "../../../package.json";
import { callMcpAppTool, confirmToolWithDialog, fetchMcpAppResource, McpAppApiError, type McpAppResource } from "../ai-assistant/api";
import { getEnabledMcpServers } from "../settings/store";
import { openExternalUrl } from "../../lib/external-link";
import { getLocale, t as translate, useT } from "../../i18n";
import type { ChatAppPanel } from "../../lib/document-types";
import {
  PANEL_INITIAL_HEIGHT,
  PANEL_SANDBOX,
  SANDBOX_HTML_TYPE,
  SANDBOX_READY_TYPE,
  canShowAppPanels,
  clampPanelHeight,
  htmlGateFor,
  sandboxSrc,
} from "./sandbox";
import { panelToolNeedsApproval } from "./call-approval";

/** パネルを出せない理由（null は出せる） */
export type PanelUnavailable = "unsupported-platform" | "omitted" | "resource-failed" | "unreachable" | "navigated";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; resource: McpAppResource }
  | { status: "unavailable"; reason: PanelUnavailable };

/** パネルに渡すアプリの見た目（いまのアプリはライトのみ。dark クラスがあれば dark） */
function currentTheme(): "light" | "dark" {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** 出せない理由 1 行（見た目だけの部品。ストーリーからも使う） */
export function McpAppPanelNotice({ reason, server }: { reason: PanelUnavailable; server: string }) {
  const t = useT();
  const text =
    reason === "unsupported-platform" ? t("mcpApp.unsupportedPlatform")
    : reason === "omitted" ? t("mcpApp.omitted")
    : reason === "unreachable" ? t("mcpApp.unreachable")
    : reason === "navigated" ? t("mcpApp.navigated")
    : t("mcpApp.resourceFailed", { server });
  return (
    <div className="mt-1 w-full max-w-[95%] text-xs text-muted-foreground" role="note">
      {text}
    </div>
  );
}

/** 読み込み中の 1 行（ストーリーからも使う） */
export function McpAppPanelLoading() {
  const t = useT();
  return (
    <div className="mt-1 w-full max-w-[95%] flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <Loader2 size={12} className="animate-spin" />
      {t("mcpApp.loading")}
    </div>
  );
}

export function McpAppPanel({ panel }: { panel: ChatAppPanel }) {
  const t = useT();
  const initialReason: PanelUnavailable | null =
    !canShowAppPanels() ? "unsupported-platform" : panel.resultOmitted ? "omitted" : null;
  const [state, setState] = useState<LoadState>(
    initialReason ? { status: "unavailable", reason: initialReason } : { status: "loading" },
  );
  const [iframeEl, setIframeEl] = useState<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(PANEL_INITIAL_HEIGHT);
  // パネルが開こうとしたリンク（利用者が押したときだけ開く。保留は最新の 1 件）
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  // パネルが自分の枠を別のページへ遷移させたので閉じた
  const [navigated, setNavigated] = useState(false);
  // 枠を作り直す印（すでに HTML を渡した枠とは、橋を作り直しても接続し直せないので、枠ごと開き直す）
  const [frameKey, setFrameKey] = useState(0);

  // リソース（HTML）を取る。出せない理由が決まっているときは取りに行かない
  useEffect(() => {
    if (initialReason) return;
    let cancelled = false;
    setState({ status: "loading" });
    fetchMcpAppResource(panel.server, panel.resourceUri, panel.tool).then(
      (resource) => {
        if (!cancelled) setState({ status: "ready", resource });
      },
      (err) => {
        if (cancelled) return;
        // status が無い = sidecar に届かなかった（Web 版で裏の動作が無いなど）
        const unreachable = err instanceof McpAppApiError && err.status === undefined;
        setState({ status: "unavailable", reason: unreachable ? "unreachable" : "resource-failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [panel.server, panel.resourceUri, panel.tool, initialReason]);

  const resource = state.status === "ready" ? state.resource : null;

  // 枠と話す橋。枠の load より前に聞き始めたいので layout effect（隔離ページの ready を取りこぼさない）。
  // StrictMode の二重実行では、先の橋を同期的に閉じてから作り直す（古い橋が返事を二重に返さない）
  useLayoutEffect(() => {
    const frameWindow = iframeEl?.contentWindow;
    if (!iframeEl || !frameWindow || !resource || navigated) return;
    // この枠へはもう HTML を渡してある（入力や結果の変化で effect が再実行された）。
    // 受け直せるのは新しい枠だけなので、閉じて開き直す。ここでは何も送らない
    const gate = htmlGateFor(iframeEl);
    if (gate.sent) {
      setFrameKey((k) => k + 1);
      return;
    }

    const bridge = new AppBridge(
      null,
      { name: "Graphium", version: pkg.version },
      { openLinks: {}, serverTools: {}, logging: {} },
      {
        hostContext: {
          theme: currentTheme(),
          displayMode: "inline",
          availableDisplayModes: ["inline"],
          locale: getLocale(),
        },
      },
    );
    let initialized = false;
    let closed = false;

    bridge.oninitialized = () => {
      initialized = true;
      if (closed) return;
      void bridge.sendToolInput({ arguments: panel.input }).catch(() => {});
      if (panel.result !== undefined) {
        void bridge.sendToolResult(panel.result as Parameters<AppBridge["sendToolResult"]>[0]).catch(() => {});
      }
    };
    // パネルから道具を呼ぶ → そのパネルの MCP サーバーへ中継
    // （チャットと同じ承認の決まりを通す。書き換えるかもしれない道具は、利用者が許したときだけ走る）
    bridge.oncalltool = async (params) => {
      type Result = Awaited<ReturnType<NonNullable<AppBridge["oncalltool"]>>>;
      if (closed) throw new Error("The panel is closed");
      if (panelToolNeedsApproval(getEnabledMcpServers(), panel.server, params.name, resource.tools)) {
        const meta = resource.tools?.find((x) => x.name === params.name);
        const approved = await confirmToolWithDialog({
          server: panel.server,
          name: params.name,
          ...(meta?.title ? { title: meta.title } : {}),
          input: params.arguments ?? {},
          caller: "panel",
        });
        if (!approved) {
          return { isError: true, content: [{ type: "text", text: translate("mcpApp.callDeclined") }] } as Result;
        }
      }
      return (await callMcpAppTool(panel.server, params.name, params.arguments)) as Result;
    };
    // リンクを開く要求は http/https だけ。すぐには開かず、パネルの下に出して利用者が押したときだけ開く。
    // 開いたかどうかはパネルへ返さない（押されるまで待たせない）
    bridge.onopenlink = async ({ url }) => {
      try {
        const u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:") return { isError: true };
        setPendingLink(u.toString());
        return {};
      } catch {
        return { isError: true };
      }
    };
    // 大きさの変化は高さだけ反映（幅は親に合わせる）
    bridge.onsizechange = ({ height: h }) => {
      if (h !== undefined) setHeight(clampPanelHeight(h));
    };
    bridge.onrequestdisplaymode = async () => ({ mode: "inline" });
    bridge.onloggingmessage = ({ level, logger, data }) => {
      console.debug(`[mcp-app:${panel.server}] ${level}${logger ? ` ${logger}` : ""}`, data);
    };
    // 未対応: チャットへのメッセージ送信・リソースの読み出し・一覧。エラーで返す
    bridge.onmessage = async () => {
      throw new Error("Sending messages to the chat is not supported by this host");
    };
    bridge.onreadresource = async () => {
      throw new Error("Reading resources is not supported by this host");
    };
    bridge.onlistresources = async () => {
      throw new Error("Listing resources is not supported by this host");
    };

    // 隔離ページの ready を受けたら HTML を 1 回だけ渡す（送信元がこの枠であることを確かめる）。
    // 2 回目の ready は、パネルが自分の枠を隔離ページへ遷移させて HTML を受け直そうとした印
    // （許可先の広い CSP のページを作られうる）なので、HTML は渡さずパネルを閉じる
    const onReady = (event: MessageEvent) => {
      if (event.source !== frameWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (!data || data.type !== SANDBOX_READY_TYPE) return;
      if (gate.next() === "navigated") {
        closed = true;
        setPendingLink(null);
        setNavigated(true);
        return;
      }
      // 枠のオリジンは不透明（"null"）なので targetOrigin は "*"。送るのは枠の window だけ
      frameWindow.postMessage({ type: SANDBOX_HTML_TYPE, html: resource.html }, "*");
    };
    window.addEventListener("message", onReady);

    void bridge.connect(new PostMessageTransport(frameWindow, frameWindow)).catch(() => {});

    return () => {
      closed = true;
      window.removeEventListener("message", onReady);
      const close = () => {
        void bridge.close().catch(() => {});
      };
      if (initialized) {
        // 初期化済みのパネルには片付けを頼んでから閉じる（待ちは短く）
        void bridge.teardownResource({}, { timeout: 500 }).catch(() => {}).finally(close);
      } else {
        close();
      }
    };
  }, [iframeEl, resource, navigated, panel.server, panel.input, panel.result]);

  if (navigated) return <McpAppPanelNotice reason="navigated" server={panel.server} />;
  if (state.status === "loading") return <McpAppPanelLoading />;
  if (state.status === "unavailable") return <McpAppPanelNotice reason={state.reason} server={panel.server} />;

  return (
    <div className="mt-1 w-full max-w-[95%]">
      <iframe
        key={frameKey}
        ref={setIframeEl}
        title={t("mcpApp.frameTitle", { tool: panel.tool })}
        src={sandboxSrc(state.resource.csp)}
        sandbox={PANEL_SANDBOX}
        referrerPolicy="no-referrer"
        className={`block w-full bg-transparent rounded-md ${state.resource.prefers_border ? "border border-border" : "border-0"}`}
        style={{ height }}
      />
      {pendingLink && (
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <span className="min-w-0 break-all">{t("mcpApp.linkRequest", { url: pendingLink })}</span>
          <button
            type="button"
            className="shrink-0 rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
            onClick={() => {
              const url = pendingLink;
              setPendingLink(null);
              void openExternalUrl(url).catch(() => {});
            }}
          >
            {t("mcpApp.linkOpen")}
          </button>
        </div>
      )}
    </div>
  );
}
