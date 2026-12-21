// 会議録音の開始確認。同意文・ヘッドホン推奨・権限状態を出し、始める / やめる だけを置く。

import { Mic } from "lucide-react";
import { useT } from "../../i18n";
import type { MeetingRecPermission } from "./types";

export function MeetingStartDialog({
  open,
  permission,
  busy = false,
  errorMessage,
  modelMissing = false,
  modelDownloadMb = null,
  modelDownloading = false,
  captureSystem = true,
  onCaptureSystemChange,
  micOnly = false,
  guideOnly = false,
  onRestart,
  onStart,
  onCancel,
  onOpenSettings,
}: {
  open: boolean;
  /** null は確認中（まだ読めていない） */
  permission: MeetingRecPermission | null;
  /** 開始処理中 */
  busy?: boolean;
  /** 権限エラーなど、開始に失敗したときの案内文 */
  errorMessage?: string | null;
  /** 録音中の文字起こしが ON なのにモデルが未取得（録音だけ行う） */
  modelMissing?: boolean;
  /**
   * 録音を始めると自動で取得するモデルの大きさの目安（MB）。指定すると、未取得の注意文のかわりに
   * 「録音を始めると取得します。今回の録音は、取得が終わってから文字起こしできます」を出す
   * （取り消し・削除した人など、自動では取得しないときは null のまま）
   */
  modelDownloadMb?: number | null;
  /** すでに取得している最中（受信箱・設定からなど）。modelDownloadMb があれば「取得しています」の文にする */
  modelDownloading?: boolean;
  /** 「相手の声も録る」（オンライン会議のとき）。オフなら自分の声だけ */
  captureSystem?: boolean;
  onCaptureSystemChange?: (value: boolean) => void;
  /** iPad: マイクしか録れないので「相手の声も録る」を出さず、マイクの許可を案内する */
  micOnly?: boolean;
  /**
   * 案内モード: ブロックの「録音を始める」で始めたが権限などで失敗したとき。同意文と「始める」は出さず、
   * 「設定を開く」「再起動」「閉じる」だけを置く（ここから別の録音を始めない）
   */
  guideOnly?: boolean;
  /** アプリを再起動する（案内モード。許可を反映するのに再起動が要る） */
  onRestart?: () => void;
  onStart: () => void;
  onCancel: () => void;
  /** 画面収録の設定を開く（denied のときのボタン） */
  onOpenSettings?: () => void;
}) {
  const t = useT();
  if (!open) return null;
  // 相手の声を録らないときは画面収録の権限は関係ない
  const screenDenied = !micOnly && captureSystem && permission?.screen === "denied";
  const micDenied = permission?.mic === "denied";

  if (guideOnly) {
    return (
      <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/30" role="dialog" aria-modal="true">
        <div className="w-[420px] max-w-[92vw] rounded-xl border border-border bg-popover p-5 shadow-lg">
          <div className="mb-3 flex items-center gap-2">
            <Mic size={16} className="text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">{t("meeting.dialogTitle")}</h2>
          </div>
          <p className="text-sm text-foreground">
            {screenDenied
              ? t("meeting.permissionDenied")
              : micOnly && micDenied
                ? t("meeting.micDeniedIpad")
                : (errorMessage ?? t("meeting.failed"))}
          </p>
          {screenDenied && <p className="mt-2 text-xs text-muted-foreground">{t("meeting.restartAfterGrant")}</p>}
          <div className="mt-4 flex justify-end gap-2">
            {(screenDenied || (micOnly && micDenied)) && onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent transition-colors"
              >
                {t("meeting.openSettings")}
              </button>
            )}
            {screenDenied && onRestart && (
              <button
                onClick={onRestart}
                className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent transition-colors"
              >
                {t("meeting.restartApp")}
              </button>
            )}
            <button
              onClick={onCancel}
              className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 transition-opacity"
            >
              {t("meeting.close")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/30" role="dialog" aria-modal="true">
      <div className="w-[420px] max-w-[92vw] rounded-xl border border-border bg-popover p-5 shadow-lg">
        <div className="mb-3 flex items-center gap-2">
          <Mic size={16} className="text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">{t("meeting.dialogTitle")}</h2>
        </div>
        <p className="text-sm text-foreground">{t("meeting.consent")}</p>
        {!micOnly && (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={captureSystem}
              disabled={busy || !onCaptureSystemChange}
              onChange={(e) => onCaptureSystemChange?.(e.target.checked)}
            />
            {t("meeting.captureSystemLabel")}
          </label>
        )}
        <p className="mt-1 text-xs text-muted-foreground">
          {t(micOnly ? "meeting.micOnlyHint" : captureSystem ? "meeting.headphonesHint" : "meeting.selfOnlyHint")}
        </p>
        {screenDenied && (
          <p className="mt-3 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground">
            {t("meeting.permissionDenied")}
          </p>
        )}
        {screenDenied && (
          <div className="mt-2 flex flex-col items-start gap-1.5">
            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="rounded-lg border border-border px-3 py-1 text-xs text-foreground hover:bg-accent transition-colors"
              >
                {t("meeting.openSettings")}
              </button>
            )}
            <p className="text-xs text-muted-foreground">{t("meeting.restartAfterGrant")}</p>
          </div>
        )}
        {micDenied && !screenDenied && (
          <p className="mt-3 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground">
            {t(micOnly ? "meeting.micDeniedIpad" : "meeting.micDenied")}
          </p>
        )}
        {micOnly && micDenied && onOpenSettings && (
          <button
            onClick={onOpenSettings}
            className="mt-2 rounded-lg border border-border px-3 py-1 text-xs text-foreground hover:bg-accent transition-colors"
          >
            {t("meeting.openSettings")}
          </button>
        )}
        {modelMissing && (
          <p className="mt-3 text-xs text-muted-foreground">
            {modelDownloadMb === null
              ? t("meeting.modelMissingNotice")
              : t(modelDownloading ? "meeting.modelDownloadingNotice" : "meeting.modelAutoDownloadNotice", {
                  size: String(modelDownloadMb),
                })}
          </p>
        )}
        {errorMessage && <p className="mt-3 text-xs text-destructive">{errorMessage}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent disabled:opacity-50 transition-colors"
          >
            {t("meeting.cancel")}
          </button>
          <button
            onClick={onStart}
            disabled={busy}
            className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            {t("meeting.startConfirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
