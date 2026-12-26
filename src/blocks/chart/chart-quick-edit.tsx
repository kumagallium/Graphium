// 図の上で押した所の横に出る小窓（軸名・範囲・系列の見た目・キャプション）
//
// よく直すものだけを置き、残りは「ほかの設定」から設定パネルの同じ場所へ進む。
// 変更はその場で保存する（設定パネルと同じ）。保存の形は変えない。

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../../i18n";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { formatShortcut } from "../../lib/shortcut-label";
import { CHART_SERIES_COLORS } from "./chart-theme";
import {
  axisOwnerPanel,
  panelAxis,
  panelCount,
  resolveSeriesStyle,
  withPanelAxis,
  type ChartBlockConfig,
  type ChartSeriesConfig,
  type PanelAxisConfig,
  type SeriesSymbolShape,
  type SeriesType,
} from "./chart-config";
import type { XAxisKind } from "./chart-data";
import type { HitAxis, HitRect } from "./chart-hit-regions";
import {
  SYMBOL_SHAPE_KEYS,
  SeriesColorSwatches,
  Toggle,
  useItalicShortcut,
  type ChartSettingsStart,
} from "./chart-settings";

export type QuickTarget =
  /** 軸名を直す。shown は押したときに図に出ていた名前 */
  | { kind: "axisName"; axis: HitAxis; panels: number[]; shown: string }
  /** 範囲を直す。withName は名前がどこにも出ていない軸（名前もここで書く） */
  | { kind: "axisRange"; axis: HitAxis; panels: number[]; range: boolean; withName: boolean }
  /** 系列を直す。凡例から開いたときは、同じ名前の系列をまとめて指す */
  | { kind: "series"; indices: number[]; legendName?: string }
  | { kind: "caption" };

export type QuickEditState = {
  target: QuickTarget;
  /** 小窓の起点。図とキャプションを包む枠の左上からの位置 */
  rect: HitRect;
};

const AXIS_KEYS = {
  x: { name: "xAxisName", min: "xMin", max: "xMax" },
  y: { name: "yAxisName", min: "yMin", max: "yMax" },
  yRight: { name: "yRightAxisName", min: "yRightMin", max: "yRightMax" },
} as const;

/** 枠ごとの軸の設定を書く。つないだ向きは、軸を持っている枠に書く */
export function axisPatch(
  config: ChartBlockConfig,
  panels: readonly number[],
  axis: HitAxis,
  patch: PanelAxisConfig
): Partial<ChartBlockConfig> {
  const total = panelCount(config);
  const ownerOf = (p: number) => axisOwnerPanel(config.panels, p, axis === "x" ? "x" : "y");
  const owners = new Set(panels.map(ownerOf));
  // 枠 0 の値は、指定の無い枠の既定も兼ねる。枠 0 だけを直すときに、ほかの枠の見た目が
  // つられて変わらないよう、いま見えている値を先に書き留める
  let next = config;
  if (owners.has(0)) {
    for (let p = 1; p < total; p++) {
      if (ownerOf(p) !== p || owners.has(p)) continue;
      const shown = panelAxis(config, p);
      const keep = Object.fromEntries(Object.keys(patch).map((k) => [k, shown[k as keyof PanelAxisConfig]]));
      next = withPanelAxis(next, p, keep as PanelAxisConfig);
    }
  }
  for (const p of owners) next = withPanelAxis(next, p, patch);
  const out: Partial<ChartBlockConfig> = owners.has(0) ? { ...(patch as Partial<ChartBlockConfig>) } : {};
  if (next.panelAxes !== config.panelAxes) out.panelAxes = next.panelAxes;
  return out;
}

function axisLabelOf(axis: HitAxis, hasRight: boolean): string {
  if (axis === "x") return t("chart.xAxis");
  if (axis === "yRight") return t("chart.yAxisRight");
  return hasRight ? t("chart.yAxisLeft") : t("chart.yAxis");
}

/** 押せる場所と小窓の題（同じ言葉を使う） */
export function quickTargetTitle(target: QuickTarget, hasRight: boolean): string {
  switch (target.kind) {
    case "axisName":
      return `${axisLabelOf(target.axis, hasRight)}: ${t("chart.axisName")}`;
    case "axisRange":
      return target.range
        ? `${axisLabelOf(target.axis, hasRight)}: ${t("chart.minMax")}`
        : axisLabelOf(target.axis, hasRight);
    case "series":
      return t("chart.seriesSettings");
    case "caption":
      return t("chart.caption");
  }
}

/** 「ほかの設定」で開く、設定パネルの場所 */
export function settingsStartOf(target: QuickTarget): ChartSettingsStart {
  switch (target.kind) {
    case "axisName":
    case "axisRange":
      return { tab: "axes", panel: target.panels[0] ?? 0, axisDetail: target.axis };
    case "series":
      return { tab: "typeSeries", series: target.indices[0] };
    case "caption":
      return { tab: "appearance" };
  }
}

