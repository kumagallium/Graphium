// コードの下に「実行して見る」を付ける部品。押したときだけ枠（HtmlPreviewFrame）を出す
//
// 自動では動かさない。止める（枠を消してコードに戻る）と、また押せる。
// 出せない環境（canShowAppPanels が false。いまは無い）と、大きすぎる HTML は、1 行の説明だけ出す。

import { useEffect, useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import { canShowAppPanels } from "../mcp-apps/sandbox";
import { useT } from "../../i18n";
import { HtmlPreviewFrame } from "./HtmlPreviewFrame";
import { HTML_PREVIEW_MAX_CHARS, isRunnableHtmlSize } from "./html-preview";

export function HtmlPreviewRunner({
  html,
  frameHtml,
  children,
  onRunningChange,
  extra,
  autoRun,
  buttonClassName = "text-muted-foreground hover:text-foreground hover:bg-muted",
}: {
  html: string;
  /** 枠に渡す HTML（既定の見た目を差し込んだもの）。無ければ html。大きさの判定は html（差し込み前）で行う */
  frameHtml?: string;
  /** 枠の上に出すコード（実行中も出したままにする） */
  children?: ReactNode;
  onRunningChange?: (running: boolean) => void;
  /** 動かしたあとだけ出すもの（「ノートに残す」など） */
  extra?: ReactNode;
  /** true になったら、押さなくても動かして見せる（「実行して見る」を押したのと同じ状態にする） */
  autoRun?: boolean;
  buttonClassName?: string;
}) {
  const t = useT();
  const [running, setRunning] = useState(false);
  const supported = canShowAppPanels("html");
  const runnable = isRunnableHtmlSize(html);

  // HTML が変わったら止める（新しい内容を、押さずに動かさない）
  useEffect(() => {
    setRunning(false);
  }, [html]);
  // 自動で動かす（HTML が変わったときの「止める」より後に置く。同じ回で両方走っても動かすほうが勝つ）
  useEffect(() => {
    if (autoRun && supported && runnable) setRunning(true);
  }, [autoRun, html, supported, runnable]);
  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  return (
    <div data-test="html-preview-runner">
      {children}
      {!supported ? (
        <div className="mt-1 text-xs text-muted-foreground" role="note">
          {t("htmlPreview.unsupportedPlatform")}
        </div>
      ) : !runnable ? (
        <div className="mt-1 text-xs text-muted-foreground" role="note">
          {t("htmlPreview.tooLarge", { max: String(HTML_PREVIEW_MAX_CHARS) })}
        </div>
      ) : running ? (
        <>
          <HtmlPreviewFrame html={frameHtml ?? html} onStop={() => setRunning(false)} actions={extra} />
        </>
      ) : (
        <button
          type="button"
          onClick={() => setRunning(true)}
          className={`mt-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors ${buttonClassName}`}
        >
          <Play size={10} />
          {t("htmlPreview.run")}
        </button>
      )}
    </div>
  );
}
