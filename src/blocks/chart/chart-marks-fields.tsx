// 図の目印の編集欄（設定画面の「目印」と、注釈のツールバーの「目印」で共有する）
//
// 1 行 = 1 つの目印（種類・値・帯の終わり・文字・枠・右の軸・見た目・削除）。
// 見た目（色・太さ・実線／破線）は注釈と同じ選び方（6 色・細／標準／太・実線／破線）。

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { t } from "../../i18n";
import { ANNOTATION_COLORS, PALETTE } from "../../features/image-annotations/geometry";
import {
  CHART_MARK_KINDS,
  CHART_MARK_LABEL_MAX,
  CHART_MARK_VALUE_MAX,
  CHART_MARKS_MAX,
  type ChartMark,
  type ChartMarkKind,
} from "./chart-config";

const hintStyle: React.CSSProperties = {
  fontSize: 11,
  lineHeight: 1.5,
  color: "var(--color-text-tertiary)",
};

/**
 * 確定してから保存する入力欄（Enter か、欄を離れたとき）。目印の値は空にすると
 * 読み直しで目印ごと消えるので、打っている途中の空や半端な値を保存しない
 */
function CommitInput({
  value,
  onCommit,
  placeholder,
  maxLength,
  required,
  ariaLabel,
  style,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  maxLength: number;
  /** 空を確定させない（空で離れたら元の値に戻す） */
  required?: boolean;
  ariaLabel: string;
  style?: React.CSSProperties;
}) {
  const ime = useImeEnterGuard();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = draft.trim();
    if (required && v === "") {
      setDraft(value);
      return;
    }
    if (v !== value) onCommit(v);
  };
  return (
    <input
      type="text"
      value={draft}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      {...ime.compositionHandlers}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !ime.isImeKey(e)) (e.target as HTMLInputElement).blur();
      }}
      style={{ ...markStyles.input, ...style }}
    />
  );
}

export const MARK_KIND_LABEL_KEYS: Record<ChartMarkKind, string> = {
  "x-line": "chart.markXLine",
  "y-line": "chart.markYLine",
  "x-band": "chart.markXBand",
  "y-band": "chart.markYBand",
};

/** 色の丸・太さ・実線／破線を選ぶ行（注釈のツールバーと同じ選び方）。色の先頭は「灰色（既定）」 */
function MarkStyleRow({ mark, onChange }: { mark: ChartMark; onChange: (patch: Partial<ChartMark>) => void }) {
  return (
    <div style={markStyles.line}>
      <div role="group" aria-label={t("chart.markColor")} style={markStyles.colors}>
        <button
          type="button"
          aria-label={t("chart.markColorDefault")}
          title={t("chart.markColorDefault")}
          aria-pressed={mark.color === undefined}
          onClick={() => onChange({ color: undefined })}
          style={{ ...markStyles.colorButton, ...(mark.color === undefined ? markStyles.colorOn : {}) }}
        >
          <span style={{ ...markStyles.dot, background: "var(--color-text-secondary)" }} />
        </button>
        {ANNOTATION_COLORS.map((c) => {
          const label = t(`imageAnnotations.color.${c}` as any);
          return (
            <button
              key={c}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={mark.color === c}
              onClick={() => onChange({ color: c })}
              style={{ ...markStyles.colorButton, ...(mark.color === c ? markStyles.colorOn : {}) }}
            >
              <span style={{ ...markStyles.dot, background: PALETTE[c].fill }} />
            </button>
          );
        })}
      </div>
      <select
        value={mark.weight ?? "normal"}
        onChange={(e) => onChange({ weight: e.target.value === "normal" ? undefined : (e.target.value as "thin" | "bold") })}
        aria-label={t("imageAnnotations.style.weight")}
        style={markStyles.styleSelect}
      >
        <option value="thin">{t("imageAnnotations.style.thin")}</option>
        <option value="normal">{t("imageAnnotations.style.normal")}</option>
        <option value="bold">{t("imageAnnotations.style.bold")}</option>
      </select>
      <select
        // 省略は破線（今までの見た目）
        value={mark.dash ?? "dashed"}
        onChange={(e) => onChange({ dash: e.target.value === "solid" ? "solid" : undefined })}
        aria-label={t("imageAnnotations.style.dash")}
        style={markStyles.styleSelect}
      >
        <option value="solid">{t("imageAnnotations.style.solid")}</option>
        <option value="dashed">{t("imageAnnotations.style.dashed")}</option>
      </select>
    </div>
  );
}

/**
 * 図に重ねる目印（基準線・帯・注記）。軸の設定タブの末尾に置く — 値は軸の値で書くので。
 * 1 行 = 1 つの目印（種類・値・帯の終わり・文字・枠・右の軸・削除）
 */
