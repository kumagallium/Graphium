// チャットの回答の ```python（言語 python / py）のコードブロックの下に付ける「Python ブロックとしてノートに入れる」
//
// コードの表示は今までの <pre> のまま。書き終わった回答（streaming でない）で、閉じた囲みのコードにだけ出す。
// 入れたブロックは動かさない（実行は利用者がブロックで「実行」を押す）。

import { useState, type ReactNode } from "react";
import { Check, Loader2, NotebookPen } from "lucide-react";
import { Children, isValidElement } from "react";
import { useT } from "../../i18n";

export type KeepPythonKind = "note" | "newNote";

/** <pre> の子（<code className="language-xxx">）が python / py なら、その中身を返す。それ以外は null */
export function pythonSourceFromPreChildren(children: ReactNode): string | null {
  const arr = Children.toArray(children);
  if (arr.length !== 1) return null;
  const only = arr[0];
  if (!isValidElement(only)) return null;
  const props = only.props as { className?: unknown; children?: ReactNode };
  if (typeof props.className !== "string") return null;
  const isPy = props.className.split(/\s+/).some((c) => /^language-(python3?|py3?)$/i.test(c));
  if (!isPy) return null;
  return textOf(props.children).replace(/\n$/, "");
}

function textOf(node: ReactNode): string {
  let out = "";
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") out += String(child);
    else if (isValidElement(child)) out += textOf((child.props as { children?: ReactNode }).children);
  });
  return out;
}

export function ChatPythonKeep({
  source,
  onKeep,
  kind = "note",
  streaming,
  children,
}: {
  source: string;
  onKeep?: (code: string) => Promise<void>;
  kind?: KeepPythonKind;
  streaming?: boolean;
  /** 今までどおりのコード表示（<pre>） */
  children: ReactNode;
}) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "kept" | "failed">("idle");
  if (!onKeep || streaming || !source.trim()) return <>{children}</>;
  return (
    <>
      {children}
      {state === "kept" ? (
        <span className="mb-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
          <Check size={10} />
          {t("python.chat.kept")}
        </span>
      ) : (
        <div className="mb-1 flex items-center gap-2">
          <button
            type="button"
            disabled={state === "busy"}
            data-test="python-chat-keep"
            onClick={async () => {
              setState("busy");
              try {
                await onKeep(source);
                setState("kept");
              } catch {
                setState("failed");
              }
            }}
            className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-background/60 transition-colors disabled:opacity-50"
          >
            {state === "busy" ? <Loader2 size={10} className="animate-spin" /> : <NotebookPen size={10} />}
            {kind === "newNote" ? t("python.chat.keepNewNote") : t("python.chat.keep")}
          </button>
          {state === "failed" && (
            <span className="text-xs text-destructive" role="alert">
              {t("python.chat.keepFailed")}
            </span>
          )}
        </div>
      )}
    </>
  );
}
