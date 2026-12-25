// ストーリー用: 一覧の操作（外す・戻す・足す・分ける・回す）を実際に動かす。保存はしない
import { useRef, useState } from "react";
import { VideoPhotosDialogView, type VideoPhotosStage } from "./VideoPhotosDialogView";
import { insertByTime, nextRotation, outputCount } from "./photo-math";
import type { PhotoRotation, VideoPhoto } from "./types";

export function VideoPhotosHarness({ initial, videoUrl, videoName, videoSize, initialSplit = false }: {
  initial: VideoPhoto[]; videoUrl?: string; videoName: string; videoSize?: string; initialSplit?: boolean;
}) {
  const [photos, setPhotos] = useState(initial);
  const [selectedId, setSelectedId] = useState<string | null>(initial[0]?.id ?? null);
  const [split, setSplit] = useState(initialSplit);
  const [rotation, setRotation] = useState<PhotoRotation>(0);
  const [stage, setStage] = useState<VideoPhotosStage>("review");
  const videoRef = useRef<HTMLVideoElement>(null);
  const added = useRef(0);

  const capture = () => {
    const video = videoRef.current;
    const base = photos.find((p) => p.id === selectedId);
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
      split={split}
      onSplitChange={setSplit}
      rotation={rotation}
      onRotate={() => setRotation(nextRotation)}
      onSave={() => setStage("done")}
      savedCount={outputCount(photos, split)}
      videoSize={videoSize}
      onTrashVideo={() => setStage("review")}
    />
  );
}
