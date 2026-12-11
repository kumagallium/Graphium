// チャートの注釈の編集（図の上の重ね描き）
//
// 画像の注釈の部品（ImageAnnotationLayer）を、描き始めた枠のプロット枠ぴったりに重ねる。
// 部品は比率（枠に対する 0〜1）で動くので、ここで「データ座標 ↔ 比率」を行き来する:
// - 始めるとき: その枠の注釈を ECharts の convertToPixel で画面の位置にし、比率にして渡す
// - 受けるとき: 比率を convertFromPixel（項目の軸は自前の線形）でデータ座標に戻して保存する
// 保存は、ドラッグ中に毎回書かないようまとめる（ポインタを離したとき・それ以外は短い遅延の後）。
// 編集中は図の側の注釈の描画を外す（buildChart の editingAnnotationPanel）ので二重にならない。

import { useEffect, useMemo, useRef, useState } from "react";
import { LocaleProvider, t } from "../../i18n";
import { ImageAnnotationLayer } from "../../features/image-annotations/ImageAnnotationLayer";
import {
  annotationsToItems,
  collectSnapCandidates,
  createProjection,
  itemsToAnnotations,
  nearestCandidate,
  snapArrowTips,
  type AnnotationPanel,
  type ChartAnnotation,
  type ConvertChart,
} from "./chart-annotations";
import type { ImageAnnotation } from "../../features/image-annotations/types";
import { TINT_OPACITY } from "../../features/image-annotations/geometry";
import type { ChartMark, ChartMarkKind } from "./chart-config";
import { ChartMarksPopover } from "./chart-marks-popover";
import { placedMark } from "./chart-mark-place";

/** 連続した変更をまとめて保存するまでの待ち(ms)。ポインタを離したときはすぐ保存する */
const SAVE_DELAY_MS = 300;
/** 上に出せるツールバーの高さ(px)。プロット枠の上にこれだけ余白が無ければ枠の中の左上に出す */
const TOOLBAR_ROOM_PX = 44;

