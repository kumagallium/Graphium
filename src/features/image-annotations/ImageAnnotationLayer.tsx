// ImageAnnotationLayer — 画像の上に文字・矢印・四角・円を置ける注釈の層
//
// 画像（children）を包む箱の上に、同じ大きさの <svg> を重ねて描く。
// 座標は 0〜1 の比率で持ち、表示幅を測って px に直して描く（縮小表示でも構図が変わらない）。
// 制御された部品: items は持ち続けず、変更は必ず onChange で新しい配列を返す。
// 安全: 文字は SVG の <text> の子として React で入れる（innerHTML は使わない）。

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { ArrowUpRight, Check, Circle, MousePointer2, Square, Trash2, Type } from "lucide-react";
import { useT } from "../../i18n";
import {
  ANNOTATION_COLORS,
  clamp01,
  isTooSmall,
  moveAnnotation,
  moveArrowEnd,
  newAnnotationId,
  pickTopmost,
  rectFromPoints,
  resizeShape,
  shapeCorners,
  strokePx,
  textBoxPx,
  textFontPx,
  type Corner,
} from "./geometry";
import type {
  AnnotationColor,
  AnnotationTool,
  ArrowAnnotation,
  ImageAnnotation,
  ShapeAnnotation,
  TextAnnotation,
} from "./types";

// 注釈そのものの色は、明るい写真・暗い写真のどちらでも見える固定パレット
const PALETTE: Record<AnnotationColor, { fill: string; halo: string }> = {
  red: { fill: "#ef2d2d", halo: "#ffffff" },
  yellow: { fill: "#ffd60a", halo: "#1a1a1a" },
  white: { fill: "#ffffff", halo: "#1a1a1a" },
  black: { fill: "#111111", halo: "#ffffff" },
  green: { fill: "#1fb356", halo: "#ffffff" },
};

const HANDLE_HIT_PX = 12;

export type ImageAnnotationLayerProps = {
  items: ImageAnnotation[];
  editing: boolean;
  onChange?: (next: ImageAnnotation[]) => void;
  onExitEditing?: () => void;
  /** 最初から選んでおく要素の id（Storybook・初期表示用。以降は内部の選択が正） */
  defaultSelectedId?: string;
  /** 画像そのもの */
  children: ReactNode;
};

type Drag =
  | { mode: "create"; tool: "arrow" | "rect" | "ellipse"; sx: number; sy: number; id: string }
  | { mode: "move"; orig: ImageAnnotation; sx: number; sy: number }
  | { mode: "arrowEnd"; end: 1 | 2; orig: ArrowAnnotation }
  | { mode: "corner"; corner: Corner; orig: ShapeAnnotation };

type TextEdit = {
  /** 既存の文字を直すときの id。新規は null */
  id: string | null;
  x: number;
  y: number;
  value: string;
  color: AnnotationColor;
  size: TextAnnotation["size"];
};

