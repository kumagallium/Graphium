// 未接続のまま撮ったときの「つないで送る」帯（スマホの捕獲ホームのヘッダー直下）。
//
// 写真・動画・ライブラリ・音声のボタンは、タップをカメラやファイル選択に使うので、
// 同じタップで Google / Microsoft のログイン画面を開けない（ブラウザはタップの直後
// にしか窓を開かせない）。撮り終えて戻ったときもタップの直後ではない。
// そこで撮った直後にこの帯を出し、ここでのタップでログイン画面を開いて送る。
// 撮ったものは送信待ちに残っているので、帯を閉じても失われない。

import { Loader2, Send, X } from "lucide-react";
import { useLocale } from "../../i18n";

export type ReconnectNudgeBannerProps = {
  /** 送信待ちの件数（pending + failed）。 */
  count: number;
  /** 接続中（ボタンを止めて「接続中...」を出す）。 */
  connecting: boolean;
  /** つないで送る。**click から同期的に**ログインの窓を開く処理を渡すこと。 */
  onConnect: () => void;
  /** 帯を閉じる（送信待ちはそのまま。リスト下の「送信 (n)」からも送れる）。 */
  onDismiss: () => void;
};

export function ReconnectNudgeBanner({
  count,
  connecting,
  onConnect,
  onDismiss,
}: ReconnectNudgeBannerProps) {
  const { t } = useLocale();
  return (
    <div
      role="status"
      data-testid="reconnect-nudge-banner"
      className="flex items-center gap-2 px-4 py-2 border-b border-border bg-primary/10 text-xs"
    >
      <span className="flex-1 text-foreground min-w-0">
        {t("mobile.reconnect.message", { count: String(count) })}
      </span>
      <button
        onClick={onConnect}
        disabled={connecting}
        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-primary text-primary-foreground font-medium active:opacity-80 transition-opacity disabled:opacity-50"
      >
        {connecting ? (
          <>
            <Loader2 size={12} className="animate-spin" />
            {t("mobile.send.connecting")}
          </>
        ) : (
          <>
            <Send size={12} />
            {t("mobile.reconnect.action")}
          </>
        )}
      </button>
      <button
        onClick={onDismiss}
        aria-label={t("mobile.reconnect.dismiss")}
        className="shrink-0 p-1 -mr-1 rounded-md text-muted-foreground active:bg-muted transition-colors"
      >
        <X size={14} />
      </button>
    </div>
  );
}
