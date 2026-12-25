// 見本のピークで、本文の上に出す知らせ。テンプレートのピーク（TemplatePeekNotice）と同じ置き場所・見た目。

import { BookOpen, ExternalLink } from "lucide-react";
import { useLocale } from "@/i18n";
import { openExternalUrl } from "@/lib/external-link";
import { EXAMPLES, exampleOfPeekId, examplePeekId, exampleTryUrl } from "./examples";

export function ExamplePeekNotice({ peekId, onOpenPeek }: { peekId: string; onOpenPeek?: (peekId: string) => void }) {
  const { t, locale } = useLocale();
  const example = exampleOfPeekId(peekId);
  if (!example) return null;
  return (
    <div
      data-testid="example-peek-notice"
      className="mb-3 rounded-[var(--r-1)] border border-[var(--rule)] bg-[var(--paper)] px-3 py-2 text-[13px] text-[var(--ink-2)]"
    >
      <div className="flex items-start gap-2">
        <BookOpen size={14} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
        <span className="flex-1 leading-snug">{t("examples.peek.hint")}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {onOpenPeek && (
          <select
            aria-label={t("examples.peek.others")}
            value={example.key}
            onChange={(e) => {
              const next = EXAMPLES.find((x) => x.key === e.target.value);
              if (next) onOpenPeek(examplePeekId(next.key));
            }}
            className="rounded border border-border bg-background px-2 py-1 text-xs text-foreground"
          >
            {EXAMPLES.map(({ key }) => (
              <option key={key} value={key}>
                {t(`examples.${key}.title`)}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          data-tooltip={t("examples.peek.tryHint")}
          onClick={() => void openExternalUrl(exampleTryUrl(example.id, locale))}
          className="flex shrink-0 items-center gap-1 rounded border border-border bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted"
        >
          <ExternalLink size={11} aria-hidden="true" />
          <span>{t("examples.peek.try")}</span>
        </button>
      </div>
    </div>
  );
}
