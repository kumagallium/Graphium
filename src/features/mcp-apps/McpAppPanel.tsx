// チャットの MCP Apps のパネル（外の MCP サーバーの道具が持つ ui:// の HTML を、隔離した枠で描く）
//
// 流れ: リソースを取る → 枠を出す → AppBridge で枠と話す
//       → 隔離ページが ready を送ってきたら HTML を渡す → パネルの初期化後に道具の入力と結果を渡す。
// 枠は 2 種類（panel-frame.ts）:
//   - 専用オリジン（MCP サーバーの画面）: http://<乱数>.localhost:<P>。allow-same-origin つき。普通の Web ページの能力で動く。
//     ready の送り元オリジン・proof を確かめ、HTML も AppBridge の通信も、そのオリジンに宛てて送る・そこからのものだけ受ける。
//     使えない・8 秒で ready が来ない・確認が合わないときは、自動で不透明な枠に戻す
//   - 不透明（自作の HTML のカスタムブロック・専用オリジンを使えない環境）: allow-scripts allow-forms。allow-same-origin を付けない
// パネルからの要求は下のハンドラで受けたものだけ叶え、未対応のものはエラーで返す（黙って成功にしない）。

import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppBridge, PostMessageTransport, type McpUiStyles } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { AppWindow, Loader2, Maximize2, Minimize2 } from "lucide-react";
import pkg from "../../../package.json";
import {
  callMcpAppTool,
  confirmToolWithDialog,
  confirmToolWithDialogDetail,
  fetchMcpAppResource,
  listMcpAppResources,
  McpAppApiError,
  readMcpAppResource,
  type McpAppResource,
} from "../ai-assistant/api";
import { getEnabledMcpServers } from "../settings/store";
import { downloadBlob } from "../../lib/download-file";
import { openExternalUrl } from "../../lib/external-link";
import { getInProcessBackend } from "../../lib/in-process-backend";
import { isTauri } from "../../lib/platform";
import { getSidecarState, subscribeSidecarState, type SidecarStatus } from "../../lib/sidecar";
import { decideBackendAction, webRetryDelayMs } from "./backend-wait";
import { useBackendProof } from "./backend-proof";
import { getLocale, t as translate, useT } from "../../i18n";
import { PANEL_FULLSCREEN_LAYER } from "../../ui/z-layers";
import type { ChatAppPanel } from "../../lib/document-types";
import { isIpadBuild } from "../../lib/storage/shared/picker";
import {
  PANEL_INITIAL_HEIGHT,
  PANEL_MAX_HEIGHT,
  PANEL_MIN_HEIGHT,
  PANEL_KEY_SAVE_DELAY_MS,
  PANEL_REPORT_WAIT_MS,
  PANEL_SANDBOX,
  SANDBOX_HTML_TYPE,
  SANDBOX_READY_TYPE,
  canShowAppPanels,
  clampPanelHeight,
  htmlGateFor,
  heightAfterReportWait,
  judgeReportedHeight,
  heightFromDrag,
  heightFromKey,
  PANEL_ALLOW,
  unreportedPanelHeight,
} from "./sandbox";
import {
  OriginBoundTransport,
  effectiveFramePlan,
  PANEL_ORIGIN_SANDBOX,
  PANEL_READY_TIMEOUT_MS,
  noticeableDroppedReasonKeys,
  restrictedReasonKey,
  panelFrameSrc,
  panelReadyVerdict,
  type DroppedDomain,
  type PanelFallbackReason,
} from "./panel-frame";
import { preparePanelOrigin, registerPanelClearHandler, trackPanelOriginUse } from "./panel-origin-client";
import { canApproveWhileOpen, isPanelOnlyTool, panelToolApproval, whileOpenKey } from "./call-approval";
import { createWhileOpenGate } from "./while-open-gate";
import { createFrameDecline, shortToolLabel, type DeclineView, type FrameDecline } from "./frame-decline";
import { createResourceReadGate } from "./resource-read-gate";
import { knownToolFingerprint } from "../ai-assistant/tool-fingerprints";
import {
  FRAME_MAX_LOADS,
  logFrameLost,
  sandboxTokenOf,
  startFrameWatch,
  type FrameLostReason,
  type FrameWatch,
} from "./frame-watch";
import { frameReadyIsTrusted, needsFrameProof, useIsolatedFrameSrc } from "./isolated-frame";
import { hostContextStyles, panelHtmlFor } from "../custom-blocks/base-style";
import { htmlBlockOutputFrom, type HtmlBlockOutput } from "../custom-blocks/html-block";
import { decideOpenLink, shouldRebuildFrame, withGraphiumTables, type GraphiumTable } from "../custom-blocks/html-tables";
import {
  contextTextFrom,
  formatContextNote,
  messageTextFrom,
  withContext,
} from "./panel-message";
import { formatBytes, planDownload, type DownloadCandidate } from "./panel-download";
import { currentPanelHostEnv } from "./panel-host-env";
import { declaredUnsupported, orderedFeatures, type UnsupportedFeature } from "./panel-unsupported";

/** 画面の見せ方（規格の displayMode のうち、Graphium が受けるもの） */
type PanelDisplayMode = "inline" | "fullscreen";

/** 枠の決まり方。pending は専用オリジンを使えるか確かめている間（枠はまだ出さない） */
type FramePlan =
  | { kind: "pending" }
  | { kind: "opaque"; reason: PanelFallbackReason | "custom-block" }
  | { kind: "origin"; origin: string; nonce: string; proof: string };

/** パネルを出せない理由（null は出せる） */
export type PanelUnavailable = "unsupported-platform" | "omitted" | "resource-failed" | "unreachable" | "frame-lost" | "navigated";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; resource: McpAppResource }
  | { status: "unavailable"; reason: PanelUnavailable };

/** パネルに渡すアプリの見た目（いまのアプリはライトのみ。dark クラスがあれば dark） */
/**
 * パネルに使わせる高さ: 枠を囲むスクロール領域（チャットの一覧）の見えている高さ。
 * これを超えると、パネルを見るのにチャット全体をスクロールすることになる
 */
function viewportFitHeight(el: HTMLElement): number {
  let p: HTMLElement | null = el.parentElement;
  while (p) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.clientHeight > 0) break;
    p = p.parentElement;
  }
  const visible = p ? p.clientHeight : window.innerHeight;
  return clampPanelHeight(visible - 24);
}

/** 出せない理由 1 行（見た目だけの部品。ストーリーからも使う） */
export function McpAppPanelNotice({ reason, server }: { reason: PanelUnavailable; server: string }) {
  const t = useT();
  const text =
    reason === "unsupported-platform" ? t(isIpadBuild() ? "mcpApp.unsupportedIpad" : "mcpApp.unsupportedPlatform")
    : reason === "omitted" ? t("mcpApp.omitted")
    : reason === "unreachable" ? t("mcpApp.unreachable")
    : reason === "frame-lost" ? t("mcpApp.frameLost")
    : reason === "navigated" ? t("mcpApp.navigated")
    : t("mcpApp.resourceFailed", { server });
  return (
    <div className="mt-1 w-full max-w-[95%] text-xs text-muted-foreground" role="note">
      {text}
    </div>
  );
}

/**
 * 画面からの呼び出しを利用者が断ったあとの一言（枠の下）。赤いエラーにはせず、実行しなかったことだけ伝える。
 * 断ったあとに聞かずに止めた回数も添える。「もう一度確かめる」で、次の呼び出しからまた聞く。ストーリーからも使う
 */
export function McpAppPanelDeclinedNote({ tool, skipped, onRetry }: { tool: string; skipped: number; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground" role="status" data-test="panelDeclinedNote">
      <span className="min-w-0 break-words">
        {t("mcpApp.declinedNote", { tool })}
        {skipped > 0 && ` ${t("mcpApp.declinedSkipped", { count: String(skipped) })}`}
      </span>
      <button type="button" className="shrink-0 rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted" onClick={onRetry}>
        {t("mcpApp.declinedRetry")}
      </button>
    </div>
  );
}

/**
 * 画面が宣言した通信先のうち、厳しい規則で使っていないものがあるときの小さな注意 1 行（枠の下）。
 * 重複だけなら何も出さない（実際には 1 つ使っている）。ストーリーからも使う
 */
export function McpAppPanelDroppedNote({ dropped }: { dropped: DroppedDomain[] }) {
  const t = useT();
  const keys = noticeableDroppedReasonKeys(dropped);
  if (keys.length === 0) return null;
  return (
    <div className="mt-0.5 text-xs text-muted-foreground" role="note" data-test="panelDroppedNote">
      {t("mcpApp.droppedNote", { reasons: keys.map((k) => t(k as Parameters<typeof t>[0])).join(t("mcpApp.droppedJoin")) })}
    </div>
  );
}

/**
 * 専用の場所を使えず、制限付きの枠に戻ったときの小さな注意 1 行（落とした宣言の注意と同じ見た目）。
 * 最初から対象外の理由（設定オフ・Windows など）のときは何も出さない。ストーリーからも使う
 */
