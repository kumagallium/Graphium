// 手書きを書く画面（試作）
//
// 画面いっぱいの白い紙に、ペン（Apple Pencil・スタイラス）・指・マウスで書く。
// 「ノートに入れる」で、筆跡のまわりを切り出した PNG を呼び出し側へ渡す。
//
// - 外側を押しても閉じない（手のひらが当たって書いたものを失わないため）。閉じるのはボタンだけ
// - ペンで 1 度でも書いたら、そのあとの指は無視する（手のひらの跡を付けない）
// - 書く面は画面に収まる 1 枚（スクロールしない）。広げる操作はまだ無い

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eraser, PenLine, Redo2, Trash2, Undo2 } from "lucide-react";
import { Button, ExperimentalMark, IconButton } from "../../ui";
import { cn } from "@/lib/utils";
import { t, useLocaleSubscription } from "../../i18n";
import { eraseAt, isTooClose, normalizePressure, type InkStroke } from "./ink-model";
import { drawStrokeIncrement, finishStroke, redrawAll, strokesToPngBlob } from "./ink-render";

/** width・height は画像の画素数、cssWidth は書いたときの見た目の幅（px） */
export type InkPadResult = { blob: Blob; width: number; height: number; cssWidth: number };

type InkPadProps = {
  open: boolean;
  /** 書いたものを捨てて閉じる */
  onClose: () => void;
  /** 「ノートに入れる」。失敗は reject（画面は開いたまま、知らせを出す） */
  onDone: (result: InkPadResult) => Promise<void> | void;
};

type Tool = "pen" | "eraser";

// インクの色は「紙に書いた色」で、画面の明暗に合わせて変えない（書き出した画像と同じ色で見せる）
const INK_COLORS = [
  { id: "black", value: "#1f2328", labelKey: "ink.colorBlack" },
  { id: "red", value: "#c0392b", labelKey: "ink.colorRed" },
  { id: "blue", value: "#1f5fbf", labelKey: "ink.colorBlue" },
] as const;

const PEN_WIDTHS = [
  { id: "fine", value: 2.2, labelKey: "ink.widthFine" },
  { id: "bold", value: 4.5, labelKey: "ink.widthBold" },
] as const;

const ERASER_RADIUS = 10;

