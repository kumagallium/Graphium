// 見本のノートの縮小図。はじめは 3 つ、「見本をすべて見る」でその場に全部を出す。

import { useState } from "react";
import { useLocale } from "@/i18n";
import { EXAMPLES, FEATURED_EXAMPLE_COUNT, exampleThumbnailUrl, type ExampleKey } from "./examples";

export function ExampleCards({
  onOpen,
  all = false,
  openKey = null,
}: {
  onOpen: (key: ExampleKey) => void;
  /** 初めから全部を出す（テンプレートの画面） */
  all?: boolean;
  /** いま横で開いている見本 */
  openKey?: ExampleKey | null;
}) {
  const { t, locale } = useLocale();
  const [expanded, setExpanded] = useState(all);
  const shown = expanded ? EXAMPLES : EXAMPLES.slice(0, FEATURED_EXAMPLE_COUNT);
  return (
    <div className="@container" data-testid="example-cards">
      <div className="grid grid-cols-2 gap-3 @md:grid-cols-3">
        {shown.map(({ key }) => (
          <button
            key={key}
            type="button"
            data-example={key}
            aria-current={openKey === key ? "true" : undefined}
            onClick={() => onOpen(key)}
            className={`flex min-w-0 flex-col overflow-hidden rounded-md border bg-card text-left transition-colors hover:border-primary/50 ${
              openKey === key ? "border-primary" : "border-border"
            }`}
          >
            <img
              src={exampleThumbnailUrl(key, locale)}
              alt=""
              loading="lazy"
              className="block aspect-[16/9] w-full border-b border-border bg-muted object-cover object-top"
            />
            <span className="block px-2.5 pt-2 text-[13px] font-medium leading-snug text-foreground">{t(`examples.${key}.title`)}</span>
            <span className="block px-2.5 pb-2 pt-0.5 text-xs leading-snug text-muted-foreground">{t(`examples.${key}.sub`)}</span>
          </button>
        ))}
      </div>
      {!expanded && (
        <button type="button" onClick={() => setExpanded(true)} className="mt-2.5 text-[13px]! text-primary! hover:underline">
          {t("examples.showAll")}
        </button>
      )}
    </div>
  );
}
