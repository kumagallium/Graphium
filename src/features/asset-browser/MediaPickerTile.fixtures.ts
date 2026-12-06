// Storybook 用: 素材ピッカーに並べる写真の見本（実物の代わりに、紙の色と傾きを変えた SVG）
// 画像ブロックの素材ピッカーと紙の書き込みの小窓で同じ見本を使い、並びが揃っているかを見比べる

import type { MediaIndexEntry } from "./media-index";

function paperThumb(bg: string, ink: string, tilt: number): string {
  const lines = Array.from(
    { length: 9 },
    (_, i) =>
      `<line x1="20" y1="${30 + i * 16}" x2="${120 + (i % 3) * 20}" y2="${30 + i * 16}" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`,
  ).join("");
  return (
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="#8a8172"/><g transform="rotate(${tilt} 120 90)"><rect x="30" y="10" width="180" height="160" fill="${bg}"/><g transform="translate(30 0)">${lines}</g></g></svg>`,
    )
  );
}

const image = (fileId: string, name: string, uploadedAt: string, thumb: string): MediaIndexEntry => ({
  fileId,
  name,
  type: "image",
  mimeType: name.endsWith(".png") ? "image/png" : "image/jpeg",
  url: thumb,
  thumbnailUrl: thumb,
  uploadedAt,
  usedIn: [],
});

export const storyPhotoImages: MediaIndexEntry[] = [
  image("f1", "IMG_2041.jpg", "2026-12-02T18:30:00+09:00", paperThumb("#faf6ea", "#2b4a8a", -3)),
  image("f2", "パン作りの記録.png", "2026-11-28T09:10:00+09:00", paperThumb("#ffffff", "#333333", 0)),
  image("f3", "IMG_2038.jpg", "2026-11-27T21:05:00+09:00", paperThumb("#f3efe2", "#1f6b4a", 4)),
  image("f4", "IMG_2031.jpg", "2026-11-25T08:40:00+09:00", paperThumb("#fbf8f0", "#7a2f2f", -6)),
  image("f5", "計画の印刷.png", "2026-11-20T15:12:00+09:00", paperThumb("#ffffff", "#2b4a8a", 2)),
  image("f6", "IMG_2017.jpg", "2026-11-18T19:55:00+09:00", paperThumb("#efe9da", "#333333", -2)),
];
