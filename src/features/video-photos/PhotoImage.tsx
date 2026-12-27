import type { CSSProperties } from "react";
import type { PhotoRotation, VideoPhoto } from "./types";

/** 向きを変えた写真。枠の縦横比も一緒に変わる */
export function PhotoImage({ photo, rotation, split, className }: {
  photo: VideoPhoto; rotation: PhotoRotation; split: boolean; className?: string;
}) {
  const sideways = rotation === 90 || rotation === 270;
  const w = sideways ? photo.height : photo.width;
  const h = sideways ? photo.width : photo.height;
  const img: CSSProperties = {
    width: sideways ? `${(h / w) * 100}%` : "100%",
    height: sideways ? `${(w / h) * 100}%` : "100%",
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
  };
  return (
    <span className={`relative block overflow-hidden ${className ?? ""}`} style={{ aspectRatio: `${w} / ${h}` }}>
      <img src={photo.url} alt="" draggable={false} className="absolute left-1/2 top-1/2 max-w-none" style={img} />
      {split && (
        <span aria-hidden className="absolute inset-y-0 -translate-x-1/2 border-l-2 border-dashed border-primary" style={{ left: `${(photo.gutter ?? 0.5) * 100}%` }} />
      )}
    </span>
  );
}
