/** 縦に並んだページのうち、高さ y にあるページ（すき間なら次のページ、末尾より下なら最後のページ） */
export function pageAtMiddle(pages: { page: number; bottom: number }[], y: number): number | undefined {
  const sorted = [...pages].sort((a, b) => a.page - b.page);
  return (sorted.find((p) => p.bottom > y) ?? sorted[sorted.length - 1])?.page;
}
