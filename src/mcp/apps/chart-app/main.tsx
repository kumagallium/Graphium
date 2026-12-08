// 会話の中に描くチャートの案（MCP Apps の View）。Graphium のチャットのチャートの案と同じ部品
// （ChartPreview。ノートのチャートと同じ描き方）で図を描き、図の型と X・Y の列をその場で選び直せる。
// 「Graphium に送る」を押したときだけ、案を Graphium の受け取り待ちに置く（ノートは書き換えない。
// 入れるのは、利用者が Graphium の「取り込み」で確かめて反映したとき）。
//
// データの受け取り: 道具の結果には参照（ノート ID と設定）だけが載る。画面はそれを画面専用の道具
// chart_preview に渡して、表のデータを受け取る（全体グラフの画面と同じ理由）。
//
// ⚠️ 外のサイトから何も読まない（CSP を空のまま通すため。ライブラリ・CSS は同梱）

import "../graph-app/storage-shim";

import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@modelcontextprotocol/ext-apps";

import { LocaleProvider, syncLocale, useLocale } from "../../../i18n";
import { parseChartBlockConfig, serializeChartBlockConfig, type ChartBlockConfig } from "../../../blocks/chart/chart-config";
import { ChartPreview, type ChartPreviewTable } from "../../../blocks/chart/preview";
import "../../../app.css";

type Ready = { noteId: string; noteTitle: string; config: string; tables: ChartPreviewTable[] };
type Status = { kind: "loading" } | { kind: "failed"; reason: string } | { kind: "ready"; data: Ready };
type SendState = { kind: "idle" } | { kind: "sending" } | { kind: "sent"; duplicate: boolean } | { kind: "failed"; reason: string };

const app = new App({ name: "Graphium chart", version: "1.0.0" });

let setStatusExternal: ((s: Status) => void) | null = null;
let pendingStatus: Status = { kind: "loading" };
function publish(s: Status): void {
  pendingStatus = s;
  setStatusExternal?.(s);
}

function resultText(result: { content?: unknown }): string {
  const content = Array.isArray(result.content) ? (result.content as { type?: string; text?: string }[]) : [];
  return content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n");
}

app.ontoolresult = (result) => {
  const ref = (result.structuredContent as Record<string, unknown> | undefined)?.graphiumChart as
    | { noteId?: unknown; config?: unknown }
    | undefined;
  if (!ref || typeof ref.noteId !== "string" || typeof ref.config !== "string") {
    publish({ kind: "failed", reason: resultText(result) || "No chart to draw" });
    return;
  }
  const noteId = ref.noteId;
  void (async () => {
    try {
      const res = await app.callServerTool({ name: "chart_preview", arguments: { noteId, config: ref.config } });
      const sc = res.structuredContent as { noteTitle?: string; config?: string; tables?: ChartPreviewTable[] } | undefined;
      if (res.isError || typeof sc?.config !== "string" || !Array.isArray(sc.tables)) {
        publish({ kind: "failed", reason: resultText(res) || "Could not get the table data" });
        return;
      }
      publish({ kind: "ready", data: { noteId, noteTitle: sc.noteTitle ?? "", config: sc.config, tables: sc.tables } });
    } catch (e) {
      publish({ kind: "failed", reason: e instanceof Error ? e.message : String(e) });
    }
  })();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.locale) syncLocale(ctx.locale.toLowerCase().startsWith("ja") ? "ja" : "en");
};

/** この画面だけの言葉（アプリの i18n には無い） */
const LABELS = {
  ja: {
    title: (t: string) => `「${t}」へのチャートの案`,
    send: "Graphium に送る",
    sending: "送っています…",
    sent: "送りました。Graphium の「取り込み」で確かめて反映してください。",
    duplicate: "同じ案がもう届いています。Graphium の「取り込み」で確かめてください。",
    failedSend: "送れませんでした",
    failed: "チャートを表示できませんでした",
    hint: "細かな調整は、反映したあとノートのチャートで",
  },
  en: {
    title: (t: string) => `Chart for "${t}"`,
    send: "Send to Graphium",
    sending: "Sending…",
    sent: "Sent. Review and apply it under Intake in Graphium.",
    duplicate: "The same chart is already waiting under Intake in Graphium.",
    failedSend: "Could not send",
    failed: "Could not show the chart",
    hint: "Fine-tune it in the note's chart after you apply it",
  },
} as const;

