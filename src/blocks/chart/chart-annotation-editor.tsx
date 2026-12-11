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
          toolbarLead={switcher}
          // スケールバーは画像の注釈だけの種類（チャートの注釈には変換できない）
          allowScalebar={false}
        />
      </LocaleProvider>
    </div>
  );
}
