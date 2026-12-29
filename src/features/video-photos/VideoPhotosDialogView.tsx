// 動画から写真を取り出すダイアログ（表示だけ。コマの抜き出し・素材への保存は親が持つ）
// 段階: review（動画を見ながら写真を足す・外す）→（bind: 1 冊の PDF にする）→ done ／ error
// 開いてすぐ動画を使えるよう、止まっている場面を探す処理は自動で始めない（ボタンを押したときだけ）。探している間も操作できる

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { BookOpen, Camera, Check, ChevronLeft, ChevronRight, FileText, Loader2, Plus, RotateCw, X } from "lucide-react";
import { Button } from "@/ui/button";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useT } from "../../i18n";
import { formatVideoTime, outputCount } from "./photo-math";
import { BookletBindStage, type BookletBindStageProps } from "../booklet/BookletBindStage";
import { PhotoImage } from "./PhotoImage";
import type { PhotoRotation, VideoPhoto } from "./types";

export type VideoPhotosStage = "review" | "bind" | "done" | "error";

/** めくったページをまとめて拾う処理の状態。途中で止めたときも done */
export type PageScan = "idle" | "running" | "done";

export type VideoPhotosDialogViewProps = {
  stage: VideoPhotosStage;
  onClose: () => void;
  videoName: string;
  photos?: VideoPhoto[];
  // review
  scan?: PageScan;
  /** 拾っている間の進み具合（0〜1） */
  progress?: number;
  onScan?: () => void;
  onStopScan?: () => void;
  /** 渡さないときは、選んだ写真を代わりに大きく出す */
  videoUrl?: string;
  videoRef?: RefObject<HTMLVideoElement>;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onToggle?: (id: string) => void;
  /** 再生位置のコマを写真に足す */
  onCapture?: () => void;
  /** コマ送り（-1 = 前、1 = 次） */
  onStep?: (direction: -1 | 1) => void;
  split?: boolean;
  onSplitChange?: (split: boolean) => void;
  rotation?: PhotoRotation;
  onRotate?: () => void;
  saving?: boolean;
  /** うまくいかなかったことの知らせ。写真は残したまま続けられる */
  notice?: string;
  onSave?: () => void;
  /** 1 冊の PDF にする段へ進む。渡さなければボタンを出さない */
  onBind?: () => void;
  /** 冊子の「続きのページを足す」から開いた。写真のまま入れるボタンは出さない */
  bookletOnly?: boolean;
  // bind
  bind?: BookletBindStageProps;
  // done
  /** PDF にしたときの知らせ。無ければ写真の枚数を出す */
  savedMessage?: string;
  savedCount?: number;
  /** できた PDF の名前。savedMessage の {name} に入れる */
  savedName?: string;
  /** 渡すと、名前を押して PDF を開ける */
  onOpenSaved?: () => void;
  /** 開いた PDF の中身。渡している間は done の代わりに出す */
  preview?: ReactNode;
  onClosePreview?: () => void;
  /** できた PDF を AI で文字にする欄。渡さなければ出さない */
  reading?: ReactNode;
  /** 動画の大きさ（例「629 MB」） */
  videoSize?: string;
  /** 渡さなければ、動画をゴミ箱に移すかは聞かない */
  onTrashVideo?: () => void;
  // error
  errorMessage?: string;
};

function PhotoTile({ photo, selected, rotation, split, onSelect, onToggle }: {
  photo: VideoPhoto; selected: boolean; rotation: PhotoRotation; split: boolean;
  onSelect?: (id: string) => void; onToggle?: (id: string) => void;
}) {
  const t = useT();
  const time = formatVideoTime(photo.time);
  const toggleLabel = t(photo.excluded ? "videoPhotos.include" : "videoPhotos.exclude", { time });
  return (
    <li className={`relative rounded-md border bg-background ${selected ? "border-primary ring-1 ring-primary" : "border-border"}`}>
      <button
        type="button"
        onClick={() => onSelect?.(photo.id)}
        aria-pressed={selected}
        aria-label={t("videoPhotos.show", { time })}
        className="block w-full rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <PhotoImage photo={photo} rotation={rotation} split={split && !photo.excluded}
          className={`rounded-t-md bg-muted ${photo.excluded ? "opacity-30" : ""}`} />
        <span className="flex min-h-6 items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground">
          <span className={`tabular-nums ${photo.excluded ? "line-through" : ""}`}>{time}</span>
          {photo.similar && !photo.excluded && (
            <span className="truncate text-foreground">{t("videoPhotos.similar")}</span>
          )}
          {photo.manual && !photo.excluded && <span className="truncate">{t("videoPhotos.manual")}</span>}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onToggle?.(photo.id)}
        aria-label={toggleLabel}
        data-tooltip={toggleLabel}
        className="absolute right-1 top-1 rounded-full border border-border bg-background p-1.5 text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {photo.excluded ? <Plus size={14} /> : <X size={14} />}
      </button>
    </li>
  );
}