function Root() {
  const { locale } = useLocale();
  const L = locale === "ja" ? LABELS.ja : LABELS.en;
  const [status, setStatus] = useState<Status>(pendingStatus);
  useEffect(() => {
    setStatusExternal = setStatus;
    setStatus(pendingStatus);
    return () => {
      setStatusExternal = null;
    };
  }, []);
  const [config, setConfig] = useState<ChartBlockConfig | null>(null);
  const [send, setSend] = useState<SendState>({ kind: "idle" });
  const ready = status.kind === "ready" ? status.data : null;
  useEffect(() => {
    if (!ready) return;
    try {
      setConfig(parseChartBlockConfig(ready.config));
    } catch {
      setConfig(null);
    }
  }, [ready]);
  const locked = send.kind === "sending" || send.kind === "sent";
  const onChange = useMemo(
    () =>
      locked
        ? undefined
        : (next: ChartBlockConfig) => {
            setConfig(next);
            setSend({ kind: "idle" });
          },
    [locked],
  );

  if (status.kind === "loading") return <p className="p-4 text-sm text-muted-foreground">…</p>;
  if (status.kind === "failed" || !ready) {
    return (
      <div className="p-4 text-sm">
        <p className="font-semibold">{L.failed}</p>
        <p className="text-muted-foreground">{status.kind === "failed" ? status.reason : ""}</p>
      </div>
    );
  }
  if (!config) return <p className="p-4 text-sm text-muted-foreground">{L.failed}</p>;

  const doSend = async () => {
    setSend({ kind: "sending" });
    try {
      const res = await app.callServerTool({
        name: "chart_offer_submit",
        arguments: { noteId: ready.noteId, config: serializeChartBlockConfig(config) },
      });
      if (res.isError) {
        setSend({ kind: "failed", reason: resultText(res) });
        return;
      }
      const sc = res.structuredContent as { duplicate?: boolean } | undefined;
      setSend({ kind: "sent", duplicate: sc?.duplicate === true });
    } catch (e) {
      setSend({ kind: "failed", reason: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="bg-background p-3 text-sm">
      <p className="truncate pb-2 text-xs font-medium text-foreground" title={ready.noteTitle}>
        {L.title(ready.noteTitle)}
      </p>
      <ChartPreview config={config} tables={ready.tables} onChange={onChange} />
      <p className="pt-1 text-[11px] text-muted-foreground">{L.hint}</p>
      <div className="flex items-center justify-end gap-2 pt-3">
        {send.kind === "sent" && <p className="flex-1 text-xs text-foreground">{send.duplicate ? L.duplicate : L.sent}</p>}
        {send.kind === "failed" && (
          <p className="flex-1 text-xs text-amber-700 dark:text-amber-400">
            {L.failedSend}
            {send.reason ? `: ${send.reason}` : ""}
          </p>
        )}
        {send.kind !== "sent" && (
          <button
            type="button"
            onClick={() => void doSend()}
            disabled={send.kind === "sending"}
            className="rounded-md bg-primary px-3 py-1 text-xs text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {send.kind === "sending" ? L.sending : L.send}
          </button>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LocaleProvider>
      <Root />
    </LocaleProvider>
  </StrictMode>,
);

app
  .connect()
  .then(() => {
    const ctx = app.getHostContext();
    if (ctx?.locale) syncLocale(ctx.locale.toLowerCase().startsWith("ja") ? "ja" : "en");
  })
  .catch((e) => publish({ kind: "failed", reason: e instanceof Error ? e.message : String(e) }));
