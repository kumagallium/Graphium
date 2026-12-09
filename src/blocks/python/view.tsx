// Python ブロック（コードを書き、押したときだけ隔離した枠で Pyodide で動かして出力を見る）
//
// 表示: コード入力欄（等幅の textarea）＋「実行」「止める」＋出力欄。開いただけでは動かさない
// （共有ノートを受け取っただけでも動かない）。出力はブロックに保存しない（試作）。
// 枠は隔離ページ /python-sandbox（features/python-block/）。初回は「Python を使えるようにする」で
// 実行環境（約 13 MB）を取る。出力は React のテキストと <img>（検証済みの base64 だけ）で描く。
// 配色は design.md のトークン（--color-*）のみを使う。

import { createReactBlockSpec } from "@blocknote/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Play, Sparkles, Square, Terminal } from "lucide-react";
import { PythonRunFrame, type PythonFrameProblem } from "../../features/python-block/PythonRunFrame";
import { HighlightedCodeEditor, HighlightedCodeView } from "../../features/python-block/HighlightedCode";
import { usePythonRuntime } from "../../features/python-block/runtime-client";
import {
  PYTHON_EXAMPLE,
  PYTHON_MAX_CODE_CHARS,
  PYTHON_RUN_TIMEOUT_MS,
  pythonCodeOf,
  type PythonPhase,
  type PythonResult,
} from "../../features/python-block/python";
import { canShowAppPanels } from "../../features/mcp-apps/sandbox";
import { t, useLocaleSubscription } from "../../i18n";
import { isAgentConfigured } from "../../features/settings/store";
import { getPythonAskAiCallback, subscribePythonAskAi } from "./callbacks";
import { clearPythonDraft, usePythonDraft } from "./draft";
import { PythonDraftView } from "./draft-view";

type RunState =
  | { kind: "idle" }
  // code は「実行」を押した時点のコード（実行中に編集しても、枠も結果も影響を受けない）
  | { kind: "running"; runId: number; phase: PythonPhase | null; code: string }
  | { kind: "done"; result: PythonResult }
  | { kind: "problem"; problem: PythonFrameProblem | "timeout" };

