// 試作の印（i18n 込みの薄いラッパー）
// 各所はこれを置くだけにする。文言とツールチップは experimental.* キーで共通
//
// iPad 版では出さない。App Store は試作・ベータの表示があるアプリを受け付けない（審査ガイドライン 2.2）。
// 説明のツールチップも、指で使う iPad では出せない。設定の見出しは i18n/ipad.ts で差し替える

import { useT } from "../i18n";
import { getInProcessBackend } from "../lib/in-process-backend";
import { ExperimentalBadge, type ExperimentalBadgeProps } from "./experimental-badge";

type ExperimentalMarkProps = Omit<ExperimentalBadgeProps, "label" | "tooltip">;

export function ExperimentalMark({ size = "sm", ...props }: ExperimentalMarkProps) {
  const t = useT();
  if (getInProcessBackend() !== null) return null;
  return (
    <ExperimentalBadge
      label={t("experimental.label")}
      tooltip={t("experimental.tooltip")}
      size={size}
      {...props}
    />
  );
}