export function ImageAnnotationLayer({
  items,
  editing,
  onChange,
  onExitEditing,
  defaultSelectedId,
  children,
}: ImageAnnotationLayerProps) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState<AnnotationTool>("select");
  const [color, setColor] = useState<AnnotationColor>("red");
  const [selectedId, setSelectedId] = useState<string | null>(defaultSelectedId ?? null);
  const [draft, setDraft] = useState<ImageAnnotation | null>(null);
  const [textEdit, setTextEditState] = useState<TextEdit | null>(null);
  const textEditRef = useRef<TextEdit | null>(null);
  const dragRef = useRef<Drag | null>(null);

  const setTextEdit = useCallback((v: TextEdit | null) => {
    textEditRef.current = v;
    setTextEditState(v);
  }, []);

  // 表示枠の大きさを測る（ResizeObserver）
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((prev) => (prev.w === r.width && prev.h === r.height ? prev : { w: r.width, h: r.height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 編集を抜けたら一時状態を捨てる
  useEffect(() => {
    if (!editing) {
      setSelectedId(null);
      setDraft(null);
      setTextEdit(null);
      setTool("select");
      dragRef.current = null;
    }
  }, [editing, setTextEdit]);

  const selected = items.find((a) => a.id === selectedId) ?? null;

  // ── 座標 ──
  const toRatio = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return { x: 0, y: 0 };
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };

  const emit = (next: ImageAnnotation[]) => onChange?.(next);
  const replaceItem = (next: ImageAnnotation) => emit(items.map((a) => (a.id === next.id ? next : a)));

  // ── 文字の確定・取り消し ──
  const commitText = () => {
    const te = textEditRef.current;
    if (!te) return;
    setTextEdit(null);
    const value = te.value.replace(/\s+$/, "");
    if (te.id) {
      if (value.trim() === "") {
        emit(items.filter((a) => a.id !== te.id));
        setSelectedId(null);
      } else {
        emit(items.map((a) => (a.id === te.id && a.kind === "text" ? { ...a, text: value } : a)));
      }
    } else if (value.trim() !== "") {
      const id = newAnnotationId();
      emit([...items, { id, kind: "text", x: te.x, y: te.y, text: value, size: te.size, color: te.color }]);
      setSelectedId(id);
    }
    setTool("select");
  };
  const cancelText = () => {
    setTextEdit(null);
    setTool("select");
  };

  // ── 持ち手の判定（選択中のみ・px 距離） ──
  const hitHandle = (x: number, y: number): Drag | null => {
    if (!selected) return null;
    const near = (hx: number, hy: number) =>
      Math.hypot((hx - x) * size.w, (hy - y) * size.h) <= HANDLE_HIT_PX;
    if (selected.kind === "arrow") {
      if (near(selected.x2, selected.y2)) return { mode: "arrowEnd", end: 2, orig: selected };
      if (near(selected.x1, selected.y1)) return { mode: "arrowEnd", end: 1, orig: selected };
    } else if (selected.kind === "rect" || selected.kind === "ellipse") {
      const c = shapeCorners(selected);
      for (const k of ["nw", "ne", "sw", "se"] as Corner[]) {
        if (near(c[k].x, c[k].y)) return { mode: "corner", corner: k, orig: selected };
      }
    }
    return null;
  };

  // ── ポインター操作 ──
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!editing || e.button > 0) return;
    rootRef.current?.focus({ preventScroll: true });
    // 入力中に外をクリックしたら確定だけして終える
    if (textEditRef.current) {
      e.preventDefault();
      commitText();
      return;
    }
    const p = toRatio(e);
    if (tool === "text") {
      e.preventDefault();
      setSelectedId(null);
      setTextEdit({ id: null, x: p.x, y: p.y, value: "", color, size: "m" });
      return;
    }
    if (tool === "arrow" || tool === "rect" || tool === "ellipse") {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const id = newAnnotationId();
      dragRef.current = { mode: "create", tool, sx: p.x, sy: p.y, id };
      setSelectedId(null);
      setDraft(
        tool === "arrow"
          ? { id, color, kind: "arrow", x1: p.x, y1: p.y, x2: p.x, y2: p.y }
          : { id, color, kind: tool, x: p.x, y: p.y, w: 0, h: 0 },
      );
      return;
    }
    // 選択ツール
    e.preventDefault();
    const handle = hitHandle(p.x, p.y);
    if (handle) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = handle;
      return;
    }
    const hit = pickTopmost(items, p.x, p.y, size.w, size.h);
    setSelectedId(hit?.id ?? null);
    if (hit) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { mode: "move", orig: hit, sx: p.x, sy: p.y };
    }
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toRatio(e);
    if (d.mode === "create") {
      setDraft((cur) => {
        if (!cur) return cur;
        if (cur.kind === "arrow") return { ...cur, x2: p.x, y2: p.y };
        if (cur.kind === "rect" || cur.kind === "ellipse") {
          return { ...cur, ...rectFromPoints(d.sx, d.sy, p.x, p.y) };
        }
        return cur;
      });
    } else if (d.mode === "move") {
      replaceItem(moveAnnotation(d.orig, p.x - d.sx, p.y - d.sy));
    } else if (d.mode === "arrowEnd") {
      replaceItem(moveArrowEnd(d.orig, d.end, p.x, p.y));
    } else {
      replaceItem(resizeShape(d.orig, d.corner, p.x, p.y));
    }
  };

  const endDrag = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (d?.mode === "create" && draft) {
      setDraft(null);
      if (!isTooSmall(draft)) {
        emit([...items, draft]);
        setSelectedId(draft.id);
        setTool("select");
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editing || tool !== "select" || textEditRef.current) return;
    const p = toRatio(e);
    const hit = pickTopmost(items, p.x, p.y, size.w, size.h);
    if (hit?.kind === "text") {
      setSelectedId(hit.id);
      setTextEdit({ id: hit.id, x: hit.x, y: hit.y, value: hit.text, color: hit.color, size: hit.size });
    }
  };

  // ── キー操作（部品の中にフォーカスがあるときだけ） ──
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!editing) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
    if ((e.key === "Delete" || e.key === "Backspace") && selected) {
      e.preventDefault();
      emit(items.filter((a) => a.id !== selected.id));
      setSelectedId(null);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (selectedId) setSelectedId(null);
      else onExitEditing?.();
    }
  };

  // 色ボタン: 選択中の要素の色を変え、次に作る要素の色にもなる
  const pickColor = (c: AnnotationColor) => {
    setColor(c);
    if (selected) replaceItem({ ...selected, color: c });
  };

  const deleteSelected = () => {
    if (!selected) return;
    emit(items.filter((a) => a.id !== selected.id));
    setSelectedId(null);
  };

  const toolButtons: { id: AnnotationTool; icon: ReactNode; label: string }[] = [
    { id: "select", icon: <MousePointer2 size={16} />, label: t("imageAnnotations.tool.select") },
    { id: "text", icon: <Type size={16} />, label: t("imageAnnotations.tool.text") },
    { id: "arrow", icon: <ArrowUpRight size={16} />, label: t("imageAnnotations.tool.arrow") },
    { id: "rect", icon: <Square size={16} />, label: t("imageAnnotations.tool.rect") },
    { id: "ellipse", icon: <Circle size={16} />, label: t("imageAnnotations.tool.ellipse") },
  ];

  const activeColor = selected?.color ?? color;
  const cursor = !editing ? "default" : tool === "select" ? "default" : tool === "text" ? "text" : "crosshair";
  const drawList = draft ? [...items, draft] : items;

  return (
    <div
      ref={rootRef}
      tabIndex={editing ? -1 : undefined}
      onKeyDown={onKeyDown}
      className="outline-none"
    >
      {editing && (
        <div
          role="toolbar"
          aria-label={t("imageAnnotations.toolbar")}
          className="mb-1.5 inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-card p-1 shadow-sm"
        >
          {toolButtons.map((b) => (
            <button
              key={b.id}
              type="button"
              aria-label={b.label}
              title={b.label}
              aria-pressed={tool === b.id}
              onClick={() => {
                if (textEditRef.current) commitText();
                // 作る道具に持ち替えたら選択を外す。外さないと、次に作る色を選んだつもりが
                // 直前に作った要素の色まで変えてしまう。
                if (b.id !== "select") setSelectedId(null);
                setTool(b.id);
              }}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                tool === b.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-surface-hover"
              }`}
            >
              {b.icon}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          {ANNOTATION_COLORS.map((c) => {
            const label = t(`imageAnnotations.color.${c}`);
            return (
              <button
                key={c}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={activeColor === c}
                onClick={() => pickColor(c)}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-surface-hover ${
                  activeColor === c ? "bg-accent" : ""
                }`}
              >
                <span
                  className="block h-4 w-4 rounded-full border border-black/30"
                  style={{ background: PALETTE[c].fill }}
                />
              </button>
            );
          })}
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <button
            type="button"
            aria-label={t("imageAnnotations.delete")}
            title={t("imageAnnotations.delete")}
            disabled={!selected}
            onClick={deleteSelected}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <Trash2 size={16} />
          </button>
          <button
            type="button"
            aria-label={t("imageAnnotations.done")}
            title={t("imageAnnotations.done")}
            onClick={() => {
              if (textEditRef.current) commitText();
              onExitEditing?.();
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Check size={16} />
          </button>
        </div>
      )}

      <div ref={boxRef} className="relative">
        {children}
        {size.w > 0 && size.h > 0 && (
          <svg
            ref={svgRef}
            width={size.w}
            height={size.h}
            viewBox={`0 0 ${size.w} ${size.h}`}
            role="img"
            aria-label={t("imageAnnotations.canvas")}
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: editing ? "auto" : "none",
              touchAction: editing ? "none" : undefined,
              cursor,
              userSelect: "none",
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={onDoubleClick}
          >
            {drawList.map((a) =>
              textEdit?.id === a.id ? null : (
                <AnnotationShape key={a.id} a={a} w={size.w} h={size.h} />
              ),
            )}
            {editing && selected && <SelectionMarks a={selected} w={size.w} h={size.h} />}
          </svg>
        )}
        {editing && textEdit && size.w > 0 && (
          <TextInput
            edit={textEdit}
            w={size.w}
            placeholder={t("imageAnnotations.textPlaceholder")}
            onChange={(value) => setTextEdit({ ...textEdit, value })}
            onCommit={commitText}
            onCancel={cancelText}
          />
        )}
      </div>
    </div>
  );
}

