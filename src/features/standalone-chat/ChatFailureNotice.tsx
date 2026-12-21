// チャットが失敗したときの案内。生のエラーを見せて止めず、
// 「記録は AI なしで探せる」ことと次の一手（同じ言葉の記録・再送・設定）を出す。
// 表示専用: 検索や再送は呼び出し側が渡す。生のメッセージは「くわしく」の中だけに出す。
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
  /** サーバーの生のメッセージ（「くわしく」の中にだけ出す。title と同じなら出さない） */
  raw: string;
  /** 失敗した問い */
  query?: string;
  /** 同じ言葉で見つかった記録（呼び出し側が渡す。最大 3 件表示）。undefined なら何も出さない */
  hits?: ChatFailureHit[];
  onOpenHit?: (id: string) => void;
  /** 同じ言葉を入れて検索（⌘K）を開く。ホームの検索は文の完全な一致なので、問いの文では当たらない */
  onOpenSearch?: (query: string) => void;
  onRetry?: () => void;
  onOpenAiSettings?: () => void;
};

const MAX_HITS = 3;

function ActionButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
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
      {label}
    </button>
  );
}

export function ChatFailureNotice({
  kind,
  title,
  raw,
  query,
  hits,
  onOpenHit,
  onOpenSearch,
  onRetry,
  onOpenAiSettings,
}: Props) {
  const t = useT();
  const headline = title ?? t(`chatFailure.${kind}`);
  const showDetails = raw.trim() !== "" && raw.trim() !== headline.trim();
  const shown = hits?.slice(0, MAX_HITS);
  const showSettings = !!onOpenAiSettings && kind !== "limit";
  const showOpenSearch = !!onOpenSearch && !!query;
  const hasActions = showOpenSearch || !!onRetry || showSettings;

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
      {/* 1 行目: 理由。印だけ色を付ける */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, color: "var(--ink)" }}>
          <AlertTriangle
            size={13}
            aria-hidden
            style={{ flexShrink: 0, color: "var(--color-warning)" }}
          />
          <span>{headline}</span>
        </div>
        <div style={{ marginLeft: 19, fontSize: 11, color: "var(--ink-3)" }}>
          {t("chatFailure.searchWithoutAi")}
        </div>
      </div>

      {/* 同じ言葉で見つかった記録 */}
      {shown && shown.length > 0 && (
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
      {hits && hits.length === 0 && query && (
        <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("chatFailure.noHits")}</div>
      )}

      {/* 操作 */}
      {hasActions && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {showOpenSearch && (
            <ActionButton label={t("chatFailure.openSearch")} onClick={() => onOpenSearch?.(query!)} />
          )}
          {onRetry && <ActionButton label={t("chatFailure.retry")} onClick={onRetry} />}
          {showSettings && <ActionButton label={t("chatFailure.openAiSettings")} onClick={onOpenAiSettings!} />}
        </div>
      )}

      {/* 生のメッセージは閉じておく */}
      {showDetails && (
        <details style={{ fontSize: 11, color: "var(--ink-3)" }}>
          <summary style={{ cursor: "pointer" }}>{t("chatFailure.details")}</summary>
          <pre
            style={{
              margin: "4px 0 0",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              fontFamily: "var(--mono)",
              fontSize: 10.5,
            }}
          >
            {raw}
          </pre>
        </details>
      )}
    </div>
  );
}