/** 文字の欄。打つたびに図へ映し、Enter で閉じる（日本語の変換を確定する Enter では閉じない） */
function QuickText({
  initial,
  placeholder,
  label,
  onChange,
  onDone,
  rich = false,
  autoFocus = false,
}: {
  initial: string;
  placeholder?: string;
  label: string;
  onChange: (value: string) => void;
  onDone: () => void;
  rich?: boolean;
  autoFocus?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  const italicShortcut = useItalicShortcut();
  const apply = (v: string) => {
    setValue(v);
    onChange(v);
  };
  return (
    <input
      data-autofocus={autoFocus ? "" : undefined}
      type="text"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e) => apply(e.target.value)}
      {...compositionHandlers}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !isImeKey(e)) {
          e.preventDefault();
          onDone();
          return;
        }
        if (rich) italicShortcut(e, apply);
      }}
      className="gph-settings-input"
      style={styles.input}
    />
  );
}

export function ChartQuickEditor({
  target,
  config,
  xAxisKind,
  hasRightAxis,
  hidden,
  onToggleHidden,
  onChange,
  onClose,
  onMore,
}: {
  target: QuickTarget;
  config: ChartBlockConfig;
  xAxisKind: XAxisKind;
  hasRightAxis: boolean;
  /** 凡例から開いた系列が、いま図から隠れているか */
  hidden?: boolean;
  onToggleHidden?: () => void;
  onChange: (patch: Partial<ChartBlockConfig>) => void;
  onClose: () => void;
  /** 設定パネルを同じ場所で開く */
  onMore: () => void;
}) {
  const { isImeKey, compositionHandlers } = useImeEnterGuard();
  const boxRef = useRef<HTMLDivElement>(null);
  // 開いたら最初の欄（無ければ小窓）を選ぶ。小窓は位置が決まるまで見えず、見えない間は
  // フォーカスを受け取らないので、受け取るまで次の描画を待つ
  useEffect(() => {
    let raf = 0;
    let left = 20;
    const take = () => {
      const box = boxRef.current;
      if (!box) return;
      const input = box.querySelector<HTMLInputElement>("input[data-autofocus]");
      const el = input ?? box;
      el.focus({ preventScroll: true });
      if (document.activeElement === el) input?.select();
      else if (left-- > 0) raf = requestAnimationFrame(take);
    };
    raf = requestAnimationFrame(take);
    return () => cancelAnimationFrame(raf);
  }, []);

  const body = (() => {
    if (target.kind === "caption") {
      return (
        <QuickText
          autoFocus
          label={t("chart.caption")}
          initial={config.caption}
          placeholder={t("chart.captionPlaceholder")}
          onChange={(caption) => onChange({ caption })}
          onDone={onClose}
        />
      );
    }
    if (target.kind === "series") {
      return (
        <SeriesFields
          indices={target.indices}
          config={config}
          xAxisKind={xAxisKind}
          onChange={onChange}
          onDone={onClose}
        />
      );
    }
    const keys = AXIS_KEYS[target.axis];
    const values = panelAxis(
      config,
      axisOwnerPanel(config.panels, target.panels[0] ?? 0, target.axis === "x" ? "x" : "y")
    );
    const write = (patch: PanelAxisConfig) => onChange(axisPatch(config, target.panels, target.axis, patch));
    const nameField = (shown: string) => (
      <>
        <QuickText
          autoFocus
          rich
          label={`${axisLabelOf(target.axis, hasRightAxis)}: ${t("chart.axisName")}`}
          // 自動の名前が出ているときは、その文字から直し始められるようにする
          initial={values[keys.name] || shown}
          placeholder={t("chart.autoPlaceholder")}
          onChange={(v) => write({ [keys.name]: v })}
          onDone={onClose}
        />
        <div style={styles.hint}>{t("chart.axisNameRichHint", { shortcut: formatShortcut(["mod", "I"]) })}</div>
      </>
    );
    if (target.kind === "axisName") return nameField(target.shown);
    const kind = target.axis === "x" ? xAxisKind : "value";
    const detailKey = target.axis === "x" ? "xAxisDetail" : target.axis === "y" ? "yAxisDetail" : "yRightAxisDetail";
    const logAllowed = kind === "value" && config.chartType !== "histogram" && config.chartType !== "box";
    return (
      <>
        {target.withName && nameField("")}
        {target.range && (
          <div style={styles.row}>
            <span style={styles.label}>{t("chart.minMax")}</span>
            <span style={styles.range}>
              {([keys.min, keys.max] as const).map((key, i) => (
                <input
                  key={key}
                  type="text"
                  aria-label={t(i === 0 ? "chart.rangeMin" : "chart.rangeMax")}
                  inputMode={kind === "time" ? undefined : "decimal"}
                  data-autofocus={i === 0 && !target.withName ? "" : undefined}
                  value={values[key]}
                  placeholder={
                    kind === "time" ? (i === 0 ? "2026-08-01" : "2026-08-31") : t("chart.autoPlaceholder")
                  }
                  onChange={(e) => write({ [key]: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isImeKey(e)) {
                      e.preventDefault();
                      onClose();
                    }
                  }}
                  className="gph-settings-input"
                  style={{ ...styles.input, width: kind === "time" ? 88 : 72 }}
                />
              ))}
            </span>
          </div>
        )}
        {target.range && logAllowed && (
          <div style={styles.row}>
            <span style={styles.label}>
              {t("chart.axisLog")}
              {panelCount(config) > 1 ? t("chart.sharedAcrossPanels") : ""}
            </span>
            <Toggle
              label={t("chart.axisLog")}
              checked={config[detailKey].log === true}
              onChange={(log) => onChange({ [detailKey]: { ...config[detailKey], log } })}
            />
          </div>
        )}
      </>
    );
  })();

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={quickTargetTitle(target, hasRightAxis)}
      data-test="chart-quick-edit"
      tabIndex={-1}
      // 中の欄の変換もここで受ける（Esc は小窓で判定するため）
      {...compositionHandlers}
      onKeyDown={(e) => {
        // 小窓の中のキーを、本文のショートカットへ漏らさない
        e.stopPropagation();
        if (e.key === "Escape" && !isImeKey(e)) onClose();
      }}
      style={styles.panel}
    >
      <div style={styles.title}>{quickTargetTitle(target, hasRightAxis)}</div>
      {body}
      <div style={styles.footer}>
        <button type="button" onClick={onMore} style={styles.textButton}>
          {t("chart.quickMore")}
        </button>
        {onToggleHidden && (
          <button type="button" onClick={onToggleHidden} style={styles.textButton} data-tooltip={t("chart.quickHideHint")}>
            {t(hidden ? "chart.quickShow" : "chart.quickHide")}
          </button>
        )}
      </div>
    </div>
  );
}