export function ChartAnnotationEditor({
  chart,
  panels,
  panelIndex,
  annotations,
  series,
  onSave,
  onPanelChange,
  onExit,
  marks,
  rightAxisInUse = false,
  onMarksChange,
}: {
  chart: ConvertChart;
  /** buildChart が組んだ枠ごとの情報（図に反映済みのもの） */
  panels: AnnotationPanel[];
  panelIndex: number;
  /** 編集を始めた時点の注釈の全体（ほかの枠のものも含む） */
  annotations: ChartAnnotation[];
  /** option の系列（矢印の先の吸い付き先を読む） */
  series: readonly unknown[];
  /** 保存する注釈の全体 */
  onSave: (next: ChartAnnotation[]) => void;
  onPanelChange: (p: number) => void;
  onExit: () => void;
  /** このチャートの目印。渡さなければ「目印」ボタンは出さない */
  marks?: ChartMark[];
  rightAxisInUse?: boolean;
  /** 目印の保存（欄の中で即保存。注釈の「元に戻す」には乗らない） */
  onMarksChange?: (marks: ChartMark[]) => void;
}) {
  const panel = panels[panelIndex];
  const proj = useMemo(() => (panel ? createProjection(chart, panel) : null), [chart, panel]);

  // 編集中の注釈（データ座標。これが正で、部品に渡す比率はここから毎回求める）
  const [local, setLocal] = useState<ChartAnnotation[]>(annotations);
  const localRef = useRef(local);
  // 最後に保存した（または始めた）注釈。矢印の先だけを動かしたかの比較に使う
  const savedRef = useRef(annotations);
  const pendingRef = useRef<ChartAnnotation[] | null>(null);
  const timerRef = useRef<number | null>(null);

  const items = useMemo(
    () => (panel && proj ? annotationsToItems(local, panelIndex, proj, panel.grid).items : []),
    [local, panelIndex, panel, proj]
  );

  // タイマー・イベントから最新の値を読むための写し
  const latest = useRef({ panel, proj, series, onSave, onExit, panelIndex });
  latest.current = { panel, proj, series, onSave, onExit, panelIndex };

  const flush = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    const { panel: pn, proj: pj, series: sr, onSave: save } = latest.current;
    if (!pending || !pn || !pj) return;
    // 矢印の先は、近くにデータ点があれば吸い付ける（新しく描いた矢印・先だけを動かした矢印）
    let candidates: ReturnType<typeof collectSnapCandidates> | null = null;
    const snapped = snapArrowTips(pending, savedRef.current, (a) => {
      const px = pj.toPx(a.to);
      if (!px) return null;
      candidates ??= collectSnapCandidates(sr, pn, pj);
      return nearestCandidate(px.x, px.y, candidates)?.point ?? null;
    });
    const changed = snapped.some((a, i) => a !== pending[i]);
    if (changed) {
      localRef.current = snapped;
      setLocal(snapped);
    }
    savedRef.current = snapped;
    try {
      save(snapped);
    } catch (err) {
      // ブロックが消えた後の保存など。編集を止めない
      console.warn("[chart] failed to save annotations", err);
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const onChange = (next: ImageAnnotation[]) => {
    const { panel: pn, proj: pj, panelIndex: p } = latest.current;
    if (!pn || !pj) return;
    const merged = itemsToAnnotations(next, p, localRef.current, pj, pn.grid);
    localRef.current = merged;
    setLocal(merged);
    pendingRef.current = merged;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => flushRef.current(), SAVE_DELAY_MS);
  };

  // ポインタを離したら保存する（部品の操作の確定を、ここで拾う）
  useEffect(() => {
    const onUp = () => flushRef.current();
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  // 終えるとき・枠を切り替えるときに、待っている保存を済ませる
  useEffect(() => () => flushRef.current(), []);

  // 「クリックで置く」: 置く種類（null は置いていない）と、ドラッグ中の範囲（枠の左上からの px）
  const [placing, setPlacing] = useState<ChartMarkKind | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  useEffect(() => {
    if (placing === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setPlacing(null);
      setDrag(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [placing]);

  // 図の外を押したら終える（設定ボタンの並び = data-chart-ui は、ボタン自身が切り替えるので除く）
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      const host = rootRef.current?.closest("[data-chart-canvas]");
      if (host?.contains(target)) return;
      if (target.closest?.("[data-chart-ui]")) return;
      // 文字入力の確定（blur）を先に済ませてから終える
      latest.current.onExit();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);

  if (!panel) return null;
  const { grid } = panel;
  const switcher =
    panels.length > 1 ? (
      <div role="group" aria-label={t("chart.annotationPanels")} className="inline-flex items-center gap-0.5">
        {panels.map((_, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === panelIndex}
            onClick={() => {
              flushRef.current();
              onPanelChange(i);
            }}
            className={`inline-flex h-8 items-center justify-center rounded-md px-2 text-xs transition-colors ${
              i === panelIndex ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-surface-hover"
            }`}
          >
            {t("chart.annotationPanel", { n: String(i + 1) })}
          </button>
        ))}
      </div>
    ) : undefined;

  const isBand = placing?.endsWith("-band") ?? false;
  const isX = placing?.startsWith("x-") ?? false;
  // 置く位置（枠の左上からの px）を、データの値から目印にして保存する
  const place = (d: { x0: number; y0: number; x1: number; y1: number }) => {
    if (!placing || !proj || !marks || !onMarksChange) return;
    const a = proj.fromPx(d.x0 + grid.left, d.y0 + grid.top);
    const b = isBand ? proj.fromPx(d.x1 + grid.left, d.y1 + grid.top) : null;
    if (!a || (isBand && !b)) return;
    const mark = placedMark(
      placing,
      a,
      b,
      { categories: panel.categories, time: panel.xTime === true },
      panels.length > 1 ? panelIndex : undefined
    );
    // 帯は短いドラッグ（同じ値）では作らない。そのまま置き直せる
    if (!mark) return;
    onMarksChange([...marks, mark]);
    setPlacing(null);
  };
  const lead = (
    <>
      {marks && onMarksChange && (
        <ChartMarksPopover
          marks={marks}
          panelCount={panels.length}
          rightAxisInUse={rightAxisInUse}
          onChange={onMarksChange}
          onPlace={(k) => {
            flushRef.current();
            setPlacing(k);
          }}
        />
      )}
      {switcher}
    </>
  );

  return (
    <div
      ref={rootRef}
      // 印刷・PDF 書き出しは data-chart-ui を消す（編集の重ね描きを書き出しに残さない）
      data-chart-ui="true"
      data-chart-annotation-editor
      style={{ position: "absolute", left: grid.left, top: grid.top, width: grid.width, height: grid.height, zIndex: 15 }}
    >
      {/* BlockNote のブロックは React の外で描かれることがあるので、翻訳の Context を自前で用意する */}
      <LocaleProvider>
        <ImageAnnotationLayer
          items={items}
          editing
          onChange={onChange}
          onExitEditing={() => latest.current.onExit()}
          // ツールバーはチャート全体の左上の、さらに上に 1 行で出す（画像の注釈と同じく、図の上に浮かせる）。
          // 描画枠の幅に合わせると狭い図で 2 行に折り返し、凡例やチャートのボタンに重なるため
          toolbarOffset={{ left: -grid.left, top: -grid.top - TOOLBAR_ROOM_PX - 6 }}
          toolbarLead={marks && onMarksChange ? lead : switcher}
          // スケールバーは画像の注釈だけの種類（チャートの注釈には変換できない）
          allowScalebar={false}
        />
      </LocaleProvider>
      {placing !== null && (
        <div
          data-chart-mark-place
          style={{ position: "absolute", inset: 0, zIndex: 20, cursor: "crosshair", touchAction: "none" }}
          onPointerDown={(e) => {
            if ((e.target as Element).closest("button")) return;
            const r = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - r.left;
            const y = e.clientY - r.top;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setDrag({ x0: x, y0: y, x1: x, y1: y });
          }}
          onPointerMove={(e) => {
            if (!drag) return;
            const r = e.currentTarget.getBoundingClientRect();
            setDrag({ ...drag, x1: e.clientX - r.left, y1: e.clientY - r.top });
          }}
          onPointerUp={(e) => {
            if (!drag) return;
            const r = e.currentTarget.getBoundingClientRect();
            const d = { ...drag, x1: e.clientX - r.left, y1: e.clientY - r.top };
            setDrag(null);
            place(d);
          }}
        >
          {/* 置く前の見え方（線は押した位置、帯はドラッグの範囲） */}
          {drag && (
            <div
              style={{
                position: "absolute",
                pointerEvents: "none",
                ...(isBand
                  ? isX
                    ? { left: Math.min(drag.x0, drag.x1), width: Math.abs(drag.x1 - drag.x0), top: 0, bottom: 0 }
                    : { top: Math.min(drag.y0, drag.y1), height: Math.abs(drag.y1 - drag.y0), left: 0, right: 0 }
                  : isX
                    ? { left: drag.x1, width: 0, top: 0, bottom: 0, borderLeft: "1px dashed var(--color-foreground)" }
                    : { top: drag.y1, height: 0, left: 0, right: 0, borderTop: "1px dashed var(--color-foreground)" }),
                ...(isBand ? { background: `color-mix(in srgb, var(--color-foreground) ${Math.round(TINT_OPACITY * 100)}%, transparent)` } : {}),
              }}
            />
          )}
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: 6,
              transform: "translateX(-50%)",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "3px 8px",
              borderRadius: 6,
              border: "1px solid var(--color-border)",
              background: "var(--color-card)",
              fontSize: 12,
              whiteSpace: "nowrap",
            }}
          >
            {t("chart.markPlaceHint")}
            <button
              type="button"
              onClick={() => {
                setPlacing(null);
                setDrag(null);
              }}
              style={{ fontSize: 12, textDecoration: "underline", background: "transparent", border: "none", cursor: "pointer" }}
            >
              {t("chart.markPlaceCancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
