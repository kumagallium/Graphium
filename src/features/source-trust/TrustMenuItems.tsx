// フォルダのメニューに入れる「AI の扱い」の 2 行。
//
// 悩まず付けられることを優先する:
//   - 選ぶのは 2 つだけ。付いている行をもう一度押すと印なしに戻る（「外す」の行を作らない）
//   - 名前だけでは何が起きるか分からないので、それぞれに 1 行の説明を付ける
//   - 確認の画面も理由の入力も出さない。いつでも付け直せる

import { BadgeCheck, BotOff, Check } from "lucide-react";
import { useT } from "../../i18n";
import { nextTrust, type SourceTrust } from "./trust";

export type TrustMenuItemsProps = {
  /** いま付いている印（印なしは null） */
  trust: SourceTrust | null;
  /** 押したあとの状態を渡す（印なしに戻るときは null） */
  onChange: (next: SourceTrust | null) => void;
};

const ROWS: { value: SourceTrust; labelKey: string; helpKey: string; Icon: typeof BadgeCheck }[] = [
  { value: "trusted", labelKey: "trust.trusted", helpKey: "trust.trustedHelp", Icon: BadgeCheck },
  { value: "excluded", labelKey: "trust.excluded", helpKey: "trust.excludedHelp", Icon: BotOff },
];

export function TrustMenuItems({ trust, onChange }: TrustMenuItemsProps) {
  const t = useT();
  return (
    <div role="group" aria-label={t("trust.section")}>
      <p className="px-3 pt-1.5 pb-0.5 text-[11px] text-muted-foreground">{t("trust.section")}</p>
      {ROWS.map(({ value, labelKey, helpKey, Icon }) => {
        const active = trust === value;
        return (
          <button
            key={value}
            type="button"
            role="menuitemcheckbox"
            aria-checked={active}
            data-testid={`trust-menu-${value}`}
            onClick={() => onChange(nextTrust(trust, value))}
            className="w-full flex items-start gap-2 px-3 py-1.5 text-sm text-left text-foreground hover:bg-muted transition-colors"
          >
            <Icon size={14} className={`mt-0.5 shrink-0 ${active && value === "trusted" ? "text-primary" : "text-muted-foreground"}`} />
            <span className="flex-1 min-w-0">
              <span className="block">{t(labelKey)}</span>
              <span className="block text-[11px] leading-snug text-muted-foreground">{t(helpKey)}</span>
            </span>
            {active && <Check size={14} className="mt-0.5 shrink-0 text-primary" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