function SeriesFields({
  indices,
  config,
  xAxisKind,
  onChange,
  onDone,
}: {
  indices: number[];
  config: ChartBlockConfig;
  xAxisKind: XAxisKind;
  onChange: (patch: Partial<ChartBlockConfig>) => void;
  onDone: () => void;
}) {
  const first = indices[0] ?? 0;
  const series = config.series[first];
  if (!series) return null;
  const update = (patch: Partial<ChartSeriesConfig>) =>
    onChange({ series: config.series.map((s, i) => (indices.includes(i) ? { ...s, ...patch } : s)) });
  const wholeFigure = config.chartType === "histogram" || config.chartType === "box";
  const type: SeriesType | null = wholeFigure ? null : (series.type ?? (config.chartType as SeriesType));
  const style = resolveSeriesStyle(series, type ?? "bar");
  const hasMarker = type === "scatter" || (type === "line" && style.showSymbol);
  return (
    <>
      <div style={styles.row}>
        <span style={styles.label}>{t("chart.seriesLabel")}</span>
        <QuickText
          key={first}
          rich
          label={t("chart.seriesLabel")}
          initial={series.label ?? ""}
          placeholder={series.yColumn}
          onChange={(label) => update({ label })}
          onDone={onDone}
        />
      </div>
      <div style={styles.row}>
        <span style={styles.label}>{t("chart.seriesColor")}</span>
        <SeriesColorSwatches
          color={series.color || CHART_SERIES_COLORS[first % CHART_SERIES_COLORS.length]}
          onChange={(color) => update({ color })}
        />
      </div>
      {hasMarker && (
        <label style={styles.row}>
          <span style={styles.label}>{t("chart.symbolShape")}</span>
          <select
            value={style.symbol}
            onChange={(e) => update({ symbol: e.target.value as SeriesSymbolShape })}
            style={{ ...styles.input, width: 128, flex: "none" }}
          >
            {SYMBOL_SHAPE_KEYS.map(([value, key]) => (
              <option key={value} value={value}>
                {t(key as any)}
              </option>
            ))}
          </select>
        </label>
      )}
      {/* 当てはめ線は横軸が数値のときだけ描ける */}
      {(type === "line" || type === "scatter") && xAxisKind === "value" && (
        <div style={styles.row} data-tooltip={t("chart.fitLineHint")}>
          <span style={styles.label}>{t("chart.fitLine")}</span>
          <Toggle
            label={t("chart.fitLine")}
            checked={series.fit === "linear"}
            onChange={(v) => update({ fit: v ? "linear" : undefined })}
          />
        </div>
      )}
    </>
  );
}

const styles: Record<string, CSSProperties> = {
  panel: {
    width: 264,
    maxWidth: "calc(100vw - 16px)",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    gap: 8,
    padding: 12,
    borderRadius: 8,
    border: "1px solid var(--color-border)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
    outline: "none",
  },
  title: { fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary)" },
  row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12 },
  label: { flexShrink: 0, color: "var(--color-text-secondary)" },
  range: { display: "inline-flex", gap: 6 },
  hint: { fontSize: 11, lineHeight: 1.5, color: "var(--color-text-tertiary)" },
  input: {
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    padding: "4px 8px",
    fontSize: 13,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    outline: "none",
  },
  footer: {
    display: "flex",
    justifyContent: "space-between",
    gap: 8,
    borderTop: "1px solid var(--color-border-subtle)",
    paddingTop: 8,
  },
  textButton: {
    padding: "2px 0",
    fontSize: 12,
    border: "none",
    background: "none",
    color: "var(--forest)",
    cursor: "pointer",
  },
};
