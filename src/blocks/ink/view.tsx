// 手書きの欄（試作）
//
// ノートの中に開く白い紙。ペン（Apple Pencil・スタイラス）・指・マウスで、その場に書く。
// 前後の本文を見ながら書けるよう、全画面にはしない。書き進めると下に伸びる。
//
// - 書いている間の筆跡は、このブロックの props（strokes）に持つ。ノートを閉じても書きかけが残る
// - 「書き終える」で、筆跡のまわりを切り出した PNG を素材に保存し、標準の画像ブロックに替える
//   （書き出し・素材の一覧・画像の文字の読み取りがそのまま効く）
// - 読むだけのノート（アーカイブ・ゴミ箱・共有の閲覧）では、書いた線を見せるだけ

import { createReactBlockSpec } from "@blocknote/react";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eraser, GripHorizontal, Hand, Maximize2, Minimize2, PenLine, Redo2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { Button, ExperimentalMark, IconButton } from "../../ui";
import { cn } from "@/lib/utils";
import { t, useLocaleSubscription } from "../../i18n";
import {
  InkSurface,
  formatInkStats,
  hasPenBeenSeen,
  newInkStats,
  type InkSurfaceHandle,
  type InkSurfaceState,
  type InkTool,
} from "../../features/ink/InkSurface";
import {
  INK_MIN_HEIGHT,
  clampZoom,
  grownHeight,
  maxZoomFor,
  paperHeightFor,
  inkFileName,
  parseStrokes,
  serializeStrokes,
  type InkStroke,
} from "../../features/ink/ink-model";
import { strokesToPngBlob } from "../../features/ink/ink-render";
import { getInkUpload, rememberInkHeight, replaceInkWithImage } from "../../features/ink/insert-ink-image";
import { embedInkInPngBlob } from "../../features/ink/png-ink";
import { rememberInkForImage } from "../../features/ink/InkRewriteToolbarButton";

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

/** 書き終わってからノートへ書き込むまでの待ち（ms）。続けて書いている間は書き込まない */
const SAVE_DELAY_MS = 600;

type ViewProps = { block: any; editor: any };

