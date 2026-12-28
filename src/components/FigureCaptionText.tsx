// 図の説明（キャプション）の文字。体裁は app.css の .gph-figure-caption（写真・チャート・Python で共通）
import { splitFigureLabel } from "../lib/figure-label";

export function FigureCaptionText({ text }: { text: string }) {
  const { label, rest } = splitFigureLabel(text);
  return (
    <span className="gph-figure-caption-text">
      {label && <strong>{label}</strong>}
      {rest}
    </span>
  );
}
