// HTML を隔離した枠で動かす部品（MCP Apps と同じ隔離ページ。橋なし・許可先なし）
//
//  - 枠は sandbox="allow-scripts allow-forms"（allow-same-origin は付けない）・referrerPolicy no-referrer・allow 属性なし。
//    src は許可先を付けない隔離ページ（connect-src 'none'。外部の読み込みは全部不可）
//  - 親がするのは「この枠の window からの ready を受け、HTML を 1 回渡す」だけ。枠からのほかのメッセージは受けない。
//    2 回目の ready は、枠が自分で遷移した印なので HTML を渡さず閉じて、1 行の説明を出す
//  - 枠が自分で別のページへ遷移したら（load の回数と、隔離ページの生きている印の途切れで見張る。mcp-apps/frame-watch.ts）、
//    枠を外して 1 行の説明にする
//  - 隔離ページに届かない環境（公開 Web 版など）は ready が来ないので、5 秒で 1 行の説明にする
//  - 高さは自動で合わせない。初期 360px、利用者が縦に伸縮できる（CSS resize: vertical・120〜2400px）

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ShieldCheck, X } from "lucide-react";
import { PANEL_SANDBOX, SANDBOX_HTML_TYPE, SANDBOX_READY_TYPE, htmlGateFor } from "../mcp-apps/sandbox";
import { frameReadyIsTrusted, needsFrameProof, useIsolatedFrameSrc } from "../mcp-apps/isolated-frame";
import { useBackendProof } from "../mcp-apps/backend-proof";
import { FRAME_MAX_LOADS, logFrameLost, sandboxTokenOf, startFrameWatch, type FrameWatch } from "../mcp-apps/frame-watch";
import { useT } from "../../i18n";
import {
  HTML_PREVIEW_INITIAL_HEIGHT,
  HTML_PREVIEW_MAX_HEIGHT,
  HTML_PREVIEW_MIN_HEIGHT,
  HTML_PREVIEW_READY_TIMEOUT_MS,
} from "./html-preview";

type FrameState = "waiting" | "running" | "unreachable" | "navigated";