// ── 描画 ──

function AnnotationShape({ a, w, h }: { a: ImageAnnotation; w: number; h: number }) {
  const { fill, halo } = PALETTE[a.color];
  const sw = strokePx(w);
  if (a.kind === "text") {
    const fs = textFontPx(a.size, w);
    const lines = a.text.split("\n");
    return (
      <text
        x={a.x * w}
        y={a.y * h}
        fontSize={fs}
        fontWeight={600}
        fill={fill}
        stroke={halo}
        strokeWidth={Math.max(2, fs * 0.2)}
        strokeLinejoin="round"
        dominantBaseline="text-before-edge"
        style={{ paintOrder: "stroke", fontFamily: "inherit" }}
      >
        {lines.map((line, i) => (
          <tspan key={i} x={a.x * w} dy={i === 0 ? 0 : fs * 1.25}>
            {line === "" ? "​" : line}
          </tspan>
        ))}
      </text>
    );
  }
  if (a.kind === "arrow") {
    const x1 = a.x1 * w;
    const y1 = a.y1 * h;
    const x2 = a.x2 * w;
    const y2 = a.y2 * h;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len === 0) return null;
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const headLen = Math.min(len, Math.max(10, sw * 5));
    const headHalf = headLen * 0.45;
    const bx = x2 - ux * headLen;
    const by = y2 - uy * headLen;
    const points = `${x2},${y2} ${bx - uy * headHalf},${by + ux * headHalf} ${bx + uy * headHalf},${by - ux * headHalf}`;
    return (
      <g strokeLinecap="round" strokeLinejoin="round">
        <line x1={x1} y1={y1} x2={bx} y2={by} stroke={halo} strokeWidth={sw + 3} />
        <line x1={x1} y1={y1} x2={bx} y2={by} stroke={fill} strokeWidth={sw} />
        <polygon
          points={points}
          fill={fill}
          stroke={halo}
          strokeWidth={3}
          style={{ paintOrder: "stroke" }}
        />
      </g>
    );
  }
  const x = a.x * w;
  const y = a.y * h;
  const rw = a.w * w;
  const rh = a.h * h;
  const common = { fill: "none" as const };
  return a.kind === "rect" ? (
    <g>
      <rect x={x} y={y} width={rw} height={rh} {...common} stroke={halo} strokeWidth={sw + 3} />
      <rect x={x} y={y} width={rw} height={rh} {...common} stroke={fill} strokeWidth={sw} />
    </g>
  ) : (
    <g>
      <ellipse cx={x + rw / 2} cy={y + rh / 2} rx={rw / 2} ry={rh / 2} {...common} stroke={halo} strokeWidth={sw + 3} />
      <ellipse cx={x + rw / 2} cy={y + rh / 2} rx={rw / 2} ry={rh / 2} {...common} stroke={fill} strokeWidth={sw} />
    </g>
  );
}

