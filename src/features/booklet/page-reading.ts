// 綴じた PDF の、まだ AI が読んでいないページ
export function unreadPages(total: number, readings: ReadonlyMap<number, unknown>): number[] {
  return Array.from({ length: total }, (_, i) => i + 1).filter((n) => !readings.has(n));
}