export function HtmlPreviewFrame({
  html,
  onStop,
  title,
  actions,
}: {
  html: string;
  onStop: () => void;
  title?: string;
  /** 枠の下の行の左に並べる操作（残す・置き換えるなど） */
  actions?: ReactNode;
}) {
  const t = useT();
  const [iframeEl, setIframeEl] = useState<HTMLIFrameElement | null>(null);
  const [state, setState] = useState<FrameState>("waiting");
  const stateRef = useRef<FrameState>("waiting");
  stateRef.current = state;
  // 枠を作り直した回数（切符の URL は 1 回限りなので、届かなかったら新しい切符で 1 回だけやり直す）
  const [attempt, setAttempt] = useState(0);
  const frameSrc = useIsolatedFrameSrc(undefined, attempt);
  // デスクトップ版は、3001 の相手が自分の sidecar だと確かめてから枠を出す
  const proof = useBackendProof(attempt);
  // 枠の load の回数と、遷移の見張り
  const loadsRef = useRef(0);
  const watchRef = useRef<FrameWatch | null>(null);

  // 枠の ready を受けて HTML を 1 回渡す。枠の load より前に聞き始めたいので layout effect
  useLayoutEffect(() => {
    const frameWindow = iframeEl?.contentWindow;
    if (!iframeEl || !frameWindow) return;
    const gate = htmlGateFor(iframeEl);
    loadsRef.current = 0;
    const onMessage = (event: MessageEvent) => {
      // この枠の window からの ready だけ。ほかのメッセージ・ほかの送信元は受けない
      if (event.source !== frameWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (!data || data.type !== SANDBOX_READY_TYPE) return;
      if (gate.next() === "navigated") {
        logFrameLost("html-preview", "second-ready");
        setState("navigated");
        return;
      }
      // 頼んだ隔離ページではないものが応えている（別のアプリが口の番号を取った等）。HTML は渡さない
      if (!frameReadyIsTrusted(iframeEl, data)) {
        setState("unreachable");
        return;
      }
      // 生きている印（token）を持たない隔離ページでは遷移を見張れないので、動かさない
      const token = sandboxTokenOf(data);
      if (!token) {
        setState("unreachable");
        return;
      }
      // 枠のオリジンは不透明（"null"）なので targetOrigin は "*"。送るのは枠の window だけ
      frameWindow.postMessage({ type: SANDBOX_HTML_TYPE, html }, "*");
      setState("running");
      // 隔離ページの生きている印が途切れたら、枠が別のページへ遷移したとみなす
      watchRef.current?.dispose();
      watchRef.current = startFrameWatch({
        frameWindow,
        token,
        onLost: (detail) => {
          logFrameLost("html-preview", "heartbeat", detail);
          setState("navigated");
        },
      });
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      watchRef.current?.dispose();
      watchRef.current = null;
    };
  }, [iframeEl, html]);

  // 隔離ページに届かない環境: ready が来なければ説明にする
  useEffect(() => {
    // 切符を待っている間は数えない（枠を付けてから数える）
    if (state !== "waiting" || frameSrc.status === "pending" || proof !== "ok") return;
    const timer = setTimeout(() => {
      if (stateRef.current !== "waiting") return;
      if (needsFrameProof() && attempt === 0) setAttempt(1);
      else setState("unreachable");
    }, HTML_PREVIEW_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [state, attempt, frameSrc.status, proof]);

  const lost = frameSrc.status === "failed" && frameSrc.lost;
  if (state === "unreachable" || state === "navigated" || frameSrc.status === "failed" || proof === "failed") {
    return (
      <div className="mt-1 text-xs text-muted-foreground" role="note" data-test="html-preview-notice">
        {lost ? t("mcpApp.frameLost") : state === "navigated" ? t("htmlPreview.navigated") : t("htmlPreview.unreachable")}
        <button
          type="button"
          onClick={onStop}
          className="ml-2 rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
        >
          {t("htmlPreview.closeFrame")}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-1 w-full" data-test="html-preview-frame">
      {/* 縦に伸縮できる（初期 360px・120〜2400px）。枠は囲みいっぱいに広げる */}
      <div
        className="w-full overflow-hidden rounded-md border border-border bg-white"
        style={{
          height: HTML_PREVIEW_INITIAL_HEIGHT,
          minHeight: HTML_PREVIEW_MIN_HEIGHT,
          maxHeight: HTML_PREVIEW_MAX_HEIGHT,
          resize: "vertical",
        }}
      >
        {frameSrc.status === "ready" && proof === "ok" && <iframe
          key={attempt}
          ref={setIframeEl}
          title={title ?? t("htmlPreview.frameTitle")}
          src={frameSrc.src}
          sandbox={PANEL_SANDBOX}
          referrerPolicy="no-referrer"
          // load は、隔離ページと document.close で 2 回。それを超えたら遷移か書き直しなので閉じる
          onLoad={() => {
            loadsRef.current += 1;
            if (loadsRef.current > FRAME_MAX_LOADS && stateRef.current === "running") {
              logFrameLost("html-preview", "loads", { loads: loadsRef.current });
              setState("navigated");
            }
          }}
          className="gph-paper block h-full w-full border-0"
        />}
      </div>
      {/* 枠の下の 1 行: 左に操作、右に「データは渡していない」の小さな印と「閉じる」 */}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {actions}
        <span
          className="ml-auto inline-flex min-w-0 items-center gap-1"
          data-tooltip={t("htmlPreview.noNetworkShort")}
          data-tooltip-usage={t("htmlPreview.noNetwork")}
          tabIndex={0}
          aria-label={t("htmlPreview.noNetwork")}
          data-test="html-preview-no-network"
        >
          <ShieldCheck size={12} aria-hidden="true" />
          <span className="truncate">{t("htmlPreview.noNetworkShort")}</span>
        </span>
        <button
          type="button"
          onClick={onStop}
          aria-label={t("htmlPreview.closeFrame")}
          data-tooltip={t("htmlPreview.closeFrame")}
          data-tooltip-usage={t("htmlPreview.closeFrameHint")}
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          data-test="html-preview-close"
        >
          <X size={11} aria-hidden="true" />
          {t("htmlPreview.closeFrame")}
        </button>
      </div>
    </div>
  );
}