/** 選択中の印: 矢印は両端、四角・円は四隅に持ち手。文字は点線の枠 */
function SelectionMarks({ a, w, h }: { a: ImageAnnotation; w: number; h: number }) {
  const handle = (x: number, y: number, key: string) => (
    <circle
      key={key}
      cx={x * w}
      cy={y * h}
      r={6}
      fill="#ffffff"
      strokeWidth={2}
      style={{ stroke: "var(--color-primary, #2d6a4f)" }}
    />
  );
  if (a.kind === "text") {
    const b = textBoxPx(a, w, h);
    return (
      <rect
        x={b.x - 4}
        y={b.y - 4}
        width={b.w + 8}
        height={b.h + 8}
        fill="none"
        strokeWidth={1.5}
        strokeDasharray="4 3"
        rx={3}
        style={{ stroke: "var(--color-primary, #2d6a4f)" }}
      />
    );
  }
  if (a.kind === "arrow") {
    return (
      <g>
        {handle(a.x1, a.y1, "p1")}
        {handle(a.x2, a.y2, "p2")}
      </g>
    );
  }
  const c = shapeCorners(a);
  return (
    <g>
      {(["nw", "ne", "sw", "se"] as Corner[]).map((k) => handle(c[k].x, c[k].y, k))}
    </g>
  );
}

/** 文字入力欄（HTML の input を表示枠の上に絶対配置） */
function TextInput({
  edit,
  w,
  placeholder,
  onChange,
  onCommit,
  onCancel,
}: {
  edit: TextEdit;
  w: number;
  placeholder: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const { fill, halo } = PALETTE[edit.color];
  const fs = textFontPx(edit.size, w);
  const haloBg = halo === "#ffffff" ? "rgba(255,255,255,0.8)" : "rgba(0,0,0,0.6)";
  return (
    <input
      ref={ref}
      type="text"
      value={edit.value}
      maxLength={500}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        // IME 変換の確定 Enter では閉じない
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onCommit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
      style={{
        position: "absolute",
        left: `${edit.x * 100}%`,
        top: `${edit.y * 100}%`,
        minWidth: "6em",
        width: `${Math.max(6, edit.value.length * 1.1 + 1)}em`,
        maxWidth: `${(1 - edit.x) * 100}%`,
        fontSize: fs,
        fontWeight: 600,
        lineHeight: 1.25,
        color: fill,
        background: haloBg,
        border: "1px dashed var(--color-primary, #2d6a4f)",
        borderRadius: 3,
        padding: 0,
        margin: 0,
        outline: "none",
      }}
    />
  );
}