export function VideoPhotosDialogView(props: VideoPhotosDialogViewProps) {
  const t = useT();
  const { stage, videoName, preview } = props;
  // PDF を見ている間の × は、完了の画面に戻る（片付ける問いを残す）
  const onClose = preview && props.onClosePreview ? props.onClosePreview : props.onClose;
  const wide = stage === "review";
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("videoPhotos.title")}
        className={`flex max-h-[85vh] w-[calc(100%-2rem)] flex-col overflow-hidden rounded-lg border border-border bg-background shadow-2xl ${wide ? "h-[85vh] max-w-6xl" : preview ? "h-[85vh] max-w-3xl" : "max-w-[480px]"}`}
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <h2 className="shrink-0 text-sm font-semibold text-foreground">{t("videoPhotos.title")}</h2>
          <span className="truncate text-xs text-muted-foreground">{videoName}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("videoPhotos.close")}
            data-tooltip={t("videoPhotos.close")}
            className="ml-auto rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>
        {stage === "review" && <ReviewStage {...props} />}
        {stage === "bind" && props.bind && <BookletBindStage {...props.bind} />}
        {stage === "done" && !preview && <DoneStage {...props} />}
        {stage === "done" && preview && (
          <>
            <div className="min-h-0 flex-1 overflow-hidden">{preview}</div>
            <div className="flex justify-end border-t border-border px-4 py-3">
              <Button variant="outline" size="sm" onClick={props.onClosePreview}>{t("booklet.back")}</Button>
            </div>
          </>
        )}
        {stage === "error" && (
          <div className="flex flex-col gap-4 p-5">
            <p className="text-sm text-foreground">{props.errorMessage}</p>
            <Button variant="outline" size="sm" className="self-end" onClick={onClose}>{t("videoPhotos.close")}</Button>
          </div>
        )}
      </div>
    </div>
  );
}

function ScanProgress({ progress, found, onStop }: { progress: number; found: number; onStop?: () => void }) {
  const t = useT();
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return (
    <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xs text-foreground">{t("videoPhotos.scanning")}</span>
      <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
        aria-label={t("videoPhotos.scanning")} className="h-2 min-w-20 flex-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <span className="text-xs tabular-nums text-muted-foreground">{t("videoPhotos.found", { n: String(found) })}</span>
      <Button variant="outline" size="sm" onClick={onStop}>{t("videoPhotos.stop")}</Button>
    </div>
  );
}

