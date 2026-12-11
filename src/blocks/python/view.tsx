// Python ブロック（コードを書き、押したときだけ隔離した枠で Pyodide で動かして出力を見る）
//
// 表示: コード入力欄（等幅の textarea）＋「実行」「止める」＋出力欄。開いただけでは動かさない
// （共有ノートを受け取っただけでも動かない）。出力は props.output（JSON・検証つき）に残す。実行が終わったとき（成功・例外とも）だけ。止める・時間切れ・枠に届かないときは残さない。
// 枠は隔離ページ /python-sandbox（features/python-block/）。初回は「Python を使えるようにする」で
// 実行環境（約 13 MB）を取る。出力は React のテキストと <img>（検証済みの base64 だけ）で描く。
// 配色は design.md のトークン（--color-*）のみを使う。

import { createReactBlockSpec } from "@blocknote/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Play, Sparkles, Square, Terminal } from "lucide-react";
import { PythonRunFrame, type PythonFrameProblem } from "../../features/python-block/PythonRunFrame";
import { HighlightedCodeEditor, HighlightedCodeView } from "../../features/python-block/HighlightedCode";
import { usePythonRuntime } from "../../features/python-block/runtime-client";
import {
  PYTHON_EXAMPLE,
  PYTHON_MAX_CODE_CHARS,
  PYTHON_RUN_TIMEOUT_MS,
  buildPythonOutput,
  isOutputStale,
  importedPackageLabels,
  parsePythonOutput,
  pythonOutputImageIds,
  pngFileOfBase64,
  pngSizeOfBase64,
  pythonCodeOf,
  sha256Hex,
  stringifyPythonOutput,
  type PythonOutput as SavedPythonOutput,
  type PythonOutputImage,
  type PythonPhase,
  type PythonResult,
} from "../../features/python-block/python";
import { reportAiDraftAdopt } from "../../features/document-provenance/ai-draft-adopt";
import { getMcpAppUploadCallback } from "../mcp-app/callbacks";
import { McpAppSnapshot } from "../mcp-app/view";
import { canShowAppPanels } from "../../features/mcp-apps/sandbox";
import { t, useLocaleSubscription } from "../../i18n";
import { isAgentConfigured } from "../../features/settings/store";
import { getPythonArchiveUnusedCallback, getPythonAskAiCallback, subscribePythonAskAi } from "./callbacks";
import { clearPythonDraft, usePythonDraft } from "./draft";
import { PythonDraftView } from "./draft-view";

type RunState =
  | { kind: "idle" }
  // code は「実行」を押した時点のコード（実行中に編集しても、枠も結果も影響を受けない）
  | { kind: "running"; runId: number; phase: PythonPhase | null; code: string }
  // 結果が来た直後。ノートに残す（図の素材の保存）までは、この結果をそのまま見せる。残せたら idle に戻り、残した結果を出す
  | { kind: "done"; runId: number; result: PythonResult; saveFailed: boolean }
  | { kind: "problem"; problem: PythonFrameProblem | "timeout" };

