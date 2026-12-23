/**
 * ラベルの札の文字色。暗い表示では、薄く敷いた同じ色の地に沈まないよう白を混ぜる。
 * 混ぜる量は app.css の --label-ink-keep（明るい表示と印刷では 100% ＝元の色のまま）。
 */
export function labelInk(color: string): string {
  return `color-mix(in oklab, ${color} var(--label-ink-keep, 100%), white)`;
}
