// 題の欄を、中身の行数に合わせた高さにする。
//
// 測るには、いったん高さを auto に戻す必要がある。題が 2 行以上に折り返していると、その瞬間に
// 欄が 1 行に縮み、下の本文が上へずれる。WebKit（デスクトップ版）はこのずれを自動のスクロール補正
// （overflow-anchor）で追うので、描き直しのたびに測ると、触っていないのに本文が動く。
// 文字も幅も前と同じなら、高さは変わらないので測らない。

const fitted = new WeakMap<HTMLTextAreaElement, { value: string; width: number }>();

export function fitTextareaHeight(el: HTMLTextAreaElement): void {
  const last = fitted.get(el);
  const width = el.clientWidth;
  // 文字の大きさやフォントが変わって中身がはみ出したときは、文字も幅も同じでも測り直す
  if (last && last.value === el.value && last.width === width && el.scrollHeight <= el.clientHeight) return;
  el.style.height = "auto";
  el.style.height = el.scrollHeight + "px";
  fitted.set(el, { value: el.value, width });
}
