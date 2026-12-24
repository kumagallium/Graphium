// 手書きの紙（キャンバス 1 枚）。ペン・指・マウスの動きを受けて線を描く。
//
// ノートの中の手書きの欄（blocks/ink）が使う。道具の選択（ペン・消しゴム・色・太さ）は親が持ち、
// ここは「書く・消す・取り消す」と、指で送る動きだけを受け持つ。
//
// 役割の分け方（iPad）: ペンは書く、指は送る。1 度でもペンを使った端末では、紙の上の指は
// 書かずにノートを送る（置いた手のひらの跡も付かない）。ペンをまだ使っていない端末
// （指やマウスだけの環境）では、指・マウスで書ける。

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from "react";
import {
  clampZoom,
  distanceBetween,
  eraseAt,
  maxZoomFor,
  paperHeightFor,
  isTooClose,
  normalizePressure,
  type InkPoint,
  type InkStroke,
} from "./ink-model";
import { drawStrokeIncrement, finishStroke, redrawAll } from "./ink-render";

export type InkTool = "pen" | "eraser";

export type InkSurfaceState = { strokes: readonly InkStroke[]; canUndo: boolean; canRedo: boolean };

export type InkSurfaceHandle = {
  undo: () => void;
  redo: () => void;
  getStrokes: () => readonly InkStroke[];
  /** 紙の大きさ（紙の単位。等倍なら CSS px と同じ） */
  getSize: () => { width: number; height: number };
};

type Props = {
  /** 外から入れる筆跡（読み込み・ノート側の取り消し）。同じ配列なら何もしない */
  strokes: readonly InkStroke[];
  /** 紙の高さ（紙の単位。等倍なら CSS px）。幅は親の幅いっぱい */
  height: number;
  /** 紙の縮尺（1 が等倍。小さいほど広い紙が欄に収まる） */
  zoom?: number;
  /** 2 本の指でつまんで縮尺を変え終えたとき */
  onZoom?: (zoom: number) => void;
  /** 見た目の高さの下限（CSS px）。画面いっぱいに広げたとき、紙を画面の高さまで伸ばす */
  minViewHeight?: number;
  tool: InkTool;
  color: string;
  penWidth: number;
  /** 読むだけ（書けない・消せない） */
  readOnly?: boolean;
  /** 筆跡が変わるたび（1 画書いた・消した・取り消した） */
  onChange: (state: InkSurfaceState) => void;
  /** 書き味の計測（実機で原因を切り分けるため）。渡された入れ物に数を足していく */
  stats?: InkStats;
  /**
   * ペンを使ったことがある端末でも、指で書く（ペンを忘れた・人の端末を借りた）。
   * この間、ノートを送るのは 2 本の指（つまむ動きと一緒に、指の真ん中の動きで送る）
   */
  fingerDraws?: boolean;
  /** ペンが紙に触れたとき（親が「指で書く」を戻す・切り替えを出すのに使う） */
  onPen?: () => void;
};

/** ペンの回数・OS に取り消された回数・指で送った回数・動きの知らせ 1 回あたりの点の数・知らせが途絶えた最長の時間 */
export type InkStats = { penDown: number; penCancel: number; fingerScroll: number; moves: number; samples: number; maxGapMs: number; lastMoveAt: number };
export const newInkStats = (): InkStats => ({ penDown: 0, penCancel: 0, fingerScroll: 0, moves: 0, samples: 0, maxGapMs: 0, lastMoveAt: 0 });
export function formatInkStats(s: InkStats): string {
  const perEvent = s.moves > 0 ? (s.samples / s.moves).toFixed(1) : "-";
  return `pen ${s.penDown} / cancel ${s.penCancel} / finger ${s.fingerScroll} / samples per event ${perEvent} / max gap ${Math.round(s.maxGapMs)} ms`;
}

const ERASER_RADIUS = 10;
const PEN_SEEN_KEY = "graphium.ink.penSeen";

// 「この端末でペンを使ったことがあるか」。使ったことがあれば、紙の上の指は送る動きにする。
// 開き直しても覚えておく（最初の 1 画より前に指で送ろうとして、線を引いてしまわないように）
let penSeen: boolean | null = null;
export function hasPenBeenSeen(): boolean {
  if (penSeen === null) {
    try {
      penSeen = window.localStorage.getItem(PEN_SEEN_KEY) === "1";
    } catch {
      penSeen = false;
    }
  }
  return penSeen;
}
// 「ペンを使った」に変わったことを知らせる先（右下の道具が、ペンを出すかどうかを決めるのに聞く）
const penSeenListeners = new Set<() => void>();
function subscribePenSeen(listener: () => void) {
  penSeenListeners.add(listener);
  return () => {
    penSeenListeners.delete(listener);
  };
}
/** 「この端末でペンを使ったことがあるか」を、変わったら描き直す形で読む */
export function usePenSeen(): boolean {
  return useSyncExternalStore(subscribePenSeen, hasPenBeenSeen, () => false);
}
function markPenSeen() {
  if (penSeen) return;
  penSeen = true;
  try {
    window.localStorage.setItem(PEN_SEEN_KEY, "1");
  } catch {
    // 覚えられなくても、この起動の間は効く
  }
  penSeenListeners.forEach((listener) => listener());
}
/** テスト用: 覚えた「ペンを使った」を忘れる */
export function __resetPenSeenForTest() {
  penSeen = false;
  penSeenListeners.forEach((listener) => listener());
  try {
    window.localStorage.removeItem(PEN_SEEN_KEY);
  } catch {
    // 何もしない
  }
}