export const PythonBlock = createReactBlockSpec(
  {
    type: "python" as const,
    propSchema: {
      // 動かす Python のコード
      code: { default: "" },
    },
    content: "none" as const,
  },
  {
    render: (props) => {
      // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
      useLocaleSubscription();
      const code = pythonCodeOf(props.block.props);
      const editable = (props.editor as any).isEditable !== false;
      const [draft, setDraft] = useState(code);
      const [run, setRun] = useState<RunState>({ kind: "idle" });
      const runIdRef = useRef(0);
      // 自分が書き込んだ最後の値。これと違う値が来たときだけ（取り込み・undo 等）下書きを差し替える
      const committedRef = useRef(code);
      const supported = canShowAppPanels();
      const runtime = usePythonRuntime(supported);
      // 「AI に頼む」の受け口（ノートを開いたあとに登録されるので、登録を待って描き直す）と、AI の下書き
      const askAi = useSyncExternalStore(
        subscribePythonAskAi,
        () => getPythonAskAiCallback(props.editor),
        () => undefined,
      );
      const aiDraft = usePythonDraft(props.editor, props.block.id);

      // 外部（取り込み・undo 等）で文が変わったら下書きも追従させる
      useEffect(() => {
        if (code !== committedRef.current) {
          committedRef.current = code;
          setDraft(code);
        }
      }, [code]);

      const commit = (value: string) => {
        committedRef.current = value;
        (props.editor as any).updateBlock(props.block, { props: { code: value } });
      };

      // 下書きを「これにする」: props.code だけを変える。実行はしない（出ていた結果・枠は古いコードのものなので外す）
      const useDraft = () => {
        if (!aiDraft || !editable) return;
        const ed = props.editor as any;
        if (typeof ed.getBlock === "function" && !ed.getBlock(props.block.id)) return;
        const next = aiDraft.code.slice(0, PYTHON_MAX_CODE_CHARS);
        setDraft(next);
        commit(next);
        setRun({ kind: "idle" });
        clearPythonDraft(ed, props.block.id, aiDraft);
      };

      const stop = useCallback(() => setRun({ kind: "idle" }), []);

      // 時間切れ: 枠ごと外す（Worker が止まる）
      useEffect(() => {
        if (run.kind !== "running") return;
        const timer = setTimeout(() => setRun({ kind: "problem", problem: "timeout" }), PYTHON_RUN_TIMEOUT_MS);
        return () => clearTimeout(timer);
      }, [run.kind, run.kind === "running" ? run.runId : 0]);

      const start = () => {
        runIdRef.current += 1;
        setRun({ kind: "running", runId: runIdRef.current, phase: null, code });
      };

      const installed = runtime.state?.installed === true;
      const running = run.kind === "running";
      const rt = runtime.state;

      return (
        <div data-test="python-block" contentEditable={false} style={styles.shell}>
          <div style={styles.header}>
            <span style={styles.title}>
              <Terminal size={14} strokeWidth={2} />
              Python
            </span>
            <span style={styles.buttons}>
              {editable && askAi && isAgentConfigured() && (
                <button
                  type="button"
                  onClick={() => askAi(props.block.id, code)}
                  aria-label={t("python.askAi.label")}
                  data-tooltip={t("python.askAi.label")}
                  data-tooltip-usage={t("python.askAi.hint")}
                  style={styles.smallButton}
                  data-test="python-ask-ai"
                >
                  <Sparkles size={11} strokeWidth={2} /> {t("python.askAi.label")}
                </button>
              )}
              {editable && !draft.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(PYTHON_EXAMPLE);
                    commit(PYTHON_EXAMPLE);
                  }}
                  style={styles.smallButton}
                >
                  {t("python.insertExample")}
                </button>
              )}
              {running ? (
                <button type="button" onClick={stop} style={styles.smallButton} data-test="python-stop">
                  <Square size={11} strokeWidth={2} /> {t("python.stop")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={start}
                  disabled={!supported || !installed || !code.trim()}
                  style={{ ...styles.smallButton, ...(!supported || !installed || !code.trim() ? styles.disabled : null) }}
                  data-test="python-run"
                >
                  <Play size={11} strokeWidth={2} /> {t("python.run")}
                </button>
              )}
            </span>
          </div>

          {editable && aiDraft && (
            <PythonDraftView
              currentCode={code}
              draft={aiDraft}
              onUse={useDraft}
              onDiscard={() => clearPythonDraft(props.editor, props.block.id)}
            />
          )}

          {editable ? (
            <HighlightedCodeEditor
              value={draft}
              ariaLabel={t("python.codeLabel")}
              placeholder={t("python.codePlaceholder")}
              maxLength={PYTHON_MAX_CODE_CHARS}
              onChange={(value) => {
                setDraft(value);
                // 入力のたびに永続化する（保存漏れを作らない）
                commit(value);
              }}
            />
          ) : (
            <HighlightedCodeView code={code} style={styles.code} />
          )}

          {!supported ? (
            <div style={styles.note} role="note">{t("python.unsupportedPlatform")}</div>
          ) : !runtime.loaded ? null : rt === null ? (
            <div style={styles.note} role="note">{t("python.unreachable")}</div>
          ) : !rt.installed ? (
            <div style={styles.install}>
              <button
                type="button"
                onClick={() => void runtime.install()}
                disabled={rt.installing}
                style={{ ...styles.smallButton, ...(rt.installing ? styles.disabled : null) }}
                data-test="python-install"
              >
                {rt.installing ? t("python.installing") : t("python.install")}
              </button>
              {rt.installing && rt.progress && rt.progress.total > 0 && (
                <span style={styles.note}>
                  {Math.min(100, Math.round((rt.progress.received / rt.progress.total) * 100))}%
                </span>
              )}
              {(rt.error || runtime.startError) && (
                <span style={styles.error} role="alert">{t("python.installFailed")}</span>
              )}
            </div>
          ) : null}

          {run.kind === "running" && (
            <>
              <div style={styles.note} role="status" data-test="python-phase">
                {run.phase === "loading-packages"
                  ? t("python.phase.loadingPackages")
                  : run.phase === "running"
                    ? t("python.phase.running")
                    : t("python.phase.loadingRuntime")}
              </div>
              <PythonRunFrame
                key={run.runId}
                code={run.code}
                onPhase={(phase) =>
                  setRun((cur) => (cur.kind === "running" && cur.runId === run.runId ? { ...cur, phase } : cur))
                }
                onResult={(result) =>
                  setRun((cur) => (cur.kind === "running" && cur.runId === run.runId ? { kind: "done", result } : cur))
                }
                onProblem={(problem) =>
                  setRun((cur) =>
                    cur.kind === "running" && cur.runId === run.runId ? { kind: "problem", problem } : cur,
                  )
                }
              />
            </>
          )}

          {run.kind === "problem" && (
            <div style={styles.note} role="note" data-test="python-problem">
              {run.problem === "timeout"
                ? t("python.timeout", { seconds: String(PYTHON_RUN_TIMEOUT_MS / 1000) })
                : run.problem === "unreachable"
                  ? t("python.unreachable")
                  : t("python.navigated")}
            </div>
          )}

          {run.kind === "done" && <PythonOutput result={run.result} />}
        </div>
      );
    },
  }
);

