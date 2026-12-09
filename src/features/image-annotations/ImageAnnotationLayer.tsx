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
import { ArrowUpRight, Check, Circle, MousePointer2, SlidersHorizontal, Square, Trash2, Type, Undo2 } from "lucide-react";
import { useT } from "../../i18n";
import {
  ANNOTATION_COLORS,
  DEFAULT_ANNOTATION_COLOR,
  MAX_ANNOTATIONS,
  clamp01,
  dashArray,
  isTooSmall,
  moveAnnotation,
  moveArrowEnd,
  newAnnotationId,
  nextShapeFill,
  nextTextBox,
  textColorOnBox,
  TEXT_BOX_PAD_X,
  TEXT_BOX_PAD_Y,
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
  ArrowHead,
  ImageAnnotation,
  ShapeAnnotation,
  ShapeFill,
  StrokeDash,
  StrokeWeight,
  TextAnnotation,
  TextBox,
} from "./types";

// 注釈の色。論文の図にそのまま使えるよう、色覚の多様性に配慮した Okabe–Ito の配色から選ぶ
// （Okabe & Ito, "Color Universal Design", 2008。学術誌の図で広く使われる）。
// 縁取りは付けない（論文の図の作法。暗い写真には白を選ぶ）。縁を付けると二重線に見え、図が騒がしくなる。
/** 四角・円の薄い塗りの不透明度 */
export const TINT_OPACITY = 0.2;

export const PALETTE: Record<AnnotationColor, { fill: string }> = {
  vermillion: { fill: "#D55E00" },
  orange: { fill: "#E69F00" },
  blue: { fill: "#0072B2" },
  green: { fill: "#009E73" },
  black: { fill: "#000000" },
  white: { fill: "#FFFFFF" },
};

const HANDLE_HIT_PX = 12;
/** 元に戻す履歴の上限 */
const MAX_UNDO = 100;

export type ImageAnnotationLayerProps = {
  items: ImageAnnotation[];
  editing: boolean;
  onChange?: (next: ImageAnnotation[]) => void;
  onExitEditing?: () => void;
  /** 最初から選んでおく要素の id（Storybook・初期表示用。以降は内部の選択が正） */
  defaultSelectedId?: string;
  /**
   * 画像そのもの。省略すると「重ね描きだけ」の使い方になり、親の箱いっぱいに
   * 絶対配置で重なる（親は position を持つ箱。ノート本文の画像の上に層として置くとき）。
   */
  children?: ReactNode;
  /**
   * 重ね描きの使い方のときのツールバーの置き場。above は箱の上の外、inside は箱の中の左上
   * （画像がスクロール領域の最上部にあって上に出せないとき）。children があるときは無視。
   */
  toolbarPlacement?: "above" | "inside";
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
  box?: TextBox;
};

