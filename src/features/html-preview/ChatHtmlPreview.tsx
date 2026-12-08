// チャットの回答の中の ```html（言語 html / htm）のコードブロック
//
// コードはそのまま見せ、下に「実行して見る」を付ける。押したときだけ枠を出す（自動では動かさない）。
// 動かしたあとに「ノートに残す」（ノートの横のチャット）／「新しいノートに」（ノートなしのチャット）を出す。
// 名前の書き置き（graphium-block）のある HTML は、カスタムブロックとして残す（文言も変える）。
// ストリーミング中は呼び出し側がこの部品を使わず、ふつうのコードブロックのままにする。

import { useMemo, useState } from "react";
import { Check, Loader2, NotebookPen } from "lucide-react";
import { useT } from "../../i18n";
import { HtmlPreviewRunner } from "./HtmlPreviewRunner";
import { parseBlockManifest } from "../custom-blocks/html-block";
import { styledCustomBlockHtml } from "../custom-blocks/base-style";
import { isCustomBlockHtml } from "../../blocks/mcp-app/html-keep";

export type KeepHtmlKind = "note" | "newNote";

/**
 * ノートの同じ名前のカスタムブロックを、この HTML で置き換える口（ノートの横のチャットだけが渡す）。
 * nameFor は描画のたびに呼ぶ表示の判定だけ（置き換え先がちょうど 1 つならその名前、無ければ null）。
 * 実際の置き換え先は run が押した時点の文書から決め直す
 */
export type HtmlReplaceHandlers = {
  nameFor: (source: string) => string | null;
  run: (source: string) => Promise<void>;
};

export function ChatHtmlPreview({
  source,
  onKeep,
  keepKind = "note",
  replace,
}: {
  source: string;
  /** 動かした HTML をノートに残す。渡さなければボタンを出さない */
  onKeep?: (source: string) => Promise<void>;
  keepKind?: KeepHtmlKind;
  /** 同じ名前のカスタムブロックの置き換え（渡さなければ出さない） */
  replace?: HtmlReplaceHandlers;
}) {
  // 表示の判定だけ。書き置きの無い HTML・置き換え先が 1 つでないときは null
  const replaceName = onKeep && replace ? replace.nameFor(source) : null;
  // 名前の書き置きのある HTML だけ、既定の見た目を差し込んで動かす（残す前と残した後で同じ見た目。普通の HTML は今までどおり）
  const frameHtml = useMemo(() => (isCustomBlockHtml(source) ? styledCustomBlockHtml(source) : undefined), [source]);
  return (
    <div className="my-1.5" data-test="chat-html-preview">
      <HtmlPreviewRunner
        html={source}
        frameHtml={frameHtml}
        extra={
          onKeep ? (
            <>
              <KeepHtmlButton onKeep={() => onKeep(source)} kind={keepKind} asBlock={parseBlockManifest(source) !== null} />
              {replace && replaceName && <ReplaceHtmlButton name={replaceName} onReplace={() => replace.run(source)} />}
            </>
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

/** 「「{name}」を置き換える」。押したあとは「置き換えました」（KeepHtmlButton と同じ作り） */
function ReplaceHtmlButton({ name, onReplace }: { name: string; onReplace: () => Promise<void> }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  if (state === "done") {
    return (
      <span className="mt-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
        <Check size={10} />
        {t("htmlPreview.replaced")}
      </span>
    );
  }
  return (
    <div className="mt-1 flex items-center gap-2">
      <button
        type="button"
        disabled={state === "busy"}
        data-test="chatHtmlReplace"
        onClick={async () => {
          setState("busy");
          try {
            await onReplace();
            setState("done");
          } catch {
            setState("failed");
          }
        }}
        className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-background/60 transition-colors disabled:opacity-50"
      >
        {state === "busy" ? <Loader2 size={10} className="animate-spin" /> : <NotebookPen size={10} />}
        {t("htmlPreview.replaceBlock", { name })}
      </button>
      {state === "failed" && (
        <span className="text-xs text-destructive" role="alert">
          {t("htmlPreview.replaceFailed")}
        </span>
      )}
    </div>
  );
}
