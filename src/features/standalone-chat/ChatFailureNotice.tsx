// チャットが失敗したときの案内。載せるのは 3 つだけ:
//   1. 理由 1 行  2. 同じ言葉で見つかった記録（最大 3 件）  3. 次の一手のボタン 1 つ
// 表示専用: 検索結果や再送は呼び出し側が渡す。サーバーの生のエラー文は「くわしく」の中（初期は閉じる）にだけ置く。
// 見た目は WebSearchMissingHint に揃える（落ち着いた枠＋印だけ色）。

import { AlertTriangle } from "lucide-react";
import { useT } from "@/i18n";
import type { ChatFailureKind } from "./chat-failure";

export type ChatFailureHit = { id: string; title: string; snippet?: string };

type Props = {
  /** 失敗の種類（呼び出し側が classifyChatFailure で決める） */
  kind: ChatFailureKind;
  /** 1 行目に出す理由。既知のエラーコードの具体的な文言を渡す。無ければ種類ごとの文言 */
  title?: string;
  /** 同じ言葉で見つかった記録（呼び出し側が渡す。最大 3 件表示）。空・undefined なら何も出さない */
  hits?: ChatFailureHit[];
  onOpenHit?: (id: string) => void;
  onRetry?: () => void;
  onOpenAiSettings?: () => void;
  /** サーバーが返した生のエラー文（原因の切り分け用）。空・理由の 1 行と同じなら「くわしく」を出さない */
  raw?: string;
  /** いま AI が設定されているか。未登録で止まった問いは、設定して戻ったら送り直せる */
  aiReady?: boolean;
};

const MAX_HITS = 3;

export function ChatFailureNotice({ kind, title, hits, onOpenHit, onRetry, onOpenAiSettings, raw, aiReady }: Props) {
  const t = useT();
  // 設定し終えた後は「未登録」の文言を残さない
  const setUpSince = kind === "notConfigured" && !!aiReady;
  const headline = setUpSince ? t("chatFailure.unknown") : (title ?? t(`chatFailure.${kind}`));
  const rawText = setUpSince ? undefined : raw?.trim();
  const showRaw = !!rawText && rawText !== headline.trim();
  const shown = hits?.slice(0, MAX_HITS) ?? [];
  // 設定で直せる失敗（認証・まだ設定していない未登録）は設定へ、それ以外は同じ問いをもう一度
  const fixInSettings = kind === "auth" || (kind === "notConfigured" && !setUpSince);
  const action = fixInSettings
    ? onOpenAiSettings && { label: t("chatFailure.openAiSettings"), run: onOpenAiSettings }
    : onRetry && { label: t("chatFailure.retry"), run: onRetry };

  return (
    <div
      role="status"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "8px 10px",
        borderRadius: 8,
        border: "1px solid var(--rule-2)",
        background: "var(--paper-2)",
        color: "var(--ink-2)",
        fontSize: 12,
        lineHeight: 1.5,
      }}
    >
      {/* 理由。印だけ色を付ける */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, color: "var(--ink)" }}>
        <AlertTriangle size={13} aria-hidden style={{ flexShrink: 0, color: "var(--color-warning)" }} />
        <span>{headline}</span>
      </div>

      {shown.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("chatFailure.hitsHeading")}</div>
          {shown.map((hit) => (
            <button
              key={hit.id}
              type="button"
              onClick={() => onOpenHit?.(hit.id)}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 1,
                width: "100%",
                textAlign: "left",
                padding: "4px 8px",
                background: "var(--paper)",
                border: "1px solid var(--rule-2)",
                borderRadius: "var(--r-1)",
                cursor: "pointer",
                font: "inherit",
                color: "var(--ink)",
              }}
            >
              <span style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {hit.title}
              </span>
              {hit.snippet && (
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--ink-3)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {hit.snippet}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* 原因の切り分け用。初期は閉じる */}
      {showRaw && (
        <details>
          <summary style={{ fontSize: 11, color: "var(--ink-3)", cursor: "pointer" }}>
            {t("chatFailure.details")}
          </summary>
          <pre
            style={{
              margin: "4px 0 0",
              padding: "6px 8px",
              maxHeight: 120,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-all",
              fontFamily: "var(--mono)",
              fontSize: 10.5,
              color: "var(--ink-3)",
              background: "var(--paper)",
              border: "1px solid var(--rule-2)",
              borderRadius: "var(--r-1)",
            }}
          >
            {rawText}
          </pre>
        </details>
      )}

      {action && (
        <div>
          <button
            type="button"
            onClick={action.run}
            style={{
              padding: "3px 9px",
              fontSize: 11,
              lineHeight: 1.4,
              cursor: "pointer",
              borderRadius: "var(--r-1)",
              border: "1px solid var(--rule)",
              background: "transparent",
              color: "var(--ink-2)",
              fontFamily: "inherit",
            }}
          >
            {action.label}
          </button>
        </div>
      )}
    </div>
  );
}