function ReviewStage({
  photos = [], videoUrl, videoRef, selectedId, onSelect, onToggle, onCapture, onStep,
  scan = "idle", progress = 0, onScan, onStopScan,
  split = false, onSplitChange, rotation = 0, onRotate, saving = false, notice, onSave, onBind, bookletOnly = false, onClose,
}: VideoPhotosDialogViewProps) {
  const t = useT();
  const ownRef = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? ownRef;
  const selected = photos.find((p) => p.id === selectedId) ?? null;
  const count = outputCount(photos, split);

  // 選んだ写真の時刻へ動画を動かす（足りない場面を、その前後から探せるように）
  const time = selected?.time;
  useEffect(() => {
    const video = ref.current;
    if (!video || time === undefined) return;
    video.pause();
    video.currentTime = time;
  }, [ref, time, selectedId]);

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex shrink-0 flex-col gap-3 border-b border-border p-4 md:w-[44%] md:border-b-0 md:border-r">
          {videoUrl ? (
            <video ref={ref} src={videoUrl} controls muted playsInline preload="auto" className="max-h-[30vh] w-full rounded-md bg-black md:max-h-[60vh]" />
          ) : selected ? (
            <PhotoImage photo={selected} rotation={rotation} split={split} className="w-full rounded-md bg-muted" />
          ) : null}
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" className="mr-1" onClick={onCapture} disabled={saving}>
              <Camera />{t("videoPhotos.capture")}
            </Button>
            <Button variant="ghost" size="sm" className="px-2" onClick={() => onStep?.(-1)}
              aria-label={t("videoPhotos.prevFrame")} data-tooltip={t("videoPhotos.prevFrame")}>
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="sm" className="px-2" onClick={() => onStep?.(1)}
              aria-label={t("videoPhotos.nextFrame")} data-tooltip={t("videoPhotos.nextFrame")}>
              <ChevronRight />
            </Button>
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {(photos.length > 0 || scan === "running") && (
          <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2">
            {scan === "running" && <ScanProgress progress={progress} found={photos.length} onStop={onStopScan} />}
            {scan === "idle" && (
              <Button variant="outline" size="sm" onClick={onScan}><BookOpen />{t("videoPhotos.scan")}</Button>
            )}
            {/* 見開きの話なので、ページを拾ったあとだけ出す */}
            {scan === "done" && <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={split} onChange={(e) => onSplitChange?.(e.target.checked)} className="size-4 accent-primary" />
              {t("videoPhotos.split")}
            </label>}
            {scan !== "running" && (
              <Button variant="ghost" size="sm" onClick={onRotate}><RotateCw />{t("videoPhotos.rotate")}</Button>
            )}
          </div>
          )}
          {photos.length === 0 ? scan !== "running" && (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              <p className="text-sm text-muted-foreground">
                {t(scan === "done" ? "videoPhotos.empty" : "videoPhotos.start")}
              </p>
              {scan === "idle" && (
                <>
                  <Button variant="outline" onClick={onScan}><BookOpen />{t("videoPhotos.scan")}</Button>
                  <p className="text-xs text-muted-foreground">{t("videoPhotos.scanHint")}</p>
                </>
              )}
            </div>
          ) : (
            <ul className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto p-4 lg:grid-cols-3">
              {photos.map((p) => (
                <PhotoTile key={p.id} photo={p} selected={p.id === selectedId} rotation={rotation} split={split} onSelect={onSelect} onToggle={onToggle} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
        {notice && <p role="alert" className="mr-auto text-xs text-destructive">{notice}</p>}
        <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>{t("videoPhotos.cancel")}</Button>
        {/* 冊子の話なので、ページを拾ったあとか、冊子から開いたときだけ出す */}
        {onBind && (scan === "done" || bookletOnly) && (
          <Button variant={bookletOnly ? "primary" : "outline"} size="sm" onClick={onBind} disabled={saving || scan === "running" || count === 0}>
            <FileText />{t(bookletOnly ? "booklet.next" : "booklet.bind")}
          </Button>
        )}
        {!bookletOnly && (
          <Button size="sm" onClick={onSave} disabled={saving || scan === "running" || count === 0}>
            {saving && <Loader2 className="animate-spin" />}
            {t("videoPhotos.save", { n: String(count) })}
          </Button>
        )}
      </div>
    </>
  );
}

function DoneStage({ savedCount = 0, savedMessage, savedName = "", onOpenSaved, reading, videoSize, notice, onTrashVideo, onClose }: VideoPhotosDialogViewProps) {
  const t = useT();
  const [before, after] = savedMessage?.split("{name}") ?? [];
  return (
    <div className="flex flex-col gap-4 p-5">
      <p className="flex items-center gap-2 text-sm text-foreground">
        <Check size={16} className="shrink-0 text-primary" />
        {after === undefined ? savedMessage ?? t("videoPhotos.saved", { n: String(savedCount) }) : (
          <span className="min-w-0 break-words">
            {before}
            {onOpenSaved ? (
              <button type="button" onClick={onOpenSaved} data-tooltip={t("videoPhotos.openSaved")}
                className="text-primary underline underline-offset-2 hover:opacity-80">{savedName}</button>
            ) : savedName}
            {after}
          </span>
        )}
      </p>
      {reading}
      {onTrashVideo && (
        <p className="text-sm text-muted-foreground">
          {videoSize ? t("videoPhotos.trashAskSize", { size: videoSize }) : t("videoPhotos.trashAsk")}
        </p>
      )}
      {notice && <p role="alert" className="text-xs text-destructive">{notice}</p>}
      <div className="flex justify-end gap-2">
        {onTrashVideo && (
          <Button variant="outline" size="sm" onClick={onTrashVideo}>{t("videoPhotos.trash")}</Button>
        )}
        <Button size="sm" onClick={onClose}>{t(onTrashVideo ? "videoPhotos.keep" : "videoPhotos.close")}</Button>
      </div>
    </div>
  );
}
