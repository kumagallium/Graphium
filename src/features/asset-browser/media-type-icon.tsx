// 素材の種類の印（サムネイルを出さない行の行頭）。

import type { MediaIndexEntry } from "./media-index";

const GLYPHS: Partial<Record<MediaIndexEntry["type"], string>> = {
  pdf: "📕",
  url: "🔗",
  document: "📝",
  data: "🧾",
  image: "🖼️",
};

export function MediaTypeIcon({ type, size = 32 }: { type: MediaIndexEntry["type"] | "note"; size?: number }) {
  const glyph = type === "note" ? "📄" : (GLYPHS[type] ?? "📎");
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: size / 2,
        borderRadius: "var(--r-1)",
        background: "var(--paper-2)",
      }}
    >
      {glyph}
    </span>
  );
}