export function ImageAnnotationLayer({
  items,
  editing,
  onChange,
  onExitEditing,
  defaultSelectedId,
  children,
  toolbarPlacement = "above",
}: ImageAnnotationLayerProps) {
  // children が無いときは、親の箱に重なる層として使う（画像は別の所にある）
  const overlay = children === undefined;
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState<AnnotationTool>("select");
  const [color, setColor] = useState<AnnotationColor>(DEFAULT_ANNOTATION_COLOR);
  // 次に作る四角・円の塗りと、次に置く文字の背景（色と同じく、選択中の要素にも効く）
  const [shapeFill, setShapeFill] = useState<ShapeFill>("none");
  const [textBox, setTextBox] = useState<TextBox | undefined>(undefined);
  // 次に作る要素の文字の大きさ・線の太さ・矢印の形・線の種類（スタイル欄。選択中の要素にも効く）
  const [textSize, setTextSize] = useState<TextAnnotation["size"]>("m");
  const [weight, setWeight] = useState<StrokeWeight | undefined>(undefined);
  const [head, setHead] = useState<ArrowHead | undefined>(undefined);
  const [dash, setDash] = useState<StrokeDash | undefined>(undefined);
  const [styleOpen, setStyleOpen] = useState(false);
  const styleBtnRef = useRef<HTMLButtonElement>(null);
  const stylePanelRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(defaultSelectedId ?? null);
  const [draft, setDraft] = useState<ImageAnnotation | null>(null);
  const [textEdit, setTextEditState] = useState<TextEdit | null>(null);
  const textEditRef = useRef<TextEdit | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // 編集中だけの履歴（部品の中。items は外から来るので、emit の直前の items を積む）
  const undoRef = useRef<ImageAnnotation[][]>([]);
  const redoRef = useRef<ImageAnnotation[][]>([]);
  const [undoCount, setUndoCount] = useState(0);
  // ドラッグ 1 回で 1 つ戻るよう、ドラッグ開始時の items を 1 回だけ積んだか
  const dragPushedRef = useRef(false);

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
      setStyleOpen(false);
      dragRef.current = null;
      dragPushedRef.current = false;
      undoRef.current = [];
      redoRef.current = [];
      setUndoCount(0);
    }
  }, [editing, setTextEdit]);

  // スタイル欄: 欄とボタンの外を押したら閉じる
  useEffect(() => {
    if (!styleOpen) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node | null;
      if (n && (stylePanelRef.current?.contains(n) || styleBtnRef.current?.contains(n))) return;
      setStyleOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [styleOpen]);

  // 重ね描きで編集に入ったら、Esc・Delete が効くよう部品にフォーカスを置く
  useEffect(() => {
    if (overlay && editing) rootRef.current?.focus({ preventScroll: true });
  }, [overlay, editing]);

  const selected = items.find((a) => a.id === selectedId) ?? null;

  // ── 座標 ──
  const toRatio = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return { x: 0, y: 0 };
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };

  const pushUndo = (prev: ImageAnnotation[]) => {
    undoRef.current.push(prev);
    if (undoRef.current.length > MAX_UNDO) undoRef.current.shift();
    redoRef.current = [];
    setUndoCount(undoRef.current.length);
  };
  const emit = (next: ImageAnnotation[]) => {
    if (dragRef.current && dragRef.current.mode !== "create") {
      // ドラッグ中は何度 emit しても、開始時の items を 1 回だけ積む
      if (!dragPushedRef.current) {
        dragPushedRef.current = true;
        pushUndo(items);
      }
    } else {
      pushUndo(items);
    }
    onChange?.(next);
  };
  const undo = () => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(items);
    setUndoCount(undoRef.current.length);
    onChange?.(prev);
    if (selectedId && !prev.some((a) => a.id === selectedId)) setSelectedId(null);
  };
  const redo = () => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(items);
    setUndoCount(undoRef.current.length);
    onChange?.(next);
    if (selectedId && !next.some((a) => a.id === selectedId)) setSelectedId(null);
  };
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
    } else if (value.trim() !== "" && items.length < MAX_ANNOTATIONS) {
      // 上限は読み込みの関所（sanitizeAnnotations）と同じ。超えて作ると次に開いたときに黙って消える
      const id = newAnnotationId();
      emit([
        ...items,
        { id, kind: "text", x: te.x, y: te.y, text: value, size: te.size, color: te.color, ...(te.box ? { box: te.box } : {}) },
      ]);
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
      setTextEdit({ id: null, x: p.x, y: p.y, value: "", color, size: textSize, box: textBox });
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
          ? {
              id,
              color,
              kind: "arrow",
              x1: p.x,
              y1: p.y,
              x2: p.x,
              y2: p.y,
              ...(head ? { head } : {}),
              ...(weight ? { weight } : {}),
              ...(dash ? { dash } : {}),
            }
          : {
              id,
              color,
              kind: tool,
              x: p.x,
              y: p.y,
              w: 0,
              h: 0,
              ...(shapeFill !== "none" ? { fill: shapeFill } : {}),
              ...(weight ? { weight } : {}),
              ...(dash ? { dash } : {}),
            },
      );
      return;
    }
    // 選択ツール
    e.preventDefault();
    const handle = hitHandle(p.x, p.y);
    if (handle) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragPushedRef.current = false;
      dragRef.current = handle;
      return;
    }
    const hit = pickTopmost(items, p.x, p.y, size.w, size.h);
    setSelectedId(hit?.id ?? null);
    if (hit) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragPushedRef.current = false;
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
    dragPushedRef.current = false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (d?.mode === "create" && draft) {
      setDraft(null);
      if (!isTooSmall(draft) && items.length < MAX_ANNOTATIONS) {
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
      setTextEdit({ id: hit.id, x: hit.x, y: hit.y, value: hit.text, color: hit.color, size: hit.size, box: hit.box });
    }
  };

  // ── キー操作（部品の中にフォーカスがあるときだけ） ──
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!editing) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
    // スタイル欄が開いていれば、Esc は欄を閉じるだけ（Esc 2 回で終える動きより先に効く）
    if (e.key === "Escape" && styleOpen) {
      e.preventDefault();
      e.stopPropagation();
      setStyleOpen(false);
      return;
    }
    // 元に戻す・やり直す（BlockNote の取り消しに漏らさない）
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" || (k === "y" && e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        if (k === "y" || e.shiftKey) redo();
        else undo();
        return;
      }
    }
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

  // 塗りボタン。四角・円には塗り（枠だけ → 薄く → 塗りつぶし）、文字には背景の箱（なし → 白 → 黒）。
  // 選択中の要素があればそれを切り替え、次に作る要素にも効く（色ボタンと同じ）。
  // どちらに効くかは、選択中の要素 → 持っている道具の順で決める
  const selectedShape = selected && (selected.kind === "rect" || selected.kind === "ellipse") ? selected : null;
  const selectedText = selected && selected.kind === "text" ? selected : null;
  const fillTarget: "shape" | "text" | null = selected
    ? selectedShape
      ? "shape"
      : selectedText
        ? "text"
        : null
    : tool === "text"
      ? "text"
      : "shape";
  const activeFill: ShapeFill = selectedShape ? (selectedShape.fill ?? "none") : shapeFill;
  const activeBox: TextBox | undefined = selectedText ? selectedText.box : textBox;
  const cycleFill = () => {
    if (fillTarget === "shape") {
      const next = nextShapeFill(activeFill);
      setShapeFill(next);
      if (selectedShape) {
        const { fill: _fill, ...rest } = selectedShape;
        replaceItem(next === "none" ? rest : { ...rest, fill: next });
      }
    } else if (fillTarget === "text") {
      const next = nextTextBox(activeBox);
      setTextBox(next);
      if (selectedText) {
        const { box: _box, ...rest } = selectedText;
        replaceItem(next ? { ...rest, box: next } : rest);
      }
    }
  };
  const fillLabel =
    fillTarget === "text"
      ? t(`imageAnnotations.textBox.${activeBox ?? "none"}`)
      : t(`imageAnnotations.fill.${activeFill}`);
  const fillPressed = fillTarget === "text" ? activeBox !== undefined : activeFill !== "none";

  // ── スタイル欄: 色・塗りと同じく、選択中の要素を変え、次に作る要素の既定にもなる ──
  // 当てはまる行だけ押せる（何も選んでいなければ全行）
  const textRowOn = !selected || selected.kind === "text";
  const strokeRowOn = !selected || selected.kind !== "text";
  const headRowOn = !selected || selected.kind === "arrow";
  const activeTextSize: TextAnnotation["size"] = selectedText ? selectedText.size : textSize;
  const selectedStroke = selected && selected.kind !== "text" ? selected : null;
  const activeWeight = selectedStroke ? selectedStroke.weight : weight;
  const activeDash = selectedStroke ? selectedStroke.dash : dash;
  const activeHead = selected?.kind === "arrow" ? selected.head : head;
  // 値が既定（undefined）のときは項目を消して保存の形を変えない
  const setProp = <K extends "weight" | "dash" | "head">(item: ImageAnnotation, key: K, value: unknown): ImageAnnotation => {
    const { [key]: _old, ...rest } = item as ImageAnnotation & Record<string, unknown>;
    return (value === undefined ? rest : { ...rest, [key]: value }) as ImageAnnotation;
  };
  const pickTextSize = (v: TextAnnotation["size"]) => {
    setTextSize(v);
    if (selectedText) replaceItem({ ...selectedText, size: v });
  };
  const pickWeight = (v: StrokeWeight | undefined) => {
    setWeight(v);
    if (selectedStroke) replaceItem(setProp(selectedStroke, "weight", v));
  };
  const pickDash = (v: StrokeDash | undefined) => {
    setDash(v);
    if (selectedStroke) replaceItem(setProp(selectedStroke, "dash", v));
  };
  const pickHead = (v: ArrowHead | undefined) => {
    setHead(v);
    if (selected?.kind === "arrow") replaceItem(setProp(selected, "head", v));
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
      className={overlay ? "absolute inset-0 outline-none" : "outline-none"}
      // 重ね描きは見るだけの間、下の画像のクリック・選択・ドラッグを邪魔しない
      style={overlay ? { pointerEvents: editing ? "auto" : "none" } : undefined}
    >
      {editing && (
        <div
          role="toolbar"
          aria-label={t("imageAnnotations.toolbar")}
          className={`inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-card p-1 shadow-sm ${
            overlay ? "absolute left-0 z-10" : "relative mb-1.5"
          }`}
          style={
            overlay
              ? toolbarPlacement === "inside"
                ? { top: 6, left: 6 }
                : { bottom: "100%", marginBottom: 6 }
              : undefined
          }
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
          <button
            type="button"
            aria-label={fillLabel}
            title={fillLabel}
            aria-pressed={fillPressed}
            // 矢印には塗りも背景も無いので押せない
            disabled={fillTarget === null}
            onClick={cycleFill}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent ${
              fillPressed ? "bg-accent" : ""
            }`}
          >
            {/* 今の状態をそのまま見せる（図形: 今の色の枠と塗り／文字: 箱と文字） */}
            {fillTarget === "text" ? (
              <TextBoxSwatch color={activeColor} box={activeBox} />
            ) : (
              <FillSwatch color={activeColor} fill={activeFill} />
            )}
          </button>
          <button
            ref={styleBtnRef}
            type="button"
            aria-label={t("imageAnnotations.style")}
            title={t("imageAnnotations.style")}
            aria-pressed={styleOpen}
            aria-expanded={styleOpen}
            onClick={() => {
              if (textEditRef.current) commitText();
              setStyleOpen((v) => !v);
            }}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-surface-hover ${
              styleOpen ? "bg-accent" : "text-muted-foreground"
            }`}
          >
            <SlidersHorizontal size={16} />
          </button>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <button
            type="button"
            aria-label={t("imageAnnotations.undo")}
            title={t("imageAnnotations.undo")}
            disabled={undoCount === 0}
            onClick={undo}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <Undo2 size={16} />
          </button>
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
          {styleOpen && (
            <div
              ref={stylePanelRef}
              role="group"
              aria-label={t("imageAnnotations.style")}
              className="absolute left-0 top-full z-20 mt-1 flex flex-col gap-1 rounded-lg border border-border bg-card p-2 shadow-sm"
            >
              <StyleRow label={t("imageAnnotations.style.textSize")}>
                {(["s", "m", "l"] as const).map((v) => (
                  <StyleToggle
                    key={v}
                    label={t(`imageAnnotations.style.${v}`)}
                    pressed={activeTextSize === v}
                    disabled={!textRowOn}
                    onClick={() => pickTextSize(v)}
                  >
                    <span className="text-xs">{t(`imageAnnotations.style.${v}`)}</span>
                  </StyleToggle>
                ))}
              </StyleRow>
              <StyleRow label={t("imageAnnotations.style.weight")}>
                {(
                  [
                    ["thin", "thin", 1],
                    ["normal", undefined, 2],
                    ["bold", "bold", 4],
                  ] as const
                ).map(([key, v, lw]) => (
                  <StyleToggle
                    key={key}
                    label={t(`imageAnnotations.style.${key}`)}
                    pressed={activeWeight === v}
                    disabled={!strokeRowOn}
                    onClick={() => pickWeight(v)}
                  >
                    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden>
                      <line x1="2" y1="6" x2="20" y2="6" stroke="currentColor" strokeWidth={lw} />
                    </svg>
                  </StyleToggle>
                ))}
              </StyleRow>
              <StyleRow label={t("imageAnnotations.style.head")}>
                {(
                  [
                    ["end", undefined],
                    ["both", "both"],
                    ["none", "none"],
                  ] as const
                ).map(([key, v]) => (
                  <StyleToggle
                    key={key}
                    label={t(`imageAnnotations.style.${key}`)}
                    pressed={activeHead === v}
                    disabled={!headRowOn}
                    onClick={() => pickHead(v)}
                  >
                    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden>
                      <line x1={key === "both" ? 6 : 2} y1="6" x2={key === "none" ? 20 : 15} y2="6" stroke="currentColor" strokeWidth="1.5" />
                      {key !== "none" && <polygon points="21,6 14,3 15.5,6 14,9" fill="currentColor" />}
                      {key === "both" && <polygon points="1,6 8,3 6.5,6 8,9" fill="currentColor" />}
                    </svg>
                  </StyleToggle>
                ))}
              </StyleRow>
              <StyleRow label={t("imageAnnotations.style.dash")}>
                {(
                  [
                    ["solid", undefined],
                    ["dashed", "dashed"],
                  ] as const
                ).map(([key, v]) => (
                  <StyleToggle
                    key={key}
                    label={t(`imageAnnotations.style.${key}`)}
                    pressed={activeDash === v}
                    disabled={!strokeRowOn}
                    onClick={() => pickDash(v)}
                  >
                    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden>
                      <line
                        x1="2"
                        y1="6"
                        x2="20"
                        y2="6"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeDasharray={key === "dashed" ? "4 3" : undefined}
                      />
                    </svg>
                  </StyleToggle>
                ))}
              </StyleRow>
            </div>
          )}
        </div>
      )}

      <div ref={boxRef} className={overlay ? "absolute inset-0" : "relative"}>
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

