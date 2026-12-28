// 紙の写真から書き込みを入れるダイアログ（表示だけ。状態・読み取り・ノートへの書き込みは PaperNotesDialog が持つ）
// 段階: pick（写真を選ぶ）→ [kind（紙の種類を選ぶ。本文があるノートだけ）]→ reading（読み取り中）→
//   review（印刷した紙の書き込みを、写真を見ながら確かめる）／ pageReview（手書きのページの書き起こしを確かめる）／ error

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Upload, X } from "lucide-react";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useT } from "../../i18n";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { MediaPickerTile } from "../asset-browser/MediaPickerTile";
import { cellColName, cellRowName, fillTemplate, type PaperPlaceLine } from "./outline";
import { findUnread, lineAt, UNREAD_MARK, type LineBox } from "./page-lines";
import type { PaperRecord, PaperStep } from "./types";
import { canApply, hasNumber, unresolvedCount } from "./review-state";

export type PaperNotesStage = "pick" | "kind" | "reading" | "review" | "pageReview" | "error";

/** 写真の読み方: additions = 印刷した紙への書き足しだけ、page = 手書きのページ全体の書き起こし */
export type PaperReadMode = "additions" | "page";

/** 書き起こした行の位置を写真から探す進み具合（idle = 探していない） */
export type PageLocating = "idle" | "running" | "done" | "failed";

/** 「素材の写真から選ぶ」に並べる素材（画像ブロックの素材ピッカーと同じ縮小表示で出す） */
export type PaperImageOption = MediaIndexEntry;

