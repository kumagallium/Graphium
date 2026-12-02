// チャットのパネルの下の「ノートに残す」ボタン。
// 押したあとは「残しました」にする。同じ回答で何度も押して重複しないよう、
// 押した印はこのセッションの間だけ（再読み込みで消える）覚える。

import { useState } from "react";
import { Check, Loader2, NotebookPen } from "lucide-react";
import { useT } from "../../i18n";

export function KeepPanelButton({ onKeep }: { onKeep: () => Promise<void> }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "kept" | "failed">("idle");
  if (state === "kept") {
    return (
      <span className="mt-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
        <Check size={10} />
        {t("mcpApp.keptInNote")}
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
        className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-muted transition-colors disabled:opacity-50"
      >
        {state === "busy" ? <Loader2 size={10} className="animate-spin" /> : <NotebookPen size={10} />}
        {t("mcpApp.keepInNote")}
      </button>
      {state === "failed" && (
        <span className="text-xs text-destructive" role="alert">
          {t("mcpApp.keepFailed")}
        </span>
      )}
    </div>
  );
}
