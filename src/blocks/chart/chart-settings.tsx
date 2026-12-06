// チャート設定パネル
//
// eureco の「チャートの設定」ポップオーバーに合わせたタブ式パネル。
// タブは思考順序（何を見るか → スケール → 体裁）で、データの割り当て
//（どのテーブルの・どの列か）は「何を見るか」なので種類・系列タブが持つ。
// 系列は「参照先（どのテーブル / 素材か）」ごとにまとめる: 参照先を足す → その下に
// 系列を足す、の順。系列は行を開くと個別設定（名前・列の割り当て・種類・色・軸）になる。
// 保存形式は従来どおりフラットな series 配列で、まとめるのは表示だけ。
// UI ニュートラル色は design.md のトークン、寸法は 8pt 格子から。

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  X,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  Palette,
  Plus,
  Database,
  Table2,
  ArrowLeftRight,
  Check,
  MoreHorizontal,
} from "lucide-react";
import { t, useLocaleSubscription } from "../../i18n";
import { formatShortcut } from "../../lib/shortcut-label";
import { detectXAxisKind, isNumericColumn, type TableData } from "./chart-data";
import type { ChartType } from "./chart-data";
import { CHART_SERIES_COLORS } from "./chart-theme";
import {
  isAssetSourceKey,
  axisOwnerPanel,
  isPanelStackActive,
  isStackActive,
  panelAxis,
  panelCount,
  seriesPanelIndex,
  stackConfigForPanel,
  withPanelAxis,
  withStackConfigForPanel,
  legendPositionInsidePanel,
  withPanelLegendPosition,
  PANEL_SPLIT_RANGE,
  resolveSeriesStyle,
  dedupeSeries,
  retargetSeriesGroup,
  seriesForNewSource,
  NEW_SOURCE_MAX_SERIES,
  seriesConfigDisplayName,
  usesRightAxis,
  STACK_GAP_RANGE,
  type AxisDetail,
  type ChartBlockConfig,
  type ChartSeriesConfig,
  type ChartSourceOption,
  type LegendScope,
  type PanelAxisConfig,
  type PanelsConfig,
  type LegendPosition,
  type SeriesBarWidth,
  type SeriesConnect,
  type SeriesLineType,
  type SeriesLineWidth,
  type SeriesSymbolShape,
  type SeriesSymbolSize,
  type SeriesType,
  type StackConfig,
  type StackLabelMode,
  type StackLabelPosition,
  type StackOrder,
  type XAxisKindSetting,
  CHART_MARK_KINDS,
  CHART_MARK_LABEL_MAX,
  CHART_MARK_VALUE_MAX,
  CHART_MARKS_MAX,
  type ChartMark,
  type ChartMarkKind,
} from "./chart-config";
import { toggleItalic } from "./rich-label";
import {
  applyChartType,
  chartTypeFromConfig,
  chartTypeIdFromName,
  chartTypeText,
  uniqueChartTypeId,
  parseChartType,
  serializeChartType,
  type ChartFigureType,
} from "./chart-type";
import {
  chartTypesAvailable,
  deleteChartType,
  hasChartType,
  saveChartType,
  takenChartTypeIds,
  useCustomChartTypes,
} from "./chart-type-store";
import type { ChartAspect } from "./chart-theme";

/** 設定パネル内のトグルスイッチ（settings/modal.tsx の switch と同じ見た目） */
function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  /** 他の設定に上書きされて効かない状態（オフセット表示中の目盛り表示など） */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        width: 32,
        height: 18,
        borderRadius: 999,
        border: "1px solid var(--color-border)",
        background: checked ? "var(--color-primary)" : "var(--color-input)",
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.4 : 1,
        transition: "background 0.15s",
        padding: 0,
      }}
    >
      <span
        style={{
          display: "block",
          width: 14,
          height: 14,
          borderRadius: 999,
          background: "#fff",
          boxShadow: "0 1px 2px rgba(0,0,0,0.15)",
          transition: "transform 0.2s",
          transform: checked ? "translateX(15px)" : "translateX(1px)",
        }}
      />
    </button>
  );
}

const ROTATE_CHOICES = [0, 30, 45, 90];

/**
 * 任意入力の数値を読む。空欄・読めない値は未設定（undefined = 既定値に戻す）。
 * positiveOnly は倍率用（0 以下だと系列が消えるため受け付けない）。
 */
function parseOptionalNumber(raw: string, positiveOnly: boolean): number | undefined {
  const s = raw.trim();
  if (s === "") return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  if (positiveOnly && n <= 0) return undefined;
  return n;
}

/**
 * 軸ごとの「詳細設定」（eureco 準拠の折りたたみ）:
 * 軸・軸線・目盛り・目盛りラベルの表示、ラベルの回転、目盛りの向き、グリッド。
 *
 * 開閉は親（軸タブ）が持つ。横軸と縦軸の詳細を同時に開くとパネルが 1 画面に
 * 収まらなくなるため、開けるのは一度に 1 つだけにしてある。
 */
