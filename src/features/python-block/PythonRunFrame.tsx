// Python を隔離した枠で 1 回だけ動かす部品（HtmlPreviewFrame と同じ作り）
//
//  - 枠は sandbox="allow-scripts"（allow-same-origin は付けない）・referrerPolicy no-referrer・allow 属性なし。
//    src は /python-sandbox（通信・読み込みは /python-runtime/ だけ。CSP はサーバーが決める）
//  - 親がするのは「この枠の window からの ready を受け、code（と、コードが使うときはノートの表の写し）を 1 回渡す」だけ。ほかの送信元は受けない
//  - 枠からの結果・進行は、event.source がこの枠の window で、token が ready の token と一致するものだけ受ける
//  - 生きている印が途切れたら枠を外す（mcp-apps/frame-watch.ts）。隔離ページに届かなければ 5 秒で説明
//  - 結果は 1 つの枠につき 1 回だけ受ける（2 回目以降は捨てる）
//  - 枠は見せない（出力は親が描く）。止める・時間切れは、親が枠を外す（Worker が止まる）

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PYTHON_FRAME_SANDBOX, SANDBOX_READY_TYPE, htmlGateFor } from "../mcp-apps/sandbox";
import { logFrameLost, sandboxTokenOf, startFrameWatch, type FrameWatch } from "../mcp-apps/frame-watch";
import {
  PYTHON_READY_TIMEOUT_MS,
  PYTHON_RUN_TYPE,
  parsePythonResult,
  parsePythonStatus,
  pythonSandboxSrc,
  type PythonPhase,
  type PythonResult,
  type PythonTablesPayload,
} from "./python";

export type PythonFrameProblem = "unreachable" | "navigated";

export function PythonRunFrame({
  code,
  tables,
  onPhase,
  onResult,
  onProblem,
}: {
  code: string;
  /** ノートの表の写し（「実行」を押した時点のもの。コードが表を使わなければ null） */
  tables?: PythonTablesPayload | null;
  onPhase: (phase: PythonPhase) => void;
  onResult: (result: PythonResult) => void;
  onProblem: (problem: PythonFrameProblem) => void;
}) {
  const [iframeEl, setIframeEl] = useState<HTMLIFrameElement | null>(null);
  const watchRef = useRef<FrameWatch | null>(null);
  const readyRef = useRef(false);
  // 1 つの枠で結果を受けるのは 1 回だけ（枠の中のコードが結果を何度も送っても、2 回目以降は捨てる）
  const gotResultRef = useRef(false);
  // コールバックは最新を使う（effect を張り直さない）
  const cbRef = useRef({ onPhase, onResult, onProblem });
  cbRef.current = { onPhase, onResult, onProblem };
  // 渡すコードは枠を作ったときのもの。あとから変わっても effect を作り直さない（結果を捨てない）
  const codeRef = useRef(code);
  const tablesRef = useRef(tables ?? null);

  // 枠の ready を受けて code を 1 回渡す。枠の load より前に聞き始めたいので layout effect
  useLayoutEffect(() => {
    const frameWindow = iframeEl?.contentWindow;
    if (!iframeEl || !frameWindow) return;
    const gate = htmlGateFor(iframeEl);
    let token: string | null = null;
    const onMessage = (event: MessageEvent) => {
      // この枠の window からだけ。ほかの送信元は受けない
      if (event.source !== frameWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (!data) return;
      if (data.type === SANDBOX_READY_TYPE) {
        if (gate.next() === "navigated") {
          logFrameLost("python-block", "second-ready");
          cbRef.current.onProblem("navigated");
          return;
        }
        // 生きている印（token）を持たない隔離ページでは遷移を見張れないので、動かさない
        token = sandboxTokenOf(data);
        if (!token) {
          cbRef.current.onProblem("unreachable");
          return;
        }
        readyRef.current = true;
        // 枠のオリジンは不透明（"null"）なので targetOrigin は "*"。送るのは枠の window だけ
        // 表の写しも同じ 1 回で渡す（枠の中の Worker だけが読む。枠は外へ通信できない）
        frameWindow.postMessage(
          { type: PYTHON_RUN_TYPE, code: codeRef.current, ...(tablesRef.current ? { tables: tablesRef.current } : {}) },
          "*",
        );
        watchRef.current?.dispose();
        watchRef.current = startFrameWatch({
          frameWindow,
          token,
          onLost: (detail) => {
            logFrameLost("python-block", "heartbeat", detail);
            cbRef.current.onProblem("navigated");
          },
        });
        return;
      }
      if (!token) return;
      const phase = parsePythonStatus(data, token);
      if (phase) {
        cbRef.current.onPhase(phase);
        return;
      }
      const result = parsePythonResult(data, token);
      if (result) {
        if (gotResultRef.current) return;
        gotResultRef.current = true;
        // 結果が来たら見張りは要らない
        watchRef.current?.dispose();
        watchRef.current = null;
        cbRef.current.onResult(result);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      watchRef.current?.dispose();
      watchRef.current = null;
    };
  }, [iframeEl]);

  // 隔離ページに届かない環境: ready が来なければ説明にする
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!readyRef.current) cbRef.current.onProblem("unreachable");
    }, PYTHON_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <iframe
      ref={setIframeEl}
      title="Python"
      src={pythonSandboxSrc()}
      sandbox={PYTHON_FRAME_SANDBOX}
      referrerPolicy="no-referrer"
      data-test="python-frame"
      // 出力は親が描くので、枠は見せない
      style={{ position: "absolute", width: 0, height: 0, border: 0, visibility: "hidden" }}
    />
  );
}
