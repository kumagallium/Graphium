// 取り込みの画面の「装置から届いた実行」区画。シリーズ（装置 × 名前）ごとに 1 行。
//
// どの装置から来たかを必ず見せる（漏れた合言葉や別の装置からの混入に気づけるように）。
// 取り込むのはシリーズ単位だけ。装置やシリーズをまたいだ「すべて取り込む」は置かない（設計メモ §7）。
// 待っているものが無ければ何も出さない（区画ごと消える）。

import { Cpu, Loader2 } from "lucide-react";
import { useT } from "@/i18n";
import type { RunGroup } from "./series-note";
import { isRunFinished, type InstrumentRunStatus } from "./types";
import { ownGet } from "../../lib/own-table";

export type InstrumentRunSectionProps = {
  groups: RunGroup[];
  /** 処理中のシリーズの鍵 */
  busy: string | null;
  onAdopt: (group: RunGroup) => void;
  onDismiss: (group: RunGroup) => void;
  /** シリーズの鍵 → その行に出す知らせ（まとめ先のノートが開いている、など） */
  notices?: Record<string, string>;
};

const STATUS_ORDER: InstrumentRunStatus[] = ["running", "queued", "succeeded", "failed", "aborted", "unknown"];
/** 行に名前を並べる実行の数 */
const TITLES_SHOWN = 3;

export function InstrumentRunSection({ groups, busy, onAdopt, onDismiss, notices }: InstrumentRunSectionProps) {
  const t = useT();
  if (groups.length === 0) return null;
  const total = groups.reduce((n, g) => n + g.runs.length, 0);
  return (
    <section aria-labelledby="instrument-run-heading" className="flex flex-col gap-2" data-testid="instrument-run-section">
      <div className="flex items-center gap-2">
        <Cpu size={14} className="text-primary shrink-0" />
        <h3 id="instrument-run-heading" className="flex-1 min-w-0 text-sm font-medium text-foreground">
          {t("instrument.section.title", { count: String(total) })}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">{t("instrument.section.rule")}</p>
      <ul className="rounded-lg border border-border divide-y divide-border">
        {groups.map((group) => {
          const running = busy === group.key;
          const counts = STATUS_ORDER.map((s) => [s, group.runs.filter((r) => r.status === s).length] as const).filter(
            ([, n]) => n > 0,
          );
          const titles = group.runs.slice(0, TITLES_SHOWN).map((r, i) => r.title || t("instrument.untitledRun", { n: String(i + 1) }));
          const more = group.runs.length - titles.length;
          const notice = ownGet(notices, group.key);
          const unfinished = group.runs.filter((r) => !isRunFinished(r)).length;
          const ready = group.runs.length - unfinished;
          return (
            <li key={group.key} className="p-3 text-xs flex items-start gap-3" data-testid="instrument-run-row">
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <div className="text-foreground font-medium [overflow-wrap:anywhere]">{group.series}</div>
                <div className="text-muted-foreground" data-testid="instrument-run-device">
                  {group.runs.length === 1
                    ? t("instrument.row.fromOne", { device: group.deviceName })
                    : t("instrument.row.from", { device: group.deviceName, count: String(group.runs.length) })}
                </div>
                <div className="text-muted-foreground">
                  {counts.map(([s, n]) => t(`instrument.status.${s}` as never) + ` ${n}`).join(" · ")}
                </div>
                <div className="text-muted-foreground/80 [overflow-wrap:anywhere]">
                  {titles.join(" · ")}
                  {more > 0 && t("instrument.row.more", { count: String(more) })}
                </div>
                {unfinished > 0 && (
                  <div className="text-muted-foreground" data-testid="instrument-run-unfinished">
                    {t(ready > 0 ? "instrument.row.unfinishedSome" : "instrument.row.unfinishedAll", { count: String(unfinished) })}
                  </div>
                )}
                {notice && (
                  <div role="status" className="mt-1 text-foreground">
                    {notice}
                  </div>
                )}
              </div>
              <div className="shrink-0 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onDismiss(group)}
                  disabled={running}
                  className="px-2.5 py-1 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
                >
                  {t("instrument.dismiss")}
                </button>
                <button
                  type="button"
                  onClick={() => onAdopt(group)}
                  disabled={running || ready === 0}
                  className="px-2.5 py-1 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {running && <Loader2 size={12} className="animate-spin" />}
                  {t("instrument.adopt")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
