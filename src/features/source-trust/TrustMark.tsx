// 「AI の扱い」の印（アイコン 1 つ）。フォルダの行と、回答の出典に同じ形で出す。
//
// 色で良し悪しを言わない: 「参照しない」は警告色にせず、目立たない灰色にする
//（資料の質の判定ではなく、扱いの指定なので）。

import { BadgeCheck, BotOff } from "lucide-react";
import { useT } from "../../i18n";
import type { SourceTrust } from "./trust";

export type TrustMarkProps = {
  trust: SourceTrust;
  /** 親フォルダの印が効いているとき。薄く出し、説明にその旨を足す */
  inherited?: boolean;
  size?: number;
  className?: string;
};

export function TrustMark({ trust, inherited = false, size = 12, className }: TrustMarkProps) {
  const t = useT();
  const Icon = trust === "trusted" ? BadgeCheck : BotOff;
  const label = t(trust === "trusted" ? "trust.trustedTip" : "trust.excludedTip");
  const tip = inherited ? t("trust.inheritedTip", { value: label }) : label;
  return (
    <span
      role="img"
      aria-label={tip}
      data-tooltip={tip}
      data-testid={`trust-mark-${trust}`}
      className={`inline-flex shrink-0 ${trust === "trusted" ? "text-primary" : "text-muted-foreground"} ${
        inherited ? "opacity-50" : ""
      } ${className ?? ""}`}
    >
      <Icon size={size} aria-hidden />
    </span>
  );
}