/** 縦に送れるいちばん近い親（無ければページ全体） */
function scrollParentOf(el: HTMLElement): HTMLElement {
  let node = el.parentElement;
  while (node) {
    const overflowY = getComputedStyle(node).overflowY;
    // 画面いっぱいのときの紙の入れ物。中身が収まっていても、ここで止める
    // （外へ抜けると、ページごと送られて、上の道具の列が画面の外へ出る）
    if (node.hasAttribute("data-ink-scroll")) return node;
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

type Active =
  | { kind: "draw"; pointerId: number; pointerType: string; stroke: InkStroke }
  | { kind: "erase"; pointerId: number; pointerType: string; erasedFrom: readonly InkStroke[] }
  | { kind: "scroll"; pointerId: number; pointerType: string; lastY: number; target: HTMLElement }
  // 2 本の指でつまむ（紙の縮尺を変える）。pointerId は 1 本目
  // 「指で書く」の間は、2 本の指の真ん中の動きでノートも送る（lastMidY・target があるとき）
  | {
      kind: "pinch";
      pointerId: number;
      pointerType: string;
      otherId: number;
      startDistance: number;
      startZoom: number;
      max: number;
      pan: { lastMidY: number; target: HTMLElement } | null;
    };

export const InkSurface = forwardRef<InkSurfaceHandle, Props>(function InkSurface(
  { strokes, height, zoom = 1, onZoom, minViewHeight = 0, tool, color, penWidth, readOnly = false, onChange, stats, fingerDraws = false, onPen },
  ref,
) {
  // つまんでいる間は、ここで持つ縮尺で描く。指を離したら親へ知らせ、親の値（zoom）に戻る
  const [pinchZoom, setPinchZoom] = useState<number | null>(null);
  const viewZoom = pinchZoom ?? zoom;
  const zoomRef = useRef(viewZoom);
  zoomRef.current = viewZoom;
  const paperHeight = Math.max(paperHeightFor(height, viewZoom), Math.ceil(minViewHeight / viewZoom));
  const viewHeight = Math.round(paperHeight * viewZoom);
  // 紙に触れている指の位置（つまむ長さを測る）
  const touchesRef = useRef(new Map<number, { x: number; y: number }>());
  const viewWidthRef = useRef(0);
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<readonly InkStroke[]>(strokes);
  const undoRef = useRef<Array<readonly InkStroke[]>>([]);
  const redoRef = useRef<Array<readonly InkStroke[]>>([]);
  const activeRef = useRef<Active | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const fittedZoomRef = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onPenRef = useRef(onPen);
  onPenRef.current = onPen;

  const context = useCallback(() => canvasRef.current?.getContext("2d") ?? null, []);

  /** 紙を塗り直して、筆跡をぜんぶ描く。書いている途中の線も描く（途中の描き直しで書きかけを消さない） */
  const paint = useCallback((ctx: CanvasRenderingContext2D) => {
    redrawAll(ctx, strokesRef.current, sizeRef.current);
    const active = activeRef.current;
    if (active?.kind === "draw") drawStrokeIncrement(ctx, active.stroke, 0);
  }, []);

  const repaint = useCallback(() => {
    const ctx = context();
    if (ctx) paint(ctx);
  }, [context, paint]);

  const emit = useCallback(() => {
    onChangeRef.current({
      strokes: strokesRef.current,
      canUndo: undoRef.current.length > 0,
      canRedo: redoRef.current.length > 0,
    });
  }, []);

  const commit = useCallback(
    (next: readonly InkStroke[], previous: readonly InkStroke[] = strokesRef.current) => {
      undoRef.current.push(previous);
      redoRef.current = [];
      strokesRef.current = next;
      emit();
    },
    [emit],
  );

  // 外から筆跡が入れ替わったとき（読み込み・ノート側の取り消し）。自分が出した配列なら何もしない
  useEffect(() => {
    if (strokes === strokesRef.current) return;
    strokesRef.current = strokes;
    repaint();
  }, [strokes, repaint]);

  // 紙の大きさに合わせてキャンバスを作り直す（大きさが同じなら触らない: 入れ直すだけで消える）
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const fit = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, viewHeight);
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(h * ratio);
      if (canvas.width === pixelWidth && canvas.height === pixelHeight && fittedZoomRef.current === viewZoom) return;
      fittedZoomRef.current = viewZoom;
      viewWidthRef.current = width;
      // 筆跡は紙の単位で持つ。縮尺を掛けて画面に描く
      sizeRef.current = { width: width / viewZoom, height: paperHeight };
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(ratio * viewZoom, 0, 0, ratio * viewZoom, 0, 0);
      paint(ctx);
    };
    fit();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    observer?.observe(wrap);
    return () => observer?.disconnect();
  }, [viewHeight, paperHeight, viewZoom, paint]);

  // 紙の上のタッチの既定の動作（長押しの選択・拡大鏡）を止める。置いた手のひらがこれらを起こすと、
  // 書いているペンの線が OS に取り消されて途切れる。React の touch の受け手では止められない（passive）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || readOnly) return;
    const stop = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    const names = ["touchstart", "touchmove", "touchend", "gesturestart", "selectstart"] as const;
    for (const name of names) canvas.addEventListener(name, stop, { passive: false });
    return () => {
      for (const name of names) canvas.removeEventListener(name, stop);
    };
  }, [readOnly]);

  useImperativeHandle(
    ref,
    () => ({
      undo: () => {
        const previous = undoRef.current.pop();
        if (!previous) return;
        redoRef.current.push(strokesRef.current);
        strokesRef.current = previous;
        repaint();
        emit();
      },
      redo: () => {
        const next = redoRef.current.pop();
        if (!next) return;
        undoRef.current.push(strokesRef.current);
        strokesRef.current = next;
        repaint();
        emit();
      },
      getStrokes: () => strokesRef.current,
      getSize: () => sizeRef.current,
    }),
    [repaint, emit],
  );

  const pointOf = (event: { clientX: number; clientY: number; pointerType: string; pressure: number }): InkPoint => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const z = zoomRef.current;
    return {
      x: (event.clientX - (rect?.left ?? 0)) / z,
      y: (event.clientY - (rect?.top ?? 0)) / z,
      p: normalizePressure(event.pointerType, event.pressure),
    };
  };

  const eraseHere = (x: number, y: number) => {
    // 消しゴムの大きさは、画面の上で同じにする（縮めた紙でも指先の大きさで消せる）
    const next = eraseAt(strokesRef.current, x, y, ERASER_RADIUS / zoomRef.current);
    if (next === strokesRef.current) return;
    strokesRef.current = next;
    repaint();
  };

  /** この指・ペンの動きを、紙の外へ出ても受け続ける。受けられなくても書くのは続ける */
  const capture = (event: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // もう離れた指など。何もしない
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.pointerType === "pen") {
      markPenSeen();
      onPenRef.current?.();
      if (stats) {
        stats.penDown += 1;
        stats.lastMoveAt = 0;
      }
    }
    const fingerScrolls = event.pointerType === "touch" && hasPenBeenSeen() && !fingerDraws;
    if (event.pointerType === "touch") touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = activeRef.current;
    // 指が置かれているところへ 2 本目の指が来たら、つまむ動きにする（送り・指の書きかけはやめる）
    if (
      current &&
      current.kind !== "pinch" &&
      current.pointerType === "touch" &&
      event.pointerType === "touch" &&
      onZoomRef.current
    ) {
      const first = touchesRef.current.get(current.pointerId);
      const second = touchesRef.current.get(event.pointerId);
      if (first && second) {
        if (current.kind === "erase") strokesRef.current = current.erasedFrom;
        event.preventDefault();
        capture(event);
        activeRef.current = {
          kind: "pinch",
          pointerId: current.pointerId,
          pointerType: "touch",
          otherId: event.pointerId,
          startDistance: Math.max(1, distanceBetween(first, second)),
          startZoom: zoomRef.current,
          max: maxZoomFor(strokesRef.current, viewWidthRef.current),
          pan: fingerDraws
            ? { lastMidY: (first.y + second.y) / 2, target: scrollParentOf(event.currentTarget) }
            : null,
        };
        repaint();
        return;
      }
    }
    if (current) {
      // つまんでいる途中にペンが来たら、そこまでの縮尺で確定して、ペンを受ける
      if (current.kind === "pinch" && event.pointerType === "pen") finishPinch();
      // 先に置いた手（送っている・書きかけている指）のところへペンが来たら、ペンを優先する。
      // 指が書きかけた線は捨てる。それ以外（2 本目の指など）は無視する
      if (!(event.pointerType === "pen" && current.pointerType === "touch")) return;
      if (current.kind === "erase") strokesRef.current = current.erasedFrom;
      activeRef.current = null;
      repaint();
    }
    event.preventDefault();
    capture(event);
    if (fingerScrolls) {
      if (stats) stats.fingerScroll += 1;
      activeRef.current = {
        kind: "scroll",
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        lastY: event.clientY,
        target: scrollParentOf(event.currentTarget),
      };
      return;
    }
    const pt = pointOf(event);
    if (tool === "eraser") {
      activeRef.current = {
        kind: "erase",
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        erasedFrom: strokesRef.current,
      };
      eraseHere(pt.x, pt.y);
      return;
    }
    const stroke: InkStroke = { color, width: penWidth, points: [pt] };
    activeRef.current = { kind: "draw", pointerId: event.pointerId, pointerType: event.pointerType, stroke };
    const ctx = context();
    if (ctx) drawStrokeIncrement(ctx, stroke, 0);
  };

  /** つまむ動きを終える。決まった縮尺を親へ知らせる */
  const finishPinch = () => {
    const final = zoomRef.current;
    setPinchZoom(null);
    if (final !== zoom) onZoomRef.current?.(final);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeRef.current;
    if (event.pointerType === "touch" && touchesRef.current.has(event.pointerId)) {
      touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (active?.kind === "pinch") {
      if (event.pointerId !== active.pointerId && event.pointerId !== active.otherId) return;
      event.preventDefault();
      const a = touchesRef.current.get(active.pointerId);
      const b = touchesRef.current.get(active.otherId);
      if (!a || !b) return;
      const next = clampZoom((active.startZoom * distanceBetween(a, b)) / active.startDistance, active.max);
      if (next !== zoomRef.current) setPinchZoom(next);
      if (active.pan) {
        const midY = (a.y + b.y) / 2;
        active.pan.target.scrollTop -= midY - active.pan.lastMidY;
        active.pan.lastMidY = midY;
      }
      return;
    }
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (active.kind === "scroll") {
      // 指の動きの分だけノートを送る（紙は touch-action: none なので、送りは自分で行う）
      active.target.scrollTop -= event.clientY - active.lastY;
      active.lastY = event.clientY;
      return;
    }
    // 1 フレームにまとめられた途中の点も拾う（速く書いたときに線が角ばらない）
    const native = event.nativeEvent;
    const events = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const samples = events.length > 0 ? events : [native];
    if (stats && active.pointerType === "pen") {
      const now = performance.now();
      if (stats.lastMoveAt > 0) stats.maxGapMs = Math.max(stats.maxGapMs, now - stats.lastMoveAt);
      stats.lastMoveAt = now;
      stats.moves += 1;
      stats.samples += samples.length;
    }
    if (active.kind === "erase") {
      for (const sample of samples) {
        const pt = pointOf(sample);
        eraseHere(pt.x, pt.y);
      }
      return;
    }
    if (active.kind !== "draw") return;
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
    touchesRef.current.delete(event.pointerId);
    if (active?.kind === "pinch") {
      // どちらかの指が離れたら終わり。残った指は、離すまで何もしない
      if (event.pointerId !== active.pointerId && event.pointerId !== active.otherId) return;
      activeRef.current = null;
      finishPinch();
      return;
    }
    if (!active || active.pointerId !== event.pointerId) return;
    activeRef.current = null;
    if (stats && active.pointerType === "pen" && event.type === "pointercancel") stats.penCancel += 1;
    if (active.kind === "scroll") return;
    // 指の線を OS が取り消した（手のひらと判定した・システムの操作に取られた）ときは、その線を残さない。
    // ペンの線は取り消されても、書いたところまでを残す
    if (event.type === "pointercancel" && active.pointerType === "touch") {
      if (active.kind === "erase") strokesRef.current = active.erasedFrom;
      repaint();
      return;
    }
    if (active.kind === "draw") {
      const ctx = context();
      if (ctx) finishStroke(ctx, active.stroke);
      commit([...strokesRef.current, active.stroke]);
      return;
    }
    // 消しゴム: 1 回のなぞりで消した分を、取り消し 1 回で戻せるようにまとめて積む
    if (active.erasedFrom !== strokesRef.current) commit(strokesRef.current, active.erasedFrom);
  };

  return (
    // 紙は画面の明暗に関係なく白。書き出した画像と同じ見た目にする
    <div ref={wrapRef} style={{ position: "relative", width: "100%", height: viewHeight, backgroundColor: "#ffffff", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        data-testid="ink-canvas"
        style={{
          display: "block",
          touchAction: readOnly ? "auto" : "none",
          cursor: readOnly ? "default" : tool === "eraser" ? "cell" : "crosshair",
          userSelect: "none",
          WebkitUserSelect: "none",
          WebkitTouchCallout: "none",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onContextMenu={(event) => event.preventDefault()}
      />
    </div>
  );
});
