// 動画から写真を取り出すダイアログの中身（抜き出し・書き出し）。素材への保存は呼び出し側が持つ
import { useCallback, useEffect, useRef, useState } from "react";
import type { Booklet } from "../booklet/BookletBindStage";
import { BookletReading, type BookletEntry } from "../booklet/BookletReading";
import { PdfViewer } from "../asset-browser/PdfViewer";
import { buildBookletPdf, readBookletPdf, readJpegPage, type JpegPage } from "../booklet/booklet-pdf";
import { bookletPages } from "../booklet/page-order";
import { useT } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { holdBackgroundWork } from "../../lib/background-work";
import { VideoPhotosDialogView, type PageScan, type VideoPhotosStage } from "./VideoPhotosDialogView";
import { readFrameRate } from "./mp4-frame-rate";
import { steadyGutters } from "./page-scan";
import { insertByTime, nextRotation, outputCount, photoFileName } from "./photo-math";
import { captureFrame, gutterOf, renderPhoto, scanPages } from "./video-frames";
import type { PhotoRotation, VideoPhoto } from "./types";

export type VideoPhotosDialogProps = {
  videoName: string;
  /** 動画を画面の中の URL（blob:）にして返す */
  loadVideo: () => Promise<string>;
  /** 写真 1 枚を素材に入れる */
  onSavePhoto: (file: File) => Promise<void>;
  /** 続きを足せる冊子（最新の版だけ） */
  booklets?: Pick<Booklet, "id" | "name" | "pageCount">[];
  loadBooklet: (id: string) => Promise<Blob>;
  /** 綴じた PDF を素材に入れ、入った素材を返す。appendTo は、続きを足した元の冊子 */
  onSaveBooklet: (pdf: { blob: Blob; name: string; pages: number; appendTo: string | null }) => Promise<BookletEntry>;
  /** 冊子の「続きのページを足す」から開いたときの、足す先 */
  appendTo?: string;
  /** 渡したときだけ、保存のあとで元の動画をゴミ箱に移すか聞く */
  onTrashVideo?: () => Promise<void>;
  onClose: () => void;
};

const DEFAULT_FRAME_RATE = 30;
const NO_BOOKLETS: NonNullable<VideoPhotosDialogProps["booklets"]> = [];
const formatSize = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