// ── スタイル欄の部品 ──

function StyleRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex items-center gap-0.5">{children}</div>
    </div>
  );
}

function StyleToggle({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-7 min-w-8 items-center justify-center rounded-md px-1.5 transition-colors hover:bg-surface-hover disabled:opacity-40 disabled:hover:bg-transparent ${
        pressed ? "bg-accent text-foreground" : "text-muted-foreground"
      }`}
    >
      {children}
    </button>
  );
}

// ── 描画 ──

/** 文字。背景の箱があるときは、描いた文字の実寸（getBBox）に合わせて箱を敷く */
function TextShape({ a, w, h }: { a: TextAnnotation; w: number; h: number }) {
  const ref = useRef<SVGTextElement>(null);
  const [measured, setMeasured] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const fs = textFontPx(a.size, w);
  const lines = a.text.split("\n");
  useLayoutEffect(() => {
    if (!a.box) return;
    try {
      const b = ref.current?.getBBox();
      if (!b) return;
      setMeasured((prev) =>
        prev && prev.x === b.x && prev.y === b.y && prev.w === b.width && prev.h === b.height
          ? prev
          : { x: b.x, y: b.y, w: b.width, h: b.height },
      );
    } catch {
      // getBBox が無い環境（テスト等）では概算の箱を使う
    }
  }, [a.box, a.text, a.size, a.x, a.y, w, h]);
  const color = PALETTE[textColorOnBox(a.color, a.box)].fill;
  let boxRect: { x: number; y: number; w: number; h: number } | null = null;
  if (a.box) {
    const b = measured ?? textBoxPx(a, w, h);
    const px = fs * TEXT_BOX_PAD_X;
    const py = fs * TEXT_BOX_PAD_Y;
    boxRect = { x: b.x - px, y: b.y - py, w: b.w + px * 2, h: b.h + py * 2 };
  }
  return (
    <g>
      {boxRect && a.box && (
        <rect x={boxRect.x} y={boxRect.y} width={boxRect.w} height={boxRect.h} fill={PALETTE[a.box].fill} />
      )}
      <text
        ref={ref}
        x={a.x * w}
        y={a.y * h}
        fontSize={fs}
        fontWeight={500}
        fill={color}
        dominantBaseline="text-before-edge"
        style={{ fontFamily: "inherit" }}
      >
        {lines.map((line, i) => (
          <tspan key={i} x={a.x * w} dy={i === 0 ? 0 : fs * 1.25}>
            {line === "" ? "\u200b" : line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

/** 塗りボタンの見本（図形）。白はツールバーの地と同じなので灰色で見せる */
function FillSwatch({ color, fill }: { color: AnnotationColor; fill: ShapeFill }) {
  const c = color === "white" ? "rgba(0,0,0,0.45)" : PALETTE[color].fill;
  const background =
    fill === "solid"
      ? c
      : fill === "tint"
        ? color === "white"
          ? "rgba(0,0,0,0.12)"
          : `color-mix(in srgb, ${c} ${Math.round(TINT_OPACITY * 100)}%, transparent)`
        : "transparent";
  return <span className="block h-4 w-4 rounded-[3px] border-[1.5px]" style={{ borderColor: c, background }} />;
}

/** 塗りボタンの見本（文字）。箱の色と、その上の文字の色で見せる */
function TextBoxSwatch({ color, box }: { color: AnnotationColor; box: TextBox | undefined }) {
  const text = PALETTE[textColorOnBox(color, box)].fill;
  return (
    <span
      className="flex h-4 w-5 items-center justify-center border border-black/30 text-[11px] font-medium leading-none"
      style={{ background: box ? PALETTE[box].fill : "transparent", color: !box && color === "white" ? "rgba(0,0,0,0.55)" : text }}
      aria-hidden
    >
      A
    </span>
  );
}

function AnnotationShape({ a, w, h }: { a: ImageAnnotation; w: number; h: number }) {
  const { fill } = PALETTE[a.color];
  if (a.kind === "text") return <TextShape a={a} w={w} h={h} />;
  const sw = strokePx(w, a.weight);
  const dashes = dashArray(a.dash, sw);
  if (a.kind === "arrow") {
    const x1 = a.x1 * w;
    const y1 = a.y1 * h;
    const x2 = a.x2 * w;
    const y2 = a.y2 * h;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len === 0) return null;
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const both = a.head === "both";
    const noHead = a.head === "none";
    // 頭は細身（開き約 34°）で、根元を少しへこませる。線は頭の根元のへこみで止める。頭は太さに比例
    const headLen = Math.min(both ? len / 2 : len, Math.max(10, sw * 6));
    const headHalf = headLen * 0.3;
    // 先端 (tx,ty) から向き (dx,dy) の頭の三角形と、線が止まるへこみの点
    const head = (tx: number, ty: number, dx: number, dy: number) => {
      const bx = tx - dx * headLen;
      const by = ty - dy * headLen;
      return {
        notch: { x: tx - dx * headLen * 0.75, y: ty - dy * headLen * 0.75 },
        points: `${tx},${ty} ${bx - dy * headHalf},${by + dx * headHalf} ${tx - dx * headLen * 0.75},${ty - dy * headLen * 0.75} ${bx + dy * headHalf},${by - dx * headHalf}`,
      };
    };
    const endHead = noHead ? null : head(x2, y2, ux, uy);
    const startHead = both ? head(x1, y1, -ux, -uy) : null;
    const lx1 = startHead ? startHead.notch.x : x1;
    const ly1 = startHead ? startHead.notch.y : y1;
    const lx2 = endHead ? endHead.notch.x : x2;
    const ly2 = endHead ? endHead.notch.y : y2;
    return (
      <g strokeLinecap="butt" strokeLinejoin="miter">
        <line x1={lx1} y1={ly1} x2={lx2} y2={ly2} stroke={fill} strokeWidth={sw} strokeDasharray={dashes} />
        {endHead && <polygon points={endHead.points} fill={fill} />}
        {startHead && <polygon points={startHead.points} fill={fill} />}
      </g>
    );
  }
  const x = a.x * w;
  const y = a.y * h;
  const rw = a.w * w;
  const rh = a.h * h;
  // 塗りは枠と同じ色。薄い塗りは下の画像が透けるので、データを隠さない
  const common =
    a.fill === "tint"
      ? { fill, fillOpacity: TINT_OPACITY }
      : a.fill === "solid"
        ? { fill }
        : { fill: "none" as const };
  return a.kind === "rect" ? (
    <g>
      <rect x={x} y={y} width={rw} height={rh} {...common} stroke={fill} strokeWidth={sw} strokeDasharray={dashes} />
    </g>
  ) : (
    <g>
      <ellipse
        cx={x + rw / 2}
        cy={y + rh / 2}
        rx={rw / 2}
        ry={rh / 2}
        {...common}
        stroke={fill}
        strokeWidth={sw}
        strokeDasharray={dashes}
      />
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
  const { fill } = PALETTE[textColorOnBox(edit.color, edit.box)];
  const fs = textFontPx(edit.size, w);
  // 箱があればその色、無ければ白い文字だけ暗い下地・ほかは明るい下地で、入力中の文字を読めるようにする
  const haloBg = edit.box
    ? PALETTE[edit.box].fill
    : edit.color === "white"
      ? "rgba(0,0,0,0.55)"
      : "rgba(255,255,255,0.85)";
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
        fontWeight: 500,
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
