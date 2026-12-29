// 「配置」を出すブロックの決め打ち（ここ 1 か所）。
//
// 計算・Python・数式・図は幅いっぱいに描くので寄せても見た目が変わらず、ステップは
// 見出しの帯と欄が崩れる。ステップは保存済みの値も app.css で無視する。
const NO_ALIGNMENT_TYPES = new Set(["step", "calc", "python", "math", "diagram"]);

export function supportsAlignment(blockType: string): boolean {
  return !NO_ALIGNMENT_TYPES.has(blockType);
}
