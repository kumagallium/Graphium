// AI のモデルが 1 つも登録されていないときの案内（AI への入口）
//
// モデル未登録の人には AI の部品を出さない方針だが、入口だけは例外で、ノートの右のチャットと
// 左ナビのチャットに出す。押すと 設定 → AI が開く。表示だけの部品。

import { Bot } from "lucide-react";
import { Button } from "@/ui/button";
import { useT } from "../../i18n";

export function AiSetupCard({ compact = false }: { compact?: boolean }) {
  const t = useT();
  return (
    <div
      className={`rounded-lg bg-muted/60 flex flex-col items-start ${compact ? "mx-4 my-2 p-3 gap-2" : "m-3 p-4 gap-2.5"}`}
      data-testid="ai-setup-card"
    >
      <div className={`flex items-center gap-1.5 font-semibold text-foreground ${compact ? "text-xs" : "text-sm"}`}>
        <Bot size={compact ? 14 : 16} className="shrink-0 text-primary" />
        {t("aiSetup.title")}
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">{t("aiSetup.body")}</p>
      <Button
        size="sm"
        onClick={() => window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }))}
      >
        {t("aiSetup.connect")}
      </Button>
    </div>
  );
}