export const PythonBlock = createReactBlockSpec(
  {
    type: "python" as const,
    propSchema: {
      // 動かす Python のコード
      code: { default: "" },
      // 最後の実行結果（JSON 文字列。形・上限は features/python-block/python.ts の parsePythonOutput。図は素材の fileId で指す）
      output: { default: "" },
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
      // 実行中の runId（止める・時間切れ・新しい実行で 0 / 別の値になる。古い実行の結果を書かないための印）
      const activeRunRef = useRef(0);
      // 結果を受け取った（残す処理に入った）runId。同じ run の結果で 2 回は残さない
      const finishedRunRef = useRef(0);
      // 残した結果（他人のノートから来うるので、検証に通ったものだけ）
      const rawOutput = (props.block.props as { output?: unknown }).output;
      const savedOutput = useMemo(() => parsePythonOutput(rawOutput), [rawOutput]);
      // 今のコードのハッシュ（残した結果が古いかの判定に使う。数え終わるまでは判定しない）
      const [codeHash, setCodeHash] = useState<string | null>(null);
      useEffect(() => {
        if (!savedOutput) return;
        let cancelled = false;
        void sha256Hex(code).then((h) => {
          if (!cancelled) setCodeHash(h);
        });
        return () => {
          cancelled = true;
        };
      }, [code, savedOutput]);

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
        activeRunRef.current = 0;
        setRun({ kind: "idle" });
        clearPythonDraft(ed, props.block.id, aiDraft);
        // 来歴に「AI の下書きを確定」を 1 つ残す（書いたチャットのモデル名・会話は下書きが持ち回っている）
        reportAiDraftAdopt(ed, { blockId: props.block.id, kind: "python", model: aiDraft.model, chatId: aiDraft.chatId });
      };

      // 止める: 結果は残さない（前の結果を保つ）
      const stop = useCallback(() => {
        activeRunRef.current = 0;
        setRun({ kind: "idle" });
      }, []);

      // 時間切れ: 枠ごと外す（Worker が止まる）
      useEffect(() => {
        if (run.kind !== "running") return;
        const timer = setTimeout(() => {
          activeRunRef.current = 0;
          setRun({ kind: "problem", problem: "timeout" });
        }, PYTHON_RUN_TIMEOUT_MS);
        return () => clearTimeout(timer);
      }, [run.kind, run.kind === "running" ? run.runId : 0]);

      const start = () => {
        runIdRef.current += 1;
        activeRunRef.current = runIdRef.current;
        setRun({ kind: "running", runId: runIdRef.current, phase: null, code });
      };

      // 実行が終わったとき（成功・Python の例外とも）: 結果をノートに残す。図は素材として保存し、fileId で指す。
      // 読むだけの表示では残さない（その場で見せるだけ）。保存を待つ間に止めた・別の実行を始めたときは書かない
      const finishRun = async (runId: number, ranCode: string, result: PythonResult) => {
        if (activeRunRef.current !== runId) return;
        if (!editable) {
          setRun({ kind: "done", runId, result, saveFailed: false });
          return;
        }
        setRun({ kind: "done", runId, result, saveFailed: false });
        try {
          const images: PythonOutputImage[] = [];
          if (result.images.length > 0) {
            const upload = getMcpAppUploadCallback(props.editor);
            if (!upload) throw new Error("no asset storage");
            for (let i = 0; i < result.images.length; i++) {
              const size = pngSizeOfBase64(result.images[i]);
              if (!size) throw new Error("bad figure");
              const { fileId } = await upload(pngFileOfBase64(result.images[i], `python-figure-${i + 1}.png`));
              images.push({ fileId, ...size });
            }
          }
          const sha = await sha256Hex(ranCode);
          if (activeRunRef.current !== runId) return;
          const ed = props.editor as any;
          if (typeof ed.getBlock === "function" && !ed.getBlock(props.block.id)) return;
          const output = buildPythonOutput({
            result,
            images,
            codeSha256: sha,
            runtimeVersion: runtime.state?.version || "unknown",
          });
          // 置き換える前の結果の図（新しい結果にも出るもの = 内容の重複排除で同じ素材になった図は除く）
          const prevIds = pythonOutputImageIds((ed.getBlock?.(props.block.id)?.props as { output?: unknown } | undefined)?.output);
          const nextIds = new Set(images.map((i) => i.fileId));
          const dropped = [...new Set(prevIds)].filter((id) => !nextIds.has(id) && !id.startsWith("shared-blob:"));
          ed.updateBlock(props.block.id, { props: { output: stringifyPythonOutput(output) } });
          setRun((cur) => (cur.kind === "done" && cur.runId === runId ? { kind: "idle" } : cur));
          // 使われなくなった図を一覧から隠す（消さない）。失敗しても結果の保存は成り立っている
          const archive = getPythonArchiveUnusedCallback(props.editor);
          if (archive && dropped.length > 0) {
            void archive(dropped).catch((err) => console.warn("使われなくなった図をアーカイブできませんでした:", err));
          }
        } catch (err) {
          console.warn("Python の実行結果をノートに残せませんでした:", err);
          setRun((cur) => (cur.kind === "done" && cur.runId === runId ? { ...cur, saveFailed: true } : cur));
        }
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
                onResult={(result) => {
                  // 実行中のこの枠の結果だけ受ける（止めた・時間切れ・別の実行の結果は捨てる）
                  if (activeRunRef.current !== run.runId || finishedRunRef.current === run.runId) return;
                  finishedRunRef.current = run.runId;
                  void finishRun(run.runId, run.code, result);
                }}
                onProblem={(problem) => {
                  // 枠に届かない・遷移した: 結果は残さない（前の結果を保つ）
                  if (activeRunRef.current === run.runId) activeRunRef.current = 0;
                  setRun((cur) =>
                    cur.kind === "running" && cur.runId === run.runId ? { kind: "problem", problem } : cur,
                  );
                }}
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

          {run.kind === "done" && (
            <>
              <PythonOutput result={run.result} />
              {run.saveFailed && <div style={styles.note} role="note" data-test="python-save-failed">{t("python.output.saveFailed")}</div>}
            </>
          )}

          {/* 残した結果: 実行中でなければ出す（共有ノート・読むだけの表示でも。実行はしない） */}
          {run.kind !== "running" && run.kind !== "done" && savedOutput && (
            <SavedOutputView
              output={savedOutput}
              stale={codeHash !== null && isOutputStale(savedOutput, codeHash)}
              code={code}
            />
          )}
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

/** 残した結果。上に「最後の実行 …」の 1 行、コードが変わっていれば注意を添える。テキストは React のテキストとして、図は素材の fileId から既存の画像の解決経路で出す */
function SavedOutputView({ output, stale, code }: { output: SavedPythonOutput; stale: boolean; code: string }) {
  const empty = !output.stdout && !output.stderr && !output.error && !output.repr && output.images.length === 0;
  const when = new Date(output.ranAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const runtime = output.runtime.replace(/^pyodide/, "Pyodide");
  const env = [runtime, ...importedPackageLabels(output)].join(" · ");
  return (
    <div style={styles.output} data-test="python-saved-output">
      <div style={styles.note} data-test="python-last-run">{t("python.output.lastRun", { when, env })}</div>
      {stale && <div style={styles.note} role="note" data-test="python-output-stale">{t("python.output.stale")}</div>}
      {output.stdout && <pre style={styles.pre} data-test="python-stdout">{output.stdout}</pre>}
      {output.repr && <pre style={styles.pre} data-test="python-repr">{`→ ${output.repr}`}</pre>}
      {output.images.map((im, i) => (
        <McpAppSnapshot key={`${im.fileId}-${i}`} fileId={im.fileId} alt={`${t("python.figure")} ${i + 1}`} />
      ))}
      {output.stderr && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-stderr">{output.stderr}</pre>}
      {output.error && <pre style={{ ...styles.pre, ...styles.errorText }} data-test="python-error">{output.error}</pre>}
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