function AxisDetailEditor({
  detail,
  onChange,
  open,
  onToggle,
  ticksLocked = false,
  logAllowed = true,
  label,
}: {
  detail: AxisDetail;
  onChange: (patch: Partial<AxisDetail>) => void;
  open: boolean;
  onToggle: () => void;
  /** オフセット表示中は縦軸の目盛りを描画側が強制的に消すため、ここの指定は効かない */
  ticksLocked?: boolean;
  /** 対数にできる軸か（数値の軸だけ。時間軸・カテゴリ軸・オフセット表示中の縦軸では使えない） */
  logAllowed?: boolean;
  /** 見出し。枠を分けた図では軸ごとの名前・範囲から離れて並ぶので、どの軸かを名乗る */
  label?: string;
}) {
  return (
    <div style={detailStyles.shell}>
      <button type="button" onClick={onToggle} style={detailStyles.header}>
        <span>{label ?? t("chart.advanced")}</span>
        {open ? <ChevronUp size={13} strokeWidth={2} /> : <ChevronDown size={13} strokeWidth={2} />}
      </button>
      {open && (
        <div style={detailStyles.body}>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.axisShow")}</span>
            <Toggle checked={detail.show} onChange={(v) => onChange({ show: v })} />
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.axisLineShow")}</span>
            <Toggle checked={detail.showLine} onChange={(v) => onChange({ showLine: v })} />
          </div>
          <div style={detailStyles.row}>
            <span style={{ ...detailStyles.label, opacity: ticksLocked ? 0.4 : 1 }}>
              {t("chart.ticksShow")}
            </span>
            <Toggle
              checked={detail.showTicks && !ticksLocked}
              disabled={ticksLocked}
              onChange={(v) => onChange({ showTicks: v })}
            />
          </div>
          <div style={detailStyles.row}>
            <span style={{ ...detailStyles.label, opacity: ticksLocked ? 0.4 : 1 }}>
              {t("chart.tickLabelsShow")}
            </span>
            <Toggle
              checked={detail.showLabels && !ticksLocked}
              disabled={ticksLocked}
              onChange={(v) => onChange({ showLabels: v })}
            />
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.tickLabelRotate")}</span>
            <select
              value={detail.labelRotate === null ? "" : String(detail.labelRotate)}
              onChange={(e) =>
                onChange({ labelRotate: e.target.value === "" ? null : Number(e.target.value) })
              }
              style={detailStyles.smallSelect}
            >
              <option value="">{t("chart.rotateNone")}</option>
              {ROTATE_CHOICES.map((deg) => (
                <option key={deg} value={deg}>
                  {deg}°
                </option>
              ))}
            </select>
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.tickKind")}</span>
            <select
              value={detail.tickInside ? "inside" : "outside"}
              onChange={(e) => onChange({ tickInside: e.target.value === "inside" })}
              style={detailStyles.smallSelect}
            >
              <option value="inside">{t("chart.tickInside")}</option>
              <option value="outside">{t("chart.tickOutside")}</option>
            </select>
          </div>
          <div style={detailStyles.row}>
            <span style={{ ...detailStyles.label, opacity: ticksLocked ? 0.4 : 1 }}>
              {t("chart.gridShow")}
            </span>
            <Toggle
              checked={detail.showGrid && !ticksLocked}
              disabled={ticksLocked}
              onChange={(v) => onChange({ showGrid: v })}
            />
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.axisInverse")}</span>
            <Toggle checked={detail.inverse === true} onChange={(v) => onChange({ inverse: v })} />
          </div>
          <div style={detailStyles.row} title={logAllowed ? undefined : t("chart.axisLogOnlyValue")}>
            <span style={{ ...detailStyles.label, opacity: logAllowed ? 1 : 0.4 }}>
              {t("chart.axisLog")}
            </span>
            <Toggle
              checked={detail.log === true && logAllowed}
              disabled={!logAllowed}
              onChange={(v) => onChange({ log: v })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 枠の分割（サブプロット）の設定。「種類・系列」タブの種類の直下、オフセット表示の上に置く。
 *
 * 「分ける → 分けた枠ごとにどう描くか」の順に並べたいので、オフセット表示より先。
 * つなげるチェックは分割しているときだけ出す（1×1 では意味を持たない）。
 * 縦・横それぞれ 2 枠以上あるときにだけ出すのは、1 枠しかない向きを
 * 「つなげる」と言っても何も起きないため。
 */
function PanelFields({
  panels,
  onChange,
}: {
  panels: PanelsConfig;
  onChange: (patch: Partial<PanelsConfig>) => void;
}) {
  const split = panels.rows * panels.cols > 1;
  const [open, setOpen] = useState(split);
  const countSelect = (key: "rows" | "cols", value: number) => (
    <select
      value={value}
      onChange={(e) => onChange({ [key]: Number(e.target.value) } as Partial<PanelsConfig>)}
      style={detailStyles.smallSelect}
    >
      {Array.from({ length: PANEL_SPLIT_RANGE.max }, (_, i) => i + PANEL_SPLIT_RANGE.min).map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
  return (
    <div style={detailStyles.subGroup}>
      <div style={detailStyles.subHeader}>
        <button type="button" onClick={() => setOpen(!open)} style={detailStyles.subHeaderButton}>
          <span>{t("chart.sectionPanels")}</span>
          {open ? <ChevronUp size={12} strokeWidth={2} /> : <ChevronDown size={12} strokeWidth={2} />}
        </button>
      </div>
      {open && (
        <>
          <div style={detailStyles.hint}>{t("chart.panelsHint")}</div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.panelRows")}</span>
            {countSelect("rows", panels.rows)}
            <span style={detailStyles.label}>{t("chart.panelCols")}</span>
            {countSelect("cols", panels.cols)}
          </div>
          {/* つなげる = 余白を 0 にする、ではなく軸の共有まで含む。効果を説明文で言う */}
          {panels.rows > 1 && (
            <div style={detailStyles.row}>
              <span style={detailStyles.label}>{t("chart.panelJoinVertical")}</span>
              <Toggle
                checked={panels.joinVertical}
                onChange={(v) => onChange({ joinVertical: v })}
              />
            </div>
          )}
          {panels.cols > 1 && (
            <div style={detailStyles.row}>
              <span style={detailStyles.label}>{t("chart.panelJoinHorizontal")}</span>
              <Toggle
                checked={panels.joinHorizontal}
                onChange={(v) => onChange({ joinHorizontal: v })}
              />
            </div>
          )}
          {split && <div style={detailStyles.hint}>{t("chart.panelJoinHint")}</div>}
        </>
      )}
    </div>
  );
}

/**
 * オフセット表示（スペクトル比較）の設定。「種類・系列」タブの種類の直下に置く。
 *
 * 段に分けるのは軸の目盛りの設定ではなく描き方そのもので、段ごとの倍率・
 * 段の位置も各系列が持つ。種類 → オフセット表示 → 系列 と並べると、同じ図の
 * 描き方を決めるものが一箇所にそろう。使う場面は限られるので折りたたむ。
 */
function StackFields({
  stack,
  onChange,
  panelCount: panels = 1,
  panelIndex = 0,
  onPanelIndexChange,
}: {
  stack: StackConfig;
  onChange: (patch: Partial<StackConfig>) => void;
  /** 枠の総数。2 以上なら、どの枠の設定を触っているかを選ばせる */
  panelCount?: number;
  panelIndex?: number;
  onPanelIndexChange?: (index: number) => void;
}) {
  const [open, setOpen] = useState(stack.enabled);
  return (
    <div style={detailStyles.subGroup}>
      <div style={detailStyles.subHeader}>
        <button type="button" onClick={() => setOpen(!open)} style={detailStyles.subHeaderButton}>
          <span>{t("chart.sectionStack")}</span>
          {open ? <ChevronUp size={12} strokeWidth={2} /> : <ChevronDown size={12} strokeWidth={2} />}
        </button>
        {/* オフセット表示は枠ごとに効くので、分割時はどの枠のことかを先に選ぶ。
            入り切りのトグルも選んだ枠のもの */}
        {panels > 1 && (
          <select
            value={panelIndex}
            onChange={(e) => onPanelIndexChange?.(Number(e.target.value))}
            style={detailStyles.smallSelect}
            aria-label={t("chart.panelTarget")}
          >
            {Array.from({ length: panels }, (_, i) => (
              <option key={i} value={i}>
                {t("chart.panelName", { n: String(i + 1) })}
              </option>
            ))}
          </select>
        )}
        {/* 入り切りは畳んだままでも触れる。入れたら中身を出す（設定せずに閉じない） */}
        <Toggle
          checked={stack.enabled}
          onChange={(v) => {
            onChange({ enabled: v });
            if (v) setOpen(true);
          }}
        />
      </div>
      {open && !stack.enabled && <div style={detailStyles.hint}>{t("chart.stackHint")}</div>}
      {open && stack.enabled && (
        <>
          <div style={detailStyles.hint}>{t("chart.stackHint")}</div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.stackNormalize")}</span>
            <select
              value={stack.normalize}
              onChange={(e) => onChange({ normalize: e.target.value as StackConfig["normalize"] })}
              style={detailStyles.smallSelect}
            >
              <option value="max">{t("chart.stackNormalizeMax")}</option>
              <option value="none">{t("chart.stackNormalizeNone")}</option>
            </select>
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.stackGap")}</span>
            <span style={detailStyles.rangeGroup}>
              <input
                type="range"
                min={STACK_GAP_RANGE.min}
                max={STACK_GAP_RANGE.max}
                step={0.05}
                value={stack.gap}
                onChange={(e) => onChange({ gap: Number(e.target.value) })}
                style={{ width: 64 }}
              />
              <span style={detailStyles.rangeValue}>{stack.gap.toFixed(2)}</span>
            </span>
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.stackOrder")}</span>
            <span style={styles.segment}>
              {(["first-bottom", "first-top"] as const).map((order: StackOrder) => (
                <button
                  key={order}
                  type="button"
                  onClick={() => onChange({ order })}
                  style={{
                    ...styles.segmentButton,
                    ...(stack.order === order ? styles.segmentButtonActive : {}),
                  }}
                >
                  {order === "first-bottom"
                    ? t("chart.stackOrderFirstBottom")
                    : t("chart.stackOrderFirstTop")}
                </button>
              ))}
            </span>
          </div>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.stackLabels")}</span>
            <span style={styles.segment}>
              {(["inline", "legend"] as const).map((mode: StackLabelMode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChange({ labels: mode })}
                  style={{
                    ...styles.segmentButton,
                    ...(stack.labels === mode ? styles.segmentButtonActive : {}),
                  }}
                >
                  {mode === "inline"
                    ? t("chart.stackLabelsInline")
                    : t("chart.stackLabelsLegend")}
                </button>
              ))}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

const detailStyles: Record<string, React.CSSProperties> = {
  shell: {
    display: "flex",
    flexDirection: "column",
    borderRadius: 6,
    background: "var(--color-muted)",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "5px 8px",
    fontSize: 12,
    border: "none",
    background: "transparent",
    color: "var(--color-text-secondary)",
    cursor: "pointer",
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: 7,
    padding: "2px 8px 8px",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  label: {
    fontSize: 12,
    color: "var(--color-foreground)",
    // 「マーカーの大きさ」のような長いラベルが 2 行に折れないようにする
    whiteSpace: "nowrap",
  },
  smallSelect: {
    width: 96,
    padding: "2px 6px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
  },
  // 詳細設定の中の入れ子グループ。折りたたみのヘッダ（chevron 付き）で
  // 他の行と区別が付くので、区切り線などは足さない
  subGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 7,
  },
  subHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  subHeaderButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: 0,
    fontSize: 12,
    border: "none",
    background: "transparent",
    color: "var(--color-foreground)",
    cursor: "pointer",
  },
  hint: {
    fontSize: 11,
    lineHeight: 1.5,
    color: "var(--color-text-tertiary)",
  },
  rangeGroup: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
  },
  rangeValue: {
    width: 28,
    textAlign: "right",
    fontSize: 11,
    color: "var(--color-text-tertiary)",
  },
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
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      style={{ ...markStyles.input, ...style }}
    />
  );
}

const MARK_KIND_LABEL_KEYS: Record<ChartMarkKind, string> = {
  "x-line": "chart.markXLine",
  "y-line": "chart.markYLine",
  "x-band": "chart.markXBand",
  "y-band": "chart.markYBand",
};

/**
 * 図に重ねる目印（基準線・帯・注記）。軸の設定タブの末尾に置く — 値は軸の値で書くので。
 * 1 行 = 1 つの目印（種類・値・帯の終わり・文字・枠・右の軸・削除）
 */
function MarksFields({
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
      const band = merged.kind.endsWith("-band");
      // 線にしたら帯の終わりは要らない。帯にしたら終わりの初期値を始まりと同じにする
      if (!band) delete merged.to;
      else if (merged.to === undefined) merged.to = merged.value;
      if (!merged.kind.startsWith("y-")) delete merged.axis;
      if (merged.label === "") delete merged.label;
      return merged;
    });
    onChange(next);
  };
  const remove = (index: number) => onChange(marks.filter((_, i) => i !== index));
  const add = () => onChange([...marks, { kind: "y-line", value: "0" }]);
  return (
    <div style={markStyles.list}>
      {marks.length === 0 && <div style={detailStyles.hint}>{t("chart.marksHint")}</div>}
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

/** マーカーの形（塗り → 白抜きを形ごとに並べる。値は ECharts の symbol 名） */
const SYMBOL_SHAPE_KEYS: Array<[SeriesSymbolShape, string]> = [
  ["circle", "chart.symbolCircle"],
  ["emptyCircle", "chart.symbolEmptyCircle"],
  ["rect", "chart.symbolRect"],
  ["emptyRect", "chart.symbolEmptyRect"],
  ["triangle", "chart.symbolTriangle"],
  ["emptyTriangle", "chart.symbolEmptyTriangle"],
  ["diamond", "chart.symbolDiamond"],
  ["emptyDiamond", "chart.symbolEmptyDiamond"],
];

/**
 * 系列の見た目（eureco の「オプション > スタイル」）。
 * 効く項目は系列の実効種類で変わる: 折れ線は線とマーカー、散布図はマーカー、
 * 棒は幅と積み上げ。色だけは全種類に共通。分布（ヒストグラム）は図全体が
 * 1 つの分布なので色だけ持つ。
 */
function SeriesStyleEditor({
  series,
  effectiveType,
  fallbackColor,
  onChange,
}: {
  series: ChartSeriesConfig;
  effectiveType: SeriesType | "histogram";
  fallbackColor: string;
  onChange: (patch: Partial<ChartSeriesConfig>) => void;
}) {
  const [open, setOpen] = useState(false);
  const style = resolveSeriesStyle(series, effectiveType === "histogram" ? "bar" : effectiveType);
  const color = series.color || fallbackColor;
  const isLine = effectiveType === "line";
  const isScatter = effectiveType === "scatter";
  const isBar = effectiveType === "bar";
  // 折れ線でマーカーを消しているときは、形・大きさを薄く出して効かないことを示す
  const markerActive = isScatter || style.showSymbol;
  const markerRow = markerActive ? {} : { opacity: 0.5 };
  return (
    <div style={styleStyles.shell}>
      <button type="button" onClick={() => setOpen(!open)} style={detailStyles.header}>
        <span style={styleStyles.headerLabel}>
          <Palette size={13} strokeWidth={2} />
          {t("chart.seriesStyle")}
        </span>
        {open ? <ChevronUp size={13} strokeWidth={2} /> : <ChevronDown size={13} strokeWidth={2} />}
      </button>
      {open && (
        <div style={detailStyles.body}>
          <div style={detailStyles.row}>
            <span style={detailStyles.label}>{t("chart.seriesColor")}</span>
            <span style={styleStyles.colorRow}>
              {CHART_SERIES_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onChange({ color: c })}
                  style={{
                    ...styles.colorSwatchButton,
                    background: c,
                    outline: color === c ? `2px solid ${c}` : "none",
                    outlineOffset: 1,
                  }}
                  aria-label={c}
                  data-tooltip={c}
                />
              ))}
            </span>
          </div>

          {isLine && (
            <>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.lineType")}</span>
                <select
                  value={style.lineType}
                  onChange={(e) => onChange({ lineType: e.target.value as SeriesLineType })}
                  style={styleStyles.select}
                >
                  <option value="solid">{t("chart.lineSolid")}</option>
                  <option value="dashed">{t("chart.lineDashed")}</option>
                  <option value="dotted">{t("chart.lineDotted")}</option>
                </select>
              </div>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.lineWidth")}</span>
                <select
                  value={style.lineWidth}
                  onChange={(e) => onChange({ lineWidth: e.target.value as SeriesLineWidth })}
                  style={styleStyles.select}
                >
                  <option value="thin">{t("chart.widthThin")}</option>
                  <option value="medium">{t("chart.sizeMedium")}</option>
                  <option value="thick">{t("chart.widthThick")}</option>
                </select>
              </div>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.showSymbol")}</span>
                <Toggle
                  checked={style.showSymbol}
                  onChange={(v) => onChange({ showSymbol: v })}
                />
              </div>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.connect")}</span>
                <select
                  value={series.connect ?? "x"}
                  onChange={(e) => onChange({ connect: e.target.value as SeriesConnect })}
                  style={styleStyles.select}
                >
                  <option value="x">{t("chart.connectX")}</option>
                  <option value="data">{t("chart.connectData")}</option>
                </select>
              </div>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.step")}</span>
                <Toggle checked={series.step === true} onChange={(v) => onChange({ step: v })} />
              </div>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.area")}</span>
                <Toggle checked={series.area === true} onChange={(v) => onChange({ area: v })} />
              </div>
            </>
          )}

          {(isLine || isScatter) && (
            <>
              <div style={{ ...detailStyles.row, ...markerRow }}>
                <span style={detailStyles.label}>{t("chart.symbolShape")}</span>
                <select
                  value={style.symbol}
                  disabled={!markerActive}
                  onChange={(e) => onChange({ symbol: e.target.value as SeriesSymbolShape })}
                  style={styleStyles.select}
                >
                  {SYMBOL_SHAPE_KEYS.map(([value, key]) => (
                    <option key={value} value={value}>
                      {t(key as any)}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ ...detailStyles.row, ...markerRow }}>
                <span style={detailStyles.label}>{t("chart.symbolSize")}</span>
                <select
                  value={style.symbolSize}
                  disabled={!markerActive}
                  onChange={(e) => onChange({ symbolSize: e.target.value as SeriesSymbolSize })}
                  style={styleStyles.select}
                >
                  <option value="small">{t("chart.sizeSmall")}</option>
                  <option value="medium">{t("chart.sizeMedium")}</option>
                  <option value="large">{t("chart.sizeLarge")}</option>
                </select>
              </div>
              {/* 当てはめ線は数値の X 軸のときだけ描く（説明はツールチップで） */}
              <div style={detailStyles.row} data-tooltip={t("chart.fitLineHint")}>
                <span style={detailStyles.label}>{t("chart.fitLine")}</span>
                <Toggle
                  checked={series.fit === "linear"}
                  onChange={(v) => onChange({ fit: v ? "linear" : undefined })}
                />
              </div>
            </>
          )}

          {isBar && (
            <>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.barWidth")}</span>
                <select
                  value={style.barWidth}
                  onChange={(e) => onChange({ barWidth: e.target.value as SeriesBarWidth })}
                  style={styleStyles.select}
                >
                  <option value="auto">{t("chart.barWidthAuto")}</option>
                  <option value="line">{t("chart.barLine")}</option>
                  <option value="narrow">{t("chart.barNarrow")}</option>
                  <option value="medium">{t("chart.sizeMedium")}</option>
                  <option value="wide">{t("chart.barWide")}</option>
                </select>
              </div>
              <div style={detailStyles.row}>
                <span style={detailStyles.label}>{t("chart.stacked")}</span>
                <Toggle checked={style.stacked} onChange={(v) => onChange({ stacked: v })} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const styleStyles: Record<string, React.CSSProperties> = {
  shell: {
    display: "flex",
    flexDirection: "column",
    borderRadius: 6,
    // 系列詳細（muted）の中に入るので、1 段明るくして沈ませない
    background: "var(--color-card)",
  },
  headerLabel: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  },
  select: {
    width: 104,
    padding: "2px 6px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
  },
  colorRow: {
    display: "inline-flex",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 4,
    // 8 色が 1 行に収まる幅（16px × 8 + gap 4px × 7）
    maxWidth: 164,
  },
};

type Tab = "typeSeries" | "axes" | "appearance";

const CHART_TYPES: ChartType[] = ["line", "bar", "scatter", "histogram", "box"];

/**
 * 軸名・表示名の入力欄で ⌘I（Windows は Ctrl+I）を押したら、選択部分を
 * `\it{...}` で囲む。囲まれた範囲を選んで押すと外れる。
 *
 * 判定に `e.code` を使うのは、macOS では修飾キー併用時に `e.key` が化ける
 * ため。入力欄にフォーカスがある間のイベントなので、エディタ本体（ProseMirror）
 * や既存の ⌘S ハンドラとは競合しない。
 *
 * 選択範囲の復元を useLayoutEffect でやるのは、値が React 経由で戻ってくる
 * ため。入力欄は制御コンポーネントで、再レンダーで value が入れ替わると
 * キャレットが末尾へ飛ぶ。requestAnimationFrame では間に合わない。
 */
function useItalicShortcut() {
  const pending = useRef<{ input: HTMLInputElement; start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const restore = pending.current;
    if (!restore) return;
    pending.current = null;
    restore.input.setSelectionRange(restore.start, restore.end);
  });

  return (e: React.KeyboardEvent<HTMLInputElement>, apply: (value: string) => void): void => {
    if (e.code !== "KeyI" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const input = e.currentTarget;
    const next = toggleItalic(input.value, input.selectionStart ?? 0, input.selectionEnd ?? 0);
    pending.current = { input, start: next.start, end: next.end };
    apply(next.value);
  };
}

export function chartTypeLabel(type: ChartType): string {
  switch (type) {
    case "line":
      return t("chart.typeLine");
    case "bar":
      return t("chart.typeBar");
    case "scatter":
      return t("chart.typeScatter");
    case "histogram":
      return t("chart.typeHistogram");
    case "box":
      return t("chart.typeBox");
  }
}

const LEGEND_POSITION_KEYS: Array<[LegendPosition, string]> = [
  ["top-left", "chart.posTopLeft"],
  ["top-right", "chart.posTopRight"],
  ["inside-top-left", "chart.posInsideTopLeft"],
  ["inside-top-right", "chart.posInsideTopRight"],
  ["inside-bottom-left", "chart.posInsideBottomLeft"],
  ["inside-bottom-right", "chart.posInsideBottomRight"],
  ["bottom", "chart.posBottom"],
];

/** 段名の位置。凡例と同じ並び（左上→右上→左下→右下）で、置き場所は段の中 */
const STACK_LABEL_POSITION_KEYS: Array<[StackLabelPosition, string]> = [
  ["top-left", "chart.stackPosTopLeft"],
  ["top-right", "chart.stackPosTopRight"],
  ["bottom-left", "chart.stackPosBottomLeft"],
  ["bottom-right", "chart.stackPosBottomRight"],
];

/** MenuButton のメニュー項目 */
type MenuItem =
  | { kind: "heading"; label: string }
  | { kind: "separator" }
  | {
      kind: "item";
      label: string;
      onSelect: () => void;
      /** 選べないが存在は見せたい項目（使用中の列など） */
      disabled?: boolean;
      /** 無効・使用中の理由（title に出す） */
      title?: string;
      /** 使用中の印（チェック） */
      checked?: boolean;
    };

/**
 * 設定パネル内で完結する小さなポップオーバーメニュー。
 * ボタン直下に absolute で出し、外側クリック・Esc で閉じる
 */
function MenuButton({
  children,
  items,
  style,
  ariaLabel,
  tooltip,
  disabled,
  title,
  align = "left",
  dataTest,
}: {
  children: ReactNode;
  items: MenuItem[];
  style: React.CSSProperties;
  ariaLabel?: string;
  tooltip?: string;
  disabled?: boolean;
  title?: string;
  /** メニューの寄せ方（ボタンが右端にあるときは right） */
  align?: "left" | "right";
  dataTest?: string;
}) {
  const [open, setOpen] = useState(false);
  // 下に余白が無ければ上へ開く（パネルの末尾のボタンでは、下に開くとスクロール領域で切れる）
  const [openUp, setOpenUp] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  const toggle = () => {
    if (!open) {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        // 切れる境界 = いちばん近いスクロール領域の下端（無ければ画面の下端）
        let bottom = window.innerHeight;
        let top = 0;
        for (let el = rootRef.current?.parentElement; el; el = el.parentElement) {
          const oy = getComputedStyle(el).overflowY;
          if (oy === "auto" || oy === "scroll" || oy === "hidden") {
            const r = el.getBoundingClientRect();
            bottom = Math.min(bottom, r.bottom);
            top = Math.max(top, r.top);
            break;
          }
        }
        const need = MENU_MAX_HEIGHT + 8;
        setOpenUp(bottom - rect.bottom < need && rect.top - top > bottom - rect.bottom);
      }
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // パネル全体の Esc ハンドラに渡さず、メニューだけ閉じる
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <span
      ref={rootRef}
      style={{ position: "relative", display: style.width === "100%" ? "block" : "inline-flex" }}
    >
      <button
        type="button"
        style={style}
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        data-tooltip={tooltip}
        data-test={dataTest}
        onClick={toggle}
      >
        {children}
      </button>
      {open && (
        <div
          role="menu"
          style={{
            ...menuStyles.popover,
            ...(align === "right" ? { right: 0 } : { left: 0 }),
            ...(openUp ? menuStyles.popoverUp : {}),
          }}
        >
          {items.map((item, k) => {
            if (item.kind === "heading") {
              return (
                <div key={k} style={menuStyles.heading}>
                  {item.label}
                </div>
              );
            }
            if (item.kind === "separator") {
              return <div key={k} style={menuStyles.separator} />;
            }
            return (
              <button
                key={k}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                title={item.title}
                style={{ ...menuStyles.item, ...(item.disabled ? menuStyles.itemDisabled : {}) }}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                <span style={menuStyles.check}>
                  {item.checked && <Check size={12} strokeWidth={2} />}
                </span>
                <span style={menuStyles.itemLabel}>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}

/** 型の JSON として読み込むファイルの大きさの上限（信頼しない入力を丸ごと読まない） */
const FIGURE_TYPE_FILE_MAX_BYTES = 200 * 1024;

/** 文字列をファイルとしてダウンロードさせる */
function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * 図の型の行（種類・系列タブの先頭）。型を選んで「当てる」と、軸・見た目の設定と
 * 系列の見た目が重なり、列は名前から自動で割り当てられる。
 * その他メニュー: 今の設定を型として保存 / JSON で書き出す・読み込む / 自分の型の削除。
 * 保存・削除は appData のある保存先だけ（無ければ入口を出さない。書き出し・読み込みは使える）
 */
function FigureTypeRow({
  config,
  onChange,
  resolveTable,
  onApplied,
}: {
  config: ChartBlockConfig;
  onChange: (patch: Partial<ChartBlockConfig>) => void;
  resolveTable: (blockId: string) => TableData | null;
  /** 型を当てた直後（系列が入れ替わるので、開いている系列の行を閉じる用） */
  onApplied: () => void;
}) {
  const locale = useLocaleSubscription();
  const custom = useCustomChartTypes();
  const canStore = chartTypesAvailable();
  const [selectedId, setSelectedId] = useState("");
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  // 「今の設定を型として保存」の入力。同じ id があるときは置き換えの確認に進む
  const [saveDraft, setSaveDraft] = useState<{ name: string; askReplace: boolean } | null>(null);
  const [deleteAsk, setDeleteAsk] = useState(false);
  // 読み込んだ型が自分の型と同じ id のとき、置き換えか別名かを尋ねている型
  const [importAsk, setImportAsk] = useState<ChartFigureType | null>(null);
  // 保存先が無いときに読み込んだ型（このパネルを開いている間だけ使える）
  const [session, setSession] = useState<ChartFigureType[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  // 選べるのは自分の型と、読み込んだ型だけ
  const mine = [...custom, ...session.filter((x) => !custom.some((c) => c.id === x.id))];
  const selected = mine.find((x) => x.id === selectedId) ?? null;
  const selectedIsCustom = selected !== null && custom.some((x) => x.id === selected.id);
  const text = (x: { en: string; ja: string }) => chartTypeText(x, locale);

  const columnsOf = (sourceId: string) => {
    const table = resolveTable(sourceId);
    return table ? table.headers.filter((h) => h.trim() !== "") : [];
  };

  const apply = () => {
    if (!selected) return;
    const columns = new Map<string, string[]>();
    for (const sc of config.series) {
      if (!columns.has(sc.sourceBlockId)) columns.set(sc.sourceBlockId, columnsOf(sc.sourceBlockId));
    }
    onChange(applyChartType(config, selected, columns, locale));
    onApplied();
    setNotice(null);
  };

  const startSave = () => {
    setDeleteAsk(false);
    setNotice(null);
    setSaveDraft({ name: "", askReplace: false });
  };

  const commitSave = async (name: string, replace: boolean) => {
    const trimmed = name.trim();
    if (trimmed === "") return;
    const id = chartTypeIdFromName(trimmed);
    if (!replace && hasChartType(id)) {
      setSaveDraft({ name, askReplace: true });
      return;
    }
    const type = chartTypeFromConfig(
      config,
      { id, version: "1.0.0", name: trimmed.slice(0, 120) },
      columnsOf
    );
    if (!type) {
      setNotice({ text: t("chart.figureTypeSaveFailed"), error: true });
      return;
    }
    const ok = await saveChartType(type);
    setSaveDraft(null);
    if (ok) setSelectedId(type.id);
    setNotice({ text: ok ? t("chart.figureTypeSaved") : t("chart.figureTypeSaveFailed"), error: !ok });
  };

  const exportSelected = () => {
    if (!selected) return;
    downloadText(`${selected.id}.chart-type.json`, serializeChartType(selected));
  };

  const importFile = async (file: File) => {
    setImportAsk(null);
    setSaveDraft(null);
    setDeleteAsk(false);
    let type: ChartFigureType | null = null;
    if (file.size <= FIGURE_TYPE_FILE_MAX_BYTES) {
      try {
        type = parseChartType(JSON.parse(await file.text()));
      } catch {
        type = null;
      }
    }
    if (!type) {
      setNotice({ text: t("chart.figureTypeImportError"), error: true });
      return;
    }
    if (!canStore) {
      // 保存先が無いときは、保存せずにこのパネルの間だけ使えるようにする
      const loaded = type;
      setSession((cur) => [...cur.filter((x) => x.id !== loaded.id), loaded]);
      setSelectedId(loaded.id);
      setNotice({ text: t("chart.figureTypeImported", { name: text(loaded.name) }), error: false });
      return;
    }
    // 自分の型と同じ id なら、保存の入口と同じ形でその場で確認する（置き換える / 別名で残す）
    if (hasChartType(type.id)) {
      setImportAsk(type);
      return;
    }
    await storeImported(type, false);
  };

  const storeImported = async (type: ChartFigureType, replaced: boolean) => {
    setImportAsk(null);
    const ok = await saveChartType(type);
    if (ok) setSelectedId(type.id);
    const name = text(type.name);
    setNotice({
      text: ok
        ? t(replaced ? "chart.figureTypeImportReplaced" : "chart.figureTypeImported", { name })
        : t("chart.figureTypeSaveFailed"),
      error: !ok,
    });
  };

  const doDelete = async () => {
    if (!selected) return;
    const ok = await deleteChartType(selected.id);
    setDeleteAsk(false);
    if (ok) setSelectedId("");
    else setNotice({ text: t("chart.figureTypeSaveFailed"), error: true });
  };

  const menuItems: MenuItem[] = [];
  if (canStore) {
    menuItems.push({ kind: "item", label: t("chart.figureTypeSaveAs"), onSelect: startSave });
  }
  menuItems.push({
    kind: "item",
    label: t("chart.figureTypeExport"),
    onSelect: exportSelected,
    disabled: selected === null,
  });
  // 書き出す型には今の列名が入るので、渡す前に気づけるようにする
  menuItems.push({ kind: "heading", label: t("chart.figureTypeExportNote") });
  menuItems.push({
    kind: "item",
    label: t("chart.figureTypeImport"),
    onSelect: () => fileRef.current?.click(),
  });
  if (selectedIsCustom) {
    menuItems.push({ kind: "separator" });
    menuItems.push({
      kind: "item",
      label: t("chart.figureTypeDelete"),
      onSelect: () => {
        setSaveDraft(null);
        setDeleteAsk(true);
      },
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }} data-test="chart-figure-type">
      <div style={styles.sectionLabel}>{t("chart.figureType")}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {mine.length > 0 ? (
          <select
            value={selectedId}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setDeleteAsk(false);
              setNotice(null);
            }}
            style={{ ...styles.select, flex: 1, minWidth: 0 }}
            aria-label={t("chart.figureType")}
          >
            <option value="">{t("chart.figureTypeChoose")}</option>
            {mine.map((x) => (
              <option key={x.id} value={x.id}>
                {text(x.name)}
              </option>
            ))}
          </select>
        ) : (
          <span style={{ ...styles.fieldHint, whiteSpace: "normal", flex: 1 }}>{t("chart.figureTypeEmpty")}</span>
        )}
        <button
          type="button"
          style={{ ...styles.addSeriesInGroup, opacity: selected ? 1 : 0.4, cursor: selected ? "pointer" : "default" }}
          disabled={!selected}
          onClick={apply}
        >
          {t("chart.figureTypeApply")}
        </button>
        <MenuButton
          items={menuItems}
          style={styles.iconButton}
          ariaLabel={t("chart.figureTypeMore")}
          tooltip={t("chart.figureTypeMore")}
          align="right"
        >
          <MoreHorizontal size={14} strokeWidth={2} />
        </MenuButton>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importFile(file);
        }}
      />
      {selected?.description && (
        <div style={{ ...styles.fieldHint, whiteSpace: "normal" }}>{text(selected.description)}</div>
      )}
      {saveDraft && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="text"
              autoFocus
              value={saveDraft.name}
              maxLength={120}
              placeholder={t("chart.figureTypeNameLabel")}
              aria-label={t("chart.figureTypeNameLabel")}
              className="gph-settings-input"
              style={{ ...styles.input, flex: 1, minWidth: 0 }}
              onChange={(e) => setSaveDraft({ name: e.target.value, askReplace: false })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void commitSave(saveDraft.name, false);
              }}
            />
            <button
              type="button"
              style={styles.addSeriesInGroup}
              disabled={saveDraft.name.trim() === ""}
              onClick={() => void commitSave(saveDraft.name, false)}
            >
              {t("common.save")}
            </button>
            <button type="button" style={styles.addSeriesInGroup} onClick={() => setSaveDraft(null)}>
              {t("common.cancel")}
            </button>
          </div>
          {saveDraft.askReplace && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ ...styles.fieldHint, whiteSpace: "normal", flex: 1 }}>
                {t("chart.figureTypeReplaceAsk", { name: saveDraft.name.trim() })}
              </span>
              <button
                type="button"
                style={styles.addSeriesInGroup}
                onClick={() => void commitSave(saveDraft.name, true)}
              >
                {t("chart.figureTypeReplaceDo")}
              </button>
            </div>
          )}
        </div>
      )}
      {importAsk && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ ...styles.fieldHint, whiteSpace: "normal" }}>
            {t("chart.figureTypeReplaceAsk", { name: text(importAsk.name) })}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button type="button" style={styles.addSeriesInGroup} onClick={() => void storeImported(importAsk, true)}>
              {t("chart.figureTypeReplaceDo")}
            </button>
            <button
              type="button"
              style={styles.addSeriesInGroup}
              onClick={() =>
                void storeImported(
                  { ...importAsk, id: uniqueChartTypeId(importAsk.id, takenChartTypeIds(), "number") },
                  false
                )
              }
            >
              {t("chart.figureTypeKeepBoth")}
            </button>
            <button type="button" style={styles.addSeriesInGroup} onClick={() => setImportAsk(null)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {deleteAsk && selected && (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ ...styles.fieldHint, whiteSpace: "normal", flex: 1 }}>
            {t("chart.figureTypeDeleteAsk", { name: text(selected.name) })}
          </span>
          <button type="button" style={styles.addSeriesInGroup} onClick={() => void doDelete()}>
            {t("chart.figureTypeDeleteDo")}
          </button>
          <button type="button" style={styles.addSeriesInGroup} onClick={() => setDeleteAsk(false)}>
            {t("common.cancel")}
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          style={{ ...styles.fieldHint, whiteSpace: "normal", color: notice.error ? "var(--color-error)" : undefined }}
        >
          {notice.text}
        </div>
      )}
      {config.figureType && (
        <div style={styles.fieldHint}>{t("chart.figureTypeApplied", { name: config.figureType.name })}</div>
      )}
    </div>
  );
}

export function ChartSettingsPanel({
  config,
  onChange,
  tables,
  resolveTable,
  onPickAsset,
  placement = "overlay",
  onClose,
}: {
  config: ChartBlockConfig;
  onChange: (patch: Partial<ChartBlockConfig>) => void;
  /** 系列が選べる参照先（ノート内テーブル + このチャートが参照している素材） */
  tables: ChartSourceOption[];
  resolveTable: (blockId: string) => TableData | null;
  /**
   * 素材のデータを参照先にする（ピッカー → 取り込みダイアログをホストが開き、
   * 確定すると反映される）。add = 新しい参照先として系列を足す、
   * retarget = sourceKey の参照先の系列をすべて素材へ付け替える。
   * 未指定ならこのエディタでは素材を選べない（項目を出さない）
   */
  onPickAsset?: (target: { kind: "add" } | { kind: "retarget"; sourceKey: string }) => void;
  /** outside = ボタンの右（チャートの外）に出す。overlay = 右上に重ねる */
  placement?: "outside" | "overlay";
  onClose: () => void;
}) {
  const italicShortcut = useItalicShortcut();
  const [tab, setTab] = useState<Tab>("typeSeries");
  const [expandedSeries, setExpandedSeries] = useState<number | null>(null);
  // 開いている軸の詳細設定。同時に 1 つだけ開くことで、軸タブが 1 画面に収まる
  const [openAxisDetail, setOpenAxisDetail] = useState<"x" | "y" | "yRight" | null>(null);
  const axisDetailProps = (key: "x" | "y" | "yRight") => ({
    open: openAxisDetail === key,
    onToggle: () => setOpenAxisDetail((cur) => (cur === key ? null : key)),
  });
  const isHistogram = config.chartType === "histogram";
  // 箱ひげ図: X の代わりにグループの列を選ぶ。右軸・誤差・系列の種類・オフセット表示は持たない
  const isBox = config.chartType === "box";
  // 分布・箱ひげ図は値の列だけを使う図（系列の種類・誤差・右軸・オフセット表示が効かない）
  const valuesOnly = isHistogram || isBox;
  const rightAxisInUse = usesRightAxis(config) && !valuesOnly;

  // X 軸の実効的な目盛り種類（min/max 入力の有効・無効の判定に使う）
  const effectiveXKind = useMemo(() => {
    if (config.chartType === "histogram" || config.chartType === "box") return "category";
    if (config.xAxisKind !== "auto") return config.xAxisKind;
    const xValues = config.series.flatMap((s) => {
      const table = resolveTable(s.sourceBlockId);
      if (!table) return [];
      const idx = table.headers.findIndex((h) => h.trim() === s.xColumn.trim());
      if (idx < 0) return [];
      return table.rows.map((r) => r[idx] ?? "");
    });
    const detected = detectXAxisKind(xValues);
    // 棒の日時 X はカテゴリ軸のまま（buildChartData と同じ規則）
    return config.chartType === "bar" && detected === "time" ? "category" : detected;
  }, [config.chartType, config.xAxisKind, config.series, resolveTable]);

  // 段名が図の中に直接出ている状態（このとき通常の凡例は描かれない）。
  // 枠を分けているときは、どれか 1 つの枠でそうなっていれば凡例は消える
  const inlineStackLabels = useMemo(() => {
    const total = config.panels.rows * config.panels.cols;
    for (let p = 0; p < total; p++) {
      const stack = stackConfigForPanel(config, p);
      const count = config.series.filter((s) => seriesPanelIndex(s, total) === p).length;
      if (stack.labels === "inline" && isPanelStackActive(config, p, effectiveXKind, count)) {
        return true;
      }
    }
    return false;
  }, [config, effectiveXKind]);

  const updateSeries = (index: number, patch: Partial<ChartSeriesConfig>) => {
    const next = config.series.map((s, i) => (i === index ? { ...s, ...patch } : s));
    onChange({ series: next });
  };

  // 編集している枠。オフセット表示（種類・系列タブ）と軸の名前・範囲（軸設定タブ）は
  // どちらも枠ごとの設定なので、選んだ枠は 1 つを共有する — タブを移ったら別の枠を
  // 指している、という状態を作らない。分割を減らして枠が消えたら先頭に戻す
  const panels = panelCount(config);
  const [editingPanelRaw, setEditingPanel] = useState(0);
  const editingPanel = editingPanelRaw < panels ? editingPanelRaw : 0;

  const updateStack = (patch: Partial<StackConfig>) => {
    const current = stackConfigForPanel(config, editingPanel);
    const next = withStackConfigForPanel(config, editingPanel, { ...current, ...patch });
    // 保存先は枠 0 と枠 1 以降で別のキーなので、変わったほうだけ渡す
    onChange(editingPanel === 0 ? { stack: next.stack } : { panelStacks: next.panelStacks });
  };

  const axisPanel = editingPanel;
  // 表示する値は「その軸を実際に持っている枠」のもの。つなげた向きでは
  // 枠 2 を選んでも枠 1 と同じ値が出る（共有していることが値で分かる）
  const xAxisValues = panelAxis(config, axisOwnerPanel(config.panels, axisPanel, "x"));
  const yAxisValues = panelAxis(config, axisOwnerPanel(config.panels, axisPanel, "y"));
  const updateAxis = (axis: "x" | "y", patch: PanelAxisConfig) => {
    const owner = axisOwnerPanel(config.panels, axisPanel, axis);
    // 枠 0 の保存先は既存のトップレベルのキーなので、patch をそのまま渡せる
    if (owner === 0) {
      onChange(patch as Partial<ChartBlockConfig>);
      return;
    }
    onChange({ panelAxes: withPanelAxis(config, owner, patch).panelAxes });
  };

  const updatePanels = (patch: Partial<PanelsConfig>) => {
    onChange({ panels: { ...config.panels, ...patch } });
  };

  // 同じ参照先の中で隣り合う 2 本を、グローバルな配列上で入れ替える
  const swapSeries = (a: number, b: number) => {
    const next = [...config.series];
    [next[a], next[b]] = [next[b], next[a]];
    onChange({ series: next });
    // 開いている行は系列についていく（番号に残すと隣の系列が開いてしまう）
    setExpandedSeries((cur) => (cur === a ? b : cur === b ? a : cur));
  };

  // 参照先ごとのまとまり。順は「その参照先が series に最初に現れる順」
  const groups = useMemo(() => {
    const list: Array<{ key: string; indices: number[] }> = [];
    config.series.forEach((s, i) => {
      const found = list.find((g) => g.key === s.sourceBlockId);
      if (found) found.indices.push(i);
      else list.push({ key: s.sourceBlockId, indices: [i] });
    });
    return list;
  }, [config.series]);

  const numericColumnsOf = (table: TableData | null) =>
    table ? table.headers.filter((h) => h.trim() !== "" && isNumericColumn(table, h)) : [];

  /**
   * この参照先に、選んだ数値列の系列を足して展開する。
   * 既定色は配列 index 依存なので、途中に挿入せず末尾に足す（他の系列の色がずれない。
   * 表示はグループでまとまるので、グループ内では最後に見える）
   */
  const addSeriesToGroup = (group: { key: string; indices: number[] }, yColumn: string) => {
    const table = resolveTable(group.key);
    const first = config.series[group.indices[0]];
    const xColumn = first?.xColumn ?? table?.headers[0] ?? "";
    const at = config.series.length;
    onChange({ series: [...config.series, { sourceBlockId: group.key, xColumn, yColumn }] });
    setExpandedSeries(at);
  };

  /** 新しい参照先としてノート内のテーブルを足す（列は表から提案） */
  const addSource = (id: string) => {
    const table = resolveTable(id);
    if (!table) return;
    // 提案が空でも 1 本足す（参照先の枠が見え、列を選び直せる）
    const added = seriesForNewSource(table, id);
    onChange({ series: [...config.series, ...added] });
    setExpandedSeries(null);
  };

  /** 参照先を付け替える（そのグループの全系列。列名が合えば引き継ぐ） */
  const changeSource = (fromKey: string, toKey: string) => {
    const table = resolveTable(toKey);
    // 対象グループの系列だけをまとめて付け替え、元の位置に戻す
    const idx: number[] = [];
    config.series.forEach((s, i) => {
      if (s.sourceBlockId === fromKey) idx.push(i);
    });
    const moved = retargetSeriesGroup(
      idx.map((i) => config.series[i]),
      toKey,
      table
    );
    const next = [...config.series];
    idx.forEach((i, n) => {
      next[i] = moved[n];
    });
    // 付け替え先が既存グループなら、同じ (参照先, X, Y) の系列は先のものを残す
    onChange({ series: dedupeSeries(next) });
    setExpandedSeries(null);
  };

  const removeSource = (key: string) => {
    onChange({ series: config.series.filter((s) => s.sourceBlockId !== key) });
    setExpandedSeries(null);
  };

  const sourceName = (key: string) => {
    const src = tables.find(({ id }) => id === key);
    if (!src) return isAssetSourceKey(key) ? t("chart.seriesAssetGone") : t("chart.seriesTableGone");
    return src.kind === "asset" ? t("chart.assetOptionLabel", { name: src.label }) : src.label;
  };

  /** 参照先メニューの項目。onSelect(id) / onPick() はメニューの用途（追加 / 付け替え）で変わる */
  const sourceMenuItems = (opts: {
    candidates: ChartSourceOption[];
    onSelect: (id: string) => void;
    onPick?: () => void;
  }): MenuItem[] => {
    const items: MenuItem[] = [];
    const noteTables = opts.candidates.filter((c) => c.kind === "table");
    const assets = opts.candidates.filter((c) => c.kind === "asset");
    if (noteTables.length > 0) {
      items.push({ kind: "heading", label: t("chart.noteTables") });
      for (const c of noteTables) {
        items.push({ kind: "item", label: c.label, onSelect: () => opts.onSelect(c.id) });
      }
    }
    for (const c of assets) {
      items.push({
        kind: "item",
        label: t("chart.assetOptionLabel", { name: c.label }),
        onSelect: () => opts.onSelect(c.id),
      });
    }
    if (opts.onPick) {
      if (items.length > 0) items.push({ kind: "separator" });
      items.push({ kind: "item", label: t("chart.pickAssetOption"), onSelect: opts.onPick });
    }
    return items;
  };

  // 「参照先を追加」で選べるのは、まだどのグループにも無いノート内のテーブルだけ
  const addableTables = tables.filter(
    (c) => c.kind === "table" && !groups.some((g) => g.key === c.id)
  );
  const addSourceItems = sourceMenuItems({
    candidates: addableTables,
    onSelect: addSource,
    onPick: onPickAsset ? () => onPickAsset({ kind: "add" }) : undefined,
  });

  return (
    <div
      style={{
        ...styles.panel,
        ...(placement === "outside"
          ? // ボタンの右、チャートの外側。図を隠さないのでガラス処理も不要
            { background: "var(--color-surface)" }
          : {}),
      }}
      data-test="chart-settings"
    >
      <div style={styles.header}>
        <span style={styles.title}>{t("chart.settingsTitle")}</span>
        <button type="button" onClick={onClose} style={styles.closeButton} aria-label={t("chart.close")} data-tooltip={t("chart.close")}>
          <X size={14} strokeWidth={2} />
        </button>
      </div>

      <div style={styles.tabBar} role="tablist">
        {(
          [
            ["typeSeries", t("chart.tabTypeSeries")],
            ["axes", t("chart.tabAxes")],
            ["appearance", t("chart.tabAppearance")],
          ] as Array<[Tab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            style={{ ...styles.tab, ...(tab === key ? styles.tabActive : {}) }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "typeSeries" && (
        <div style={styles.body}>
          <FigureTypeRow
            config={config}
            onChange={onChange}
            resolveTable={resolveTable}
            onApplied={() => setExpandedSeries(null)}
          />
          <div style={styles.sectionLabel}>{t("chart.sectionType")}</div>
          <select
            value={config.chartType}
            onChange={(e) => onChange({ chartType: e.target.value as ChartType })}
            style={styles.select}
          >
            {CHART_TYPES.map((type) => (
              <option key={type} value={type}>
                {chartTypeLabel(type)}
              </option>
            ))}
          </select>
          {/* 複合図（棒＋折れ線）は系列の「種類」で作る。系列を開かないと出会えない
              設定なので、複数系列があるときだけここで存在を知らせる */}
          {!valuesOnly && config.series.length >= 2 && (
            <div style={styles.fieldHint}>{t("chart.comboHint")}</div>
          )}

          {/* オフセット表示（スペクトル比較）は軸の設定ではなく描き方。種類のすぐ下に置き、
              段ごとの倍率・段の位置は各系列が持つ（分布は段に分けられないので出さない） */}
          {!isHistogram && (
            <div style={detailStyles.shell}>
              <div style={detailStyles.body}>
                <PanelFields panels={config.panels} onChange={updatePanels} />
                {!isBox && (
                  <StackFields
                    stack={stackConfigForPanel(config, editingPanel)}
                    onChange={updateStack}
                    panelCount={panels}
                    panelIndex={editingPanel}
                    onPanelIndexChange={setEditingPanel}
                  />
                )}
              </div>
            </div>
          )}

          <div style={styles.sectionLabel}>{t("chart.sectionData")}</div>
          <div style={styles.groupList}>
            {groups.map((group) => {
              const groupTable = resolveTable(group.key);
              const groupSource = tables.find(({ id }) => id === group.key);
              const groupNote = !groupTable
                ? groupSource?.status === "pending"
                  ? t("chart.seriesLoading")
                  : isAssetSourceKey(group.key)
                    ? t("chart.seriesAssetGone")
                    : t("chart.seriesTableGone")
                : null;
              // X にしている列は系列の候補から外す（X 対 X の線になるだけ）。分布は X を使わない
              const groupX = valuesOnly ? null : config.series[group.indices[0]]?.xColumn;
              const groupNumeric = numericColumnsOf(groupTable).filter((h) => h !== groupX);
              const usedY = new Set(group.indices.map((i) => config.series[i].yColumn));
              // 既に他のグループになっている参照先は候補から外す（参照先を追加メニューと揃える）
              const swapCandidates = tables.filter(
                (c) => c.id === group.key ? false : !groups.some((g) => g.key === c.id)
              );
              const changeItems = sourceMenuItems({
                candidates: swapCandidates,
                onSelect: (id) => changeSource(group.key, id),
                onPick: onPickAsset
                  ? () => onPickAsset({ kind: "retarget", sourceKey: group.key })
                  : undefined,
              });
              // 参照先を足したときの上限で切られた分: 系列になっていない数値列が残り、
              // 数値列が上限を超えるときだけ「ほか N 列」を案内する
              const moreColumnCount =
                groupNumeric.length > NEW_SOURCE_MAX_SERIES
                  ? groupNumeric.filter((h) => !usedY.has(h)).length
                  : 0;
              const addSeriesItems: MenuItem[] = groupNumeric.map((h) => ({
                kind: "item" as const,
                label: h,
                checked: usedY.has(h),
                disabled: usedY.has(h),
                title: usedY.has(h) ? t("chart.columnInUse") : undefined,
                onSelect: () => addSeriesToGroup(group, h),
              }));
              return (
                <div key={group.key} style={styles.groupCard} data-test="chart-source-group">
                  <div style={styles.groupHeader}>
                    <span style={styles.groupIcon}>
                      {isAssetSourceKey(group.key) ? (
                        <Database size={14} strokeWidth={2} />
                      ) : (
                        <Table2 size={14} strokeWidth={2} />
                      )}
                    </span>
                    <div style={styles.groupTitleBlock}>
                      <div style={styles.groupName}>{sourceName(group.key)}</div>
                      <div style={groupNote ? styles.seriesGone : styles.groupSummary}>
                        {groupTable
                          ? t("chart.sourceSummary", {
                              cols: String(groupTable.headers.filter((h) => h.trim() !== "").length),
                              rows: String(groupTable.rows.length),
                            })
                          : groupNote}
                      </div>
                    </div>
                    {changeItems.length > 0 && (
                      <MenuButton
                        items={changeItems}
                        style={styles.iconButton}
                        ariaLabel={t("chart.changeSource")}
                        tooltip={t("chart.changeSource")}
                        align="right"
                      >
                        <ArrowLeftRight size={13} strokeWidth={2} />
                      </MenuButton>
                    )}
                    <button
                      type="button"
                      style={styles.iconButton}
                      onClick={() => removeSource(group.key)}
                      aria-label={t("chart.removeSource")}
                      data-tooltip={t("chart.removeSource")}
                    >
                      <X size={13} strokeWidth={2} />
                    </button>
                  </div>
                  <div style={styles.seriesList}>
            {group.indices.map((i, pos) => {
              const series = config.series[i];
              const color = series.color || CHART_SERIES_COLORS[i % CHART_SERIES_COLORS.length];
              const expanded = expandedSeries === i;
              const table = resolveTable(series.sourceBlockId);
              const headers = (table?.headers ?? []).filter((h) => h.trim() !== "");
              const numericHeaders = table ? headers.filter((h) => isNumericColumn(table, h)) : [];
              // 参照先の状態。テーブルは一覧に無ければ消えている。素材は一覧に残るが
              // 読み込み中・見つからない、がある
              const source = tables.find(({ id }) => id === series.sourceBlockId);
              const sourceNote = !table
                ? source?.status === "pending"
                  ? t("chart.seriesLoading")
                  : isAssetSourceKey(series.sourceBlockId)
                    ? t("chart.seriesAssetGone")
                    : t("chart.seriesTableGone")
                : null;
              return (
                <div key={`${series.sourceBlockId}:${series.yColumn}:${i}`} style={styles.seriesItem}>
                  <div style={styles.seriesRow}>
                    <button
                      type="button"
                      style={styles.iconButton}
                      onClick={() => setExpandedSeries(expanded ? null : i)}
                      aria-label={t("chart.seriesSettings")}
                      data-tooltip={t("chart.seriesSettings")}
                    >
                      {expanded ? (
                        <ChevronDown size={13} strokeWidth={2} />
                      ) : (
                        <ChevronRight size={13} strokeWidth={2} />
                      )}
                    </button>
                    <span style={{ ...styles.swatch, background: color }} />
                    <span style={styles.seriesName}>
                      {seriesConfigDisplayName(series)}
                      {/* チャート全体と違う種類なら畳んだままでも分かるようにする
                          （複合図では系列ごとに違う印で描かれるため） */}
                      {series.type && series.type !== config.chartType && (
                        <span style={styles.seriesTypeTag}>{chartTypeLabel(series.type)}</span>
                      )}
                      {sourceNote && <span style={styles.seriesGone}> {sourceNote}</span>}
                    </span>
                    <button
                      type="button"
                      style={styles.iconButton}
                      onClick={() => swapSeries(i, group.indices[pos - 1])}
                      disabled={pos === 0}
                      aria-label={t("chart.moveUp")}
                      data-tooltip={t("chart.moveUp")}
                    >
                      <ChevronUp size={13} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      style={styles.iconButton}
                      onClick={() => swapSeries(i, group.indices[pos + 1])}
                      disabled={pos === group.indices.length - 1}
                      aria-label={t("chart.moveDown")}
                      data-tooltip={t("chart.moveDown")}
                    >
                      <ChevronDown size={13} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      style={styles.iconButton}
                      onClick={() => {
                        onChange({ series: config.series.filter((_, j) => j !== i) });
                        setExpandedSeries(null);
                      }}
                      aria-label={t("chart.removeSeries")}
                      data-tooltip={t("chart.removeSeries")}
                    >
                      <X size={13} strokeWidth={2} />
                    </button>
                  </div>
                  {expanded && (
                    <div style={styles.seriesDetail}>
                      <label style={styles.fieldRow}>
                        <span style={styles.fieldLabel}>{t("chart.seriesLabel")}</span>
                        <input
                          type="text"
                          value={series.label ?? ""}
                          placeholder={series.yColumn}
                          onChange={(e) => updateSeries(i, { label: e.target.value })}
                          onKeyDown={(e) => italicShortcut(e, (v) => updateSeries(i, { label: v }))}
                          className="gph-settings-input"
              style={{ ...styles.input, flex: 1 }}
                        />
                      </label>
                      <div style={{ ...styles.fieldHint, marginLeft: 54 }}>
                        {t("chart.richTextHint", { shortcut: formatShortcut(["mod", "I"]) })}
                      </div>

                      <div style={styles.assignLabel}>{t("chart.assignData")}</div>
                      {/* 箱ひげ図: X の代わりにグループの列（任意）。数値の列でもよい（温度ごとの箱など） */}
                      {isBox && (
                        <>
                          <label style={styles.fieldRow}>
                            <span style={styles.fieldLabel}>{t("chart.boxGroup")}</span>
                            <select
                              value={series.groupColumn ?? ""}
                              onChange={(e) => updateSeries(i, { groupColumn: e.target.value || undefined })}
                              style={{ ...styles.select, flex: 1 }}
                            >
                              <option value="">{t("chart.boxGroupNone")}</option>
                              {headers
                                .filter((h) => h !== series.yColumn)
                                .map((h) => (
                                  <option key={h} value={h}>
                                    {h}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <div style={{ ...styles.fieldHint, marginLeft: 54 }}>{t("chart.boxGroupHint")}</div>
                        </>
                      )}
                      {!valuesOnly && (
                        <label style={styles.fieldRow}>
                          <span style={styles.fieldLabel}>{t("chart.seriesX")}</span>
                          <select
                            value={series.xColumn}
                            onChange={(e) => updateSeries(i, { xColumn: e.target.value })}
                            style={{ ...styles.select, flex: 1 }}
                          >
                            {headers.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label style={styles.fieldRow}>
                        <span style={styles.fieldLabel}>{t("chart.seriesY")}</span>
                        <select
                          value={series.yColumn}
                          onChange={(e) => updateSeries(i, { yColumn: e.target.value })}
                          style={{ ...styles.select, flex: 1 }}
                        >
                          {(valuesOnly ? numericHeaders : headers).map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </label>

                      {/* 誤差の列（± の対称）。X・Y に使っていない数値の列から選ぶ */}
                      {!valuesOnly && (
                        <label style={styles.fieldRow}>
                          <span style={styles.fieldLabel}>{t("chart.errorColumn")}</span>
                          <select
                            value={series.errorColumn ?? ""}
                            onChange={(e) => updateSeries(i, { errorColumn: e.target.value || undefined })}
                            style={{ ...styles.select, flex: 1 }}
                          >
                            <option value="">{t("chart.errorColumnNone")}</option>
                            {[
                              ...new Set([
                                ...numericHeaders.filter((h) => h !== series.xColumn && h !== series.yColumn),
                                ...(series.errorColumn ? [series.errorColumn] : []),
                              ]),
                            ].map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {!valuesOnly && (
                        <label style={styles.fieldRow}>
                          <span style={styles.fieldLabel}>{t("chart.seriesType")}</span>
                          <select
                            value={series.type ?? ""}
                            onChange={(e) =>
                              updateSeries(i, {
                                type: (e.target.value || undefined) as SeriesType | undefined,
                              })
                            }
                            style={{ ...styles.select, flex: 1 }}
                          >
                            <option value="">{t("chart.typeFollowChart")}</option>
                            <option value="line">{t("chart.typeLine")}</option>
                            <option value="bar">{t("chart.typeBar")}</option>
                            <option value="scatter">{t("chart.typeScatter")}</option>
                          </select>
                        </label>
                      )}

                      {!valuesOnly && (
                        <div style={styles.fieldRow}>
                          <span style={styles.fieldLabel}>{t("chart.seriesAxis")}</span>
                          <span style={styles.segment}>
                            {(["left", "right"] as const).map((axis) => {
                              const active = (series.axis ?? "left") === axis;
                              return (
                                <button
                                  key={axis}
                                  type="button"
                                  onClick={() => updateSeries(i, { axis })}
                                  style={{
                                    ...styles.segmentButton,
                                    ...(active ? styles.segmentButtonActive : {}),
                                  }}
                                >
                                  {axis === "left" ? t("chart.axisLeft") : t("chart.axisRight")}
                                </button>
                              );
                            })}
                          </span>
                        </div>
                      )}

                      {/* 分割しているときだけ出す。1×1 では選択肢が 1 つしかない */}
                      {!isHistogram && panels > 1 && (
                        <label style={styles.fieldRow}>
                          <span style={styles.fieldLabel}>{t("chart.seriesPanel")}</span>
                          <select
                            value={seriesPanelIndex(series, panels)}
                            onChange={(e) => updateSeries(i, { panelIndex: Number(e.target.value) })}
                            style={styles.select}
                          >
                            {Array.from({ length: panels }, (_, p) => (
                              <option key={p} value={p}>
                                {t("chart.panelName", { n: String(p + 1) })}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {!valuesOnly &&
                        stackConfigForPanel(config, seriesPanelIndex(series, panels)).enabled && (
                        <>
                          <div style={styles.assignLabel}>{t("chart.stackSeriesSection")}</div>
                          <label style={styles.fieldRow}>
                            <span style={{ ...styles.fieldLabel, width: 76 }}>{t("chart.seriesScale")}</span>
                            {/*
                              入力中の "0." を数値に変換すると 0 に丸められて打てなくなるため、
                              確定は blur / Enter のとき。key は外から値が変わったときの同期用
                            */}
                            <input
                              key={`scale-${i}-${series.scale ?? ""}`}
                              type="text"
                              inputMode="decimal"
                              defaultValue={series.scale ?? ""}
                              placeholder="1"
                              onBlur={(e) =>
                                updateSeries(i, { scale: parseOptionalNumber(e.target.value, true) })
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                              }}
                              className="gph-settings-input"
              style={{ ...styles.input, width: 72 }}
                            />
                          </label>
                          <label style={styles.fieldRow}>
                            <span style={{ ...styles.fieldLabel, width: 76 }}>{t("chart.seriesOffsetAdjust")}</span>
                            <input
                              key={`offset-${i}-${series.offsetAdjust ?? ""}`}
                              type="text"
                              inputMode="decimal"
                              defaultValue={series.offsetAdjust ?? ""}
                              placeholder="0"
                              onBlur={(e) =>
                                updateSeries(i, {
                                  offsetAdjust: parseOptionalNumber(e.target.value, false),
                                })
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                              }}
                              className="gph-settings-input"
              style={{ ...styles.input, width: 72 }}
                            />
                          </label>
                        </>
                      )}
                      <SeriesStyleEditor
                        series={series}
                        effectiveType={
                          valuesOnly
                            ? "histogram"
                            : ((series.type ?? config.chartType) as SeriesType)
                        }
                        fallbackColor={CHART_SERIES_COLORS[i % CHART_SERIES_COLORS.length]}
                        onChange={(patch) => updateSeries(i, patch)}
                      />
                    </div>
                  )}
                </div>
              );
            })}
                  </div>
                  <MenuButton
                    items={addSeriesItems}
                    style={styles.addSeriesInGroup}
                    disabled={groupNumeric.length === 0}
                    title={groupNumeric.length === 0 ? t("chart.noNumericColumns") : undefined}
                  >
                    <Plus size={13} strokeWidth={2} />
                    {t("chart.addSeries")}
                    <ChevronDown size={12} strokeWidth={2} />
                  </MenuButton>
                  {moreColumnCount > 0 && (
                    <div style={styles.groupSummary}>
                      {t("chart.moreColumnsHint", { count: String(moreColumnCount) })}
                    </div>
                  )}
                </div>
              );
            })}
            {config.series.length === 0 && (
              <div style={styles.emptyHint}>{t("chart.noNumericSeries")}</div>
            )}
          </div>
          {addSourceItems.length > 0 && (
            <MenuButton
              items={addSourceItems}
              style={styles.addSeriesButton}
              dataTest="chart-add-source"
            >
              <Plus size={13} strokeWidth={2} />
              {t("chart.addSource")}
              <ChevronDown size={12} strokeWidth={2} />
            </MenuButton>
          )}
        </div>
      )}

      {tab === "axes" && (() => {
        // 軸の設定は 2 種類ある。名前と範囲は枠ごと（PanelAxisConfig）、目盛りの種類と
        // 体裁（線・目盛り・ラベル・グリッド線）は図全体で 1 つ。分割した図では枠の
        // 選択の下に全部並ぶので、共通のものには項目名に「（全枠共通）」を添えて所属を
        // 示す。「図全体 / 枠ごと」の段に分ける案は、項目が増えて見え複雑に感じる
        // というユーザー指摘で取り下げた（2026-09-15）
        const split = panels > 1;
        const shared = split ? t("chart.sharedAcrossPanels") : "";
        // 記法の案内は最初の軸名の直下に 1 回だけ（タブの頭に置くと何の話か分からない）
        const richHint = (
          <div style={{ ...styles.fieldHint, marginLeft: 54 }}>
            {t("chart.axisNameRichHint", { shortcut: formatShortcut(["mod", "I"]) })}
          </div>
        );
        const xKindField = !isHistogram && (
          <label style={styles.fieldRow}>
            <span style={styles.fieldLabel}>{t("chart.axisKind")}</span>
            <select
              value={config.xAxisKind}
              onChange={(e) => onChange({ xAxisKind: e.target.value as XAxisKindSetting })}
              style={{ ...styles.select, flex: 1 }}
            >
              <option value="auto">{t("chart.kindAuto")}</option>
              <option value="time">{t("chart.kindTime")}</option>
              <option value="value">{t("chart.kindValue")}</option>
              <option value="category">{t("chart.kindCategory")}</option>
            </select>
            {/* ラベル欄は 54px なので、所属の注記は欄に入れず右に添える */}
            {split && <span style={styles.fieldNote}>{shared.trim()}</span>}
          </label>
        );
        const xDetail = !isHistogram && (
          <AxisDetailEditor
            detail={config.xAxisDetail}
            onChange={(patch) => onChange({ xAxisDetail: { ...config.xAxisDetail, ...patch } })}
            logAllowed={effectiveXKind === "value"}
            label={split ? t("chart.advanced") + shared : undefined}
            {...axisDetailProps("x")}
          />
        );
        // オフセット表示中の縦軸は目盛りを描画側が消すので、ここの指定は効かない。
        // 図全体の設定なので、分割時は「全枠がオフセット表示」のときだけ効かないと言える
        const yTicksLocked =
          !isHistogram &&
          (split
            ? Array.from({ length: panels }, (_, p) => stackConfigForPanel(config, p).enabled).every(Boolean)
            : stackConfigForPanel(config, 0).enabled);
        const yDetail = (
          <AxisDetailEditor
            detail={config.yAxisDetail}
            onChange={(patch) => onChange({ yAxisDetail: { ...config.yAxisDetail, ...patch } })}
            ticksLocked={yTicksLocked}
            logAllowed={!yTicksLocked && !valuesOnly}
            label={split ? t("chart.advanced") + shared : undefined}
            {...axisDetailProps("y")}
          />
        );
        const yRightDetail = rightAxisInUse && (
          <AxisDetailEditor
            detail={config.yRightAxisDetail}
            onChange={(patch) =>
              onChange({ yRightAxisDetail: { ...config.yRightAxisDetail, ...patch } })
            }
            label={split ? t("chart.advanced") + shared : undefined}
            {...axisDetailProps("yRight")}
          />
        );
        const xNameRange = !isHistogram && (
          <>
            <label style={styles.fieldRow}>
              <span style={styles.fieldLabel}>{t("chart.axisName")}</span>
              <input
                type="text"
                value={xAxisValues.xAxisName}
                placeholder={t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("x", { xAxisName: e.target.value })}
                onKeyDown={(e) => italicShortcut(e, (v) => updateAxis("x", { xAxisName: v }))}
                className="gph-settings-input"
                style={{ ...styles.input, flex: 1 }}
              />
            </label>
            {richHint}
            {!isBox && xKindField}
            {!isBox && (
              <>
                <label style={styles.fieldRow} data-tooltip={effectiveXKind === "category" ? t("chart.minMaxCategoryHint") : undefined}>
                  <span style={styles.fieldLabel}>{t("chart.minMax")}</span>
                  <input
                    type="text"
                    value={xAxisValues.xMin}
                    placeholder={effectiveXKind === "time" ? "2026-08-01" : t("chart.autoPlaceholder")}
                    disabled={effectiveXKind === "category"}
                    onChange={(e) => updateAxis("x", { xMin: e.target.value })}
                    className="gph-settings-input"
                    style={{ ...styles.input, width: 88, opacity: effectiveXKind === "category" ? 0.5 : 1 }}
                  />
                  <span style={styles.rangeDash}>–</span>
                  <input
                    type="text"
                    value={xAxisValues.xMax}
                    placeholder={effectiveXKind === "time" ? "2026-08-31" : t("chart.autoPlaceholder")}
                    disabled={effectiveXKind === "category"}
                    onChange={(e) => updateAxis("x", { xMax: e.target.value })}
                    className="gph-settings-input"
                    style={{ ...styles.input, width: 88, opacity: effectiveXKind === "category" ? 0.5 : 1 }}
                  />
                </label>
                {/* なぜ入力できないのかを、その場で理由と抜け道つきで見せる */}
                {effectiveXKind === "category" && (
                  <div style={{ ...styles.fieldHint, marginLeft: 54 }}>
                    {t("chart.minMaxCategoryHint")}
                  </div>
                )}
              </>
            )}
          </>
        );
        const yNameRange = (
          <>
            <label style={styles.fieldRow}>
              <span style={styles.fieldLabel}>{t("chart.axisName")}</span>
              <input
                type="text"
                value={yAxisValues.yAxisName}
                placeholder={isHistogram ? t("chart.frequency") : t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("y", { yAxisName: e.target.value })}
                onKeyDown={(e) => italicShortcut(e, (v) => updateAxis("y", { yAxisName: v }))}
                className="gph-settings-input"
                style={{ ...styles.input, flex: 1 }}
              />
            </label>
            {/* X 軸が無い分布図では、案内は最初の軸名（Y）の下に出す */}
            {isHistogram && richHint}
            <label style={styles.fieldRow}>
              <span style={styles.fieldLabel}>{t("chart.minMax")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={yAxisValues.yMin}
                placeholder={t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("y", { yMin: e.target.value })}
                className="gph-settings-input"
                style={{ ...styles.input, width: 72 }}
              />
              <span style={styles.rangeDash}>–</span>
              <input
                type="text"
                inputMode="decimal"
                value={yAxisValues.yMax}
                placeholder={t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("y", { yMax: e.target.value })}
                className="gph-settings-input"
                style={{ ...styles.input, width: 72 }}
              />
            </label>
          </>
        );
        const yRightNameRange = rightAxisInUse && (
          <>
            <label style={styles.fieldRow}>
              <span style={styles.fieldLabel}>{t("chart.axisName")}</span>
              <input
                type="text"
                value={yAxisValues.yRightAxisName}
                placeholder={t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("y", { yRightAxisName: e.target.value })}
                onKeyDown={(e) => italicShortcut(e, (v) => updateAxis("y", { yRightAxisName: v }))}
                className="gph-settings-input"
                style={{ ...styles.input, flex: 1 }}
              />
            </label>
            <label style={styles.fieldRow}>
              <span style={styles.fieldLabel}>{t("chart.minMax")}</span>
              <input
                type="text"
                inputMode="decimal"
                value={yAxisValues.yRightMin}
                placeholder={t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("y", { yRightMin: e.target.value })}
                className="gph-settings-input"
                style={{ ...styles.input, width: 72 }}
              />
              <span style={styles.rangeDash}>–</span>
              <input
                type="text"
                inputMode="decimal"
                value={yAxisValues.yRightMax}
                placeholder={t("chart.autoPlaceholder")}
                onChange={(e) => updateAxis("y", { yRightMax: e.target.value })}
                className="gph-settings-input"
                style={{ ...styles.input, width: 72 }}
              />
            </label>
          </>
        );
        const yLabel = rightAxisInUse ? t("chart.yAxisLeft") : t("chart.yAxis");

        return (
            <div style={styles.body}>
              {split && (
                <>
                  <label style={styles.fieldRow}>
                    <span style={styles.fieldLabel}>{t("chart.panelTarget")}</span>
                    <select
                      value={editingPanel}
                      onChange={(e) => setEditingPanel(Number(e.target.value))}
                      style={{ ...styles.select, flex: 1 }}
                    >
                      {Array.from({ length: panels }, (_, p) => (
                        <option key={p} value={p}>
                          {t("chart.panelName", { n: String(p + 1) })}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div style={styles.fieldHint}>{t("chart.axisPanelHint")}</div>
                </>
              )}
              {!isHistogram && (
                <>
                  <div style={styles.sectionLabel}>{t("chart.xAxis")}</div>
                  {xNameRange}
                  {xDetail}
                </>
              )}
              <div style={styles.sectionLabel}>{yLabel}</div>
              {yNameRange}
              {yDetail}
              {rightAxisInUse && (
                <>
                  <div style={styles.sectionLabel}>{t("chart.yAxisRight")}</div>
                  {yRightNameRange}
                  {yRightDetail}
                </>
              )}
              {!valuesOnly && (
                <div style={styles.fieldRow} data-tooltip={t("chart.equalAspectHint")}>
                  <span style={{ ...styles.fieldLabel, width: "auto", flex: 1 }}>{t("chart.equalAspect")}</span>
                  <Toggle
                    checked={config.equalAspect === true}
                    onChange={(v) => onChange({ equalAspect: v })}
                  />
                </div>
              )}
              {!isHistogram && (
                <>
                  <div style={styles.sectionLabel}>{t("chart.marks")}</div>
                  <MarksFields
                    marks={config.marks ?? []}
                    panelCount={panels}
                    rightAxisInUse={rightAxisInUse}
                    onChange={(marks) => onChange({ marks })}
                  />
                </>
              )}
            </div>
        );
      })()}

      {tab === "appearance" && (() => {
        // 枠ごとの凡例の隅は凡例セクションの中（位置の直下）に置く。凡例の設定が
        // 見出しから離れた別の段に散るのは読みにくい、というユーザー指摘（2026-09-15）
        const perPanelLegend =
          panels > 1 && config.showLegend && !inlineStackLabels && config.legendScope === "panel";
        const override = config.panelLegendPositions[editingPanel] ?? null;
        return (
        <div style={styles.body}>
          <div style={styles.sectionLabel}>{t("chart.caption")}</div>
          <input
            type="text"
            value={config.caption}
            placeholder={t("chart.captionPlaceholder")}
            onChange={(e) => onChange({ caption: e.target.value })}
            className="gph-settings-input"
            style={styles.input}
          />

          <div style={styles.sectionLabel}>{t("chart.aspect")}</div>
          <select
            value={config.aspect}
            onChange={(e) => onChange({ aspect: e.target.value as ChartAspect })}
            style={styles.select}
          >
            <option value="standard">{t("chart.aspectStandard")}</option>
            <option value="golden">{t("chart.aspectGolden")}</option>
            <option value="wide">{t("chart.aspectWide")}</option>
            <option value="panorama">{t("chart.aspectPanorama")}</option>
            <option value="ultrawide">{t("chart.aspectUltrawide")}</option>
            <option value="spectrum">{t("chart.aspectSpectrum")}</option>
            <option value="square">{t("chart.aspectSquare")}</option>
          </select>

          <div style={styles.sectionLabel}>{t("chart.legend")}</div>
          {/* オフセット表示の段名は通常の凡例の代わりに図の中へ出る。凡例の表示・位置は
              効かなくなるので、代わりに段名の置き場所を同じ並びで選ばせる
              （縦は段ごとに決まるぶん、選択肢は段の四隅） */}
          {inlineStackLabels ? (
            <>
              <label style={styles.fieldRow}>
                <span style={styles.fieldLabel}>{t("chart.stackLabelPosition")}</span>
                <select
                  value={config.stack.labelPosition}
                  onChange={(e) =>
                    updateStack({ labelPosition: e.target.value as StackLabelPosition })
                  }
                  style={{ ...styles.select, flex: 1 }}
                >
                  {STACK_LABEL_POSITION_KEYS.map(([value, key]) => (
                    <option key={value} value={value}>
                      {t(key as any)}
                    </option>
                  ))}
                </select>
              </label>
              <div style={styles.fieldHint}>{t("chart.stackLabelPositionHint")}</div>
            </>
          ) : (
            <label style={styles.checkRow}>
              <input
                type="checkbox"
                checked={config.showLegend}
                onChange={(e) => onChange({ showLegend: e.target.checked })}
              />
              {t("chart.show")}
            </label>
          )}
          {config.showLegend && !inlineStackLabels && (
            <>
              {/* 凡例の範囲は枠を分けた図でだけ意味を持つ。枠ごとの凡例は枠の中にしか
                  置けないので、そのときは位置の選択肢を枠内の四隅に絞る（保存値は
                  1 つのまま。図全体に戻せば元の位置に戻る） */}
              {panels > 1 && (
                <>
                  <label style={styles.fieldRow}>
                    <span style={styles.fieldLabel}>{t("chart.legendScope")}</span>
                    <select
                      value={config.legendScope}
                      onChange={(e) => onChange({ legendScope: e.target.value as LegendScope })}
                      style={{ ...styles.select, flex: 1 }}
                    >
                      <option value="figure">{t("chart.legendScopeFigure")}</option>
                      <option value="panel">{t("chart.legendScopePanel")}</option>
                    </select>
                  </label>
                  <div style={styles.fieldHint}>{t("chart.legendScopeHint")}</div>
                </>
              )}
              <label style={styles.fieldRow}>
                <span style={styles.fieldLabel}>{t("chart.legendPosition")}</span>
                <select
                  value={
                    panels > 1 && config.legendScope === "panel"
                      ? legendPositionInsidePanel(config.legendPosition)
                      : config.legendPosition
                  }
                  onChange={(e) => onChange({ legendPosition: e.target.value as LegendPosition })}
                  style={{ ...styles.select, flex: 1 }}
                >
                  {LEGEND_POSITION_KEYS.filter(
                    ([value]) =>
                      !(panels > 1 && config.legendScope === "panel") || value.startsWith("inside-")
                  ).map(([value, key]) => (
                    <option key={value} value={value}>
                      {t(key as any)}
                    </option>
                  ))}
                </select>
              </label>
              <label style={styles.fieldRow}>
                <span style={styles.fieldLabel}>{t("chart.legendOrient")}</span>
                <span style={styles.segment}>
                  {(["horizontal", "vertical"] as const).map((orient) => {
                    const active = config.legendOrient === orient;
                    return (
                      <button
                        key={orient}
                        type="button"
                        onClick={() => onChange({ legendOrient: orient })}
                        style={{
                          ...styles.segmentButton,
                          ...(active ? styles.segmentButtonActive : {}),
                        }}
                      >
                        {orient === "horizontal"
                          ? t("chart.orientHorizontal")
                          : t("chart.orientVertical")}
                      </button>
                    );
                  })}
                </span>
              </label>
              {perPanelLegend && (
                <>
                  <label style={styles.fieldRow}>
                    <span style={styles.fieldLabel}>{t("chart.panelLegendCorner")}</span>
                    <select
                      value={editingPanel}
                      onChange={(e) => setEditingPanel(Number(e.target.value))}
                      style={{ ...styles.select, width: 76 }}
                      aria-label={t("chart.panelTarget")}
                    >
                      {Array.from({ length: panels }, (_, p) => (
                        <option key={p} value={p}>
                          {t("chart.panelName", { n: String(p + 1) })}
                        </option>
                      ))}
                    </select>
                    <select
                      value={override ?? ""}
                      onChange={(e) =>
                        onChange({
                          panelLegendPositions: withPanelLegendPosition(
                            config,
                            editingPanel,
                            e.target.value === "" ? null : (e.target.value as LegendPosition)
                          ).panelLegendPositions,
                        })
                      }
                      style={{ ...styles.select, flex: 1 }}
                    >
                      <option value="">{t("chart.followFigure")}</option>
                      {LEGEND_POSITION_KEYS.filter(([value]) => value.startsWith("inside-")).map(
                        ([value, key]) => (
                          <option key={value} value={value}>
                            {t(key as any)}
                          </option>
                        )
                      )}
                    </select>
                  </label>
                  <div style={styles.fieldHint}>{t("chart.panelLegendPositionHint")}</div>
                </>
              )}
            </>
          )}

          <div style={styles.sectionLabel}>{t("chart.frame")}</div>
          <label style={styles.checkRow}>
            <input
              type="checkbox"
              checked={config.showFrame}
              onChange={(e) => onChange({ showFrame: e.target.checked })}
            />
            {t("chart.show")}
          </label>

          {/* 記号は分割してはじめて意味を持つ（1 枚の図に (a) だけ振っても指す先が無い） */}
          {panels > 1 && (
            <>
              <div style={styles.sectionLabel}>{t("chart.panelLabels")}</div>
              <label style={styles.checkRow}>
                <input
                  type="checkbox"
                  checked={config.panels.showPanelLabels}
                  onChange={(e) => updatePanels({ showPanelLabels: e.target.checked })}
                />
                {t("chart.show")}
              </label>
              <div style={styles.fieldHint}>{t("chart.panelLabelsHint")}</div>
              {/* 左上にデータが通っていると記号が線に重なるので、段名と同じく四隅から選ぶ */}
              {config.panels.showPanelLabels && (
                <label style={styles.fieldRow}>
                  <span style={styles.fieldLabel}>{t("chart.panelLabelPosition")}</span>
                  <select
                    value={config.panels.labelPosition}
                    onChange={(e) =>
                      updatePanels({ labelPosition: e.target.value as StackLabelPosition })
                    }
                    style={{ ...styles.select, flex: 1 }}
                  >
                    <option value="top-left">{t("chart.panelPosTopLeft")}</option>
                    <option value="top-right">{t("chart.panelPosTopRight")}</option>
                    <option value="bottom-left">{t("chart.panelPosBottomLeft")}</option>
                    <option value="bottom-right">{t("chart.panelPosBottomRight")}</option>
                  </select>
                </label>
              )}
            </>
          )}

        </div>
        );
      })()}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  panel: {
    // 位置は呼び出し側の AnchoredPortal（body 直下・position:fixed）が決める。
    // 入れ物の高さが足りないときは、この panel が縮んで中の本文がスクロールする
    position: "relative",
    width: 300,
    // 画面に入るだけ高くする。440 固定だと詳細設定を開いた時点で必ずスクロールした
    maxHeight: "min(620px, calc(100vh - 96px))",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    borderRadius: 8,
    border: "1px solid var(--color-border-subtle)",
    // すりガラス: パネルはチャートに重なるので、下の図がうっすら透けて
    // 設定変更の結果を追える程度の透明度を持たせる
    background: "rgba(255, 255, 255, 0.85)",
    backdropFilter: "blur(10px)",
    WebkitBackdropFilter: "blur(10px)",
    boxShadow: "var(--shadow-2)",
    padding: 12,
    gap: 8,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexShrink: 0,
  },
  title: {
    fontSize: 13,
    fontWeight: 600,
    color: "var(--color-foreground)",
  },
  closeButton: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 22,
    height: 22,
    borderRadius: 6,
    border: "none",
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
  },
  tabBar: {
    display: "flex",
    gap: 4,
    flexShrink: 0,
  },
  tab: {
    padding: "3px 10px",
    fontSize: 12,
    borderRadius: 999,
    border: "none",
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  tabActive: {
    background: "var(--color-foreground)",
    color: "var(--color-surface)",
  },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    // 収まらないときだけ本文が送られる。見出しとタブは常に見えたままにする
    overflowY: "auto",
    minHeight: 0,
  },
  fieldNote: {
    fontSize: 11,
    color: "var(--color-text-tertiary)",
    whiteSpace: "nowrap" as const,
  },
  // 見出しはヒント文（tertiary）より濃く。同じ薄さだと見出しとして読めない
  sectionLabel: {
    marginTop: 8,
    fontSize: 11,
    fontWeight: 600,
    color: "var(--color-text-secondary)",
  },
  assignLabel: {
    marginTop: 4,
    fontSize: 11,
    color: "var(--color-text-tertiary)",
  },
  select: {
    width: "100%",
    padding: "4px 8px",
    fontSize: 13,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
  },
  input: {
    width: "100%",
    padding: "4px 8px",
    fontSize: 13,
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    outline: "none",
  },
  fieldRow: {
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  fieldLabel: {
    flexShrink: 0,
    width: 48,
    fontSize: 12,
    color: "var(--color-text-secondary)",
  },
  rangeDash: {
    color: "var(--color-text-tertiary)",
    fontSize: 12,
  },
  // 設定の下に添える注記（無効な理由・別の設定への案内）
  fieldHint: {
    fontSize: 11,
    lineHeight: 1.5,
    color: "var(--color-text-tertiary)",
  },
  checkRow: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 13,
    color: "var(--color-foreground)",
    cursor: "pointer",
  },
  groupList: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  // 参照先ごとのまとまり（ヘッダ + 系列行 + この参照先の系列追加）
  groupCard: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    padding: 8,
    borderRadius: 8,
    border: "1px solid var(--color-border)",
  },
  groupHeader: {
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  groupIcon: {
    display: "flex",
    flexShrink: 0,
    color: "var(--color-text-tertiary)",
  },
  groupTitleBlock: {
    flex: 1,
    minWidth: 0,
  },
  groupName: {
    fontSize: 13,
    fontWeight: 600,
    color: "var(--color-foreground)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  groupSummary: {
    fontSize: 11,
    color: "var(--color-text-tertiary)",
  },
  addSeriesInGroup: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    padding: "3px 8px",
    fontSize: 12,
    borderRadius: 6,
    border: "1px dashed var(--color-border)",
    background: "transparent",
    color: "var(--color-text-secondary)",
    cursor: "pointer",
  },
  seriesList: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  seriesItem: {
    display: "flex",
    flexDirection: "column",
  },
  seriesRow: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "3px 4px",
    borderRadius: 6,
  },
  seriesDetail: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    margin: "2px 0 6px 24px",
    padding: "8px 8px",
    borderRadius: 6,
    background: "var(--color-muted)",
  },
  swatch: {
    flexShrink: 0,
    width: 14,
    height: 10,
    borderRadius: 2,
  },
  seriesName: {
    flex: 1,
    fontSize: 13,
    color: "var(--color-foreground)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  seriesGone: {
    fontSize: 11,
    color: "var(--color-error, #c26356)",
  },
  // 系列名の後ろに添える種類タグ（チャート全体の種類を上書きしているときだけ）
  seriesTypeTag: {
    marginLeft: 6,
    padding: "0 5px",
    borderRadius: 4,
    background: "var(--color-surface-hover)",
    fontSize: 10,
    color: "var(--color-text-tertiary)",
  },
  iconButton: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 20,
    height: 20,
    borderRadius: 4,
    border: "none",
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
  },
  addSeriesButton: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    width: "100%",
    padding: "5px 0",
    marginTop: 8,
    fontSize: 12,
    borderRadius: 6,
    border: "none",
    background: "var(--color-foreground)",
    color: "var(--color-surface)",
    cursor: "pointer",
  },
  colorSwatchButton: {
    width: 16,
    height: 16,
    borderRadius: 4,
    border: "1px solid rgba(0,0,0,0.12)",
    cursor: "pointer",
    padding: 0,
  },
  segment: {
    display: "inline-flex",
    borderRadius: 6,
    border: "1px solid var(--color-border-subtle)",
    overflow: "hidden",
  },
  segmentButton: {
    padding: "2px 12px",
    fontSize: 12,
    border: "none",
    background: "var(--color-card)",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
  },
  segmentButtonActive: {
    background: "var(--color-foreground)",
    color: "var(--color-surface)",
  },
  emptyHint: {
    fontSize: 12,
    color: "var(--color-text-tertiary)",
    padding: "2px 4px",
  },
};

// MenuButton のポップオーバー（ボタン直下・8pt 格子）
const MENU_MAX_HEIGHT = 240;

const menuStyles: Record<string, React.CSSProperties> = {
  popoverUp: {
    top: "auto",
    bottom: "100%",
    marginTop: 0,
    marginBottom: 4,
  },
  popover: {
    position: "absolute",
    top: "100%",
    marginTop: 4,
    zIndex: 10,
    minWidth: 160,
    maxWidth: 280,
    maxHeight: MENU_MAX_HEIGHT,
    overflowY: "auto",
    padding: 4,
    borderRadius: 8,
    border: "1px solid var(--color-border)",
    background: "var(--color-surface)",
    boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
    textAlign: "left",
  },
  heading: {
    padding: "4px 8px",
    fontSize: 11,
    fontWeight: 600,
    color: "var(--color-text-tertiary)",
  },
  separator: {
    height: 1,
    margin: "4px 0",
    background: "var(--color-border)",
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    width: "100%",
    padding: "4px 8px",
    fontSize: 13,
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-foreground)",
    cursor: "pointer",
    textAlign: "left",
  },
  itemDisabled: {
    color: "var(--color-text-tertiary)",
    cursor: "default",
  },
  check: {
    display: "flex",
    width: 12,
    flexShrink: 0,
  },
  itemLabel: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
};