export function InkPad({ open, onClose, onDone }: InkPadProps) {
  useLocaleSubscription();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  // 筆跡は ref に持つ（1 点ごとに React を描き直さない）。ボタンの活性だけ state に写す
  const strokesRef = useRef<readonly InkStroke[]>([]);
  const redoRef = useRef<InkStroke[][]>([]);
  const undoRef = useRef<(readonly InkStroke[])[]>([]);
  const activeRef = useRef<{
    pointerId: number;
    pointerType: string;
    stroke: InkStroke | null;
    erasedFrom: readonly InkStroke[] | null;
  } | null>(null);
  const penSeenRef = useRef(false);
  const sizeRef = useRef({ width: 0, height: 0 });
  const [counts, setCounts] = useState({ strokes: 0, undo: 0, redo: 0 });
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(INK_COLORS[0].value);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[0].value);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // 1 度でも紙に触れたら、案内の文を消す（書いている線に重ならないように）
  const [touched, setTouched] = useState(false);

  // ボタンの活性は「ある・ない」だけで決まるので 0/1 で持つ。本数のまま持つと 1 画ごとに
  // ツールバーを作り直し、書き始め・書き終わりのたびに引っかかる
  const syncCounts = useCallback(() => {
    const next = {
      strokes: Math.min(1, strokesRef.current.length),
      undo: Math.min(1, undoRef.current.length),
      redo: Math.min(1, redoRef.current.length),
    };
    setCounts((prev) =>
      prev.strokes === next.strokes && prev.undo === next.undo && prev.redo === next.redo ? prev : next,
    );
  }, []);

  // 書き味の計測（実機で原因を切り分けるため。題を 3 回押すと表示する）
  const statsRef = useRef({ penDown: 0, penCancel: 0, palmIgnored: 0, moves: 0, samples: 0, maxGapMs: 0, lastMoveAt: 0 });
  const [statsText, setStatsText] = useState<string | null>(null);
  const titleTapsRef = useRef({ count: 0, at: 0 });
  const formatStats = useCallback(() => {
    const s = statsRef.current;
    const perEvent = s.moves > 0 ? (s.samples / s.moves).toFixed(1) : "-";
    return `pen ${s.penDown} / cancel ${s.penCancel} / palm ${s.palmIgnored} / samples per event ${perEvent} / max gap ${Math.round(s.maxGapMs)} ms`;
  }, []);
  const onTitleTap = () => {
    const now = Date.now();
    const taps = titleTapsRef.current;
    taps.count = now - taps.at < 600 ? taps.count + 1 : 1;
    taps.at = now;
    if (taps.count < 3) return;
    taps.count = 0;
    setStatsText((prev) => (prev === null ? formatStats() : null));
  };

  const context = useCallback(() => canvasRef.current?.getContext("2d") ?? null, []);

  /**
   * 紙を塗り直して、筆跡をぜんぶ描く。書いている途中の線も描く
   * （途中で画面の大きさが変わって描き直しになっても、書きかけが消えないように）
   */
  const paint = useCallback((ctx: CanvasRenderingContext2D) => {
    redrawAll(ctx, strokesRef.current, sizeRef.current);
    const writing = activeRef.current?.stroke;
    if (writing) drawStrokeIncrement(ctx, writing, 0);
  }, []);

  // 紙の上のタッチの既定の動作（長押しの選択・拡大鏡・スクロール）を止める。
  // 置いた手のひらがこれらを起こすと、書いているペンの線が OS に取り消されて途切れる。
  // React の touch の受け手は preventDefault が効かない（passive）ので、じかに付ける
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stop = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    const names = ["touchstart", "touchmove", "touchend", "gesturestart", "selectstart"] as const;
    for (const name of names) canvas.addEventListener(name, stop, { passive: false });
    return () => {
      for (const name of names) canvas.removeEventListener(name, stop);
    };
  }, [open]);

  const repaint = useCallback(() => {
    const ctx = context();
    if (ctx) paint(ctx);
  }, [context, paint]);

  /** 筆跡の列を入れ替える（取り消しの履歴に今の列を積む） */
  const commit = useCallback(
    (next: readonly InkStroke[], previous: readonly InkStroke[] = strokesRef.current) => {
      undoRef.current.push(previous);
      redoRef.current = [];
      strokesRef.current = next;
      syncCounts();
    },
    [syncCounts],
  );

  // 開くたびに白紙から始める
  useEffect(() => {
    if (!open) return;
    strokesRef.current = [];
    undoRef.current = [];
    redoRef.current = [];
    activeRef.current = null;
    penSeenRef.current = false;
    setTool("pen");
    setConfirmDiscard(false);
    setSaving(false);
    setError("");
    setTouched(false);
    syncCounts();
    // スラッシュメニューを打ったあとのキーボードを、先に引っ込める。出たままだと、書き始めた瞬間に
    // 引っ込んで画面の大きさが変わり、紙の描き直しが書いている最中に走る（iPad）
    const focused = document.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
  }, [open, syncCounts]);

  // 書く面の大きさにキャンバスを合わせる（画素は devicePixelRatio 倍。座標は CSS px のまま使う）
  useLayoutEffect(() => {
    if (!open) return;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!surface || !canvas) return;
    const fit = () => {
      const rect = surface.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      // 大きさが同じなら触らない（width・height を入れ直すだけでキャンバスは消える）
      if (canvas.width === pixelWidth && canvas.height === pixelHeight && sizeRef.current.width === width) return;
      sizeRef.current = { width, height };
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      paint(ctx);
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(surface);
    return () => observer?.disconnect();
  }, [open, paint]);

  const pointOf = (event: { clientX: number; clientY: number; pointerType: string; pressure: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      p: normalizePressure(event.pointerType, event.pressure),
    };
  };

  const eraseHere = (x: number, y: number) => {
    const next = eraseAt(strokesRef.current, x, y, ERASER_RADIUS);
    if (next === strokesRef.current) return;
    strokesRef.current = next;
    repaint();
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (saving) return;
    if (event.pointerType === "pen") penSeenRef.current = true;
    // ペンで書き始めたあとの指は手のひらとみなして無視する
    if (event.pointerType === "touch" && penSeenRef.current) {
      event.preventDefault();
      statsRef.current.palmIgnored += 1;
      return;
    }
    if (event.pointerType === "pen") {
      statsRef.current.penDown += 1;
      statsRef.current.lastMoveAt = 0;
    }
    const current = activeRef.current;
    if (current) {
      // 先に置いた手のひら（指）が線を書きかけているところへペンが来たら、手のひらの線を捨ててペンで書く。
      // それ以外（2 本目の指など）は無視する
      if (!(event.pointerType === "pen" && current.pointerType === "touch")) return;
      if (current.erasedFrom) strokesRef.current = current.erasedFrom;
      activeRef.current = null;
      repaint();
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setError("");
    setTouched(true);
    const pt = pointOf(event);
    if (tool === "eraser") {
      activeRef.current = { pointerId: event.pointerId, pointerType: event.pointerType, stroke: null, erasedFrom: strokesRef.current };
      eraseHere(pt.x, pt.y);
      return;
    }
    const stroke: InkStroke = { color, width: penWidth, points: [pt] };
    activeRef.current = { pointerId: event.pointerId, pointerType: event.pointerType, stroke, erasedFrom: null };
    const ctx = context();
    if (ctx) drawStrokeIncrement(ctx, stroke, 0);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    // 1 フレームにまとめられた途中の点も拾う（速く書いたときに線が角ばらない）
    const native = event.nativeEvent;
    const events = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const samples = events.length > 0 ? events : [native];
    if (active.pointerType === "pen") {
      const stats = statsRef.current;
      const now = performance.now();
      if (stats.lastMoveAt > 0) stats.maxGapMs = Math.max(stats.maxGapMs, now - stats.lastMoveAt);
      stats.lastMoveAt = now;
      stats.moves += 1;
      stats.samples += samples.length;
    }
    if (!active.stroke) {
      for (const sample of samples) {
        const pt = pointOf(sample);
        eraseHere(pt.x, pt.y);
      }
      return;
    }
    const pts = active.stroke.points;
    const from = pts.length;
    for (const sample of samples) {
      const pt = pointOf(sample);
      if (!isTooClose(pts[pts.length - 1], pt)) pts.push(pt);
    }
    if (pts.length === from) return;
    const ctx = context();
    if (ctx) drawStrokeIncrement(ctx, active.stroke, from);
  };

  const endPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    activeRef.current = null;
    if (active.pointerType === "pen") {
      if (event.type === "pointercancel") statsRef.current.penCancel += 1;
      setStatsText((prev) => (prev === null ? prev : formatStats()));
    }
    // 指の線を OS が取り消した（手のひらと判定した・システムの操作に取られた）ときは、その線を残さない。
    // ペンの線は取り消されても、書いたところまでを残す
    if (event.type === "pointercancel" && active.pointerType === "touch") {
      if (active.erasedFrom) strokesRef.current = active.erasedFrom;
      repaint();
      return;
    }
    if (active.stroke) {
      const ctx = context();
      if (ctx) finishStroke(ctx, active.stroke);
      commit([...strokesRef.current, active.stroke]);
      return;
    }
    // 消しゴム: 1 回のなぞりで消した分を、取り消し 1 回で戻せるようにまとめて積む
    if (active.erasedFrom && active.erasedFrom !== strokesRef.current) {
      commit(strokesRef.current, active.erasedFrom);
    }
  };

  const undo = () => {
    const previous = undoRef.current.pop();
    if (!previous) return;
    redoRef.current.push([...strokesRef.current]);
    strokesRef.current = previous;
    repaint();
    syncCounts();
  };

  const redo = () => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(strokesRef.current);
    strokesRef.current = next;
    repaint();
    syncCounts();
  };

  const clearAll = () => {
    if (strokesRef.current.length === 0) return;
    commit([]);
    repaint();
  };

  const requestClose = () => {
    if (saving) return;
    if (strokesRef.current.length > 0) setConfirmDiscard(true);
    else onClose();
  };

  const done = async () => {
    if (saving || strokesRef.current.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const result = await strokesToPngBlob(strokesRef.current, sizeRef.current);
      if (!result) throw new Error("no image");
      await onDone(result);
    } catch {
      // 書いたものは残したまま、もう一度押せるようにする
      setError(t("ink.saveFailed"));
      setSaving(false);
    }
  };

  if (!open) return null;

  const hasStrokes = counts.strokes > 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex flex-col bg-background"
      // 置いた手のひらは「長押し」になる。選択やメニューが立ち上がると、書いているペンが取り消される
      style={{ userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
      data-modal-portal="true"
      role="dialog"
      aria-modal="true"
      aria-label={t("ink.title")}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground" onClick={onTitleTap}>
          {t("ink.title")}
          <ExperimentalMark />
        </h2>
        {statsText !== null && (
          <span className="text-xs text-muted-foreground" data-testid="ink-stats">
            {statsText}
          </span>
        )}
        <div className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        <div className="flex items-center gap-1" role="group" aria-label={t("ink.tools")}>
          <IconButton
            aria-label={t("ink.pen")}
            tooltip={t("ink.pen")}
            aria-pressed={tool === "pen"}
            className={cn(tool === "pen" && "bg-accent text-accent-foreground")}
            onClick={() => setTool("pen")}
          >
            <PenLine />
          </IconButton>
          <IconButton
            aria-label={t("ink.eraser")}
            tooltip={t("ink.eraser")}
            aria-pressed={tool === "eraser"}
            className={cn(tool === "eraser" && "bg-accent text-accent-foreground")}
            onClick={() => setTool("eraser")}
          >
            <Eraser />
          </IconButton>
        </div>
        <div className="flex items-center gap-1.5" role="group" aria-label={t("ink.color")}>
          {INK_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-label={t(c.labelKey)}
              aria-pressed={tool === "pen" && color === c.value}
              data-tooltip={t(c.labelKey)}
              onClick={() => {
                setColor(c.value);
                setTool("pen");
              }}
              className={cn(
                "h-6 w-6 rounded-full border border-border transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tool === "pen" && color === c.value && "ring-2 ring-primary ring-offset-2 ring-offset-background",
              )}
              style={{ backgroundColor: c.value }}
            />
          ))}
        </div>
        <div className="flex items-center gap-1" role="group" aria-label={t("ink.width")}>
          {PEN_WIDTHS.map((w) => (
            <button
              key={w.id}
              type="button"
              aria-label={t(w.labelKey)}
              aria-pressed={tool === "pen" && penWidth === w.value}
              data-tooltip={t(w.labelKey)}
              onClick={() => {
                setPenWidth(w.value);
                setTool("pen");
              }}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tool === "pen" && penWidth === w.value && "bg-accent",
              )}
            >
              <span className="block rounded-full bg-current" style={{ width: 16, height: w.value }} />
            </button>
          ))}
        </div>
        <div className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        <IconButton aria-label={t("ink.undo")} tooltip={t("ink.undo")} disabled={counts.undo === 0} onClick={undo}>
          <Undo2 />
        </IconButton>
        <IconButton aria-label={t("ink.redo")} tooltip={t("ink.redo")} disabled={counts.redo === 0} onClick={redo}>
          <Redo2 />
        </IconButton>
        <IconButton aria-label={t("ink.clear")} tooltip={t("ink.clear")} disabled={!hasStrokes} onClick={clearAll}>
          <Trash2 />
        </IconButton>
        <div className="ml-auto flex items-center gap-2">
          {error && (
            <span className="text-xs text-destructive" role="alert">
              {error}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={requestClose} disabled={saving}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" onClick={done} disabled={!hasStrokes || saving}>
            {saving ? t("ink.saving") : t("ink.done")}
          </Button>
        </div>
      </div>
      {confirmDiscard && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2 text-xs text-foreground" role="alert">
          <span>{t("ink.discardConfirm")}</span>
          <Button variant="destructive" size="sm" onClick={onClose}>
            {t("ink.discard")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setConfirmDiscard(false)}>
            {t("ink.keepWriting")}
          </Button>
        </div>
      )}
      {/* 紙は画面の明暗に関係なく白。書き出した画像と同じ見た目にする */}
      <div ref={surfaceRef} className="relative min-h-0 flex-1 overflow-hidden" style={{ backgroundColor: "#ffffff" }}>
        <canvas
          ref={canvasRef}
          data-testid="ink-canvas"
          className="absolute left-0 top-0 block"
          style={{ touchAction: "none", cursor: tool === "eraser" ? "cell" : "crosshair", userSelect: "none", WebkitUserSelect: "none" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onContextMenu={(event) => event.preventDefault()}
        />
        {!hasStrokes && !touched && (
          <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm" style={{ color: "#8a8f98" }}>
            {t("ink.emptyHint")}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
