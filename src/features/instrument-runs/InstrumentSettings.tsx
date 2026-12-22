// 設定 → ストレージ →「装置・ロボットから受け取る」の中身。
//
// 装置を名前で登録すると、その装置用の合言葉が 1 度だけ出る（サーバーはハッシュしか持たない）。
// 合言葉は既定で伏せる（画面共有・スクショで漏れないように）。閉じたら二度と見られないので、
// 失くしたら装置を消して登録し直す。送る先の URL と、送り方の短い見本も出す。

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Eye, EyeOff, Trash2 } from "lucide-react";
import { useT } from "../../i18n";
import { Button } from "@ui/button";
import {
  deleteInstrumentDevice,
  fetchInstrumentDevices,
  instrumentRunsUrl,
  registerInstrumentDevice,
} from "./api";
import type { InstrumentDevice } from "./types";

export type InstrumentSettingsProps = {
  /** テスト・Storybook 用の差し替え */
  loadDevices?: () => Promise<InstrumentDevice[] | null>;
  register?: typeof registerInstrumentDevice;
  remove?: (id: string) => Promise<void>;
  runsUrl?: () => string;
};

export function maskInstrumentToken(token: string): string {
  const dot = token.indexOf(".");
  return `${dot > 0 ? token.slice(0, 6) : ""}…${"•".repeat(12)}`;
}

export function InstrumentSettings({
  loadDevices = fetchInstrumentDevices,
  register = registerInstrumentDevice,
  remove = deleteInstrumentDevice,
  runsUrl = instrumentRunsUrl,
}: InstrumentSettingsProps) {
  const ime = useImeEnterGuard();
  const t = useT();
  const [devices, setDevices] = useState<InstrumentDevice[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** 登録した直後の合言葉（この画面を閉じたら消える） */
  const [issued, setIssued] = useState<{ deviceName: string; token: string } | null>(null);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState<"token" | "url" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await loadDevices().catch(() => null);
    setDevices(list);
    setState(list ? "ready" : "unavailable");
  }, [loadDevices]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const copy = useCallback(async (text: string, what: "token" | "url") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      if (what === "token") setShown(true);
    }
  }, []);

  const handleRegister = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t("instrument.settings.nameRequired"));
      return;
    }
    setError(null);
    const result = await register(trimmed);
    if ("error" in result) {
      setError(t("instrument.settings.registerFailed", { error: result.error }));
      return;
    }
    setIssued({ deviceName: result.device.name, token: result.token });
    setShown(false);
    setName("");
    await reload();
  }, [name, register, reload, t]);

  const handleDelete = useCallback(
    async (id: string) => {
      setConfirmDelete(null);
      try {
        await remove(id);
      } catch (e) {
        setError(t("instrument.settings.deleteFailed", { error: e instanceof Error ? e.message : String(e) }));
        return;
      }
      if (issued && devices?.find((d) => d.id === id)?.name === issued.deviceName) setIssued(null);
      await reload();
    },
    [devices, issued, reload, remove, t],
  );

  if (state === "loading") return <p className="text-xs text-muted-foreground">{t("webClip.settings.loading")}</p>;
  if (state === "unavailable" || !devices) {
    return <p className="text-xs text-muted-foreground">{t("instrument.settings.unavailable")}</p>;
  }

  const url = runsUrl();
  return (
    <div className="space-y-3">
      <div className="rounded-md border border-border bg-background px-3 py-2 space-y-1">
        <div className="text-xs text-muted-foreground">{t("instrument.settings.urlLabel")}</div>
        <div className="flex items-center gap-2">
          <code className="flex-1 min-w-0 text-xs font-mono text-foreground break-all select-all" data-testid="instrument-runs-url">
            {url}
          </code>
          <Button size="sm" variant="ghost" onClick={() => void copy(url, "url")}>
            {copied === "url" ? <Check size={12} /> : <Copy size={12} />}
          </Button>
        </div>
      </div>

      {issued && (
        <div className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 space-y-2" data-testid="instrument-issued-token">
          <div className="text-xs text-foreground">{t("instrument.settings.tokenOnce", { device: issued.deviceName })}</div>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 text-xs font-mono text-foreground break-all select-all">
              {shown ? issued.token : maskInstrumentToken(issued.token)}
            </code>
            <button
              type="button"
              onClick={() => setShown((v) => !v)}
              className="text-muted-foreground hover:text-foreground p-1"
              aria-label={shown ? t("webClip.settings.hide") : t("webClip.settings.show")}
              title={shown ? t("webClip.settings.hide") : t("webClip.settings.show")}
            >
              {shown ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => void copy(issued.token, "token")}>
              {copied === "token" ? <Check size={12} className="mr-1" /> : <Copy size={12} className="mr-1" />}
              {copied === "token" ? t("webClip.settings.copied") : t("webClip.settings.copy")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setIssued(null)}>
              {t("instrument.settings.tokenDone")}
            </Button>
          </div>
        </div>
      )}

      {devices.length > 0 && (
        <ul className="rounded-md border border-border divide-y divide-border" data-testid="instrument-device-list">
          {devices.map((d) => (
            <li key={d.id} className="px-3 py-2 flex items-center gap-2 text-xs">
              <span className="flex-1 min-w-0 text-foreground [overflow-wrap:anywhere]">{d.name}</span>
              {confirmDelete === d.id ? (
                <span className="flex items-center gap-2">
                  <span className="text-muted-foreground">{t("instrument.settings.deleteConfirm")}</span>
                  <Button size="sm" variant="ghost" onClick={() => void handleDelete(d.id)}>
                    {t("instrument.settings.deleteYes")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                    {t("common.cancel")}
                  </Button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(d.id)}
                  className="text-muted-foreground hover:text-foreground p-1"
                  aria-label={t("instrument.settings.delete", { device: d.name })}
                  title={t("instrument.settings.delete", { device: d.name })}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          {...ime.compositionHandlers}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !ime.isImeKey(e)) void handleRegister();
          }}
          maxLength={100}
          placeholder={t("instrument.settings.namePlaceholder")}
          aria-label={t("instrument.settings.namePlaceholder")}
          className="flex-1 min-w-0 rounded-md border border-border bg-background px-2 py-1 text-xs"
        />
        <Button size="sm" onClick={() => void handleRegister()}>
          {t("instrument.settings.register")}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
