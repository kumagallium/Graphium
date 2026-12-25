// 設定 › 連携 の「パソコンへ送る」。iPad・iPhone のアプリだけに出す。
// パソコンの受信フォルダと同じフォルダを選ぶと、この端末で残したメモ・写真がそこへも書かれる。

import { useState } from "react";
import { AlertCircle, RotateCcw, Send } from "lucide-react";
import { Button } from "@ui/button";
import { useT } from "../../i18n";
import { isIpadBuild, pickInboxRoot } from "../../lib/storage/shared/picker";
import { getInboxRoot } from "../mobile-capture/inbox/config";
import { setOutboxRoot, useOutboxRoot } from "../mobile-capture/inbox/outbox";
import { FolderPathText } from "./FolderPathText";
import { SettingSection } from "./SettingSection";
import { SETTINGS_CARD_CLASS } from "./SettingsGroup";

export type OutboxRootRowViewProps = {
  /** 送り先（未設定なら null） */
  root: string | null;
  error?: string | null;
  onPick: () => void;
  onClear: () => void;
};

export function OutboxRootRowView({ root, error, onPick, onClear }: OutboxRootRowViewProps) {
  const t = useT();
  return (
    <SettingSection
      icon={Send}
      title={t("settings.outbox.title")}
      summary={t("settings.outbox.summary")}
      details={<p>{t("settings.outbox.help")}</p>}
    >
      <div className={`${SETTINGS_CARD_CLASS} px-3 py-2 space-y-2 mb-2`}>
        {root && (
          <div className="text-xs text-foreground">
            <FolderPathText path={root} />
          </div>
        )}
        <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" variant="ghost" onClick={onPick}>
            {root ? t("settings.outbox.change") : t("settings.outbox.choose")}
          </Button>
          {root && (
            <button
              onClick={onClear}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              <RotateCcw size={12} />
              {t("settings.outbox.clear")}
            </button>
          )}
        </div>
        {error && (
          <p className="text-xs text-red-500 flex items-start gap-1">
            <AlertCircle size={12} className="mt-0.5 shrink-0" />
            <span className="break-all">{error}</span>
          </p>
        )}
      </div>
    </SettingSection>
  );
}

function OutboxRootRowConnected() {
  const t = useT();
  const root = useOutboxRoot();
  const [error, setError] = useState<string | null>(null);

  const pick = async () => {
    setError(null);
    try {
      const picked = await pickInboxRoot(root ?? undefined);
      if (!picked) return;
      // 受け取りと同じ場所に送ると、この端末が自分の送ったものを取り込んでしまう
      const trim = (p: string) => p.replace(/(?<!\/)\/+$/, "");
      const inbox = getInboxRoot();
      if (inbox && trim(inbox) === trim(picked)) {
        setError(t("settings.outbox.sameAsInbox"));
        return;
      }
      setOutboxRoot(picked);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <OutboxRootRowView
      root={root}
      error={error}
      onPick={() => void pick()}
      onClear={() => {
        setError(null);
        setOutboxRoot(null);
      }}
    />
  );
}

export function OutboxRootRow() {
  return isIpadBuild() ? <OutboxRootRowConnected /> : null;
}