export function VideoPhotosDialog({ videoName, loadVideo, onSavePhoto, booklets = NO_BOOKLETS, loadBooklet, onSaveBooklet, appendTo, onTrashVideo, onClose }: VideoPhotosDialogProps) {
  const t = useT();
  const [stage, setStage] = useState<VideoPhotosStage>("review");
  const [errorMessage, setErrorMessage] = useState("");
  const [videoUrl, setVideoUrl] = useState<string>();
  const [videoSize, setVideoSize] = useState<string>();
  const [photos, setPhotos] = useState<VideoPhoto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scan, setScan] = useState<PageScan>("idle");
  const [progress, setProgress] = useState(0);
  const [split, setSplit] = useState(false);
  const [rotation, setRotation] = useState<PhotoRotation>(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [savedCount, setSavedCount] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRateRef = useRef(DEFAULT_FRAME_RATE);
  /** 元の大きさの写真。画面には小さい版だけを出す */
  const fullRef = useRef(new Map<string, Blob>());
  const urlsRef = useRef(new Set<string>());
  const scanAbortRef = useRef<AbortController | null>(null);
  const savedRef = useRef(new Set<string>());
  /** 素材に入れ終えた写真の id（閉じる前の確認で、残りの枚数を数える） */
  const savedIdsRef = useRef(new Set<string>());
  const addedRef = useRef(0);
  const aliveRef = useRef(true);

  const loadRef = useRef(loadVideo);
  useEffect(() => {
    aliveRef.current = true;
    const urls = urlsRef.current;
    void (async () => {
      try {
        const url = await loadRef.current();
        if (!aliveRef.current) return;
        setVideoUrl(url);
        // blob: の URL を読み直しても、中身は写されず大きさと目次だけ見られる
        const blob = await (await fetch(url)).blob();
        if (!aliveRef.current) return;
        setVideoSize(formatSize(blob.size));
        frameRateRef.current = (await readFrameRate(blob)) ?? DEFAULT_FRAME_RATE;
      } catch (err) {
        console.warn("[video-photos] 動画を開けませんでした:", err);
        if (!aliveRef.current) return;
        setErrorMessage(t("videoPhotos.openFailed"));
        setStage("error");
      }
    })();
    return () => {
      aliveRef.current = false;
      scanAbortRef.current?.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
    // 開いたときに 1 回だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startScan = useCallback(async () => {
    if (!videoUrl || scanAbortRef.current) return;
    const abort = new AbortController();
    scanAbortRef.current = abort;
    setNotice(undefined);
    setProgress(0);
    setScan("running");
    // 待つ間に窓が隠れても、遅くなったり止められたりしないようにする
    const release = holdBackgroundWork();
    try {
      await scanPages(videoUrl, {
        signal: abort.signal,
        onProgress: (ratio) => aliveRef.current && setProgress(ratio),
        onEvent: (event, frame) => {
          if (!aliveRef.current) return URL.revokeObjectURL(frame.thumbUrl);
          const id = `page-${event.index}`;
          fullRef.current.set(id, frame.full);
          urlsRef.current.add(frame.thumbUrl);
          const base = { time: event.time, url: frame.thumbUrl, width: frame.width, height: frame.height };
          setPhotos((list) =>
            event.type === "found"
              ? insertByTime(list, { id, ...base, similar: event.similar })
              : list.map((p) => (p.id === id ? { ...p, ...base } : p)),
          );
        },
      });
      if (aliveRef.current) setScan("done");
    } catch (err) {
      console.warn("[video-photos] ページを拾えませんでした:", err);
      if (!aliveRef.current) return;
      setScan("done");
      setNotice(t("videoPhotos.scanFailed"));
    } finally {
      release();
      scanAbortRef.current = null;
    }
  }, [videoUrl, t]);

  // 左右に分けるときの綴じ目。写真・向きが変わったら測り直す
  const [gutters, setGutters] = useState<Map<string, { left: number; right: number }>>(new Map());
  const pageKey = photos.map((p) => `${p.id}@${p.time}`).join();
  useEffect(() => {
    if (!split || scan === "running") return;
    let cancelled = false;
    void (async () => {
      const found: Awaited<ReturnType<typeof gutterOf>>[] = [];
      for (const p of photos) {
        if (cancelled) return;
        found.push(await gutterOf(p.url, rotation).catch(() => null));
      }
      if (cancelled) return;
      const steady = steadyGutters(found);
      setGutters(new Map(photos.map((p, i) => [p.id, steady[i]])));
    })();
    return () => { cancelled = true; };
    // photos は外す・戻すでも変わるので、写真の顔ぶれ（pageKey）だけを見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split, rotation, scan, pageKey]);

  // 撮っている間は保存を、保存している間は撮るのを待ってもらう（撮った 1 枚が保存から漏れないように）
  const [capturing, setCapturing] = useState(false);
  const capture = async () => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    setCapturing(true);
    const time = video.currentTime;
    try {
      const frame = await captureFrame(video);
      if (!aliveRef.current) return URL.revokeObjectURL(frame.thumbUrl);
      const id = `added-${(addedRef.current += 1)}`;
      fullRef.current.set(id, frame.full);
      urlsRef.current.add(frame.thumbUrl);
      setPhotos((list) => insertByTime(list, { id, time, url: frame.thumbUrl, width: frame.width, height: frame.height, manual: true }));
      setSelectedId(id);
      setNotice(undefined);
    } catch (err) {
      console.warn("[video-photos] 写真にできませんでした:", err);
      setNotice(t("videoPhotos.captureFailed"));
    } finally {
      setCapturing(false);
    }
  };

  const step = (direction: -1 | 1) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    const next = video.currentTime + direction / frameRateRef.current;
    video.currentTime = Math.min(Math.max(0, next), video.duration || next);
  };

  const save = async () => {
    setSaving(true);
    setNotice(undefined);
    const kept = photos.filter((p) => !p.excluded);
    const release = holdBackgroundWork();
    try {
      for (const [i, photo] of kept.entries()) {
        const full = fullRef.current.get(photo.id);
        if (!full) continue;
        // 途中で失敗してやり直したとき、入れ終えた分を二度入れない
        const parts = [0, 1].slice(0, split ? 2 : 1).map((n) => ({
          key: `${photo.id}@${photo.time}/${rotation}/${split ? n : "-"}`,
          name: photoFileName(videoName, i + 1, photo.time, split ? (n === 0 ? "L" : "R") : undefined),
        }));
        if (parts.every((p) => savedRef.current.has(p.key))) { savedIdsRef.current.add(photo.id); continue; }
        const gutter = split ? gutters.get(photo.id) ?? { left: 0.5, right: 0.5 } : null;
        const blobs = await renderPhoto(full, rotation, gutter);
        for (const [n, part] of parts.entries()) {
          if (savedRef.current.has(part.key)) continue;
          await onSavePhoto(new File([blobs[n]], part.name, { type: "image/jpeg" }));
          savedRef.current.add(part.key);
        }
        savedIdsRef.current.add(photo.id);
      }
      if (!aliveRef.current) return;
      setSavedCount(outputCount(photos, split));
      setStage("done");
    } catch (err) {
      console.warn("[video-photos] 素材に入れられませんでした:", err);
      if (aliveRef.current) setNotice(t("videoPhotos.saveFailed"));
    } finally {
      release();
      if (aliveRef.current) setSaving(false);
    }
  };

  // ── 1 冊の PDF にする ──
  const [targetId, setTargetId] = useState<string | null>(appendTo ?? null);
  const [bookletName, setBookletName] = useState(() => videoName.replace(/\.[A-Za-z0-9]{2,4}$/, ""));
  const [rightToLeft, setRightToLeft] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string>();
  const [savedBooklet, setSavedBooklet] = useState<BookletEntry>();
  const [lastPage, setLastPage] = useState<{ id: string; url: string }>();
  const target = booklets.find((b) => b.id === targetId) ?? null;
  const [savedName, setSavedName] = useState("");
  // できた PDF は同じ窓の中で開く。窓を閉じると、元の動画を片付ける問いに答えられなくなる
  const [previewing, setPreviewing] = useState(false);

  // つなぎ目を見せるため、足す先の最後のページを読む。読めなくても保存のときにもう一度確かめるので、絵を出さないだけにする
  const loadBookletRef = useRef(loadBooklet);
  useEffect(() => { loadBookletRef.current = loadBooklet; });
  useEffect(() => {
    if (stage !== "bind" || !targetId) return;
    let cancelled = false;
    void (async () => {
      try {
        const last = (await readBookletPdf(await loadBookletRef.current(targetId))).pop();
        if (cancelled || !last) return;
        const url = URL.createObjectURL(last.blob);
        urlsRef.current.add(url);
        setLastPage({ id: targetId, url });
      } catch (err) {
        console.warn("[booklet] 最後のページを読めませんでした:", err);
      }
    })();
    return () => { cancelled = true; };
  }, [stage, targetId]);

  const saveBooklet = async () => {
    setSaving(true);
    setNotice(undefined);
    const release = holdBackgroundWork();
    try {
      // 開いているあいだに、足す先が最新の版でなくなった。黙って新しい PDF にはしない
      if (appendTo && !target) throw new Error(`足す先の冊子がありません: ${appendTo}`);
      const before: JpegPage[] = target ? await readBookletPdf(await loadBooklet(target.id)) : [];
      const added: JpegPage[] = [];
      for (const photo of photos.filter((p) => !p.excluded)) {
        const full = fullRef.current.get(photo.id);
        // 抜けたまま綴じると、気づかないうちにページが欠ける
        if (!full) throw new Error(`写真がありません: ${photo.id}`);
        const blobs = await renderPhoto(full, rotation, split ? gutters.get(photo.id) ?? { left: 0.5, right: 0.5 } : null);
        for (const blob of split && rightToLeft ? [...blobs].reverse() : blobs) added.push(await readJpegPage(blob));
      }
      const all = [...before, ...added];
      const name = target?.name ?? bookletName.trim();
      const saved = await onSaveBooklet({ blob: buildBookletPdf(all), name, pages: all.length, appendTo: target?.id ?? null });
      if (!aliveRef.current) return;
      setSavedBooklet(saved);
      // {name} は残す。画面で、押すと開ける名前に差し替える
      setSavedMessage(t(target ? "booklet.appended" : "booklet.created", { n: String(all.length) }));
      setSavedName(name);
      setStage("done");
    } catch (err) {
      console.warn("[booklet] PDF にできませんでした:", err);
      if (aliveRef.current) setNotice(t(target || appendTo ? "booklet.appendFailed" : "booklet.createFailed"));
    } finally {
      release();
      if (aliveRef.current) setSaving(false);
    }
  };

  const shownPhotos = split ? photos.map((p) => {
    const g = gutters.get(p.id);
    return g ? { ...p, gutter: (g.left + g.right) / 2 } : p;
  }) : photos;

  // 拾った写真は閉じると消えるので、まだ入れていないものがあるときだけ確かめる
  const close = async () => {
    if (saving) return;
    // 「素材に入れる」ボタンと同じ数え方（左右に分けるときは 1 見開きで 2 枚）
    const unsaved = stage === "done" ? 0 : outputCount(photos.filter((p) => !savedIdsRef.current.has(p.id)), split);
    if (unsaved > 0) {
      const ok = await confirmAction(t("videoPhotos.discardConfirm", { n: String(unsaved) }), {
        confirmLabel: t("videoPhotos.discard"), destructive: true,
      });
      if (!ok) return;
    }
    onClose();
  };

  return (
    <VideoPhotosDialogView
      stage={stage}
      onClose={() => void close()}
      videoName={videoName}
      videoUrl={videoUrl}
      videoRef={videoRef}
      photos={shownPhotos}
      scan={scan}
      progress={progress}
      onScan={() => void startScan()}
      onStopScan={() => scanAbortRef.current?.abort()}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onToggle={(id) => setPhotos((list) => list.map((p) => (p.id === id ? { ...p, excluded: !p.excluded } : p)))}
      onCapture={() => void capture()}
      onStep={step}
      split={split}
      onSplitChange={setSplit}
      rotation={rotation}
      onRotate={() => setRotation(nextRotation)}
      saving={saving || capturing}
      notice={notice}
      onSave={() => void save()}
      onBind={() => { setNotice(undefined); setStage("bind"); }}
      bookletOnly={!!appendTo}
      bind={{
        pages: bookletPages(shownPhotos, split, rightToLeft), rotation, split, rightToLeft, onRightToLeftChange: setRightToLeft,
        booklets: booklets.map((b) => (b.id === lastPage?.id ? { ...b, lastPageUrl: lastPage.url } : b)),
        targetId: target?.id ?? null, onTargetChange: setTargetId, targetFixed: !!appendTo,
        name: bookletName, onNameChange: setBookletName, saving, notice,
        onBack: () => { setNotice(undefined); setStage("review"); }, onSave: () => void saveBooklet(),
      }}
      savedMessage={savedMessage}
      savedName={savedName}
      onOpenSaved={savedBooklet ? () => setPreviewing(true) : undefined}
      preview={previewing && savedBooklet ? <PdfViewer entry={savedBooklet} /> : undefined}
      onClosePreview={() => setPreviewing(false)}
      savedCount={savedCount}
      reading={savedBooklet && <BookletReading entry={savedBooklet} prominent />}
      videoSize={videoSize}
      onTrashVideo={onTrashVideo ? () => {
        void onTrashVideo().then(onClose, () => setNotice(t("videoPhotos.trashFailed")));
      } : undefined}
      errorMessage={errorMessage}
    />
  );
}
