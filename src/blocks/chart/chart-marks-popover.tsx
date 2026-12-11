// 注釈のツールバーの「目印」ボタンと、その小さな欄
//
// 目印の一覧（種類・値・ラベル・色・太さ・実線／破線）を、設定画面と同じ部品（MarksFields）で直す。
// 「クリックで置く」は、種類を選んで押すと欄を閉じ、次にグラフを押した位置で目印を作る
// （置く処理は chart-annotation-editor 側の重ね描きが受ける）。
// 変更は欄の中で即保存する（注釈の「元に戻す」には乗らない）。

import { useState } from "react";
import { SeparatorVertical } from "lucide-react";
import { t } from "../../i18n";
import { CHART_MARK_KINDS, CHART_MARKS_MAX, type ChartMark, type ChartMarkKind } from "./chart-config";
import { MARK_KIND_LABEL_KEYS, MarksFields } from "./chart-marks-fields";

export function ChartMarksPopover({
  marks,
  panelCount,
  rightAxisInUse,
  onChange,
  onPlace,
}: {
  marks: ChartMark[];
  panelCount: number;
  rightAxisInUse: boolean;
  onChange: (marks: ChartMark[]) => void;
  /** 置く種類を選んで始める（欄は閉じる） */
  onPlace: (kind: ChartMarkKind) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ChartMarkKind>("x-line");
  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        aria-label={t("chart.markButton")}
        title={t("chart.markButton")}
        aria-pressed={open}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-8 items-center justify-center gap-1 rounded-md px-2 text-xs transition-colors ${
          open ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-surface-hover"
        }`}
      >
        <SeparatorVertical size={16} />
        {marks.length > 0 && <span>{marks.length}</span>}
      </button>
      {open && (
        <div
          data-chart-marks-popover
          // 欄の中の Delete などが、選んでいる注釈を消さないよう、注釈の部品へキーを漏らさない
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setOpen(false);
          }}
          style={{
            position: "absolute",
            left: 0,
            top: "100%",
            marginTop: 6,
            width: 360,
            maxHeight: 360,
            overflowY: "auto",
            padding: 8,
            borderRadius: 8,
            border: "1px solid var(--color-border)",
            background: "var(--color-card)",
            boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
            whiteSpace: "normal",
            zIndex: 30,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <MarksFields marks={marks} panelCount={panelCount} rightAxisInUse={rightAxisInUse} onChange={onChange} />
          {marks.length < CHART_MARKS_MAX && (
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as ChartMarkKind)}
                aria-label={t("chart.markKind")}
                style={{
                  flex: 1,
                  padding: "2px 4px",
                  fontSize: 12,
                  borderRadius: 6,
                  border: "1px solid var(--color-input)",
                  background: "var(--color-card)",
                  color: "var(--color-foreground)",
                }}
              >
                {CHART_MARK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(MARK_KIND_LABEL_KEYS[k] as any)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onPlace(kind);
                }}
                style={{
                  padding: "3px 8px",
                  fontSize: 12,
                  borderRadius: 6,
                  border: "1px solid var(--color-input)",
                  background: "var(--color-muted)",
                  color: "var(--color-foreground)",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {t("chart.markPlace")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