export function McpAppPanelRestrictedNote({ reason }: { reason: string }) {
  const t = useT();
  const key = restrictedReasonKey(reason);
  if (!key) return null;
  return (
    <div className="mt-0.5 text-xs text-muted-foreground" role="note" data-test="panelRestrictedNote">
      {t("mcpApp.restrictedNote", { reason: t(key as Parameters<typeof t>[0]) })}
    </div>
  );
}

/**
 * 画面が求めたが Graphium がまだ対応していない機能の 1 行（枠の下。制限の注意と同じ見た目）。
 * 空なら何も出さない。ストーリーからも使う
 */
export function McpAppPanelUnsupportedNote({ features }: { features: UnsupportedFeature[] }) {
  const t = useT();
  const list = orderedFeatures(features);
  if (list.length === 0) return null;
  const names = list.map((f) => t(`mcpApp.unsupported.${f}` as Parameters<typeof t>[0])).join(t("mcpApp.unsupportedJoin"));
  return (
    <div className="mt-0.5 text-xs text-muted-foreground" role="note" data-test="panelUnsupportedNote">
      {t("mcpApp.unsupported", { features: names })}
    </div>
  );
}

/** 枠の右上に重ねる「大きく開く」の丸いボタン（ストーリーからも使う） */
export function McpAppPanelExpandButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t("mcpApp.expand")}
      data-tooltip={t("mcpApp.expand")}
      data-test="panelExpandButton"
      onClick={onClick}
      className="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-background/80 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <Maximize2 size={12} />
    </button>
  );
}

/** 大きく開いたときの Graphium の帯（枠の外にあるので、画面の側からは消せない。ストーリーからも使う） */
export function McpAppPanelFullscreenBar({ tool, server, onRestore }: { tool: string; server?: string; onRestore: () => void }) {
  const t = useT();
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-background px-3 text-xs" data-test="panelFullscreenBar">
      <AppWindow size={14} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate font-medium text-foreground">{tool}</span>
      {server && <span className="min-w-0 truncate text-muted-foreground">{server}</span>}
      <button
        type="button"
        data-test="panelRestoreButton"
        className="ml-auto flex shrink-0 items-center gap-1 rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
        onClick={onRestore}
      >
        <Minimize2 size={12} />
        {t("mcpApp.restore")}
      </button>
    </div>
  );
}

