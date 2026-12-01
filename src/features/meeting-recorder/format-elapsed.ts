// 録音の経過時間の表記

/** 00:12:34 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

/** 狭い場所用。1 時間までは 12:34、過ぎたら 1:02:05 */
export function formatElapsedShort(ms: number): string {
  return formatElapsed(ms).replace(/^00:/, "").replace(/^0(?=\d:\d\d:)/, "");
}