export function InkBlockView({ block, editor }: ViewProps) {
  // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
  useLocaleSubscription();
  const editable = editor.isEditable !== false;
  const blockId: string = block.id;
  const savedText = String(block.props?.strokes ?? "");
  const savedHeight = Number(block.props?.height) || INK_MIN_HEIGHT;

  const surfaceRef = useRef<InkSurfaceHandle | null>(null);
  // 自分がノートへ書いた文字列。props がこれと違えば、外から入れ替わった（読み込み・ノート側の取り消し）
  const writtenRef = useRef(savedText);
  const [strokes, setStrokes] = useState<readonly InkStroke[]>(() => parseStrokes(savedText));
  const latestRef = useRef<readonly InkStroke[]>(strokes);
  const [height, setHeight] = useState(() => grownHeight(strokes, savedHeight));
  const heightRef = useRef(height);
  // 紙の縮尺。つまむか、道具のボタンで変える。小さいほど広い紙が欄に収まる
  const savedZoom = clampZoom(Number(block.props?.zoom) || 1);
  const [zoom, setZoom] = useState(savedZoom);
  const zoomRef = useRef(zoom);
  const writtenZoomRef = useRef(savedZoom);
  const writtenHeightRef = useRef(savedHeight);
  // 画面いっぱいに広げているか（ノートには残さない。開くたびにノートの中から始まる）
  const [full, setFull] = useState(false);
  // 切り替えると、欄は画面の最前面（body の直下）とノートの中を行き来して作り直される。
  // いま書いてある線を渡し直す（取り消しの履歴は切り替えで終わる）
  const toggleFull = () => {
    setStrokes(latestRef.current);
    setFlags((prev) => ({ has: prev.has, undo: false, redo: false }));
    setFull((prev) => !prev);
  };
  const [viewportHeight, setViewportHeight] = useState(0);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!full) return;
    const fit = () => {
      const visible = window.visualViewport?.height ?? window.innerHeight;
      setViewportHeight(Math.max(INK_MIN_HEIGHT, Math.floor(visible - (toolbarRef.current?.offsetHeight ?? 48))));
    };
    fit();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") toggleFull();
    };
    window.addEventListener("resize", fit);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("keydown", onKey);
    };
  }, [full]);
  const [flags, setFlags] = useState({ has: strokes.length > 0, undo: false, redo: false });
  const [tool, setTool] = useState<InkTool>("pen");
  const [color, setColor] = useState<string>(INK_COLORS[0].value);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[0].value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // 「指で書く」。ペンを使ったことがある端末では指はノートを送るので、指で書きたいときに入れる。
  // ノートにも端末にも残さない（付けたままだと、次にペンで書くとき手のひらの跡が付く）。ペンが触れたら戻す
  const [penSeen, setPenSeen] = useState(() => hasPenBeenSeen());
  const [fingerDraws, setFingerDraws] = useState(false);
  const onPen = useCallback(() => {
    setPenSeen(true);
    setFingerDraws(false);
  }, []);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 書き味の計測（実機で原因を切り分けるため。題を 3 回続けて押すと出る）
  const statsRef = useRef(newInkStats());
  const [statsText, setStatsText] = useState<string | null>(null);
  const titleTapsRef = useRef({ count: 0, at: 0 });
  const onTitleTap = () => {
    const now = Date.now();
    const taps = titleTapsRef.current;
    taps.count = now - taps.at < 600 ? taps.count + 1 : 1;
    taps.at = now;
    if (taps.count < 3) return;
    taps.count = 0;
    setStatsText((prev) => (prev === null ? formatInkStats(statsRef.current) : null));
  };

  useEffect(() => {
    if (savedText === writtenRef.current) return;
    writtenRef.current = savedText;
    const next = parseStrokes(savedText);
    latestRef.current = next;
    setStrokes(next);
    setFlags((prev) => ({ ...prev, has: next.length > 0 }));
    const h = grownHeight(next, savedHeight);
    heightRef.current = h;
    setHeight(h);
  }, [savedText, savedHeight]);

  // 縮尺が外から入れ替わったとき（ノート側の取り消しなど）
  useEffect(() => {
    if (savedZoom === writtenZoomRef.current) return;
    writtenZoomRef.current = savedZoom;
    zoomRef.current = savedZoom;
    setZoom(savedZoom);
  }, [savedZoom]);

  /** 書きかけをノートへ書き込む（ブロックがもう無ければ何もしない） */
  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const text = serializeStrokes(latestRef.current);
    if (
      text === writtenRef.current &&
      zoomRef.current === writtenZoomRef.current &&
      heightRef.current === writtenHeightRef.current
    ) {
      return;
    }
    try {
      const current = editor.getBlock?.(blockId);
      // 取り消しで画像に戻ったブロック（id は同じ）へは書かない
      if (!current || current.type !== "ink" || editor.isEditable === false) return;
      writtenRef.current = text;
      writtenZoomRef.current = zoomRef.current;
      writtenHeightRef.current = heightRef.current;
      editor.updateBlock(current, { props: { strokes: text, height: heightRef.current, zoom: zoomRef.current } });
    } catch {
      // ノートが閉じられた直後など。書きかけは次に開いたときの props までで残る
    }
  }, [editor, blockId]);

  // 閉じるとき（別のノートへ移る・欄を消す）に、待っている書き込みを済ませる
  useEffect(() => () => flush(), [flush]);

  const onChange = useCallback(
    (state: InkSurfaceState) => {
      latestRef.current = state.strokes;
      setError("");
      setStatsText((prev) => (prev === null ? prev : formatInkStats(statsRef.current)));
      setFlags((prev) => {
        const next = { has: state.strokes.length > 0, undo: state.canUndo, redo: state.canRedo };
        return prev.has === next.has && prev.undo === next.undo && prev.redo === next.redo ? prev : next;
      });
      // 下の端に近づいたら、欄を伸ばす（縮めはしない）
      const grown = grownHeight(state.strokes, heightRef.current);
      if (grown !== heightRef.current) {
        heightRef.current = grown;
        setHeight(grown);
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  /** 紙の縮尺を変える（つまみ終えたとき・ボタン）。縮めたぶん紙を広げ、欄の見た目の高さは保つ */
  const changeZoom = useCallback(
    (next: number) => {
      const z = clampZoom(next);
      if (z === zoomRef.current) return;
      zoomRef.current = z;
      setZoom(z);
      const h = paperHeightFor(heightRef.current, z);
      if (h !== heightRef.current) {
        heightRef.current = h;
        setHeight(h);
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );
  // 道具の列のボタンを、指やペンで触れて離した時点で動かす。
  // ノートの中では、最初のタップをエディタ（ブロックの選択・キーボードの出し入れ）が先に受け、
  // click が届かないことがある（何回か押さないと反応しない）。pointerup で自分から押し、
  // あとから届く本物の click は 1 回だけ捨てる。マウスとキーボードは今までどおり click で動く
  const tapRef = useRef<{ down: Element | null; at: number; own: boolean }>({ down: null, at: 0, own: false });
  const tapHandlers = {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") return;
      tapRef.current.down = (event.target as Element).closest?.("button") ?? null;
      // エディタに選択・フォーカスを動かさせない
      event.preventDefault();
      event.stopPropagation();
    },
    onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") return;
      const button = (event.target as Element).closest?.("button") as HTMLButtonElement | null;
      const down = tapRef.current.down;
      tapRef.current.down = null;
      if (!button || button !== down || button.disabled) return;
      event.preventDefault();
      tapRef.current.at = Date.now();
      tapRef.current.own = true;
      try {
        button.click();
      } finally {
        tapRef.current.own = false;
      }
    },
    onClickCapture: (event: React.MouseEvent<HTMLDivElement>) => {
      if (tapRef.current.own) return;
      if (Date.now() - tapRef.current.at < 700) {
        // pointerup で押し済み。あとから届いた click で 2 回動かさない
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onMouseDown: (event: React.MouseEvent<HTMLDivElement>) => event.stopPropagation(),
    onTouchStart: (event: React.TouchEvent<HTMLDivElement>) => event.stopPropagation(),
  };

  /** 欄の下の端を引っ張って、高さを変える。書いた線が隠れる高さにはしない */
  const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const onResizeDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 受けられなくても、動きは追える範囲で追う
    }
    dragRef.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: heightRef.current };
  };
  const onResizeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const wanted = drag.startHeight + (event.clientY - drag.startY) / zoomRef.current;
    const next = grownHeight(latestRef.current, paperHeightFor(Math.round(wanted), zoomRef.current));
    if (next === heightRef.current) return;
    heightRef.current = next;
    setHeight(next);
  };
  const onResizeUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    // 次に開く欄は、この見た目の高さで開く
    rememberInkHeight(Math.round(heightRef.current * zoomRef.current));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
  };

  /** ボタン: 等倍に近ければ半分に縮め、縮めてあれば戻せるところまで戻す */
  const toggleZoom = () => {
    const viewWidth = (surfaceRef.current?.getSize().width ?? 0) * zoomRef.current;
    changeZoom(zoomRef.current > 0.75 ? 0.5 : maxZoomFor(latestRef.current, viewWidth));
  };

  const done = async () => {
    if (saving) return;
    const current = latestRef.current;
    if (current.length === 0) {
      // 何も書いていない欄は、そのまま片づける
      if (timerRef.current) clearTimeout(timerRef.current);
      const self = editor.getBlock?.(blockId);
      if (self) editor.removeBlocks([self]);
      return;
    }
    const upload = getInkUpload(editor);
    if (!upload) {
      setError(t("ink.saveFailed"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      flush();
      const size = surfaceRef.current?.getSize() ?? { width: 0, height: heightRef.current };
      const result = await strokesToPngBlob(current, size);
      if (!result) throw new Error("no image");
      const name = inkFileName(t("ink.filePrefix"), new Date());
      // 線のデータを画像の中にしまう（あとで「書き直す」で欄に戻せる）。しまえなくても画像は入れる
      let blob = result.blob;
      try {
        blob = await embedInkInPngBlob(result.blob, { strokes: current, height: heightRef.current, zoom: zoomRef.current });
      } catch {
        blob = result.blob;
      }
      const url = await upload(new File([blob], name, { type: "image/png" }));
      // 作った直後の画像は、ファイルを読み直さなくても書き直せるように線を覚えておく
      rememberInkForImage(url, { strokes: [...current], height: heightRef.current, zoom: zoomRef.current });
      if (!replaceInkWithImage(editor, blockId, { url, name, cssWidth: result.cssWidth })) throw new Error("no block");
    } catch {
      // 書いたものは残したまま、もう一度押せるようにする
      setError(t("ink.saveFailed"));
      setSaving(false);
    }
  };

  const surface = useMemo(
    () => (
      <InkSurface
        ref={surfaceRef}
        strokes={strokes}
        height={height}
        zoom={zoom}
        onZoom={changeZoom}
        minViewHeight={full ? viewportHeight : 0}
        tool={tool}
        color={color}
        penWidth={penWidth}
        readOnly={!editable || saving}
        onChange={onChange}
        stats={statsRef.current}
        fingerDraws={fingerDraws}
        onPen={onPen}
      />
    ),
    [strokes, height, zoom, changeZoom, full, viewportHeight, tool, color, penWidth, editable, saving, onChange, fingerDraws, onPen],
  );

  if (!editable) {
    return (
      <div data-test="ink-block" contentEditable={false} className="w-full overflow-hidden rounded-lg border border-border">
        {surface}
      </div>
    );
  }

  const body = (
    <div
      data-test="ink-block"
      contentEditable={false}
      data-full={full ? "true" : "false"}
      // 画面いっぱいの間の Esc は、まずここを戻す（後ろの横パネルは閉じない: hooks/use-escape-close）
      data-esc-layer={full ? "" : undefined}
      // iPadOS は指を離したあとに擬似のマウス操作を出し、それが外側の本文にカーソルを移す
      // （ノートの先頭へ飛んでキーボードが出る）。ボタンと題は pointerup で動くので、ここで止めてよい。
      // 送り（スクロール）の途中の touchend は止められないので、そのまま通す
      onTouchEnd={(event) => {
        if (event.cancelable) event.preventDefault();
      }}
      className={cn(
        "bg-background",
        full
          ? // 画面いっぱい。ノートの上に重ねる（道具は上に固定・紙は中で送れる）
            "fixed inset-0 z-50 flex flex-col overflow-hidden"
          : "w-full overflow-hidden rounded-lg border border-border",
      )}
      // 道具を押してもエディタの選択・キーボードを動かさない。画面いっぱいのときは、画面の端
      // （時計・ホームの線・カメラの切り欠き）に道具が重ならないよう内側に寄せる
      style={{
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        ...(full
          ? {
              paddingTop: "env(safe-area-inset-top)",
              paddingBottom: "env(safe-area-inset-bottom)",
              paddingLeft: "env(safe-area-inset-left)",
              paddingRight: "env(safe-area-inset-right)",
            }
          : {}),
      }}
    >
      <div
        ref={toolbarRef}
        className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1.5"
        style={full ? { touchAction: "none" } : undefined}
        {...tapHandlers}
      >
        <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground" onPointerUp={onTitleTap}>
          {t("ink.title")}
          <ExperimentalMark />
        </span>
        {statsText !== null && (
          <span className="text-xs text-muted-foreground" data-testid="ink-stats">
            {statsText}
          </span>
        )}
        <div className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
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
          {/* ペンを使ったことがある端末だけ。ペンを持っていない人は、何もせずに指で書ける */}
          {penSeen && (
            <IconButton
              aria-label={t("ink.fingerDraw")}
              tooltip={t("ink.fingerDraw")}
              aria-pressed={fingerDraws}
              className={cn(fingerDraws && "bg-accent text-accent-foreground")}
              onClick={() => setFingerDraws((prev) => !prev)}
              data-test="ink-finger"
            >
              <Hand />
            </IconButton>
          )}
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
        <div className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />
        <IconButton aria-label={t("ink.undo")} tooltip={t("ink.undo")} disabled={!flags.undo} onClick={() => surfaceRef.current?.undo()}>
          <Undo2 />
        </IconButton>
        <IconButton aria-label={t("ink.redo")} tooltip={t("ink.redo")} disabled={!flags.redo} onClick={() => surfaceRef.current?.redo()}>
          <Redo2 />
        </IconButton>
        <IconButton
          aria-label={zoom > 0.75 ? t("ink.zoomOut") : t("ink.zoomIn")}
          tooltip={zoom > 0.75 ? t("ink.zoomOut") : t("ink.zoomIn")}
          onClick={toggleZoom}
          data-test="ink-zoom"
        >
          {zoom > 0.75 ? <ZoomOut /> : <ZoomIn />}
        </IconButton>
        <IconButton
          aria-label={full ? t("ink.shrink") : t("ink.expand")}
          tooltip={full ? t("ink.shrink") : t("ink.expand")}
          onClick={toggleFull}
          data-test="ink-full"
          className={cn(full && "hidden")}
        >
          <Maximize2 />
        </IconButton>
        <div className="ml-auto flex items-center gap-2">
          {error && (
            <span className="text-xs text-destructive" role="alert">
              {error}
            </span>
          )}
          {/* 画面いっぱいのとき: 戻るボタンを、文字つきで「書き終える」の隣に出す（小さな印だけだと押しにくい） */}
          {full && (
            <Button size="sm" variant="outline" className="h-10 px-3" onClick={toggleFull} data-test="ink-full-back">
              <Minimize2 />
              {t("ink.shrink")}
            </Button>
          )}
          <Button size="sm" className="h-10 px-3" onClick={done} disabled={saving}>
            {saving ? t("ink.saving") : t("ink.done")}
          </Button>
        </div>
      </div>
      <div
        className={cn("relative", full && "min-h-0 flex-1 overflow-y-auto overscroll-contain")}
        {...(full ? { "data-ink-scroll": "" } : {})}
      >
        {surface}
        {!flags.has && (
          <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm" style={{ color: "#8a8f98" }}>
            {t("ink.emptyHint")}
          </p>
        )}
      </div>
      {/* 欄の下の端。引っ張ると高さが変わる（画面いっぱいのときは出さない） */}
      {!full && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("ink.resize")}
          data-test="ink-resize"
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          onPointerCancel={onResizeUp}
          className="flex h-5 cursor-ns-resize items-center justify-center border-t border-border text-muted-foreground"
          style={{ touchAction: "none" }}
        >
          <GripHorizontal size={16} />
        </div>
      )}
    </div>
  );

  if (!full) return body;
  // 画面いっぱい: ノートの中の位置には場所だけ残し、欄は画面の最前面に出す。
  // ノートの中に置いたまま position: fixed にすると、親の作り（iPad の画面のずれ・変形のかかった親）
  // によっては画面全体に広がらず、ノートの中で大きくなるだけになる
  return (
    <>
      <div contentEditable={false} className="w-full rounded-lg border border-dashed border-border" style={{ height: 120 }} />
      {createPortal(body, document.body)}
    </>
  );
}

export const InkBlock = createReactBlockSpec(
  {
    type: "ink" as const,
    propSchema: {
      // 書きかけの筆跡（features/ink/ink-model の serializeStrokes の形）
      strokes: { default: "" },
      // 紙の高さ（紙の単位。等倍なら CSS px）。書き進めると伸びる
      height: { default: INK_MIN_HEIGHT },
      // 紙の縮尺（1 が等倍。0.4 まで縮められ、そのぶん広い紙が欄に収まる）
      zoom: { default: 1 },
      // 画像を「書き直す」間だけ持つ、元の画像ブロックの設定（説明文・表示幅など。JSON）。
      // 書き終えると画像へ付け直す。新しく開いた欄には無い
      fromImage: { default: undefined, type: "string" as const },
    },
    content: "none" as const,
  },
  {
    render: (props) => <InkBlockView block={props.block} editor={props.editor} />,
  },
);
