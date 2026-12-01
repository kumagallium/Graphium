// 設定 → 表示 の「どのアプリからでもメモ」（デスクトップ版だけ）。
//
// 選んだ時点で OS に登録・記憶する（設定モーダルの「保存」「キャンセル」とは無関係。画面の大きさと同じ）。
// 既定はオフ。OS 全体で登録するとほかのアプリから同じキーを奪うので、利用者がオンにするまで登録しない。
// オンにしたら押しやすいキー（suggestedAccelerator）をそのまま使い、欄を押せば変えられる
// （空いているキーを利用者に考えさせない）。登録できなかったときだけ、その場で別のキーを聞く。

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { SettingSection } from "../settings/SettingSection";
import { interceptMenuAction } from "../../lib/menu-events";
import { acceleratorFromEvent, formatAccelerator, inAppAccelerator, suggestedAccelerator } from "./accelerator";
import { getQuickMemoSettings, quickMemoErrorKey, setQuickMemoSettings, type QuickMemoInfo } from "./settings-api";

export type QuickMemoSettingProps = {
  /** Storybook / テスト用の差し替え口（本番では未指定） */
  __test?: {
    get: () => Promise<QuickMemoInfo | null>;
    set: (enabled: boolean, accelerator: string | null) => Promise<QuickMemoInfo>;
  };
};

export function QuickMemoSetting({ __test }: QuickMemoSettingProps) {
  const t = useT();
  const get = __test?.get ?? getQuickMemoSettings;
  const set = __test?.set ?? setQuickMemoSettings;
  const [info, setInfo] = useState<QuickMemoInfo | null>(null);
  // オンにしたが登録できず、別のキーを聞いている間（Rust にはまだ何も登録していない）
  const [choosing, setChoosing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const captureRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    void get().then((v) => {
      if (!alive) return;
      setInfo(v);
      if (v?.error) setErrorKey(quickMemoErrorKey(v.error));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (recording) captureRef.current?.focus();
  }, [recording]);

  const apply = useCallback(
    async (enabled: boolean, accelerator: string | null): Promise<boolean> => {
      try {
        setInfo(await set(enabled, accelerator));
        setErrorKey(null);
        return true;
      } catch (e) {
        setErrorKey(quickMemoErrorKey(e));
        return false;
      }
    },
    [set],
  );

  const record = useCallback(
    (accelerator: string) => {
      void apply(true, accelerator).then((ok) => {
        if (!ok) return;
        setRecording(false);
        setChoosing(false);
      });
    },
    [apply],
  );

  // メニューのキー（⌘⇧M）と、登録済みのキーは、画面の keydown より先に OS・メニューが受け取る
  useEffect(() => {
    if (!recording) return;
    const offMenu = interceptMenuAction("new-memo", () => record(inAppAccelerator()));
    const offHotkey = interceptMenuAction("new-memo-hotkey", () => setRecording(false));
    return () => {
      offMenu();
      offHotkey();
    };
  }, [recording, record]);

  if (!info?.supported) return null;

  const on = info.enabled || choosing;
  const toggle = () => {
    setErrorKey(null);
    setRecording(false);
    if (info.enabled) void apply(false, info.accelerator);
    else if (choosing) setChoosing(false);
    else
      void apply(true, info.accelerator ?? suggestedAccelerator()).then((ok) => {
        if (ok) return;
        setChoosing(true);
        setRecording(true);
      });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!recording) return;
    // 修飾キーなしの Tab / Esc は、記録をやめて普段の操作に戻す
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "Escape" || e.key === "Tab")) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
      }
      setRecording(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const accelerator = acceleratorFromEvent(e.nativeEvent);
    if (!accelerator) return;
    record(accelerator);
  };

  return (
    <div>
    <SettingSection
      band
      title={t("quickMemo.settings.title")}
      summary={t("quickMemo.settings.summary")}
      toggle={{
        checked: on,
        onChange: toggle,
        label: t("quickMemo.settings.title"),
        offSummary: t("quickMemo.settings.summary"),
      }}
      details={
        <ul className="list-disc pl-4 space-y-0.5">
          <li>{t("quickMemo.settings.detailRunning")}</li>
          <li>{t("quickMemo.settings.detailTarget")}</li>
          <li>{t("quickMemo.settings.detailConflict")}</li>
          <li>{t("quickMemo.settings.detailSame", { shortcut: formatAccelerator(inAppAccelerator()) })}</li>
          <li>{t("quickMemo.settings.detailPrivacy")}</li>
        </ul>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={captureRef}
          type="button"
          onClick={() => {
            setErrorKey(null);
            setRecording(true);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setRecording(false)}
          aria-label={t("quickMemo.settings.shortcutLabel")}
          className={`min-w-40 rounded-md border px-3 py-1.5 text-left text-sm transition-colors focus:outline-none ${
            recording ? "border-primary bg-primary/10" : "border-border bg-background hover:border-primary"
          }`}
        >
          {recording ? (
            <span className="text-muted-foreground">{t("quickMemo.settings.press")}</span>
          ) : info.accelerator ? (
            <kbd className="font-sans">{formatAccelerator(info.accelerator)}</kbd>
          ) : (
            <span className="text-muted-foreground">{t("quickMemo.settings.choose")}</span>
          )}
        </button>
        {!recording && info.accelerator && (
          <span className="text-xs text-muted-foreground">{t("quickMemo.settings.change")}</span>
        )}
      </div>
      {info.accelerator === inAppAccelerator() && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("quickMemo.settings.sameWarning", { shortcut: formatAccelerator(info.accelerator) })}
        </p>
      )}
    </SettingSection>
    {/* オンにできなかったときも見えるよう、スイッチで畳まれる範囲の外に置く */}
    {errorKey && (
      <p role="alert" className="mt-2 pl-4 text-xs text-destructive">
        {t(errorKey)}
      </p>
    )}
    </div>
  );
}
