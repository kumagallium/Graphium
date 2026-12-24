// 使い方の画面の「自分で読む」道。AI に聞かなくても（聞けなくても）マニュアルを開ける。

import { ExternalLink } from "lucide-react";
import { useLocale, useT } from "../../i18n";
import { openExternalUrl } from "../../lib/external-link";
import { MANUAL_TOPICS, manualHomeUrl, manualPageUrl } from "./manual-url";

export function ManualLinks() {
  const t = useT();
  const { locale } = useLocale();
  const links = [
    { url: manualHomeUrl(locale), label: t("standaloneChat.manual.open"), primary: true },
    ...MANUAL_TOPICS.map((topic) => ({
      url: manualPageUrl(locale, topic.page),
      label: t(topic.labelKey),
      primary: false,
    })),
  ];
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
      {links.map((link) => (
        <button
          key={link.url}
          type="button"
          onClick={() => void openExternalUrl(link.url)}
          className={`inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground ${
            link.primary ? "font-semibold text-foreground" : ""
          }`}
        >
          {link.label}
          <ExternalLink size={11} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