export function MarksFields({
  marks,
  panelCount,
  rightAxisInUse,
  onChange,
}: {
  marks: ChartMark[];
  panelCount: number;
  rightAxisInUse: boolean;
  onChange: (marks: ChartMark[]) => void;
}) {
  const update = (index: number, patch: Partial<ChartMark>) => {
    const next = marks.map((m, i) => {
      if (i !== index) return m;
      const merged: ChartMark = { ...m, ...patch };
      // 項目名を打ち直したら、何回目の指定は引き継がない
      if (patch.value !== undefined && patch.value !== m.value) delete merged.nth;
      if (patch.to !== undefined && patch.to !== m.to) delete merged.toNth;
      if (patch.kind !== undefined && patch.kind.startsWith("y-")) {
        delete merged.nth;
        delete merged.toNth;
      }
      const band = merged.kind.endsWith("-band");
      // 線にしたら帯の終わりは要らない。帯にしたら終わりの初期値を始まりと同じにする
      if (!band) {
        delete merged.to;
        delete merged.toNth;
      } else if (merged.to === undefined) {
        merged.to = merged.value;
        if (merged.nth) merged.toNth = merged.nth;
      }
      if (!merged.kind.startsWith("y-")) delete merged.axis;
      if (merged.label === "") delete merged.label;
      // 省略（既定の見た目）に戻すときはキーごと消す
      for (const k of ["color", "weight", "dash", "axis", "panelIndex"] as const) if (merged[k] === undefined) delete merged[k];
      return merged;
    });
    onChange(next);
  };
  const remove = (index: number) => onChange(marks.filter((_, i) => i !== index));
  const add = () => onChange([...marks, { kind: "y-line", value: "0" }]);
  return (
    <div style={markStyles.list}>
      {marks.length === 0 && <div style={hintStyle}>{t("chart.marksHint")}</div>}
      {marks.map((m, i) => {
        const band = m.kind.endsWith("-band");
        return (
          <div key={i} style={markStyles.item}>
            <div style={markStyles.line}>
              <select
                value={m.kind}
                onChange={(e) => update(i, { kind: e.target.value as ChartMarkKind })}
                aria-label={t("chart.markKind")}
                style={markStyles.kindSelect}
              >
                {CHART_MARK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(MARK_KIND_LABEL_KEYS[k] as any)}
                  </option>
                ))}
              </select>
              <CommitInput
                value={m.value}
                required
                maxLength={CHART_MARK_VALUE_MAX}
                ariaLabel={band ? t("chart.markFrom") : t("chart.markValue")}
                placeholder={band ? t("chart.markFrom") : t("chart.markValue")}
                onCommit={(v) => update(i, { value: v })}
              />
              {band && (
                <>
                  <span style={markStyles.tilde}>〜</span>
                  <CommitInput
                    value={m.to ?? ""}
                    required
                    maxLength={CHART_MARK_VALUE_MAX}
                    ariaLabel={t("chart.markTo")}
                    placeholder={t("chart.markTo")}
                    onCommit={(v) => update(i, { to: v })}
                  />
                </>
              )}
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label={t("chart.markRemove")}
                data-tooltip={t("chart.markRemove")}
                style={markStyles.iconButton}
              >
                <X size={13} strokeWidth={2} />
              </button>
            </div>
            <div style={markStyles.line}>
              <CommitInput
                value={m.label ?? ""}
                maxLength={CHART_MARK_LABEL_MAX}
                ariaLabel={t("chart.markLabel")}
                placeholder={t("chart.markLabel")}
                onCommit={(v) => update(i, { label: v })}
                style={{ flex: 1 }}
              />
              {panelCount > 1 && (
                <select
                  value={m.panelIndex === undefined ? "all" : String(m.panelIndex)}
                  onChange={(e) =>
                    update(i, { panelIndex: e.target.value === "all" ? undefined : Number(e.target.value) })
                  }
                  aria-label={t("chart.panelTarget")}
                  style={markStyles.panelSelect}
                >
                  <option value="all">{t("chart.markAllPanels")}</option>
                  {Array.from({ length: panelCount }, (_, p) => (
                    <option key={p} value={p}>
                      {t("chart.panelName", { n: String(p + 1) })}
                    </option>
                  ))}
                </select>
              )}
              {rightAxisInUse && m.kind.startsWith("y-") && (
                <label style={markStyles.rightAxis}>
                  <input
                    type="checkbox"
                    checked={m.axis === "right"}
                    onChange={(e) => update(i, { axis: e.target.checked ? "right" : undefined })}
                  />
                  {t("chart.axisRight")}
                </label>
              )}
            </div>
            <MarkStyleRow mark={m} onChange={(patch) => update(i, patch)} />
          </div>
        );
      })}
      {marks.length < CHART_MARKS_MAX && (
        <button type="button" onClick={add} style={markStyles.addButton}>
          <Plus size={13} strokeWidth={2} />
          {t("chart.markAdd")}
        </button>
      )}
    </div>
  );
}

const markStyles: Record<string, React.CSSProperties> = {
  list: { display: "flex", flexDirection: "column", gap: 8 },
  item: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    padding: 6,
    borderRadius: 6,
    background: "var(--color-muted)",
  },
  line: { display: "flex", alignItems: "center", gap: 4 },
  input: {
    flex: 1,
    minWidth: 0,
    padding: "3px 6px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    outline: "none",
  },
  kindSelect: {
    width: 128,
    flexShrink: 0,
    padding: "2px 4px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
  },
  panelSelect: {
    width: 84,
    flexShrink: 0,
    padding: "2px 4px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
  },
  tilde: { fontSize: 12, color: "var(--color-text-secondary)" },
  rightAxis: { display: "inline-flex", alignItems: "center", gap: 3, fontSize: 12, whiteSpace: "nowrap" },
  iconButton: {
    display: "inline-flex",
    padding: 3,
    border: "none",
    background: "transparent",
    color: "var(--color-text-secondary)",
    cursor: "pointer",
    flexShrink: 0,
  },
  colors: { display: "inline-flex", alignItems: "center", gap: 1, flex: 1 },
  colorButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 20,
    height: 20,
    padding: 0,
    border: "none",
    borderRadius: 4,
    background: "transparent",
    cursor: "pointer",
  },
  colorOn: { background: "var(--color-accent)" },
  dot: { display: "block", width: 12, height: 12, borderRadius: "50%", border: "1px solid rgba(0,0,0,0.3)" },
  styleSelect: {
    flexShrink: 0,
    padding: "2px 4px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
  },
  addButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    padding: "3px 8px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px dashed var(--color-input)",
    background: "transparent",
    color: "var(--color-foreground)",
    cursor: "pointer",
  },
};