export type PaperNotesDialogViewProps = {
  stage: PaperNotesStage;
  onClose: () => void;
  // pick
  images?: PaperImageOption[];
  onPickFile?: (file: File) => void;
  onPickMaterial?: (fileId: string) => void;
  /** 選んだものが画像でなかった・保存できなかったときの案内 */
  pickMessage?: string;
  /** 白紙のノートか。白紙のときは本文を送らないので、送る範囲の案内が写真だけになる */
  blank?: boolean;
  // kind
  /** 紙の種類を選んだ（printed = このノートを印刷した紙、page = 手書きのページ） */
  onPickKind?: (kind: "printed" | "page") => void;
  // reading
  onCancel?: () => void;
  /** 読み取り中の文言を変える（既定は additions） */
  readMode?: PaperReadMode;
  // review
  photoName?: string;
  /** 写真を表示する URL（blob / data URL） */
  photoUrl?: string;
  records?: PaperRecord[];
  /** 選ばれていたモデルが画像を読めず、別のモデルで読んだとき（どちらも表示名）。確かめる段の上に出す */
  fellBack?: { from: string; to: string } | null;
  /** 入れる場所の候補（本文の並び。行番号は配列の順で 1 から、0 は本文の先頭） */
  outline?: PaperPlaceLine[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onTextChange?: (id: string, text: string) => void;
  onPlaceChange?: (id: string, place: number | null) => void;
  /** 入れるセルを選ぶ（null はセルに入れず、表のすぐ下） */
  onCellChange?: (id: string, cell: [number, number] | null) => void;
  /** 入れ先を矢印のメモにする（読み取りで矢印の組が付いた行だけ選べる） */
  onEdgeChange?: (id: string, edge: { from: number; to: number } | null) => void;
  /** 入れ先をステップのメモにする（読み取りで図の箱の書き込みと読まれた行だけ選べる） */
  onStepMemoChange?: (id: string, step: number | null) => void;
  /** 入れ先を工程のメモ（計画ノートの工程グラフの箱）にする（読み取りで箱の書き込みと読まれた行だけ選べる） */
  onBoxMemoChange?: (id: string, box: number | null) => void;
  /**
   * メモの付け先を、そのノートのどのステップ・どの矢印にも選び直せるようにする。
   * steps = ステップのメモを残せる画面か、edges = 選べる矢印の組（残せないときは []）、
   * boxes = 工程の図（計画ノート）の箱の題（番号は添字 + 1）。あれば工程のメモを選べ、矢印の題も箱の題で出す
   * （ステップのメモは出さない）。boxMemos が false なら工程のメモの選択肢は出さない。渡さないときは、読み取りで付いた 1 つだけを選べる
   */
  memoTargets?: { steps: boolean; edges: { from: number; to: number }[]; boxes?: string[]; boxMemos?: boolean };
  /** 矢印の両端の題を出すためのステップ（番号は添字 + 1）。工程の図のときは memoTargets.boxes を使う */
  steps?: PaperStep[];
  /** 入れている最中。true の間は「ノートに入れる」を押せない（二度押しの防止） */
  applying?: boolean;
  onExclude?: (id: string) => void;
  onRestore?: (id: string) => void;
  onApply?: () => void;
  // pageReview
  /** 手書きのページの書き起こし（Markdown）。利用者が直せる */
  pageText?: string;
  onPageTextChange?: (text: string) => void;
  /** pageText の各行の、写真の中の位置（分からない行は null） */
  lineBoxes?: LineBox[];
  locating?: PageLocating;
  // error
  errorMessage?: string;
  onRetry?: () => void;
  /** 窓の題。ノートの中の画像から開いたときは、紙とは限らないので呼び出し側が替える */
  title?: string;
};

const ghostBtn =
  "rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground hover:bg-muted transition-colors";
const primaryBtn =
  "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed";

/** 手書きのページで拡大に写す高さ（写真の 15%）。測定では、位置がずれるモデルでも 9 割の行がこの中に入った */
const PAGE_ZOOM_SHARE = 0.15;

/** 選んだ書き込みを写真の下で拡大する倍率 */
const ZOOM = 2.5;

export function PaperNotesDialogView(props: PaperNotesDialogViewProps) {
  const t = useT();
  const { stage, onClose, title = t("paperNotes.buttonHint") } = props;
  return (
    <div
      className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}
      onClick={(e) => {
        // 読み取り中と確かめている間は、暗幕の押下では閉じない（直した内容が 1 回の押し間違いで消えないように）
        if (e.target === e.currentTarget && stage !== "reading" && stage !== "review" && stage !== "pageReview") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        // 写真を選ぶ段（と紙の種類を選ぶ段）は、画像ブロックの素材ピッカーと同じ幅（600px）で同じ並びを見せる。確かめる段は写真と一覧を横に並べるので広く
        className={`bg-background border border-border rounded-lg shadow-2xl w-[calc(100%-2rem)] ${
          stage === "pick" || stage === "kind" ? "max-w-[600px]" : "max-w-5xl"
        } max-h-[85vh] flex flex-col overflow-hidden`}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("paperNotes.close")}
            data-tooltip={t("paperNotes.close")}
            className="ml-auto rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <X size={16} />
          </button>
        </div>
        {stage === "pick" && <PickStage {...props} />}
        {stage === "kind" && <KindStage {...props} />}
        {stage === "reading" && <ReadingStage {...props} />}
        {stage === "review" && <ReviewStage {...props} />}
        {stage === "pageReview" && <PageReviewStage {...props} />}
        {stage === "error" && <ErrorStage {...props} />}
      </div>
    </div>
  );
}

function PickStage({ images = [], onPickFile, onPickMaterial, pickMessage, blank = false }: PaperNotesDialogViewProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState("");
  // 名前で絞る（素材ピッカーの検索と同じ: 大文字小文字を区別しない部分一致）
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? images.filter((im) => im.name.toLowerCase().includes(q)) : images;
  }, [images, query]);
  return (
    <div className="flex-1 overflow-auto p-4">
      <p className="mb-3 text-xs text-muted-foreground">
        {t(blank ? "paperNotes.sendsToAiPhotoOnly" : "paperNotes.sendsToAi")}
      </p>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onPickFile?.(file);
        }}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 transition-colors ${
          dragging ? "border-primary bg-primary/5" : "border-border bg-card"
        }`}
      >
        <Upload size={20} className="text-muted-foreground/60" aria-hidden />
        <button type="button" onClick={() => inputRef.current?.click()} className={primaryBtn}>
          {t("paperNotes.pickFile")}
        </button>
        <p className="text-xs text-muted-foreground">{t("paperNotes.dropHint")}</p>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          data-testid="paper-notes-file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onPickFile?.(file);
          }}
        />
      </div>
      {pickMessage && (
        <p role="alert" className="mt-2 text-xs text-warning">
          {pickMessage}
        </p>
      )}
      {images.length > 0 && (
        <>
          <div className="mb-2 mt-4 flex items-center gap-3">
            <p className="text-xs text-muted-foreground">{t("paperNotes.pickLabel")}</p>
            <span className="text-[10px] text-muted-foreground">{t("asset.count", { count: String(shown.length) })}</span>
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("asset.search")}
            aria-label={t("asset.search")}
            className="mb-3 w-full text-xs px-3 py-1.5 rounded border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition-colors"
          />
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("asset.noMedia")}</p>
          ) : (
            <div className="grid grid-cols-4 gap-2" data-testid="paper-notes-gallery">
              {shown.map((im) => (
                <MediaPickerTile key={im.fileId} entry={im} onSelect={(e) => onPickMaterial?.(e.fileId)} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** 紙の種類を選ぶ段（本文があるノートで、写真が決まったあと） */
function KindStage({ onPickKind, photoName = "", photoUrl }: PaperNotesDialogViewProps) {
  const t = useT();
  const choices: { kind: "printed" | "page"; title: string; desc: string }[] = [
    { kind: "printed", title: t("paperNotes.kindPrinted"), desc: t("paperNotes.kindPrintedDesc") },
    { kind: "page", title: t("paperNotes.kindPage"), desc: t("paperNotes.kindPageDesc") },
  ];
  return (
    <div className="flex-1 overflow-auto p-4">
      {photoUrl && (
        <img
          src={photoUrl}
          alt={t("paperNotes.photoAlt")}
          title={photoName}
          className="mb-3 block max-h-40 max-w-full rounded border border-border object-contain"
        />
      )}
      <p className="mb-3 text-sm font-medium text-foreground">{t("paperNotes.kindQuestion")}</p>
      <div className="flex flex-col gap-2">
        {choices.map((c) => (
          <button
            key={c.kind}
            type="button"
            onClick={() => onPickKind?.(c.kind)}
            data-testid={`paper-notes-kind-${c.kind}`}
            className="flex flex-col items-start gap-0.5 rounded-lg border border-border bg-card px-4 py-3 text-left hover:border-primary hover:bg-muted transition-colors"
          >
            <span className="text-sm font-medium text-foreground">{c.title}</span>
            <span className="text-xs text-muted-foreground">{c.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ReadingStage({ onCancel, readMode = "additions" }: PaperNotesDialogViewProps) {
  const t = useT();
  return (
    <>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
        <Loader2 size={20} className="animate-spin text-primary" aria-hidden />
        <p className="text-sm text-foreground">{t(readMode === "page" ? "paperNotes.readingPage" : "paperNotes.reading")}</p>
      </div>
      <div className="flex justify-end border-t border-border px-4 py-3">
        <button type="button" onClick={onCancel} className={ghostBtn}>
          {t("paperNotes.cancel")}
        </button>
      </div>
    </>
  );
}

function ErrorStage({ errorMessage, onRetry, onClose }: PaperNotesDialogViewProps) {
  const t = useT();
  return (
    <>
      <div className="flex-1 px-4 py-8">
        <p role="alert" className="text-sm text-foreground">
          {errorMessage}
        </p>
      </div>
      <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
        <button type="button" onClick={onClose} className={ghostBtn}>
          {t("paperNotes.close")}
        </button>
        <button type="button" onClick={onRetry} className={primaryBtn}>
          {t("paperNotes.retry")}
        </button>
      </div>
    </>
  );
}

/** 行の傾きに合わせて枠を回す（中心が軸）。傾きの分からない枠は水平のまま */
const tiltOf = (box: NonNullable<LineBox>) => (box[4] ? `rotate(${Math.atan(box[4])}rad)` : undefined);

/** 写真と、選んでいる書き込みの枠・拡大の小窓 */
function PhotoPane({
  photoUrl,
  name,
  box,
  focusX,
  zoomShare = 0,
}: {
  photoUrl?: string;
  name: string;
  box: LineBox;
  /** 枠が拡大の幅に入らないとき、枠の中のどこ（0〜1）を真ん中に出すか。無ければ枠の中央 */
  focusX?: number;
  /** 拡大に写す高さの下限（写真の高さに対する割合）。位置が少しずれても前後の行ごと見えるように広げる */
  zoomShare?: number;
}) {
  const t = useT();
  const imgRef = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const measure = () => {
    const el = imgRef.current;
    if (el && el.clientWidth > 0) setSize({ w: el.clientWidth, h: el.clientHeight });
  };
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  if (!photoUrl) return null;
  const ZOOM_H = Math.max(120, (size?.h ?? 0) * zoomShare * ZOOM);
  let zoomStyle: React.CSSProperties | null = null;
  // 前後の行ごと写すときは、拡大の中でもその行に色を敷く
  let zoomMark: React.CSSProperties | null = null;
  if (box && size) {
    const wide = box[2] * ZOOM > 1;
    // 端の行でも写真の外の余白を出さないよう、行の端より内側に寄せる
    const half = 0.5 / ZOOM;
    const cx =
      wide && focusX !== undefined
        ? Math.min(box[0] + box[2] - half, Math.max(box[0] + half, box[0] + box[2] * focusX))
        : box[0] + box[2] / 2;
    const midX = box[0] + box[2] / 2;
    const midY = box[1] + box[3] / 2;
    // 傾いた行では、拡大の中心を横へ寄せたぶんだけ行に沿って上下させる（長い行の端が拡大の外へ出ない）
    const cy = midY + ((cx - midX) * size.w * (box[4] ?? 0)) / size.h;
    if (zoomShare > 0) {
      zoomMark = {
        left: size.w / 2 + (box[0] - cx) * size.w * ZOOM,
        top: ZOOM_H / 2 + (box[1] - cy) * size.h * ZOOM,
        width: box[2] * size.w * ZOOM,
        height: box[3] * size.h * ZOOM,
        transform: tiltOf(box),
      };
    }
    zoomStyle = {
      height: ZOOM_H,
      backgroundImage: `url(${photoUrl})`,
      backgroundRepeat: "no-repeat",
      backgroundSize: `${size.w * ZOOM}px ${size.h * ZOOM}px`,
      backgroundPosition: `${size.w / 2 - cx * size.w * ZOOM}px ${ZOOM_H / 2 - cy * size.h * ZOOM}px`,
    };
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="relative inline-block max-w-full self-start">
        <img
          ref={imgRef}
          src={photoUrl}
          alt={t("paperNotes.photoAlt")}
          title={name}
          onLoad={measure}
          className="block max-h-[45vh] max-w-full rounded border border-border object-contain"
        />
        {box && (
          <div
            data-testid="paper-notes-box"
            // 線は枠の外側に引く（行にぴったりの枠なので、内側に引くと文字に重なる）
            className="pointer-events-none absolute rounded-sm bg-primary/10 outline outline-2 outline-offset-2 outline-primary"
            style={{
              left: `${box[0] * 100}%`,
              top: `${box[1] * 100}%`,
              width: `${box[2] * 100}%`,
              height: `${box[3] * 100}%`,
              transform: tiltOf(box),
            }}
          />
        )}
      </div>
      {zoomStyle && (
        <div
          role="img"
          aria-label={t("paperNotes.zoomAlt")}
          data-testid="paper-notes-zoom"
          className="relative w-full overflow-hidden rounded border border-border bg-card"
          style={{ ...zoomStyle, maxWidth: size?.w }}
        >
          {zoomMark && <div className="pointer-events-none absolute rounded-sm bg-primary/15" style={zoomMark} />}
        </div>
      )}
    </div>
  );
}

const OPTION_TEXT_CHARS = 30;
type TFn = ReturnType<typeof useT>;
type PlaceGroup =
  | { kind: "loose"; n: number; label: string }
  | { kind: "step"; n: number; label: string; options: { n: number; label: string }[] };

/** 「入れる場所」の選択肢。ステップの外の行はそのまま、ステップは optgroup にまとめる（行番号は 1 から） */
function buildPlaceGroups(outline: PaperPlaceLine[], t: TFn): PlaceGroup[] {
  const after = (l: PaperPlaceLine) => {
    const raw = l.kind === "block" ? l.text : "";
    const text = raw
      ? raw.length > OPTION_TEXT_CHARS
        ? `${raw.slice(0, OPTION_TEXT_CHARS)}…`
        : raw
      : t("paperNotes.placeNoText");
    return t("paperNotes.placeAfter", { text });
  };
  const groups: PlaceGroup[] = [];
  // 開いているステップの選択肢のまとまり（入れ子のステップにも耐える）
  const open: Extract<PlaceGroup, { kind: "step" }>[] = [];
  outline.forEach((l, i) => {
    const n = i + 1;
    const current = open[open.length - 1];
    if (l.kind === "stepStart") {
      const g: Extract<PlaceGroup, { kind: "step" }> = {
        kind: "step",
        n,
        label: t("paperNotes.stepOption", { n: String(l.step), title: l.text }),
        options: [{ n, label: t("paperNotes.placeStepTop") }],
      };
      groups.push(g);
      open.push(g);
    } else if (l.kind === "stepEnd") {
      current?.options.push({ n, label: t("paperNotes.placeStepOutside") });
      open.pop();
    } else if (current) {
      current.options.push({ n, label: after(l) });
    } else {
      groups.push({ kind: "loose", n, label: after(l) });
    }
  });
  return groups;
}

/** 表の空のセルだけ（見出しの行・紙から入れない列は出さない）。値は「行,列」（1 から） */
function emptyCellOptions(table: string[][], t: TFn, lockedCols: number[] = []): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (let r = 2; r <= table.length; r++) {
    table[r - 1].forEach((text, i) => {
      const c = i + 1;
      if (text !== "" || lockedCols.includes(c)) return;
      out.push({
        value: `${r},${c}`,
        label: fillTemplate(t("paperNotes.cellOption"), { row: cellRowName(table, r, t), col: cellColName(table, c, t) }),
      });
    });
  }
  return out;
}

/** 手書きのページの書き起こしを、写真と見比べて直す段 */
function PageReviewStage({
  photoName = "",
  photoUrl,
  fellBack = null,
  pageText = "",
  onPageTextChange,
  lineBoxes = [],
  locating = "idle",
  applying = false,
  onApply,
  onClose,
}: PaperNotesDialogViewProps) {
  const t = useT();
  const textRef = useRef<HTMLTextAreaElement>(null);
  // カーソルの位置。まだ文に触れていなければ null（写真に印を出さない）
  const [caret, setCaret] = useState<number | null>(null);
  const unread = useMemo(() => findUnread(pageText), [pageText]);
  const line = caret === null ? null : lineAt(pageText, caret);
  const box = line ? (lineBoxes[line.index] ?? null) : null;
  const current = caret === null ? -1 : unread.findIndex((p) => caret >= p && caret <= p + UNREAD_MARK.length);
  const goNext = () => {
    const el = textRef.current;
    if (!el || unread.length === 0) return;
    const next = unread.find((p) => p > (current >= 0 ? unread[current] : (caret ?? -1))) ?? unread[0];
    el.focus();
    el.setSelectionRange(next, next + UNREAD_MARK.length);
    // 選んだ所まで textarea を送る（折り返しは見ず、行の割合で決めるおおよその位置）
    const lines = pageText.split("\n").length;
    el.scrollTop = (lineAt(pageText, next).index / lines) * el.scrollHeight - el.clientHeight / 2;
    setCaret(next);
  };
  const applicable = pageText.trim() !== "" && !applying;
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4 md:flex-row">
        <div className="md:w-2/5 md:shrink-0">
          <PhotoPane photoUrl={photoUrl} name={photoName} box={box} focusX={line?.ratio} zoomShare={PAGE_ZOOM_SHARE} />
          {locating !== "idle" && (
            <p role="status" className="mt-2 text-xs text-muted-foreground" data-testid="paper-notes-locating">
              {t(`paperNotes.locate.${locating}`)}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {fellBack && (
            <p role="status" className="mb-2 text-xs text-muted-foreground" data-testid="paper-notes-fell-back">
              {t("paperNotes.fellBack", { from: fellBack.from, to: fellBack.to })}
            </p>
          )}
          <p className="mb-2 text-xs text-muted-foreground">{t("paperNotes.pageHint")}</p>
          {unread.length > 0 && (
            <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span>
                {current >= 0
                  ? t("paperNotes.unreadPosition", { n: String(current + 1), total: String(unread.length) })
                  : t("paperNotes.unreadCount", { total: String(unread.length) })}
              </span>
              <button type="button" onClick={goNext} className={ghostBtn}>
                {t("paperNotes.unreadNext")}
              </button>
            </div>
          )}
          <textarea
            ref={textRef}
            value={pageText}
            onChange={(e) => {
              setCaret(e.target.selectionStart);
              onPageTextChange?.(e.target.value);
            }}
            // クリック・矢印キー・範囲の選択のどれでも、カーソルのある行を写真で示す
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            aria-label={t("paperNotes.pageTextLabel")}
            spellCheck={false}
            className="min-h-[40vh] w-full flex-1 resize-y rounded border border-border bg-background px-2 py-1 font-mono text-sm text-foreground outline-none focus:border-primary transition-colors"
          />
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
        <button type="button" onClick={onClose} className={ghostBtn}>
          {t("paperNotes.cancel")}
        </button>
        <button type="button" onClick={onApply} disabled={!applicable} className={primaryBtn}>
          {t("paperNotes.apply")}
        </button>
      </div>
    </>
  );
}

function ReviewStage({
  photoName = "",
  photoUrl,
  records = [],
  fellBack = null,
  outline = [],
  selectedId,
  onSelect,
  onTextChange,
  onPlaceChange,
  onCellChange,
  onEdgeChange,
  onStepMemoChange,
  onBoxMemoChange,
  memoTargets,
  steps = [],
  applying = false,
  onExclude,
  onRestore,
  onApply,
  onClose,
}: PaperNotesDialogViewProps) {
  const t = useT();
  const [skipOpen, setSkipOpen] = useState(false);
  const items = records.filter((r) => r.kind !== "skip");
  const skips = records.filter((r) => r.kind === "skip");
  const unresolved = unresolvedCount(records);
  const applicable = canApply(records) && !applying;
  /**
   * 矢印（{from} → {to}）の題。題が空なら線のメモと同じ「名前のない手順」。
   * 同じ題・題の無いステップがあるノートでは、題だけでは矢印を見分けられないので番号を頭に添える。
   * 工程の図（memoTargets.boxes）のときは、箱の題で同じ決まりを当てる
   */
  const stepTitles = (memoTargets?.boxes ?? steps.map((s) => s.title)).map((x) => x.trim());
  const ambiguousTitles = stepTitles.some((x) => !x) || new Set(stepTitles).size !== stepTitles.length;
  const edgeEnd = (n: number) => {
    const name = stepTitles[n - 1] || t("memoEdge.unnamedStep");
    return ambiguousTitles ? `${n} ${name}` : name;
  };
  const edgeLabel = (e: { from: number; to: number }) =>
    t("paperNotes.placeEdge", { from: edgeEnd(e.from), to: edgeEnd(e.to) });
  const stepMemoLabel = (n: number) => t("paperNotes.placeStepMemo", { step: edgeEnd(n) });
  const boxMemoLabel = (n: number) => t("paperNotes.placeBoxMemo", { box: edgeEnd(n) });
  const placeGroups = buildPlaceGroups(outline, t);
  // ステップの中の場所なら、そのステップの名前（ステップの下（外）は中ではないので出さない）
  const stepLabelOf = (place: number | null): string | null => {
    if (place === null || place === 0) return null;
    if (outline[place - 1]?.kind === "stepEnd") return null;
    return placeGroups.find((g) => g.kind === "step" && g.options.some((o) => o.n === place))?.label ?? null;
  };
  const selected = records.find((r) => r.id === selectedId) ?? null;
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4 md:flex-row">
        <div className="md:w-2/5 md:shrink-0">
          <PhotoPane photoUrl={photoUrl} name={photoName} box={selected?.box ?? null} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-center gap-2">
            <span className="min-w-0 truncate text-xs font-medium text-foreground">
              {t("paperNotes.summary", { name: photoName, n: String(items.length) })}
            </span>
          </div>
          {fellBack && (
            <p role="status" className="mb-2 text-xs text-muted-foreground" data-testid="paper-notes-fell-back">
              {t("paperNotes.fellBack", { from: fellBack.from, to: fellBack.to })}
            </p>
          )}
          {unresolved > 0 && (
            <p role="status" className="mb-2 text-xs text-warning">
              {t("paperNotes.unresolved", { n: String(unresolved) })}
            </p>
          )}
          {items.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">{t("paperNotes.emptyReview")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((r) => {
                const undecided = r.place === null && !r.edge && r.stepMemo === null && r.boxMemo === null;
                const isSelected = r.id === selectedId;
                // 入れる場所が表の行なら、その表の空のセルを選べる
                const placedLine = !r.edge && r.stepMemo === null && r.boxMemo === null && r.place !== null && r.place > 0 ? outline[r.place - 1] : null;
                const placedTable = placedLine && placedLine.kind === "block" ? placedLine.table : undefined;
const placedLocked = placedLine && placedLine.kind === "block" ? placedLine.lockedCols : undefined;
                return (
                  <li
                    key={r.id}
                    onClick={() => onSelect?.(r.id)}
                    onFocusCapture={() => onSelect?.(r.id)}
                    className={`flex items-start gap-2 rounded-lg border bg-card p-2 transition-colors ${
                      isSelected ? "border-primary" : "border-border"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        value={r.text}
                        onChange={(e) => onTextChange?.(r.id, e.target.value)}
                        aria-label={t("paperNotes.textLabel")}
                        className="w-full rounded border border-border bg-background px-2 py-1 text-sm text-foreground outline-none focus:border-primary transition-colors"
                      />
                      {/* 切らずに折り返す（読んだ文と入れる文を見比べるための行なので、全部見える必要がある） */}
                      <p className="mt-0.5 whitespace-pre-wrap break-words px-1 text-[11px] text-muted-foreground">
                        {t("paperNotes.read", { text: r.read })}
                      </p>
                      {(hasNumber(r.text) || r.unsure.length > 0) && (
                        <div className="mt-1 flex flex-wrap gap-1 px-1">
                          {hasNumber(r.text) && (
                            <span className="rounded border border-warning-border bg-warning-bg px-1.5 py-0.5 text-[10px] text-warning">
                              {t("paperNotes.hasNumber")}
                            </span>
                          )}
                          {r.unsure.length > 0 && (
                            <span className="rounded border border-warning-border bg-warning-bg px-1.5 py-0.5 text-[10px] text-warning">
                              {t("paperNotes.unsure", { text: r.unsure.join("、") })}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="w-48 shrink-0">
                    {/* 閉じた選択欄には行の文しか出ないので、どのステップの中かを上に添える */}
                    {!r.edge && r.stepMemo === null && r.boxMemo === null && stepLabelOf(r.place) && (
                      <p className="mb-0.5 truncate px-1 text-[11px] text-muted-foreground">{stepLabelOf(r.place)}</p>
                    )}
                    <select
                      value={
                        r.edge
                          ? memoTargets ? `edge:${r.edge.from}-${r.edge.to}` : "edge"
                          : r.stepMemo !== null
                            ? memoTargets ? `stepmemo:${r.stepMemo}` : "stepmemo"
                            : r.boxMemo !== null
                              ? memoTargets ? `boxmemo:${r.boxMemo}` : "boxmemo"
                              : r.place === null ? "" : String(r.place)
                      }
                      onChange={(e) => {
                        const v = e.target.value;
                        const em = /^edge:(\d+)-(\d+)$/.exec(v);
                        if (em) return onEdgeChange?.(r.id, { from: Number(em[1]), to: Number(em[2]) });
                        const sm = /^stepmemo:(\d+)$/.exec(v);
                        if (sm) return onStepMemoChange?.(r.id, Number(sm[1]));
                        const bm = /^boxmemo:(\d+)$/.exec(v);
                        if (bm) return onBoxMemoChange?.(r.id, Number(bm[1]));
                        if (v === "boxmemo") return onBoxMemoChange?.(r.id, r.readBoxMemo);
                        if (v === "edge") return onEdgeChange?.(r.id, r.readEdge);
                        if (v === "stepmemo") return onStepMemoChange?.(r.id, r.readStepMemo);
                        onPlaceChange?.(r.id, v === "" ? null : Number(v));
                      }}
                      aria-label={t("paperNotes.placeLabel")}
                      className={`w-full rounded border px-2 py-1 text-xs outline-none focus:border-primary transition-colors ${
                        undecided
                          ? "border-warning-border bg-warning-bg text-warning"
                          : "border-border bg-background text-foreground"
                      }`}
                    >
                      <option value="">{t("paperNotes.placePlaceholder")}</option>
                      {!memoTargets && r.readEdge && <option value="edge">{edgeLabel(r.readEdge)}</option>}
                      {!memoTargets && r.readStepMemo !== null && <option value="stepmemo">{stepMemoLabel(r.readStepMemo)}</option>}
                      {!memoTargets && r.readBoxMemo !== null && <option value="boxmemo">{boxMemoLabel(r.readBoxMemo)}</option>}
                      <option value="0">{t("paperNotes.placeTop")}</option>
                      {placeGroups.map((g) =>
                        g.kind === "loose" ? (
                          <option key={g.n} value={String(g.n)}>
                            {g.label}
                          </option>
                        ) : (
                          <optgroup key={g.n} label={g.label}>
                            {g.options.map((o) => (
                              <option key={o.n} value={String(o.n)}>
                                {o.label}
                              </option>
                            ))}
                          </optgroup>
                        ),
                      )}
                      {memoTargets?.steps && !memoTargets.boxes && (
                        <optgroup label={t("paperNotes.groupStepMemos")}>
                          {steps.map((_, i) => (
                            <option key={`sm${i + 1}`} value={`stepmemo:${i + 1}`}>
                              {stepMemoLabel(i + 1)}
                              {r.readStepMemo === i + 1 ? t("paperNotes.readMark") : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {memoTargets?.boxes && memoTargets.boxMemos !== false && memoTargets.boxes.length > 0 && (
                        <optgroup label={t("paperNotes.groupBoxMemos")}>
                          {memoTargets.boxes.map((_, i) => (
                            <option key={`bm${i + 1}`} value={`boxmemo:${i + 1}`}>
                              {boxMemoLabel(i + 1)}
                              {r.readBoxMemo === i + 1 ? t("paperNotes.readMark") : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {memoTargets && memoTargets.edges.length > 0 && (
                        <optgroup label={t("paperNotes.groupEdgeMemos")}>
                          {memoTargets.edges.map((e) => (
                            <option key={`e${e.from}-${e.to}`} value={`edge:${e.from}-${e.to}`}>
                              {edgeLabel(e)}
                              {r.readEdge && r.readEdge.from === e.from && r.readEdge.to === e.to ? t("paperNotes.readMark") : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    {placedTable && (
                      <select
                        value={r.cell ? `${r.cell[0]},${r.cell[1]}` : ""}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === "") return onCellChange?.(r.id, null);
                          const [row, col] = v.split(",").map(Number);
                          onCellChange?.(r.id, [row, col]);
                        }}
                        aria-label={t("paperNotes.cellLabel")}
                        className="mt-1 w-full rounded border border-border bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-primary transition-colors"
                      >
                        <option value="">{t("paperNotes.cellNone")}</option>
                        {emptyCellOptions(placedTable, t, placedLocked).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onExclude?.(r.id)}
                      aria-label={t("paperNotes.exclude")}
                      data-tooltip={t("paperNotes.exclude")}
                      className="mt-0.5 shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    >
                      <X size={14} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setSkipOpen((v) => !v)}
              aria-expanded={skipOpen}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {skipOpen ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
              {t("paperNotes.skipToggle", { n: String(skips.length) })}
            </button>
            {skipOpen && (
              <ul className="mt-2 flex flex-col gap-1">
                {skips.length === 0 && (
                  <li className="px-1 text-xs text-muted-foreground">{t("paperNotes.skipEmpty")}</li>
                )}
                {skips.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 rounded border border-border-subtle px-2 py-1">
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={r.read}>
                      {r.read}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRestore?.(r.id)}
                      className="shrink-0 rounded px-2 py-0.5 text-xs text-primary hover:bg-muted transition-colors"
                    >
                      {t("paperNotes.include")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
        <button type="button" onClick={onClose} className={ghostBtn}>
          {t("paperNotes.cancel")}
        </button>
        <span {...(!applicable ? { "data-tooltip": t("paperNotes.applyDisabled") } : {})}>
          <button type="button" onClick={onApply} disabled={!applicable} className={primaryBtn}>
            {t("paperNotes.apply")}
          </button>
        </span>
      </div>
    </>
  );
}
