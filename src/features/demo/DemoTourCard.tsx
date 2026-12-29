// 見本の順路の札 — 表示だけ。進み具合と行き先は DemoTour が持つ。

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useT } from "../../i18n";

export type DemoTourCardProps = {
  /** いまの歩。省くと「まだ始めていない」札（見ている画面が順路のどの歩でもないとき） */
  step?: { title: string; body: string };
  index: number;
  total: number;
  onClose: () => void;
  /** n 歩目へ行く */
  onGo: (index: number) => void;
};

export function DemoTourCard({ step, index, total, onClose, onGo }: DemoTourCardProps) {
  const t = useT();
  return (
    <aside
      data-demo-tour
      aria-label={t("demo.tour.label")}
      className="gph-toast fixed bottom-4 right-4 z-[80] w-[22rem] max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-background p-3 text-sm shadow-lg"
    >
      <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{step ? t("demo.tour.stepOf", { n: String(index + 1), total: String(total) }) : t("demo.tour.label")}</span>
        <span className="flex-1" />
        <button
          type="button"
          className="rounded-sm p-0.5 hover:bg-foreground/10"
          aria-label={t("demo.tour.close")}
          data-tooltip={t("demo.tour.close")}
          onClick={onClose}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {step ? (
        <>
          <button
            type="button"
            className="block w-full text-left font-medium hover:underline"
            onClick={() => onGo(index)}
            title={t("demo.tour.open")}
          >
            {step.title}
          </button>
          <p className="mt-1 text-muted-foreground">{step.body}</p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-xs hover:bg-foreground/5 disabled:opacity-40"
              disabled={index === 0}
              onClick={() => onGo(index - 1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              {t("demo.tour.prev")}
            </button>
            <span className="flex-1" />
            {index < total - 1 ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-sm bg-foreground px-2 py-1 text-xs font-medium text-background hover:opacity-90"
                onClick={() => onGo(index + 1)}
              >
                {t("demo.tour.next")}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-xs hover:bg-foreground/5"
                onClick={() => onGo(0)}
              >
                {t("demo.tour.restart")}
              </button>
            )}
          </div>
        </>
      ) : (
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-xs hover:bg-foreground/5"
          onClick={() => onGo(0)}
        >
          {t("demo.tour.restart")}
        </button>
      )}
    </aside>
  );
}
