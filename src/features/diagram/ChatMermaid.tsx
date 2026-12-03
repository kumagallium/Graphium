// チャットの回答の中の Mermaid の図
//
// 回答が書き終わってから図にする（ストリーミング中はコードのまま。呼び出し側が分ける）。
// 図とコードを切り替えるボタンを付ける（初期は図）。描けなかったらコードのままにして、小さくエラーを出す。
// 図の下の「図をノートに残す」は、渡されたときだけ出す。

import { useState } from "react";
import { Check, Code2, Image as ImageIcon, Loader2, NotebookPen } from "lucide-react";
import { MermaidImage, mermaidErrorText, useMermaidFigure } from "./MermaidFigure";
import { useT } from "../../i18n";

export function ChatMermaid({
  source,
  onKeep,
}: {
  source: string;
  /** 図をノートに残す。渡さなければボタンを出さない */
  onKeep?: (source: string) => Promise<void>;
}) {
  const t = useT();
  const state = useMermaidFigure(source);
  const [showCode, setShowCode] = useState(false);

  const code = (
    <pre className="my-1.5 p-2 rounded bg-background/60 text-xs font-mono overflow-x-auto" data-test="chat-mermaid-code">
      <code className="language-mermaid">{source}</code>
    </pre>
  );

  // 読み込み中はコードを出しておく（待たせない・空の枠を見せない）
  if (state.status === "loading") return code;

  // 描けなかったらコードのまま、小さくエラーを出す
  if (!state.result.ok) {
    return (
      <div data-test="chat-mermaid-failed">
        {code}
        <div className="text-[11px] text-destructive" role="status">
          {state.result.reason === "tooLarge" ? mermaidErrorText(state.result) : t("diagram.chatError")}
        </div>
      </div>
    );
  }

  return (
    <div className="my-1.5" data-test="chat-mermaid">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowCode((v) => !v)}
          className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-background/60 transition-colors"
        >
          {showCode ? <ImageIcon size={10} /> : <Code2 size={10} />}
          {showCode ? t("diagram.showDiagram") : t("diagram.showCode")}
        </button>
      </div>
      {showCode ? (
        code
      ) : (
        <div className="rounded bg-background/60 p-2 overflow-x-auto">
          <MermaidImage result={state.result} />
        </div>
      )}
      {onKeep && <KeepDiagramButton onKeep={() => onKeep(source)} />}
    </div>
  );
}

/** 「図をノートに残す」。押したあとは「残しました」（このセッションの間だけ覚える。KeepPanelButton と同じ作り） */
function KeepDiagramButton({ onKeep }: { onKeep: () => Promise<void> }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "kept" | "failed">("idle");
  if (state === "kept") {
    return (
      <span className="mt-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
        <Check size={10} />
        {t("diagram.keptInNote")}
      </span>
    );
  }
  return (
    <div className="mt-1 flex items-center gap-2">
      <button
        type="button"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          try {
            await onKeep();
            setState("kept");
          } catch {
            setState("failed");
          }
        }}
        className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-background/60 transition-colors disabled:opacity-50"
      >
        {state === "busy" ? <Loader2 size={10} className="animate-spin" /> : <NotebookPen size={10} />}
        {t("diagram.keepInNote")}
      </button>
      {state === "failed" && (
        <span className="text-xs text-destructive" role="alert">
          {t("diagram.keepFailed")}
        </span>
      )}
    </div>
  );
}
