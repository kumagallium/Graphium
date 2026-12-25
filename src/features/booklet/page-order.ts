import type { VideoPhoto } from "../video-photos/types";

/** 冊子の 1 ページ。side が無ければ写真 1 枚がそのまま 1 ページ */
export type BookletPage = { id: string; photo: VideoPhoto; side?: "L" | "R" };

/** 写真を冊子のページの順に並べる。右開き（縦書きの本など）は、見開きの右を先にする */
export function bookletPages(photos: VideoPhoto[], split: boolean, rightToLeft: boolean): BookletPage[] {
  const sides = rightToLeft ? (["R", "L"] as const) : (["L", "R"] as const);
  return photos
    .filter((p) => !p.excluded)
    .flatMap((photo): BookletPage[] =>
      split ? sides.map((side) => ({ id: `${photo.id}-${side}`, photo, side })) : [{ id: photo.id, photo }]);
}
