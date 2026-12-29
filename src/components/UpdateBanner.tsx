// アプリ更新通知バナー
// updater.ts が CustomEvent で通知 → このコンポーネントがバナーを表示
//
// 通知は 3 種類ある（graphium-update-discarded は、取得済みを捨てた合図）:
//   graphium-update-available … 自動更新できる（インストールボタンを出す）
//   graphium-update-ready     … 取得済み。次の起動で入れ替わる（いま再起動もできる）
//   graphium-update-manual    … 新版はあるが自動更新のチェックが通らなかった
//                               （企業プロキシ等。手動ダウンロードに案内する）

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { useLocale } from "../i18n";
import { openExternalUrl } from "../lib/external-link";
import { securityUpdatesManualUrl } from "../lib/update-security";
import {
  checkForUpdates,
  toUpdaterErrorInfo,
  MANUAL_DOWNLOAD_URL,
  type ManualUpdateDetail,
  type UpdateAvailableDetail,
  type UpdateProgress,
  type UpdateReadyDetail,
  type UpdaterErrorInfo,
} from "../lib/updater";

export function UpdateBanner() {
  const { t, locale } = useLocale();
  const [update, setUpdate] = useState<UpdateAvailableDetail | null>(null);
  const [ready, setReady] = useState<UpdateReadyDetail | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [manual, setManual] = useState<ManualUpdateDetail | null>(null);
  const [installing, setInstalling] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<UpdaterErrorInfo | null>(null);
  const [showErrorDetail, setShowErrorDetail] = useState(false);

  useEffect(() => {
    const onAvailable = (e: Event) => {
      const detail = (e as CustomEvent<UpdateAvailableDetail>).detail;
      setUpdate(detail);
      setReady(null);
      // 自動更新が使えるようになったら手動案内は引っ込める
      setManual(null);
    };
    const onReady = (e: Event) => {
      setReady((e as CustomEvent<UpdateReadyDetail>).detail);
      setUpdate(null);
      setManual(null);
    };
    const onDiscarded = () => setReady(null);
    const onManual = (e: Event) => {
      const detail = (e as CustomEvent<ManualUpdateDetail>).detail;
      setManual(detail);
    };
    window.addEventListener("graphium-update-available", onAvailable);
    window.addEventListener("graphium-update-ready", onReady);
    window.addEventListener("graphium-update-discarded", onDiscarded);
    window.addEventListener("graphium-update-manual", onManual);
    return () => {
      window.removeEventListener("graphium-update-available", onAvailable);
      window.removeEventListener("graphium-update-ready", onReady);
      window.removeEventListener("graphium-update-discarded", onDiscarded);
      window.removeEventListener("graphium-update-manual", onManual);
    };
  }, []);

  const handleInstall = useCallback(async () => {
    if (!update) return;
    setInstalling(true);
    setError(null);
    setShowErrorDetail(false);
    try {
      await update.install((p) => setProgress(p));
    } catch (e) {
      console.error("[updater] Install failed:", e);
      setError(toUpdaterErrorInfo(e));
      setInstalling(false);
      setProgress(null);
    }
  }, [update]);

  const handleRestart = useCallback(async () => {
    if (!ready) return;
    setRestarting(true);
    try {
      await ready.restart();
    } catch (e) {
      console.error("[updater] Restart failed:", e);
      setRestarting(false);
    }
  }, [ready]);

  // バナーはチェック時点の結果を保持し続けるため、表示中に新しいリリースが
  // 出ると古いバージョンを案内し続ける。ここから再チェックして取り直せるようにする。
  // 更新が見つかれば updater.ts が同じ CustomEvent を再発火し、上の handler が
  // バナーの内容を最新に差し替える。最新版に追いついていればバナーを閉じる。
  const handleRecheck = useCallback(async () => {
    setRechecking(true);
    setError(null);
    try {
      const result = await checkForUpdates();
      if (result.status === "up-to-date") {
        setUpdate(null);
        setManual(null);
      }
    } finally {
      setRechecking(false);
    }
  }, []);


  // インストール中に出た失敗を優先し、無ければ手動案内に付いてきた理由を出す
  const shownError = error ?? manual?.error ?? null;
  const version = update?.version ?? manual?.version ?? "";
  const security = update?.security ?? manual?.security ?? false;

  // installing 中のボタンラベルは進捗の有無・種類で出し分ける
  let installLabel = t("updater.install");
  if (installing) {
    if (progress?.phase === "downloading" && progress.total) {
      const percent = Math.round((progress.downloaded / progress.total) * 100);
      installLabel = t("updater.downloading", { percent: String(percent) });
    } else if (progress?.phase === "downloading") {
      const mb = (progress.downloaded / 1024 / 1024).toFixed(1);
      installLabel = t("updater.downloadingBytes", { mb });
    } else if (progress?.phase === "installing") {
      installLabel = t("updater.installingNow");
    } else {
      installLabel = t("updater.installing");
    }
  }

  // セキュリティ修正を含む更新の「修正の内容」リンク。色はバナーの文字色に合わせる
  const securityLinkStyle = {
    padding: 0,
    fontSize: 12,
    border: "none",
    background: "transparent",
    color: "var(--notice-ok-text)",
    textDecoration: "underline",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 2,
  } as const;

  const linkButtonStyle = {
    padding: 0,
    fontSize: 12,
    border: "none",
    background: "transparent",
    color: "var(--notice-ng-text)",
    textDecoration: "underline",
    cursor: "pointer",
  } as const;

  // 取得済み。何もしなくても次の起動で入れ替わるので、閉じられるようにする
  if (ready) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          // 狭い窓では 1〜2 字ずつ折らず、部品ごと次の行へ送る
          flexWrap: "wrap",
          gap: 12,
          rowGap: 6,
          padding: "6px 16px",
          background: "var(--color-success-bg)",
          borderBottom: "1px solid var(--notice-ok-border)",
          fontSize: 13,
          color: "var(--notice-ok-text)",
        }}
      >
        <span>
          {t(ready.security ? "updater.readySecurity" : "updater.ready", {
            version: ready.version,
          })}
        </span>
        {ready.security && (
          <button
            onClick={() => void openExternalUrl(securityUpdatesManualUrl(locale))}
            style={securityLinkStyle}
          >
            {t("updater.securityLearnMore")}
            <ExternalLink size={11} aria-hidden="true" />
          </button>
        )}
        <button
          onClick={handleRestart}
          disabled={restarting}
          style={{
            padding: "3px 12px",
            fontSize: 12,
            fontWeight: 600,
            borderRadius: 4,
            border: "1px solid var(--notice-ok-strong)",
            background: "transparent",
            color: "var(--notice-ok-text)",
            cursor: restarting ? "default" : "pointer",
            opacity: restarting ? 0.6 : 1,
          }}
        >
          {t("updater.restartNow")}
        </button>
        <button
          onClick={() => setReady(null)}
          aria-label={t("common.close")}
          title={t("common.close")}
          style={{
            display: "inline-flex",
            padding: 2,
            border: "none",
            background: "transparent",
            color: "var(--notice-ok-text)",
            cursor: "pointer",
          }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (!update && !manual) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          // 狭い窓では 1〜2 字ずつ折らず、部品ごと次の行へ送る
          flexWrap: "wrap",
          gap: 12,
          rowGap: 6,
          padding: "6px 16px",
          background: "var(--color-success-bg)",
          borderBottom: "1px solid var(--notice-ok-border)",
          fontSize: 13,
          color: "var(--notice-ok-text)",
        }}
      >
        <span>
          {update
            ? t(security ? "updater.availableSecurity" : "updater.available", { version })
            : t(
                security ? "updater.manualAvailableSecurity" : "updater.manualAvailable",
                { version },
              )}
        </span>
        {security && (
          <button
            onClick={() => void openExternalUrl(securityUpdatesManualUrl(locale))}
            style={securityLinkStyle}
          >
            {t("updater.securityLearnMore")}
            {/* OS のブラウザで開く（別のモニターに出ることもある）ので ↗ で示す */}
            <ExternalLink size={11} aria-hidden="true" />
          </button>
        )}
        <button
          onClick={handleRecheck}
          disabled={rechecking || installing}
          style={{
            padding: "3px 12px",
            fontSize: 12,
            fontWeight: 600,
            borderRadius: 4,
            border: "1px solid var(--notice-ok-strong)",
            background: "transparent",
            color: "var(--notice-ok-text)",
            cursor: rechecking || installing ? "default" : "pointer",
            opacity: rechecking ? 0.6 : 1,
          }}
        >
          {rechecking
            ? t("settings.about.checking")
            : t("settings.about.checkNow")}
        </button>
        {update && (
          <button
            onClick={handleInstall}
            disabled={installing}
            style={{
              padding: "3px 12px",
              fontSize: 12,
              fontWeight: 600,
              borderRadius: 4,
              border: "1px solid var(--notice-ok-strong)",
              background: installing ? "var(--notice-ok-border)" : "var(--notice-ok-strong)",
              color: "var(--notice-on-strong)",
              cursor: installing ? "default" : "pointer",
            }}
          >
            {installLabel}
          </button>
        )}
        {shownError && (
          <>
            <span style={{ color: "var(--notice-ng-text)", fontSize: 12 }}>
              {t(shownError.key)}
            </span>
            {shownError.offerManualDownload && (
              <button
                onClick={() => void openExternalUrl(MANUAL_DOWNLOAD_URL)}
                style={linkButtonStyle}
              >
                {t("updater.manualDownload")}
              </button>
            )}
            <button
              onClick={() => setShowErrorDetail((v) => !v)}
              style={linkButtonStyle}
            >
              {showErrorDetail
                ? t("updater.errorDetailHide")
                : t("updater.errorDetailShow")}
            </button>
          </>
        )}
      </div>
      {shownError && showErrorDetail && (
        <div
          style={{
            padding: "6px 16px",
            background: "rgba(170, 51, 51, 0.06)",
            borderBottom: "1px solid var(--notice-ok-border)",
            fontFamily: "monospace",
            fontSize: 11,
            color: "var(--notice-ng-text)",
            userSelect: "text",
            wordBreak: "break-all",
            overflowWrap: "break-word",
          }}
        >
          {shownError.detail && <div>{shownError.detail}</div>}
          <div>{shownError.raw}</div>
        </div>
      )}
    </div>
  );
}
