// ストーリー用: 一覧の操作（外す・戻す・足す・分ける・回す）を実際に動かす。保存はしない
import { useEffect, useRef, useState } from "react";
import { VideoPhotosDialogView, type PageScan, type VideoPhotosStage } from "./VideoPhotosDialogView";
import type { Booklet } from "../booklet/BookletBindStage";
import { bookletPages } from "../booklet/page-order";
import { useT } from "../../i18n";
import { insertByTime, nextRotation, outputCount } from "./photo-math";
import type { PhotoRotation, VideoPhoto } from "./types";

/** 見本のコマ送りの幅。動画の本当のコマ数は、つなぐときに動画から調べる */
const STEP_SECONDS = 1 / 30;

export function VideoPhotosHarness({ found, initialScan = "idle", videoUrl, videoName, videoSize, initialSplit = false, booklets = [], appendTo, initialStage = "review" }: {
  /** 「まとめて拾う」で見つかることにする写真 */
  found: VideoPhoto[]; initialScan?: PageScan; videoUrl?: string; videoName: string; videoSize?: string; initialSplit?: boolean;
  booklets?: Booklet[];
  /** 冊子の「続きのページを足す」から開いたことにする */
  appendTo?: string;
  initialStage?: VideoPhotosStage;
}) {
  const t = useT();
  const [targetId, setTargetId] = useState<string | null>(appendTo ?? null);
  const [name, setName] = useState(videoName.replace(/\.[A-Za-z0-9]{2,4}$/, ""));
  const [rightToLeft, setRightToLeft] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string>();
  const [photos, setPhotos] = useState<VideoPhoto[]>(initialScan === "done" ? found : []);
  const [scan, setScan] = useState<PageScan>(initialScan);
  const [progress, setProgress] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [split, setSplit] = useState(initialSplit);
  const [rotation, setRotation] = useState<PhotoRotation>(0);
  const [stage, setStage] = useState<VideoPhotosStage>(initialStage);
  const videoRef = useRef<HTMLVideoElement>(null);
  const added = useRef(0);

  // 拾っている様子だけをまねる（本物の処理ではない）
  useEffect(() => {
    if (scan !== "running") return;
    let i = 0;
    const timer = setInterval(() => {
      const next = found[i];
      i += 1;
      if (next) setPhotos((list) => insertByTime(list, next));
      setProgress(i / found.length);
      if (i >= found.length) setScan("done");
    }, 150);
    return () => clearInterval(timer);
  }, [scan, found]);

  const step = (direction: -1 | 1) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    video.currentTime = Math.max(0, video.currentTime + direction * STEP_SECONDS);
  };

  const capture = () => {
    const video = videoRef.current;
    const base = photos.find((p) => p.id === selectedId) ?? found[0];
    const id = `added-${(added.current += 1)}`;
    let photo: VideoPhoto | null = null;
    if (video?.videoWidth) {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")?.drawImage(video, 0, 0);
      photo = { id, time: video.currentTime, url: canvas.toDataURL("image/jpeg", 0.85), width: canvas.width, height: canvas.height, manual: true };
    } else if (base) {
      photo = { ...base, id, time: base.time + 1, manual: true, similar: false, excluded: false };
    }
    if (!photo) return;
    const next = photo;
    setPhotos((list) => insertByTime(list, next));
    setSelectedId(id);
  };

  const pages = bookletPages(photos, split, rightToLeft);
  const target = booklets.find((b) => b.id === targetId);
  const saveBooklet = () => {
    setSavedMessage(target
      ? t("booklet.appended", { name: target.name, n: String(target.pageCount + pages.length) })
      : t("booklet.created", { name, n: String(pages.length) }));
    setStage("done");
  };

  return (
    <VideoPhotosDialogView
      stage={stage}
      onClose={() => setStage("review")}
      videoName={videoName}
      videoUrl={videoUrl}
      videoRef={videoRef}
      photos={photos}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onToggle={(id) => setPhotos((list) => list.map((p) => (p.id === id ? { ...p, excluded: !p.excluded } : p)))}
      onCapture={capture}
      onStep={step}
      scan={scan}
      progress={progress}
      onScan={() => setScan("running")}
      onStopScan={() => setScan("done")}
      split={split}
      onSplitChange={setSplit}
      rotation={rotation}
      onRotate={() => setRotation(nextRotation)}
      onSave={() => { setSavedMessage(undefined); setStage("done"); }}
      onBind={() => setStage("bind")}
      bookletOnly={!!appendTo}
      bind={{
        pages, rotation, split, rightToLeft, onRightToLeftChange: setRightToLeft,
        booklets, targetId, onTargetChange: setTargetId, targetFixed: !!appendTo,
        name, onNameChange: setName, onBack: () => setStage("review"), onSave: saveBooklet,
      }}
      savedMessage={savedMessage}
      savedCount={outputCount(photos, split)}
      videoSize={videoSize}
      onTrashVideo={() => setStage("review")}
    />
  );
}
