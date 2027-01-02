// 起動時の Welcome ダイアログと旧 Drive レイアウト移行ダイアログ
//
// 表示条件:
// - 旧 Drive レイアウトのファイルが検出された → 移行ダイアログ（最優先）
// - 初回起動かつ未表示 → ウェルカムダイアログ
// それ以外は何も表示しない（即エディタ）

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useT } from "../i18n";
import { isTauri } from "../lib/platform";
import { getActiveProvider, probeServerProvider } from "../lib/storage/registry";
import { chooseGraphiumRoot, getGraphiumRoot, reloadsAfterRootChange } from "../lib/graphium-root";
import { relaunchApp } from "../lib/relaunch";
import { WelcomeContent } from "./WelcomeContent";
import { WELCOME_DISMISSED_EVENT } from "../features/ui-zoom/notice";
import { isDemoMode } from "../lib/demo/demo-mode";

// features/ui-zoom/notice.ts の WELCOME_SHOWN_KEY と同じ値（案内が「ようこそを閉じた後」を判定する）
const WELCOME_SHOWN_KEY = "graphium_welcome_shown";

type LegacyScan = {
  note_count: number;
  wiki_count: number;
  skill_count: number;
};

type Mode =
  | { kind: "hidden" }
  | { kind: "welcome"; rootPath: string | null; defaultRoot?: string }
  | { kind: "legacy"; scan: LegacyScan; rootPath: string }
  | { kind: "migrating" }
  | { kind: "migrated"; moved: LegacyScan };

export function WelcomeDialog() {
  const t = useT();
  const [mode, setMode] = useState<Mode>({ kind: "hidden" });
  const [choosing, setChoosing] = useState(false);
  const [chooseError, setChooseError] = useState<string | null>(null);
  const [rootChanged, setRootChanged] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // 見本モードは保存先を選ばせない（見本の DB で決まっている）。「見た」の印も残さない
    if (isDemoMode()) return;
    (async () => {
      // Web/Docker は移行検知の対象外（ファイルシステムにアクセスできない）
      if (isTauri()) {
        try {
          const [scan, root] = await Promise.all([
            invoke<LegacyScan>("detect_legacy_drive_layout"),
            invoke<{ current: string }>("get_graphium_root").catch(() => ({ current: "" })),
          ]);
          const total = scan.note_count + scan.wiki_count + scan.skill_count;
          if (!cancelled && total > 0) {
            setMode({ kind: "legacy", scan, rootPath: root.current });
            return;
          }
        } catch (e) {
          console.warn("旧レイアウト検知に失敗:", e);
        }
      }

      // 初回起動チェック
      const shown = typeof localStorage !== "undefined" ? localStorage.getItem(WELCOME_SHOWN_KEY) : null;
      if (!shown && !cancelled) {
        // サーバー側ストレージの判定が間に合うように probe を待つ
        await probeServerProvider();
        if (cancelled) return;
        let rootPath: string | null = null;
        let defaultRoot: string | undefined;
        if (isTauri()) {
          try {
            const root = await getGraphiumRoot();
            rootPath = root.current;
            defaultRoot = root.defaultRoot;
          } catch {
            // ignore
          }
        }
        setMode({ kind: "welcome", rootPath, defaultRoot });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const dismissWelcome = () => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(WELCOME_SHOWN_KEY, "1");
    }
    setMode({ kind: "hidden" });
    // 画面が狭い環境の拡大縮小の案内（features/ui-zoom）は、ようこそを閉じた後に出す
    window.dispatchEvent(new Event(WELCOME_DISMISSED_EVENT));
  };

  // 保存先を選ぶ。iPad は読み直すと、新しい保存先でこの画面がもう一度出る（「見た」の印はまだ付けない）。
  // デスクトップ版は開き直すまで全体に行き渡らないので、「開始」のときに開き直す
  const chooseFolder = async () => {
    if (mode.kind !== "welcome" || choosing) return;
    setChoosing(true);
    setChooseError(null);
    try {
      const info = await chooseGraphiumRoot(mode.rootPath ?? undefined);
      if (!info) return;
      if (reloadsAfterRootChange()) {
        window.location.reload();
        return;
      }
      if (info.current !== mode.rootPath) setRootChanged(true);
      setMode({ kind: "welcome", rootPath: info.current, defaultRoot: info.defaultRoot });
    } catch (e) {
      setChooseError(e instanceof Error ? e.message : String(e));
    } finally {
      setChoosing(false);
    }
  };

  const startGraphium = () => {
    dismissWelcome();
    if (rootChanged) void relaunchApp();
  };

  const runMigration = async () => {
    setMode({ kind: "migrating" });
    try {
      const moved = await invoke<LegacyScan>("migrate_legacy_drive_layout");
      setMode({ kind: "migrated", moved });
    } catch (e) {
      console.error("移行失敗:", e);
      alert(t("welcome.migrationError") + "\n" + String(e));
      setMode({ kind: "hidden" });
    }
  };

  const finishMigration = () => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(WELCOME_SHOWN_KEY, "1");
    }
    // インデックスを再構築させるためリロード
    window.location.reload();
  };

  if (mode.kind === "hidden") return null;

  return (
    // role/aria-modal: 拡大縮小の案内（features/ui-zoom）が、開いている間は出ないよう判定に使う
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm"
    >
      <div className="max-w-md w-[calc(100%-2rem)] bg-background border border-border rounded-xl shadow-lg p-6 space-y-4">
        {mode.kind === "welcome" && (
          <WelcomeContent
            storage={isTauri() ? "folder" : getActiveProvider().id === "server-fs" ? "server" : "browser"}
            rootPath={mode.rootPath}
            defaultRoot={mode.defaultRoot}
            choosing={choosing}
            chooseError={chooseError}
            reopens={rootChanged}
            onChoose={chooseFolder}
            onStart={startGraphium}
          />
        )}

        {mode.kind === "legacy" && (
          <>
            <h2 className="text-lg font-semibold">{t("welcome.legacyTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("welcome.legacyBody")}</p>
            <div className="p-3 rounded-lg bg-muted text-xs space-y-1">
              <p className="font-medium">{t("welcome.legacyDetected")}</p>
              <p className="text-muted-foreground">
                {t("welcome.legacyNotes", { n: String(mode.scan.note_count) })}・
                {t("welcome.legacyWiki", { n: String(mode.scan.wiki_count) })}・
                {t("welcome.legacySkills", { n: String(mode.scan.skill_count) })}
              </p>
              <p className="text-muted-foreground break-all pt-1">{mode.rootPath}</p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setMode({ kind: "hidden" })}
                className="flex-1 px-4 py-2.5 rounded-lg border border-border text-sm hover:bg-accent transition-colors"
              >
                {t("welcome.later")}
              </button>
              <button
                onClick={runMigration}
                className="flex-1 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
              >
                {t("welcome.migrateNow")}
              </button>
            </div>
          </>
        )}

        {mode.kind === "migrating" && (
          <>
            <h2 className="text-lg font-semibold">{t("welcome.migrating")}</h2>
            <p className="text-sm text-muted-foreground">{t("welcome.migratingHint")}</p>
          </>
        )}

        {mode.kind === "migrated" && (
          <>
            <h2 className="text-lg font-semibold">{t("welcome.migratedTitle")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("welcome.migratedBody", { n: String(mode.moved.note_count + mode.moved.wiki_count + mode.moved.skill_count) })}
            </p>
            <button
              onClick={finishMigration}
              className="w-full px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
            >
              {t("welcome.start")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