/** 画面がファイルを保存しようとしているときの確認の行（枠の下。チャットへ送る確認と同じ作り。ストーリーからも使う） */
export function McpAppPanelDownloadRequest({
  files,
  onAccept,
  onDismiss,
}: {
  files: Array<{ name: string; mimeType: string; size: number }>;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  return (
    <div className="mt-1 rounded border border-border p-2 text-xs text-muted-foreground" role="status" data-test="panelDownloadRequest">
      <div className="mb-1">{t("mcpApp.downloadRequest")}</div>
      <ul className="max-h-40 overflow-y-auto rounded bg-muted p-1.5 text-foreground">
        {files.map((f, i) => (
          <li key={i} className="flex items-baseline gap-2">
            <span className="min-w-0 truncate">{f.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {f.mimeType ? `${f.mimeType} · ` : ""}
              {formatBytes(f.size)}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-1.5 flex items-center gap-2">
        <button type="button" className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted" onClick={onAccept}>
          {t("mcpApp.downloadAccept")}
        </button>
        <button type="button" className="rounded border border-border px-2 py-0.5 hover:bg-muted" onClick={onDismiss}>
          {t("mcpApp.downloadDismiss")}
        </button>
      </div>
    </div>
  );
}

/** 読み込み中の 1 行（ストーリーからも使う） */
export function McpAppPanelLoading({ waiting = false }: { waiting?: boolean } = {}) {
  const t = useT();
  return (
    <div className="mt-1 w-full max-w-[95%] flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <Loader2 size={12} className="animate-spin" />
      {waiting ? t("mcpApp.waitingBackend") : t("mcpApp.loading")}
    </div>
  );
}

/**
 * 自作の HTML（カスタムブロック）を描くときに渡す。サーバーから画面を取らず、この HTML をそのまま枠に渡す。
 * 道具の呼び出しは無く、画面が ui/update-model-context で { input, result } を知らせたら onOutput に渡す
 */
export type McpAppHtmlSource = {
  html: string;
  onOutput?: (output: HtmlBlockOutput) => void;
  /**
   * 渡す表（利用者が選んだ、同じノートの表）。undefined は何も渡さない。
   * tool-input の arguments.graphiumTables に入れて渡し、変わったら tool-input をもう一度送る
   */
  tables?: GraphiumTable[];
  /** 表を渡しているブロック。画面からのリンクを開かせない（tables がまだ読めていなくても、選んだ時点で true） */
  blockLinks?: boolean;
};

/**
 * 枠の下端の取っ手。ドラッグ・上下キーで高さを変え、ダブルクリック（Home）で「画面に任せる」に戻す。
 * ドラッグ中は動かしている高さを onPreview で渡し、離したときに onCommit で確定する（残すのは確定だけ）
 */
export function PanelResizeHandle({
  height,
  auto,
  onPreview,
  onCommit,
}: {
  height: number;
  /** 画面に任せている（利用者が決めた高さが無い） */
  auto: boolean;
  onPreview: (h: number) => void;
  onCommit: (h: number | null) => void;
}) {
  const t = useT();
  const dragRef = useRef<{ startY: number; startH: number; last: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  // キーの連打は、最後の操作から少し待って 1 回だけ残す（取り消しの履歴を 1 つにする）
  const keyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingKeyRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const flushKey = () => {
    clearTimeout(keyTimerRef.current);
    const h = pendingKeyRef.current;
    pendingKeyRef.current = null;
    if (h !== null) onCommitRef.current(h);
  };
  // 外すときは、待っていた分を残す
  useEffect(() => () => flushKey(), []);
  // ドラッグの終わり（離した・キャンセル・取り込みを失った）。動かさずに離したときは何も変えない
  const finishDrag = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (d && d.last !== d.startH) onCommit(d.last);
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={t("mcpApp.resize.label")}
      aria-valuemin={PANEL_MIN_HEIGHT}
      aria-valuemax={PANEL_MAX_HEIGHT}
      aria-valuenow={Math.round(height)}
      aria-valuetext={auto ? t("mcpApp.resize.valueAuto", { px: String(Math.round(height)) }) : `${Math.round(height)} px`}
      tabIndex={0}
      data-tooltip={t("mcpApp.resize.tooltip")}
      data-test="panelResizeHandle"
      className="group flex h-3 w-full cursor-row-resize touch-none select-none items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { startY: e.clientY, startH: height, last: height };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d) return;
        d.last = heightFromDrag(d.startH, e.clientY - d.startY);
        onPreview(d.last);
      }}
      onPointerUp={finishDrag}
      onLostPointerCapture={finishDrag}
      onDoubleClick={() => {
        flushKey();
        onCommit(null);
      }}
      onKeyDown={(e) => {
        // どのキーもエディタ（周りのブロックの削除・移動・字下げ）へ渡さない。既定の動き（Tab での移動）は止めない
        e.stopPropagation();
        const next = heightFromKey(pendingKeyRef.current ?? height, e.key, e.shiftKey);
        if (next === undefined) return;
        e.preventDefault();
        if (next === null) {
          // 画面に任せる: すぐ残す
          clearTimeout(keyTimerRef.current);
          pendingKeyRef.current = null;
          onCommit(null);
          return;
        }
        onPreview(next);
        pendingKeyRef.current = next;
        clearTimeout(keyTimerRef.current);
        keyTimerRef.current = setTimeout(flushKey, PANEL_KEY_SAVE_DELAY_MS);
      }}
    >
      <span
        className={`h-1 w-10 rounded-full transition-colors ${
          dragging ? "bg-primary" : "bg-border group-hover:bg-muted-foreground/50 group-focus-visible:bg-muted-foreground/50"
        }`}
      />
    </div>
  );
}

export function McpAppPanel({
  panel,
  onComposeMessage,
  renderUnavailable,
  renderDeclined,
  htmlSource,
  fill = false,
  savedHeight = null,
  onHeightChange,
}: {
  /** 利用者が決めた高さ（ブロックに残した値。null は画面に任せる） */
  savedHeight?: number | null;
  /** 取っ手で高さが確定したとき（null は「画面に任せる」に戻した）。渡さなければ、この表示の間だけ覚える */
  onHeightChange?: (height: number | null) => void;
  panel: ChatAppPanel;
  /** 置き場所の幅いっぱいに描く（ノートのブロック用。既定はチャットの吹き出しに合わせた 95%） */
  fill?: boolean;
  /** 自作の HTML を描く（渡すと panel.server・resourceUri は使わない） */
  htmlSource?: McpAppHtmlSource;
  /**
   * パネルを出せないとき（理由は McpAppPanelNotice と同じ）に、説明の 1 行の代わりに描くもの。
   * ノートのブロックが静止画を出すために使う。null を返すと既定の説明 1 行になる
   */
  renderUnavailable?: (reason: PanelUnavailable) => ReactNode | null;
  /**
   * 開いただけ（何も実行させず、画面にも触れていない）で、画面からの呼び出しを利用者が断ったときに、
   * 枠の代わりに描くもの（ノートのブロックが、保存した入力と結果で見せるために使う）。
   * retry を押すと枠を開き直す（呼び出しはまた確かめる）。渡さなければ、枠を残して下に一言だけ出す
   */
  renderDeclined?: (info: { tool: string; retry: () => void }) => ReactNode;
  /**
   * パネルの「チャットで続ける」を、利用者が下の欄を見て押したときだけ、チャットの入力欄に入れる（送らない）。
   * 渡さない（入力欄の無い場面）ときは、メッセージの要求をエラーで返す
   */
  onComposeMessage?: (text: string) => void;
}) {
  const t = useT();
  // 橋を作り直さないよう、props と覚えておく値は ref で持つ（橋の effect の依存に入れると枠が開き直る）
  const composeRef = useRef(onComposeMessage);
  composeRef.current = onComposeMessage;
  const outputRef = useRef(htmlSource?.onOutput);
  outputRef.current = htmlSource?.onOutput;
  // 渡す表・リンクの扱いも、橋を作り直さないよう ref で持つ
  const tablesRef = useRef(htmlSource?.tables);
  tablesRef.current = htmlSource?.tables;
  const blockLinksRef = useRef(!!htmlSource?.blockLinks);
  // render 中ではなく、描いたあとに書く
  const blockLinksNow = !!htmlSource?.blockLinks;
  useLayoutEffect(() => {
    blockLinksRef.current = blockLinksNow;
  }, [blockLinksNow]);
  const bridgeRef = useRef<AppBridge | null>(null);
  const readyRef = useRef(false);
  const conflictWarnedRef = useRef(false);
  const htmlText = htmlSource?.html;
  const isHtml = htmlText !== undefined;
  const canCompose = !!onComposeMessage;
  // パネルが知らせた文脈（最新の 1 件だけ。AI へは自動で渡さず、入力欄に入れるときに見える形で添える）
  const contextRef = useRef("");
  // パネルがチャットに書こうとしている本文（文脈を添えた最終形）。最新の 1 件だけ。押すまで入力欄には入らない
  const [pendingCompose, setPendingCompose] = useState<string | null>(null);
  // 大きく開いているか（iframe は付け替えず、外側の div の見た目だけ切り替える）。橋の返事に使うので ref にも持つ
  const [displayMode, setDisplayMode] = useState<PanelDisplayMode>("inline");
  const displayModeRef = useRef<PanelDisplayMode>("inline");
  const applyDisplayMode = useCallback((mode: PanelDisplayMode) => {
    displayModeRef.current = mode;
    setDisplayMode(mode);
  }, []);
  // 画面が大きく開く機能に対応しているか（初期化後に、画面の申告で決まる）
  const [canFullscreen, setCanFullscreen] = useState(false);
  // 画面がファイルを保存しようとしている保留（利用者が選ぶまで Promise を待たせる。最新の 1 件だけ）
  const [pendingDownload, setPendingDownload] = useState<DownloadCandidate[] | null>(null);
  const downloadRef = useRef<{ files: DownloadCandidate[]; resolve: (r: { isError?: boolean }) => void } | null>(null);
  // 実行中に分かった、使えない機能の頼み（小窓・リンクの保存・AI の呼び出し）。枠を作り直すと消える
  const [runtimeUnsupported, setRuntimeUnsupported] = useState<UnsupportedFeature[]>([]);
  const addUnsupported = useCallback((f: UnsupportedFeature) => {
    setRuntimeUnsupported((prev) => (prev.includes(f) ? prev : [...prev, f]));
  }, []);
  /** 保留の保存の頼みを終える（待っている画面へ返事を返す。宙に浮かせない） */
  const settleDownload = useCallback((isError: boolean) => {
    const d = downloadRef.current;
    downloadRef.current = null;
    setPendingDownload(null);
    d?.resolve(isError ? { isError: true } : {});
  }, []);
  const initialReason: PanelUnavailable | null =
    !canShowAppPanels(isHtml ? "html" : "mcp") ? "unsupported-platform" : panel.resultOmitted ? "omitted" : null;
  const [state, setState] = useState<LoadState>(
    initialReason ? { status: "unavailable", reason: initialReason } : { status: "loading" },
  );
  const [iframeEl, setIframeEl] = useState<HTMLIFrameElement | null>(null);
  // デスクトップ版は、裏のバックエンド（sidecar）の状態を見る。起動直後は枠・リソースの取得を待たせる。
  // Web 版は sidecar が無いので、常に ready 扱い
  const desktop = isTauri();
  const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus>(() => (desktop ? getSidecarState().status : "ready"));
  useEffect(() => {
    if (!desktop) return;
    setSidecarStatus(getSidecarState().status);
    return subscribeSidecarState((s) => setSidecarStatus(s.status));
  }, [desktop]);
  const waitingBackend =
    decideBackendAction({ desktop, sidecar: sidecarStatus, phase: "before", attempt: 0 }) === "wait";
  // リソースを取り直す印（届かなかったとき、起動の通知か Web の間隔で進める）
  const [fetchTick, setFetchTick] = useState(0);
  // 取り直した回数（入力が変わったら 0 に戻す）。ready の通知による回数は別に数える
  const retryRef = useRef(0);
  const readyRetryRef = useRef(0);
  // いまの枠から隔離ページの ready が届いたか（来ないまま止まった枠を、起動の通知で作り直す判断に使う）
  const sandboxReadyRef = useRef(false);
  const stateRef = useRef<LoadState>(state);
  stateRef.current = state;
  const [height, setHeight] = useState(PANEL_INITIAL_HEIGHT);
  // 利用者が取っ手で決めた高さ（null は画面に任せる）。残した値が変わったら追従する
  const [userHeight, setUserHeight] = useState<number | null>(savedHeight);
  useEffect(() => setUserHeight(savedHeight), [savedHeight]);
  const onHeightChangeRef = useRef(onHeightChange);
  onHeightChangeRef.current = onHeightChange;
  // 画面の申告の数え方（時間切れの判断に使う）: 従った申告があるか・反響の回数と最後の値
  const reportedRef = useRef(false);
  const echoCountRef = useRef(0);
  const lastEchoRef = useRef(0);
  // 利用者が決めた高さ（橋の effect からも読む）
  const userHeightRef = useRef<number | null>(savedHeight);
  // いま枠に出している高さ（申告の判定に使う。描画のたびに合わせる）
  const shownHeightRef = useRef(height);
  // パネルが開こうとしたリンク（利用者が押したときだけ開く。保留は最新の 1 件）
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  // 表を渡しているので、リンクを開かなかった（閉じるか数秒で消える）
  const [linkBlocked, setLinkBlocked] = useState(false);
  // パネルが自分の枠を別のページへ遷移させたので閉じた
  const [navigated, setNavigated] = useState(false);
  // 枠を作り直す印（すでに HTML を渡した枠とは、橋を作り直しても接続し直せないので、枠ごと開き直す）
  const [frameKey, setFrameKey] = useState(0);
  // 枠の決まり方。自作の HTML は不透明のまま。MCP サーバーの画面は、リソースが届いたら専用オリジンを試す
  const [plan, setPlan] = useState<FramePlan>(isHtml ? { kind: "opaque", reason: "custom-block" } : { kind: "pending" });
  // 専用オリジンから戻したら、この画面ではもう試さない（戻したのに作り直しのたびに 8 秒待たせない）
  const [forceOpaque, setForceOpaque] = useState(false);
  // 落とした宣言（厳しい規則）。専用オリジンの枠のときだけ見せる
  const [dropped, setDropped] = useState<DroppedDomain[]>([]);
  const planKindRef = useRef<FramePlan["kind"]>(plan.kind);
  // 設定で保存領域を消している間は枠を外す（掃除ページが空にできるように）。外れたのを待つ側の解放待ち
  const [suspended, setSuspended] = useState(false);
  const suspendedRef = useRef(false);
  const suspendWaitersRef = useRef<Array<() => void>>([]);
  // この画面が登録した MCP サーバーの id（サーバーを設定から消したあとでも、掃除の対象を自分で分かるように）
  const originServerIdRef = useRef<string | null>(null);
  // 専用オリジンの枠を出している間は数える（設定オフで一時的に開いた窓口を閉じてよいかの判断）
  const usesOrigin = !isHtml && plan.kind === "origin" && !suspended;
  useEffect(() => {
    if (!usesOrigin) return;
    return trackPanelOriginUse();
  }, [usesOrigin]);
  // 実際に使う枠の決まり方。カスタムブロック（自作の HTML）は、plan が何であっても必ず不透明（描画も橋もこれを通る）
  const framePlan = effectiveFramePlan(isHtml, plan);
  // 不透明な枠の URL。切符で受け取る端末では、枠を作り直す（frameKey）たびに新しい切符をもらう
  const frameSrc = useIsolatedFrameSrc(
    state.status === "ready" ? state.resource.csp : undefined,
    frameKey,
    state.status === "ready" && framePlan.kind === "opaque" && !navigated,
  );
  // デスクトップ版の不透明な枠は、3001 の相手が自分の sidecar だと確かめてから出す（backend-proof.ts）。
  // 専用オリジンの枠は、枠ごとの proof で別に確かめている
  const backendProof = useBackendProof(frameKey, state.status === "ready" && framePlan.kind === "opaque", sidecarStatus);
  // 切符の枠から ready が来なかったとき、新しい切符で 1 回だけやり直した印
  const ticketRetriedRef = useRef(false);
  const planResourceRef = useRef<unknown>(null);
  // 枠が自分で別のページへ遷移したかの見張り（load の回数。生きている印の途切れは橋の effect が見る）
  const loadsRef = useRef(0);
  const watchRef = useRef<FrameWatch | null>(null);
  const lostRef = useRef<((reason: FrameLostReason, detail?: Record<string, unknown>) => void) | null>(null);
  // 画面からの呼び出しを利用者が断ったあと（枠ごと。断ったら同じ枠では聞かずに断り続ける）
  const declineRef = useRef<FrameDecline | null>(null);
  const [declineInfo, setDeclineInfo] = useState<{ tool: string; skipped: number; view: DeclineView } | null>(null);
  // 利用者が枠の中に触れたか（枠にフォーカスが移った）。断ったあとの見せ方を決める
  const touchedRef = useRef(false);
  useEffect(() => {
    touchedRef.current = false;
    if (!iframeEl) return;
    // 枠の中を押すと、親の window からフォーカスが外れて枠に移る
    const onBlur = () => {
      setTimeout(() => {
        if (document.activeElement === iframeEl) touchedRef.current = true;
      }, 0);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [iframeEl]);

  // 枠を作り直したら、前の枠が知らせた文脈と保留は捨てる
  useEffect(() => {
    contextRef.current = "";
    setPendingCompose(null);
    setPendingLink(null);
    setDeclineInfo(null);
    setRuntimeUnsupported([]);
  }, [frameKey]);

  // リソース（HTML）を取る。出せない理由が決まっているときは取りに行かない
  useEffect(() => {
    if (initialReason) return;
    // デスクトップ版で sidecar が起動中なら、枠も取得も待つ（隔離ページも API も sidecar が配る）
    if (waitingBackend) {
      setState({ status: "loading" });
      return;
    }
    // 自作の HTML: サーバーへは取りに行かない（道具の一覧も無い）
    if (htmlText !== undefined) {
      // 既定の見た目は描くときにだけ差し込む（保存した HTML・そのハッシュは変えない。大きさの判定は差し込み前に済んでいる）
      setState({ status: "ready", resource: { html: panelHtmlFor(htmlText) ?? htmlText, tools: [] } });
      return;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setState({ status: "loading" });
    fetchMcpAppResource(panel.server, panel.resourceUri, panel.tool).then(
      (resource) => {
        if (!cancelled) setState({ status: "ready", resource });
      },
      (err) => {
        if (cancelled) return;
        // status が無い = sidecar に届かなかった（Web 版で裏の動作が無いなど）
        const unreachable = err instanceof McpAppApiError && err.status === undefined;
        // Web 版: 一時的な失敗に備え、間隔を伸ばしながら数回だけ取り直す（デスクトップは sidecar の通知で取り直す）
        if (unreachable && !desktop && decideBackendAction({ desktop, sidecar: sidecarStatus, phase: "unreachable", attempt: retryRef.current }) === "retry") {
          const delay = webRetryDelayMs(retryRef.current);
          retryRef.current += 1;
          retryTimer = setTimeout(() => setFetchTick((n) => n + 1), delay);
          return;
        }
        setState({ status: "unavailable", reason: unreachable ? "unreachable" : "resource-failed" });
      },
    );
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
    // sidecarStatus は取り直しの判定にだけ使う（値の変化で取り直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel.server, panel.resourceUri, panel.tool, initialReason, htmlText, waitingBackend, fetchTick, desktop]);

  // 取るリソースが変わったら、取り直しの回数を数え直す
  useEffect(() => {
    retryRef.current = 0;
    readyRetryRef.current = 0;
  }, [panel.server, panel.resourceUri, panel.tool, htmlText]);

  // sidecar が ready になった通知（デスクトップ版）: 届かなかった画面は取り直し、
  // 隔離ページの ready が来ないまま止まった枠は作り直す。1 回ずつ（ready なのに失敗し続けても回さない）
  const prevSidecarRef = useRef<SidecarStatus>(sidecarStatus);
  useEffect(() => {
    const prev = prevSidecarRef.current;
    prevSidecarRef.current = sidecarStatus;
    if (!desktop || sidecarStatus !== "ready" || prev === "ready") return;
    const cur = stateRef.current;
    if (cur.status === "unavailable" && cur.reason === "unreachable") {
      if (decideBackendAction({ desktop, sidecar: sidecarStatus, phase: "unreachable", attempt: 0 }) === "retry") {
        setFetchTick((n) => n + 1);
      }
    } else if (cur.status === "ready" && !sandboxReadyRef.current && planKindRef.current !== "pending") {
      if (decideBackendAction({ desktop, sidecar: sidecarStatus, phase: "frame-stalled", attempt: 0 }) === "retry") {
        // 専用オリジンの枠は nonce が一回限り: 古い nonce の枠を出さずに、決め直して新しい nonce で作り直す
        if (planKindRef.current === "origin") {
          planKindRef.current = "pending";
          setPlan({ kind: "pending" });
        }
        setFrameKey((k) => k + 1);
      }
    }
  }, [sidecarStatus, desktop]);

  const resource = state.status === "ready" ? state.resource : null;

  // 枠の決まり方を決める（MCP サーバーの画面だけ）。専用オリジンを使えるなら、宣言を登録して nonce を受け取る。
  // 枠を作り直すたびに新しい nonce が要る（一回限り）ので、専用オリジンのときは枠の作り直しのたびに決め直す
  useEffect(() => {
    // sidecar の起動待ちの間は、登録も nonce も取りに行かない（リソースが届く＝待ちが終わってから）
    if (isHtml || !resource || waitingBackend) return;
    if (forceOpaque) {
      if (planKindRef.current !== "opaque") {
        planKindRef.current = "opaque";
        setPlan({ kind: "opaque", reason: "ready-timeout" });
      }
      return;
    }
    // この画面は不透明に決まっている（使えない環境）なら、枠を作り直しても決め直さない
    if (planResourceRef.current === resource && planKindRef.current === "opaque") return;
    planResourceRef.current = resource;
    let cancelled = false;
    planKindRef.current = "pending";
    setPlan({ kind: "pending" });
    void preparePanelOrigin({ serverName: panel.server, declaration: resource.csp }).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        planKindRef.current = "origin";
        originServerIdRef.current = r.prepared.serverId;
        setDropped(r.prepared.dropped);
        setPlan({ kind: "origin", origin: r.prepared.origin, nonce: r.prepared.nonce, proof: r.prepared.proof });
      } else {
        planKindRef.current = "opaque";
        setDropped([]);
        setPlan({ kind: "opaque", reason: r.reason });
        console.info(`[mcp-app:${panel.server}] 専用オリジンを使わず、不透明な枠で開きます: ${r.reason}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isHtml, resource, forceOpaque, frameKey, panel.server, waitingBackend]);

  // 設定で「画面の保存領域を消す」・サーバーを消すとき: 先に枠を外し（外れたら知らせる）、済んだら新しい乱数で作り直す
  useEffect(() => {
    if (isHtml) return;
    return registerPanelClearHandler({
      suspend: (serverId) => {
        if (planKindRef.current !== "origin" || originServerIdRef.current !== serverId) return undefined;
        suspendedRef.current = true;
        setSuspended(true);
        return new Promise<void>((resolve) => suspendWaitersRef.current.push(resolve));
      },
      resume: (serverId) => {
        if (!suspendedRef.current || originServerIdRef.current !== serverId) return;
        suspendedRef.current = false;
        // 古い nonce（使い済み）の枠を一瞬も出さない: 作り直しの決め直しが済むまで pending にする
        planKindRef.current = "pending";
        setPlan({ kind: "pending" });
        setSuspended(false);
        setFrameKey((k) => k + 1);
      },
    });
  }, [isHtml]);
  // 枠が外れた（畳んだ表示になった）あとで、待っている掃除に知らせる
  useEffect(() => {
    if (!suspended) return;
    const waiters = suspendWaitersRef.current.splice(0);
    for (const w of waiters) w();
  }, [suspended]);

  // 枠と話す橋。枠の load より前に聞き始めたいので layout effect（隔離ページの ready を取りこぼさない）。
  // StrictMode の二重実行では、先の橋を同期的に閉じてから作り直す（古い橋が返事を二重に返さない）
  useLayoutEffect(() => {
    const frameWindow = iframeEl?.contentWindow;
    if (!iframeEl || !frameWindow || !resource || navigated) return;
    // この枠へはもう HTML を渡してある（入力や結果の変化で effect が再実行された）。
    // 受け直せるのは新しい枠だけなので、閉じて開き直す。ここでは何も送らない
    const gate = htmlGateFor(iframeEl);
    if (gate.sent) {
      // 専用オリジンの枠は nonce が一回限りなので、古い nonce の枠を出さずに決め直す
      if (planKindRef.current === "origin") {
        planKindRef.current = "pending";
        setPlan({ kind: "pending" });
      }
      setFrameKey((k) => k + 1);
      return;
    }
    // 枠が専用オリジンのとき（枠の要素が作られた時点の決まりと同じ plan）。ready・HTML・橋の通信を、そのオリジンに縛る
    const effective = effectiveFramePlan(isHtml, plan);
    const originPlan = effective.kind === "origin" ? effective : null;
    // 専用オリジンの枠なのに、まだ決め直し中（pending）や不透明の plan のときは、枠の要素と plan がずれている。何もしない
    if (iframeEl.dataset.panelMode !== (originPlan ? "origin" : "opaque")) return;
    loadsRef.current = 0;
    sandboxReadyRef.current = false;
    reportedRef.current = false;
    echoCountRef.current = 0;
    let reportTimer: ReturnType<typeof setTimeout> | undefined;

    // 枠に渡す入力: 残した入力に、渡す表を予約キーで足す。作者が同じ名前の入力を使っていたら上書きしない
    const toolInputArgs = () => {
      const { args, conflict } = withGraphiumTables(panel.input, tablesRef.current);
      if (conflict && !conflictWarnedRef.current) {
        conflictWarnedRef.current = true;
        console.warn("graphiumTables は表を渡すための予約名です。この HTML の入力に同じ名前があるので、表は渡しません。");
      }
      return args;
    };

    const bridge = new AppBridge(
      null,
      { name: "Graphium", version: pkg.version },
      {
        openLinks: {},
        // 自作の HTML には呼べる道具が無い
        ...(isHtml ? {} : { serverTools: {}, serverResources: {} }),
        logging: {},
        // チャットへの送信は入力欄に入れる先があるときだけ受ける
        ...(canCompose ? { message: {} } : {}),
        updateModelContext: {},
        // ファイルの保存は、保存の手がある環境だけ（iOS の同じプロセスのバックエンドは、保存ダイアログを確かめていないので宣言しない）
        ...(getInProcessBackend() ? {} : { downloadFile: {} }),
      },
      {
        hostContext: {
          // 枠は暗い表示でも白い紙の上に置く。静止画が印刷と書き出しに載るため
          theme: "light",
          displayMode: displayModeRef.current,
          availableDisplayModes: ["inline", "fullscreen"],
          locale: getLocale(),
          ...currentPanelHostEnv(),
          // 標準のスタイル変数（McpUiHostStyles.variables）。対応する Graphium の値があるものだけ
          styles: { variables: hostContextStyles().variables as McpUiStyles },
          containerDimensions: { height: userHeightRef.current ?? viewportFitHeight(iframeEl), maxWidth: iframeEl.clientWidth },
        },
      },
    );
    let initialized = false;
    let closed = false;
    bridgeRef.current = bridge;
    readyRef.current = false;

    bridge.oninitialized = () => {
      initialized = true;
      readyRef.current = true;
      if (closed) return;
      // 画面が大きく開くことに対応しているときだけ、「大きく開く」を出す
      try {
        setCanFullscreen(!!bridge.getAppCapabilities?.()?.availableDisplayModes?.includes("fullscreen"));
      } catch {
        setCanFullscreen(false);
      }
      // 大きさを申告しない画面（3D の点群など）は、細長いままにせず幅に応じた高さにする。
      // 申告が来ていれば何もしない（来たものに従う）
      reportTimer = setTimeout(() => {
        if (closed) return;
        const next = heightAfterReportWait({
          followed: reportedRef.current,
          echoes: echoCountRef.current,
          lastEcho: lastEchoRef.current,
          width: iframeEl.clientWidth,
        });
        if (next !== null) setHeight(Math.min(next, viewportFitHeight(iframeEl)));
      }, PANEL_REPORT_WAIT_MS);
      void bridge.sendToolInput({ arguments: toolInputArgs() }).catch(() => {});
      if (panel.result !== undefined) {
        void bridge.sendToolResult(panel.result as Parameters<AppBridge["sendToolResult"]>[0]).catch(() => {});
      }
    };
    // この枠の中で確かめた呼び出し（画面だけが使う道具 × 同じ URL。枠を作り直すと消える）。
    // 答えを待っている間に同じ呼び出しが続けて来ても、ダイアログは 1 つだけ出して同じ答えを使う
    const answersInFrame = new Map<string, Promise<boolean>>();
    // 書き換えの確認だけで聞く呼び出しをさばける（利用者が「この画面を開いている間は聞かない」と選んだ形を覚える。
    // サーバー × 道具名 × 引数の形。保存しない。枠を作り直すと消える。同じ形が続けて来たら先の答えを待つ）
    const whileOpenGate = createWhileOpenGate();
    // 利用者が断ったら、この枠では確認の要る呼び出しを聞かずに断り続ける（待っているダイアログも取り下げる）
    const decline = createFrameDecline();
    declineRef.current = decline;
    const showDecline = () => {
      if (closed) return;
      setDeclineInfo(
        decline.isDeclined
          ? { tool: decline.tool ?? "", skipped: decline.skipped, view: decline.view(touchedRef.current) }
          : null,
      );
    };
    // パネルから道具を呼ぶ → そのパネルの MCP サーバーへ中継
    // （チャットと同じ承認の決まりを通す。書き換えるかもしれない道具は、利用者が許したときだけ走る）
    bridge.oncalltool = async (params) => {
      type Result = Awaited<ReturnType<NonNullable<AppBridge["oncalltool"]>>>;
      if (closed) throw new Error("The panel is closed");
      if (isHtml) throw new Error("This block has no tools to call");
      const compute = () =>
        panelToolApproval(
          getEnabledMcpServers(),
          panel.server,
          params.name,
          resource.tools,
          params.arguments ?? {},
          knownToolFingerprint,
        );
      let check = compute();
      const meta = resource.tools?.find((x) => x.name === params.name);
      // 画面専用の道具（AI からは呼べない）だけが「開いている間は聞かない」の対象
      const panelOnly = isPanelOnlyTool(meta);
      // 断ったら、この枠でまだ待っているダイアログも取り下げる（signal は断るたびに abort される）
      const askSignal = decline.signal;
      const ask = () =>
        confirmToolWithDialogDetail(
          {
            server: panel.server,
            name: params.name,
            ...(meta?.title ? { title: meta.title } : {}),
            input: params.arguments ?? {},
            caller: "panel",
            ...(panelOnly ? { panelOnly: true } : {}),
            reasons: check.reasons,
            ...(check.urls.length > 0 ? { urls: check.urls } : {}),
            ...(check.fingerprint ? { fingerprint: check.fingerprint } : {}),
          },
          askSignal,
        );
      const declined = { isError: true, content: [{ type: "text", text: translate("mcpApp.callDeclined") }] } as Result;
      // 利用者が断った（または取り下げた）: この枠では以後聞かずに断る。画面には「実行しなかった」とだけ返す
      const onDeclined = () => {
        if (closed) throw new Error("The panel is closed");
        // 名前は画面が選べる（一覧に無い名前でも呼べる）ので、見せる長さを切る
        decline.declined(shortToolLabel(meta?.title || params.name));
        showDecline();
        return declined;
      };
      // この枠で一度断っていれば、確認の要る呼び出しは聞かずに断る（実行しない）
      if (decline.skip(check.reasons.length > 0)) {
        showDecline();
        return declined;
      }
      if (check.reasons.length > 0 && canApproveWhileOpen(check.reasons, panelOnly)) {
        // 書き換えの確認だけ: 開いている間は聞かない形か見て、続けて来た同じ形は先の答えを待つ
        const ok = await whileOpenGate.run(
          whileOpenKey(panel.server, params.name, params.arguments ?? {}),
          params.arguments ?? {},
          () => {
            check = compute();
            return check.reasons;
          },
          ask,
          () => closed,
        );
        if (!ok) return onDeclined();
      } else if (check.reasons.length > 0) {
        const key = check.sessionKey;
        let answer = key !== undefined ? answersInFrame.get(key) : undefined;
        if (!answer) {
          answer = ask()
            .then((r) => r.approved)
            .catch(() => false);
          if (key !== undefined) answersInFrame.set(key, answer);
        }
        const approved = await answer;
        if (!approved) {
          // 断った答えは覚えない（この枠では以後 decline が聞かずに断る。「もう一度確かめる」のあとはまた聞く）
          if (key !== undefined && answersInFrame.get(key) === answer) answersInFrame.delete(key);
          return onDeclined();
        }
        if (closed) throw new Error("The panel is closed");
      }
      decline.ran();
      return (await callMcpAppTool(panel.server, params.name, params.arguments)) as Result;
    };
    // リンクを開く要求は http/https だけ。すぐには開かず、パネルの下に出して利用者が押したときだけ開く。
    // 開いたかどうかはパネルへ返さない（押されるまで待たせない）。
    // 表を渡しているブロックは、開かずに断る（表の中身が URL に混ざって外へ出ないように）
    bridge.onopenlink = async ({ url }) => {
      // 作り直す前の古い枠からの要求は通さない（この橋は枠を作り直すと閉じる）
      if (closed) return { isError: true };
      const decision = decideOpenLink(url, blockLinksRef.current);
      if (!decision.ok) {
        if (decision.reason === "tables") setLinkBlocked(true);
        return { isError: true };
      }
      setPendingLink(decision.url);
      return {};
    };
    // 大きさの変化は高さだけ反映（幅は親に合わせる）
    bridge.onsizechange = ({ height: h }) => {
      if (h === undefined) return;
      // 大きく開いている間の申告は使わない（枠はウインドウに合わせる。戻したあとの高さを狂わせない）
      if (displayModeRef.current === "fullscreen") return;
      // 今の枠より少し小さいだけの申告は、枠に従って縮み続ける画面の反響なので、枠を動かさず回数だけ数える
      const j = judgeReportedHeight(shownHeightRef.current, Math.min(clampPanelHeight(h), viewportFitHeight(iframeEl)));
      if (j.kind === "echo") {
        echoCountRef.current += 1;
        lastEchoRef.current = j.height;
        return;
      }
      reportedRef.current = true;
      setHeight(j.height);
    };
    // 大きく開く: 利用者がその枠を触っているときだけ受ける（勝手に画面を覆わせない）。小窓は未対応
    bridge.onrequestdisplaymode = async ({ mode }) => {
      if (closed) return { mode: displayModeRef.current };
      if (mode === "fullscreen") {
        if (document.activeElement !== iframeEl) return { mode: displayModeRef.current };
        applyDisplayMode("fullscreen");
        return { mode: "fullscreen" as const };
      }
      if (mode === "inline") {
        applyDisplayMode("inline");
        return { mode: "inline" as const };
      }
      addUnsupported("pip");
      return { mode: displayModeRef.current };
    };
    // 画面からの「閉じて」: 大きく開いているときだけ元に戻す（ノートのブロックや会話の履歴は、画面の頼みで消さない）
    bridge.onrequestteardown = () => {
      if (!closed && displayModeRef.current === "fullscreen") applyDisplayMode("inline");
    };
    // ファイルの保存: 候補（埋め込みの中身）だけ受ける。確認の行を出して、利用者の選択まで返事を待たせる
    // 能力を宣言していない所（保存の手を確かめていない iPad）では受けない
    if (!getInProcessBackend()) bridge.ondownloadfile = async ({ contents }) => {
      if (closed) return { isError: true };
      // 確認を出している間は、次の頼みを断る（押す直前に行の中身を差し替えさせない）
      if (downloadRef.current) return { isError: true };
      const plan = planDownload(contents);
      // リンク（外へ取りに行く形）は保存しない
      if (plan.links > 0) addUnsupported("download-link");
      if (plan.refused || plan.files.length === 0) return { isError: true };
      return new Promise<{ isError?: boolean }>((resolve) => {
        downloadRef.current = { files: plan.files, resolve };
        setPendingDownload(plan.files);
      });
    };
    // AI の呼び出し（sampling）は未対応。能力は宣言していないので、呼んできた画面には記録してエラーを返す
    bridge.oncreatesamplingmessage = async () => {
      addUnsupported("sampling");
      throw new Error("Sampling is not supported by this host");
    };
    bridge.onloggingmessage = ({ level, logger, data }) => {
      console.debug(`[mcp-app:${panel.server}] ${level}${logger ? ` ${logger}` : ""}`, data);
    };
    // チャットへのメッセージ: 保留の欄に出し、利用者が押したときだけ入力欄に入れる（送らない。見て直して送る）。
    // text 以外は捨て、制御文字を除き 4,000 文字まで。覚えている文脈があれば見える形で添える
    bridge.onmessage = async ({ content }) => {
      const compose = composeRef.current;
      if (closed || !compose) throw new Error("There is no chat input to put the message into");
      const body = messageTextFrom(content);
      if (!body) return { isError: true };
      const note = formatContextNote(contextRef.current, (text) => translate("mcpApp.contextNote", { text }));
      const text = withContext(body, note);
      // すぐには入れず、パネルの下に出す（利用者が受け入れていない保留なので、新しい要求で差し替える）
      setPendingCompose(text);
      return {};
    };
    // パネルの状態の知らせ: 最新の 1 件だけ覚える（2,000 文字まで）。ここでは AI へ渡さない
    // 自作の HTML は structuredContent に { input, result } を入れて知らせる（カスタムブロックの決まり）。
    // ここではブロックへ渡すだけで、保存は利用者が押したときだけ（ブロックの側）
    bridge.onupdatemodelcontext = async (params) => {
      contextRef.current = contextTextFrom(params.content);
      if (isHtml && !closed) {
        const output = htmlBlockOutputFrom(params);
        if (output) outputRef.current?.(output);
      }
      return {};
    };
    // リソースの読み出し・一覧: そのパネルのサーバー自身のものだけ（サーバー名で縛る）。
    // ui:// は確認なし。それ以外は枠ごとに、読む先ごとに利用者に聞く（回数の上限・断りの記憶は関所）。大きさ・件数の上限はサーバー側
    const resourceGate = createResourceReadGate((info, signal) => {
      const meta = resource.tools?.find((x) => x.name === panel.tool);
      return confirmToolWithDialog(
        {
          server: panel.server,
          name: panel.tool,
          ...(meta?.title ? { title: meta.title } : {}),
          input: {},
          caller: "panel",
          ...("uri" in info ? { resourceUri: info.uri } : { resourceList: true }),
        },
        signal,
      );
    });
    // 関所の答えが ok 以外なら、理由を分けたエラーで返す（回数の上限は利用者の断りと区別する）
    const throwUnlessOk = (answer: Awaited<ReturnType<typeof resourceGate>>) => {
      if (answer === "limit") throw new Error(translate("mcpApp.readLimit"));
      if (answer !== "ok") throw new Error(translate("mcpApp.readDeclined"));
    };
    bridge.onreadresource = async (params) => {
      type Result = Awaited<ReturnType<NonNullable<AppBridge["onreadresource"]>>>;
      if (closed) throw new Error("The panel is closed");
      if (isHtml) throw new Error("This block has no server to read resources from");
      throwUnlessOk(await resourceGate(params.uri));
      if (closed) throw new Error("The panel is closed");
      return (await readMcpAppResource(panel.server, params.uri)) as Result;
    };
    // 一覧は ui:// 以外の項目が含まれるときだけ、その枠で 1 回聞く（聞く前の結果は画面へ渡さない）
    bridge.onlistresources = async (params) => {
      type Result = Awaited<ReturnType<NonNullable<AppBridge["onlistresources"]>>>;
      if (closed) throw new Error("The panel is closed");
      if (isHtml) throw new Error("This block has no server to list resources from");
      const res = (await listMcpAppResources(panel.server, params?.cursor)) as { resources?: Array<{ uri?: unknown }> };
      const items = Array.isArray(res.resources) ? res.resources : [];
      if (items.some((r) => !(typeof r?.uri === "string" && r.uri.slice(0, 5).toLowerCase() === "ui://"))) {
        throwUnlessOk(await resourceGate.list());
        if (closed) throw new Error("The panel is closed");
      }
      return res as Result;
    };

    // 専用オリジンの枠を信用できない・使えないので、この画面は不透明な枠に戻す（利用者は何もしない）
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    const fallbackToOpaque = (reason: PanelFallbackReason) => {
      if (closed) return;
      clearTimeout(readyTimer);
      console.warn(`[mcp-app:${panel.server}] 専用オリジンの枠を使えないので、不透明な枠に戻します: ${reason}`);
      planKindRef.current = "opaque";
      setForceOpaque(true);
      setDropped([]);
      setPlan({ kind: "opaque", reason });
      setFrameKey((k) => k + 1);
    };
    if (originPlan) readyTimer = setTimeout(() => fallbackToOpaque("ready-timeout"), PANEL_READY_TIMEOUT_MS);
    // 切符で出した枠: 証明が合うまで信用しない。届かなければ新しい切符で 1 回だけやり直す
    const ticketed = !originPlan && needsFrameProof();
    const giveUp = () => {
      closed = true;
      clearTimeout(readyTimer);
      setState({ status: "unavailable", reason: "unreachable" });
    };
    if (ticketed) {
      readyTimer = setTimeout(() => {
        if (closed) return;
        if (ticketRetriedRef.current) return giveUp();
        ticketRetriedRef.current = true;
        setFrameKey((k) => k + 1);
      }, PANEL_READY_TIMEOUT_MS);
    }

    let connectBridge: () => void = () => {};
    // 隔離ページの ready を受けたら HTML を 1 回だけ渡す（送信元がこの枠であることを確かめる）。
    // 2 回目の ready は、パネルが自分の枠を隔離ページへ遷移させて HTML を受け直そうとした印
    // （許可先の広い CSP のページを作られうる）なので、HTML は渡さずパネルを閉じる
    const onReady = (event: MessageEvent) => {
      if (event.source !== frameWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (!data || data.type !== SANDBOX_READY_TYPE) return;
      // 「隔離ページから ready が届いた」印は、専用オリジンの枠と切符の枠では origin・proof が通ってから立てる
      // （通らない ready は信用しない。止まった枠の判定と、専用オリジンの ready の判定を食い違わせない）
      if (!originPlan && !ticketed) sandboxReadyRef.current = true;
      if (gate.next() === "navigated") {
        clearTimeout(readyTimer);
        lost("second-ready");
        return;
      }
      clearTimeout(readyTimer);
      if (originPlan) {
        // 送り元のオリジンと proof が期待どおりのときだけ HTML を渡す（枠が別のページへ移っていたり、別のプログラムが応えていたら渡さない）
        const verdict = panelReadyVerdict({
          eventOrigin: event.origin,
          expectedOrigin: originPlan.origin,
          givenProof: (data as { proof?: unknown }).proof,
          expectedProof: originPlan.proof,
        });
        if (verdict !== "ok") {
          fallbackToOpaque(verdict);
          return;
        }
        sandboxReadyRef.current = true;
        // 確かめられたので橋をつなぐ（枠の最初の通信 ui/initialize を取りこぼさないよう、HTML を渡す前に）
        connectBridge();
        // 送り先は専用オリジンだけ（"*" にしない）
        frameWindow.postMessage({ type: SANDBOX_HTML_TYPE, html: resource.html }, originPlan.origin);
      } else {
        if (ticketed) {
          // 頼んだ隔離ページではないものが応えている（別のアプリが口の番号を取った等）。何も渡さず閉じる
          if (!frameReadyIsTrusted(iframeEl, data)) {
            giveUp();
            return;
          }
          sandboxReadyRef.current = true;
          ticketRetriedRef.current = false;
          connectBridge();
        }
        // 枠のオリジンは不透明（"null"）なので targetOrigin は "*"。送るのは枠の window だけ
        frameWindow.postMessage({ type: SANDBOX_HTML_TYPE, html: resource.html }, "*");
      }
      // 隔離ページの生きている印が途切れたら（枠が外部のページへ遷移した）、遷移の扱いに合流させて閉じる
      const token = sandboxTokenOf(data);
      if (token) {
        watchRef.current?.dispose();
        watchRef.current = startFrameWatch({
          frameWindow,
          token,
          ...(originPlan ? { origin: originPlan.origin } : {}),
          onLost: (detail) => lost("heartbeat", detail),
        });
      }
    };
    // 枠が自分で遷移した（2 回目の ready・生きている印の途切れ・load の回数）。パネルを閉じ、どの判定かを残す
    const lost = (reason: FrameLostReason, detail: Record<string, unknown> = {}) => {
      if (closed) return;
      closed = true;
      resourceGate.dispose();
      logFrameLost("mcp-app", reason, { server: panel.server, ...detail });
      setPendingLink(null);
      setPendingCompose(null);
      setNavigated(true);
    };
    lostRef.current = lost;
    window.addEventListener("message", onReady);

    // 専用オリジンの枠は、送受信とも origin で縛るトランスポート。不透明な枠は今までどおり
    const transport: Transport = originPlan
      ? new OriginBoundTransport(frameWindow, originPlan.origin)
      : (new PostMessageTransport(frameWindow, frameWindow) as unknown as Transport);
    // 専用オリジンの枠は、ready が ok になるまで橋をつながない（ready 前の偽の枠が ui/initialize・tools/call などを
    // 送っても何も返らず、ハンドラも走らない）。ready が ok のとき、HTML を渡す直前につなぐ。切符の枠も同じ。
    // それ以外の不透明な枠は今までどおりすぐつなぐ
    connectBridge = () => {
      void bridge.connect(transport).catch(() => {});
    };
    if (!originPlan && !ticketed) connectBridge();

    // ウィンドウの大きさが変わったら、使える高さを伝え直す（パネルはそれに合わせて描き直す）
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (closed || !initialized) return;
        const fit = viewportFitHeight(iframeEl);
        setHeight((h) => Math.min(h, fit));
        // 大きく開いている間は、枠の実際の高さを伝える
        const h = displayModeRef.current === "fullscreen" ? iframeEl.clientHeight : (userHeightRef.current ?? fit);
        void Promise.resolve(bridge.sendHostContextChange({ containerDimensions: { height: h, maxWidth: iframeEl.clientWidth } })).catch(() => {});
      }, 200);
    };
    window.addEventListener("resize", onResize);

    return () => {
      closed = true;
      resourceGate.dispose();
      decline.dispose();
      if (declineRef.current === decline) declineRef.current = null;
      readyRef.current = false;
      if (bridgeRef.current === bridge) bridgeRef.current = null;
      // 枠の作り直し・外れ・外した後は、大きく開いたのを戻し、待たせている保存の頼みも終える
      applyDisplayMode("inline");
      setCanFullscreen(false);
      settleDownload(true);
      clearTimeout(resizeTimer);
      clearTimeout(reportTimer);
      clearTimeout(readyTimer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("message", onReady);
      watchRef.current?.dispose();
      watchRef.current = null;
      lostRef.current = null;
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
  }, [iframeEl, resource, navigated, canCompose, isHtml, panel.server, panel.input, panel.result, plan, applyDisplayMode, addUnsupported, settleDownload]);

  // 渡す表の中身が変わったら、初期化済みの枠へ tool-input をもう一度送る（枠は開き直さない）
  const tablesKey = htmlSource?.tables;
  const firstTablesRef = useRef(true);
  useEffect(() => {
    if (firstTablesRef.current) {
      firstTablesRef.current = false;
      return;
    }
    const bridge = bridgeRef.current;
    if (!bridge || !readyRef.current) return;
    const { args } = withGraphiumTables(panel.input, tablesRef.current);
    void bridge.sendToolInput({ arguments: args }).catch(() => {});
    // 入力そのものの変化では送り直さない（表が変わったときだけ）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tablesKey]);

  // 表を渡さなくなったら、断った知らせを下げる。渡し始めたら、保留のリンクを捨てる。知らせは数秒で消す
  // 一度でも表を渡した枠は、渡さなくなったら作り直す（表を覚えたままの画面で、リンクが開ける状態にしない）
  const passingRef = useRef(false);
  useEffect(() => {
    const passing = !!htmlSource?.blockLinks;
    if (shouldRebuildFrame(passingRef.current, passing)) {
      setPendingLink(null);
      setFrameKey((k) => k + 1);
    }
    passingRef.current = passing;
    if (!passing) {
      setLinkBlocked(false);
      return;
    }
    setPendingLink(null);
  }, [htmlSource?.blockLinks]);
  useEffect(() => {
    if (!linkBlocked) return;
    const timer = setTimeout(() => setLinkBlocked(false), 6000);
    return () => clearTimeout(timer);
  }, [linkBlocked]);

  const shownHeight = userHeight ?? height;
  shownHeightRef.current = shownHeight;
  userHeightRef.current = userHeight;
  // 取っ手で高さを決めたら、画面にも使える高さとして伝える（画面はそれに合わせて描き直せる）
  const commitHeight = (next: number | null) => {
    setUserHeight(next);
    onHeightChangeRef.current?.(next);
    const bridge = bridgeRef.current;
    if (bridge && readyRef.current && iframeEl) {
      const h = next ?? Math.min(height, viewportFitHeight(iframeEl));
      void Promise.resolve(bridge.sendHostContextChange({ containerDimensions: { height: h, maxWidth: iframeEl.clientWidth } })).catch(() => {});
    }
  };

  const fullscreen = displayMode === "fullscreen";
  // 大きく開いている間は、背面（ノート・チャット）をスクロールさせない。戻すとき・外すときに必ず元へ戻す
  useEffect(() => {
    if (!fullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [fullscreen]);
  // Esc で戻す（親の文書にフォーカスがあるときだけ効く。承認・確認のダイアログが出ているときは、そちらの Esc に任せる）
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-modal-portal="true"], [data-testid="confirm-dialog"]')) return;
      if (iframeEl && document.activeElement === iframeEl) iframeEl.blur();
      applyDisplayMode("inline");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullscreen, applyDisplayMode, iframeEl]);
  // 見せ方が変わったら画面へ知らせる（全画面では枠の実際の高さと幅）
  const sentModeRef = useRef<PanelDisplayMode>("inline");
  useLayoutEffect(() => {
    if (sentModeRef.current === displayMode) return;
    sentModeRef.current = displayMode;
    const bridge = bridgeRef.current;
    if (!bridge || !readyRef.current || !iframeEl) return;
    const h = displayMode === "fullscreen" ? iframeEl.clientHeight : (userHeightRef.current ?? viewportFitHeight(iframeEl));
    void Promise.resolve(
      bridge.sendHostContextChange({ displayMode, containerDimensions: { height: h, maxWidth: iframeEl.clientWidth } }),
    ).catch(() => {});
  }, [displayMode, iframeEl]);
  // 大きく開いている間は、枠の大きさが変わるたび（ウインドウ・下の注記の出入り）に使える大きさを伝え直す
  useEffect(() => {
    if (!fullscreen || !iframeEl || typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const ro = new ResizeObserver(() => {
      // 観察を始めた直後の 1 回は、見せ方の知らせで伝えているので送らない
      if (first) {
        first = false;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        const bridge = bridgeRef.current;
        if (!bridge || !readyRef.current || displayModeRef.current !== "fullscreen") return;
        void Promise.resolve(
          bridge.sendHostContextChange({ containerDimensions: { height: iframeEl.clientHeight, maxWidth: iframeEl.clientWidth } }),
        ).catch(() => {});
      }, 100);
    });
    ro.observe(iframeEl);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, [fullscreen, iframeEl]);
  // 使えない機能（資源の宣言＋実行中の頼み）
  const unsupported = useMemo(
    () => orderedFeatures([...(resource ? declaredUnsupported(resource) : []), ...runtimeUnsupported]),
    [resource, runtimeUnsupported],
  );

  if (navigated) return <>{renderUnavailable?.("navigated") ?? <McpAppPanelNotice reason="navigated" server={panel.server} />}</>;
  if (state.status === "loading") return <McpAppPanelLoading waiting={waitingBackend} />;
  // 専用オリジンを使えるか確かめている間は、枠を出さない（不透明な枠を一瞬出して作り直すと、画面が二重に動く）
  if (state.status === "ready" && (framePlan.kind === "pending" || suspended)) return <McpAppPanelLoading />;
  if (state.status === "unavailable") {
    return <>{renderUnavailable?.(state.reason) ?? <McpAppPanelNotice reason={state.reason} server={panel.server} />}</>;
  }
  // 確かめが通らない間は枠を出さない（枠が無ければ、HTML も入力も表も渡らない）
  // 確かめている間も枠の高さは保つ（枠を作り直すたびに画面が縮んで、読んでいる位置がずれないように）
  if (framePlan.kind === "opaque" && backendProof === "checking") {
    return (
      <div style={{ height: shownHeight }} data-test="mcp-app-proof-wait">
        <McpAppPanelLoading />
      </div>
    );
  }
  if (framePlan.kind === "opaque" && backendProof === "failed") {
    return <>{renderUnavailable?.("unreachable") ?? <McpAppPanelNotice reason="unreachable" server={panel.server} />}</>;
  }
  if (framePlan.kind === "opaque" && frameSrc.status === "pending") return <McpAppPanelLoading />;
  if (framePlan.kind === "opaque" && frameSrc.status === "failed") {
    const reason: PanelUnavailable = frameSrc.lost ? "frame-lost" : "unreachable";
    return <>{renderUnavailable?.(reason) ?? <McpAppPanelNotice reason={reason} server={panel.server} />}</>;
  }
  // 開いただけで断った: 枠を外して、保存した内容で見せる（開き直すと、呼び出しはまた確かめる）
  if (declineInfo?.view === "saved" && renderDeclined) {
    const retry = () => {
      // 専用オリジンの枠は nonce が一回限り: 決め直してから新しい枠を出す
      if (planKindRef.current === "origin") {
        planKindRef.current = "pending";
        setPlan({ kind: "pending" });
      }
      setDeclineInfo(null);
      setFrameKey((k) => k + 1);
    };
    return <>{renderDeclined({ tool: declineInfo.tool, retry })}</>;
  }

  // 利用者が戻したときは、枠からフォーカスを外す（Safari はボタンを押してもフォーカスが動かない。
  // 残したままだと、戻した直後に画面がもう一度大きく開ける）
  const restoreByUser = () => {
    if (iframeEl && document.activeElement === iframeEl) iframeEl.blur();
    applyDisplayMode("inline");
  };
  const acceptDownload = async () => {
    const d = downloadRef.current;
    if (!d) return;
    // 行は先に閉じる（保存のダイアログを待つ間に、同じ行を何度も押させない）
    downloadRef.current = null;
    setPendingDownload(null);
    let ok = true;
    for (const f of d.files) {
      try {
        // キャンセル・失敗が出たら、残りは保存しない
        if (!(await downloadBlob(f.toBlob(), f.name))) ok = false;
      } catch {
        ok = false;
      }
      if (!ok) break;
    }
    d.resolve(ok ? {} : { isError: true });
  };

  return (
    <div
      className={
        fullscreen
          ? `fixed inset-0 ${PANEL_FULLSCREEN_LAYER} flex flex-col bg-background`
          : `relative ${fill ? "w-full" : "mt-1 w-full max-w-[95%]"}`
      }
      data-display-mode={displayMode}
    >
      {fullscreen && <McpAppPanelFullscreenBar tool={panel.tool} server={isHtml ? undefined : panel.server} onRestore={restoreByUser} />}
      {canFullscreen && !fullscreen && <McpAppPanelExpandButton onClick={() => applyDisplayMode("fullscreen")} />}
      <iframe
        key={`${frameKey}-${framePlan.kind}`}
        ref={setIframeEl}
        title={t("mcpApp.frameTitle", { tool: panel.tool })}
        src={framePlan.kind === "origin" ? panelFrameSrc(framePlan.origin, framePlan.nonce) : frameSrc.status === "ready" ? frameSrc.src : undefined}
        sandbox={framePlan.kind === "origin" ? PANEL_ORIGIN_SANDBOX : PANEL_SANDBOX}
        data-panel-mode={framePlan.kind === "origin" ? "origin" : "opaque"}
        allow={PANEL_ALLOW}
        referrerPolicy="no-referrer"
        // load は、隔離ページと document.close で 2 回。それを超えたら遷移か書き直しなので閉じる
        onLoad={() => {
          loadsRef.current += 1;
          if (loadsRef.current > FRAME_MAX_LOADS && iframeEl && htmlGateFor(iframeEl).sent) {
            lostRef.current?.("loads", { loads: loadsRef.current });
          }
        }}
        className={
          fullscreen
            ? "gph-paper block min-h-0 w-full flex-1 border-0 bg-transparent"
            : `gph-paper block w-full bg-transparent rounded-md ${state.resource.prefers_border ? "border border-border" : "border-0"}`
        }
        style={fullscreen ? undefined : { height: shownHeight }}
      />
      {!fullscreen && (
        <PanelResizeHandle
          height={shownHeight}
          auto={userHeight === null}
          onPreview={(h) => setUserHeight(h)}
          onCommit={commitHeight}
        />
      )}
      {/* 枠の下の注記類。全画面では枠の下に中身ぶんの高さで置く（枠が残りを使う） */}
      <div className={fullscreen ? "max-h-[40vh] shrink-0 overflow-y-auto px-3 pb-2" : "contents"}>
        {declineInfo && (
          <McpAppPanelDeclinedNote
            tool={declineInfo.tool}
            skipped={declineInfo.skipped}
            onRetry={() => {
              // 枠は残したまま、次の呼び出しからまた確かめる
              declineRef.current?.reset();
              setDeclineInfo(null);
            }}
          />
        )}
        {framePlan.kind === "origin" && <McpAppPanelDroppedNote dropped={dropped} />}
        {!isHtml && plan.kind === "opaque" && plan.reason !== "custom-block" && <McpAppPanelRestrictedNote reason={plan.reason} />}
        <McpAppPanelUnsupportedNote features={unsupported} />
        {pendingDownload !== null && (
          <McpAppPanelDownloadRequest
            files={pendingDownload}
            onAccept={() => void acceptDownload()}
            onDismiss={() => settleDownload(true)}
          />
        )}
        {pendingCompose !== null && (
          <div className="mt-1 rounded border border-border p-2 text-xs text-muted-foreground" role="status">
            <div className="mb-1">{t("mcpApp.composeRequest")}</div>
            <div className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted p-1.5 text-foreground">
              {pendingCompose}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <button
                type="button"
                className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
                onClick={() => {
                  const text = pendingCompose;
                  setPendingCompose(null);
                  composeRef.current?.(text);
                }}
              >
                {t("mcpApp.composeAccept")}
              </button>
              <button
                type="button"
                className="rounded border border-border px-2 py-0.5 hover:bg-muted"
                onClick={() => setPendingCompose(null)}
              >
                {t("mcpApp.composeDismiss")}
              </button>
            </div>
          </div>
        )}
        {linkBlocked && (
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground" role="note" data-test="customBlockLinkBlocked">
            <span className="min-w-0">{t("customBlock.tables.linkBlocked")}</span>
            <button
              type="button"
              className="shrink-0 rounded border border-border px-2 py-0.5 hover:bg-muted"
              onClick={() => setLinkBlocked(false)}
            >
              {t("mcpApp.composeDismiss")}
            </button>
          </div>
        )}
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
    </div>
  );
}
