import type { PhotoRotation, VideoPhoto } from "./types";

/** 秒を「0:05」「1:02:03」の形にする */
export function formatVideoTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds + 1e-3) : 0; // コマ送りの誤差（96.9999999）で 1 秒前にしない
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function nextRotation(r: PhotoRotation): PhotoRotation {
  return ((r + 90) % 360) as PhotoRotation;
}

/** 素材に入る枚数（左右に分けるときは 1 枚が 2 枚になる） */
export function outputCount(photos: VideoPhoto[], split: boolean): number {
  return photos.filter((p) => !p.excluded).length * (split ? 2 : 1);
}

/** 時刻の順に差し込む */
export function insertByTime(photos: VideoPhoto[], added: VideoPhoto): VideoPhoto[] {
  return [...photos, added].sort((a, b) => a.time - b.time);
}

/** 素材の名前。どの動画の何秒かが分かり、名前の順に並べても動画の順になる */
export function photoFileName(videoName: string, order: number, time: number, side?: "L" | "R"): string {
  const base = videoName.replace(/\.[A-Za-z0-9]{2,4}$/, "") || "video";
  const at = formatVideoTime(time).replace(/:/g, "m").replace(/^(\d+)m(\d+)m/, "$1h$2m");
  return `${base}_${String(order).padStart(3, "0")}${side ?? ""}_${at}s.jpg`;
}