/** 出力。テキストは React のテキストとして、画像は検証済みの base64 だけを <img> に */
function PythonOutput({ result }: { result: PythonResult }) {
  const empty = !result.stdout && !result.stderr && !result.error && !result.repr && result.images.length === 0;
  return (
    <div style={styles.output} data-test="python-output">
      {result.stdout && <pre style={styles.pre} data-test="python-stdout">{result.stdout}</pre>}
      {result.repr && <pre style={styles.pre} data-test="python-repr">{`→ ${result.repr}`}</pre>}
      {result.images.map((b64, i) => (
        <img key={i} src={`data:image/png;base64,${b64}`} alt={`${t("python.figure")} ${i + 1}`} style={styles.image} data-test="python-image" />
      ))}
      {result.stderr && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-stderr">{result.stderr}</pre>}
      {result.error && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-error">{result.error}</pre>}
      {empty && <div style={styles.note}>{t("python.noOutput")}</div>}
    </div>
  );
}

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const styles: Record<string, React.CSSProperties> = {
  shell: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    position: "relative",
    width: "100%",
    padding: "10px 12px",
    borderRadius: 8,
    background: "var(--color-muted)",
    border: "1px solid var(--color-border)",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 12,
    color: "var(--color-muted-foreground)",
  },
  title: { display: "inline-flex", alignItems: "center", gap: 6 },
  buttons: { display: "inline-flex", alignItems: "center", gap: 6 },
  smallButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "2px 8px",
    fontSize: 11,
    borderRadius: 6,
    border: "1px solid var(--color-border)",
    background: "var(--color-card)",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
  },
  disabled: { opacity: 0.5, cursor: "not-allowed" },
  code: {
    margin: 0,
    padding: "8px 10px",
    maxHeight: 320,
    overflow: "auto",
    borderRadius: 6,
    background: "var(--color-card)",
    fontFamily: MONO,
    fontSize: 13,
    color: "var(--color-foreground)",
    whiteSpace: "pre",
  },
  install: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" },
  note: { fontSize: 12, color: "var(--color-muted-foreground)" },
  error: { fontSize: 12, color: "var(--color-error)" },
  errorText: { color: "var(--color-error)" },
  output: { display: "flex", flexDirection: "column", gap: 6 },
  pre: {
    margin: 0,
    padding: "8px 10px",
    maxHeight: 320,
    overflow: "auto",
    borderRadius: 6,
    background: "var(--color-card)",
    fontFamily: MONO,
    fontSize: 13,
    color: "var(--color-foreground)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  image: { maxWidth: "100%", height: "auto", borderRadius: 6, background: "#fff" },
};
