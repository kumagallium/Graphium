// 取り込みを始める前の確認の画面
//
// 取り込みはコピーなので、大きな選択は保存先の空きを超えたり何日もかかったりする。
// 量を見せて、種類ごとに外せるようにする。状態は持たず、選んだ種類だけ内部で持つ。
// 見出し 1 行・種類ごとの行・空きの 1 行・ボタン 2 つだけで、説明文は足さない。

import { useMemo, useState } from "react";
import { useT } from "@/i18n";
import { Button } from "@/ui/button";
import { formatBytes } from "@/lib/format-bytes";
import { INTAKE_KINDS, sumKinds, type IntakeKind, type IntakeSummary, type KindSummary } from "./preflight";

type IntakePreflightProps = {
  summary: IntakeSummary;
  /** 保存先の空き（バイト）。分からなければ null（括弧も警告も出さない） */
  freeBytes: number | null;
  /** 容量を裏で計算している間 true */
  sizing: boolean;
  /** 選んだ種類で始める */
  onConfirm: (kinds: Set<IntakeKind>) => void;
  onCancel: () => void;
};

export function IntakePreflight({ summary, freeBytes, sizing, onConfirm, onCancel }: IntakePreflightProps) {
  const t = useT();
  // 件数のある種類を最初はすべて選んでおく（件数は確認の間は変わらない）
  const [selected, setSelected] = useState<Set<IntakeKind>>(
    () => new Set(INTAKE_KINDS.filter((k) => summary.kinds[k].count > 0)),
  );

  // 容量の大きい順（同じなら件数の多い順）。件数 0 の種類は出さない
  const rows = useMemo(
    () =>
      INTAKE_KINDS.filter((k) => summary.kinds[k].count > 0).sort(
        (a, b) => summary.kinds[b].bytes - summary.kinds[a].bytes || summary.kinds[b].count - summary.kinds[a].count,
      ),
    [summary],
  );

  const chosen = sumKinds(summary, selected);
  const notEnough = freeBytes !== null && chosen.bytes > freeBytes;

  const toggle = (kind: IntakeKind) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const sizeText = (s: KindSummary) => {
    if (s.bytes === 0 && !s.bytesKnown) return t("intake.preflight.sizeUnknown");
    return s.bytesKnown ? formatBytes(s.bytes) : t("intake.preflight.sizeAtLeast", { size: formatBytes(s.bytes) });
  };

  const headline =
    summary.total.bytes === 0 && !summary.total.bytesKnown
      ? t("intake.preflight.headlineCount", { count: String(summary.total.count) })
      : t(summary.total.bytesKnown ? "intake.preflight.headline" : "intake.preflight.headlineAtLeast", {
          count: String(summary.total.count),
          size: formatBytes(summary.total.bytes),
        });

  const copyKey = chosen.bytesKnown ? "intake.preflight.copyNote" : "intake.preflight.copyNoteAtLeast";

  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-foreground">
        {headline}
        {sizing && <span className="ml-2 text-xs font-normal text-muted-foreground">{t("intake.preflight.sizing")}</span>}
      </p>

      <ul className="rounded-lg border border-border divide-y divide-border text-sm">
        {rows.map((kind) => {
          const s = summary.kinds[kind];
          return (
            <li key={kind}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2">
                <input type="checkbox" className="shrink-0" checked={selected.has(kind)} onChange={() => toggle(kind)} />
                <span className="min-w-0 flex-1 truncate text-foreground">{t(`intake.preflight.kind.${kind}`)}</span>
                <span className="tabular-nums text-muted-foreground">
                  {t("intake.preflight.kindCount", { count: String(s.count) })}
                </span>
                <span className="w-28 text-right tabular-nums text-muted-foreground">
                  {sizing && s.bytes === 0 ? t("intake.preflight.sizing") : sizeText(s)}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <p className={`text-xs ${notEnough ? "text-destructive" : "text-muted-foreground"}`}>
        {notEnough
          ? t("intake.preflight.notEnough", { size: formatBytes(chosen.bytes), free: formatBytes(freeBytes ?? 0) })
          : t(copyKey, { size: formatBytes(chosen.bytes) }) +
            (freeBytes !== null ? t("intake.preflight.free", { free: formatBytes(freeBytes) }) : "")}
      </p>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel}>
          {t("intake.preflight.cancel")}
        </Button>
        <Button
          variant="primary"
          disabled={chosen.count === 0}
          onClick={() => onConfirm(new Set(selected))}
        >
          {t("intake.preflight.start", { count: String(chosen.count) })}
        </Button>
      </div>
    </div>
  );
}
