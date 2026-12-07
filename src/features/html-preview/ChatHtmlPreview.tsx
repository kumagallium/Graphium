// チャットの回答の中の ```html（言語 html / htm）のコードブロック
//
// コードはそのまま見せ、下に「実行して見る」を付ける。押したときだけ枠を出す（自動では動かさない）。
// 動かしたあとに「ノートに残す」（ノートの横のチャット）／「新しいノートに」（ノートなしのチャット）を出す。
// 名前の書き置き（graphium-block）のある HTML は、カスタムブロックとして残す（文言も変える）。
// ストリーミング中は呼び出し側がこの部品を使わず、ふつうのコードブロックのままにする。

import { useState } from "react";
import { Check, Loader2, NotebookPen } from "lucide-react";
import { useT } from "../../i18n";
import { HtmlPreviewRunner } from "./HtmlPreviewRunner";
import { parseBlockManifest } from "../custom-blocks/html-block";

export type KeepHtmlKind = "note" | "newNote";

export function ChatHtmlPreview({
  source,
  onKeep,
  keepKind = "note",
}: {
  source: string;
  /** 動かした HTML をノートに残す。渡さなければボタンを出さない */
  onKeep?: (source: string) => Promise<void>;
  keepKind?: KeepHtmlKind;
}) {
  return (
    <div className="my-1.5" data-test="chat-html-preview">
      <HtmlPreviewRunner
        html={source}
        extra={
          onKeep ? (
            <KeepHtmlButton onKeep={() => onKeep(source)} kind={keepKind} asBlock={parseBlockManifest(source) !== null} />
          ) : undefined
        }
      >
        <pre className="p-2 rounded bg-background/60 text-xs font-mono overflow-x-auto" data-test="chat-html-code">
          <code className="language-html">{source}</code>
        </pre>
      </HtmlPreviewRunner>
    </div>
  );
}

/** 「ノートに残す」。押したあとは「残しました」（このセッションの間だけ覚える。KeepPanelButton と同じ作り） */
/** asBlock: 名前の書き置きのある HTML（カスタムブロックとして残す） */
function KeepHtmlButton({ onKeep, kind, asBlock }: { onKeep: () => Promise<void>; kind: KeepHtmlKind; asBlock: boolean }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "kept" | "failed">("idle");
  if (state === "kept") {
    return (
      <span className="mt-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
        <Check size={10} />
        {t("htmlPreview.kept")}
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
        {asBlock
          ? kind === "newNote"
            ? t("htmlPreview.keepAsBlockInNewNote")
            : t("htmlPreview.keepAsBlockInNote")
          : kind === "newNote"
            ? t("htmlPreview.keepInNewNote")
            : t("htmlPreview.keepInNote")}
      </button>
      {state === "failed" && (
        <span className="text-xs text-destructive" role="alert">
          {t("htmlPreview.keepFailed")}
        </span>
      )}
    </div>
  );
}
