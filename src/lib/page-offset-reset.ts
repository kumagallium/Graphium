// 触る端末で、画面ごと上へずれたまま戻らないのを直す。
//
// キーボードが出ると、OS はカーソルの行が見えるまで画面ごと上へずらす。閉じれば戻るはずだが、
// 外付けのキーボードの小さな帯（かな・B I U・マイク）に変わったときや、入力欄が消えたときは、ずれが残る。
// 残ると、上のバーが欠け、下に何も無い帯が見える（iPad で「謎の白い余白」と言われたもの）。
// アプリの画面はページとしては動かない作り（中の欄がスクロールする）なので、ずれは 0 に戻してよい

/** これより縮んでいたら、画面のキーボードが出ている（px。ほかのキーボードの判定と同じ） */
const KEYBOARD_MIN_HEIGHT = 150;
/** 動きが止まったとみなすまで（ms） */
export const OFFSET_SETTLE_MS = 250;

export type PageOffset = {
  /** ずれの量（px） */
  offset: number;
  /** ページの高さ（キーボードで縮まない方） */
  layoutHeight: number;
  /** 見えている高さ */
  visibleHeight: number;
  /** ページそのものの中身の高さ */
  contentHeight: number;
  /** 指で拡大している */
  zoomed: boolean;
  /** 書いている行の下端（見えている範囲の上からの高さ）。書いていなければ null */
  caretBottom: number | null;
};

/** ずれを戻してよいか */
export function shouldResetOffset(p: PageOffset): boolean {
  if (p.offset < 1 || p.zoomed) return false;
  // キーボードが出ている間のずれは、カーソルを見せるためのもの
  if (p.layoutHeight - p.visibleHeight > KEYBOARD_MIN_HEIGHT) return false;
  // ページそのものが長い画面（共有ノートの閲覧など）は、ふつうのスクロール
  if (p.contentHeight > p.layoutHeight + 1) return false;
  // 戻すと、書いている行が帯の裏に入るなら触らない
  return p.caretBottom === null || p.caretBottom + p.offset <= p.visibleHeight;
}

/** いま書いている行の下端（getBoundingClientRect の座標）。測れなければ入力欄の下端 */
function caretBottom(): number | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active.isContentEditable) {
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      const rect = selection.getRangeAt(0).getClientRects()[0];
      if (rect) return rect.bottom;
      // 空の行は範囲の四角が無い。行の要素で測る
      const node = selection.anchorNode;
      const element = node instanceof Element ? node : node?.parentElement;
      if (element && element !== active) return element.getBoundingClientRect().bottom;
    }
    return null;
  }
  return active.matches("input, textarea") ? active.getBoundingClientRect().bottom : null;
}

export function initPageOffsetReset(): () => void {
  const viewport = window.visualViewport;
  if (!viewport || navigator.maxTouchPoints === 0) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    const root = document.documentElement;
    const top = viewport.pageTop - window.scrollY;
    const caret = caretBottom();
    if (
      shouldResetOffset({
        offset: viewport.pageTop,
        layoutHeight: root.clientHeight,
        visibleHeight: viewport.height,
        contentHeight: root.scrollHeight,
        // 倍率（scale）では見ない。表示の拡大（設定の 125% など）でも 1 でなくなる
        zoomed: viewport.width < root.clientWidth - 1,
        caretBottom: caret === null ? null : caret - top,
      })
    ) {
      window.scrollTo(0, 0);
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(check, OFFSET_SETTLE_MS);
  };
  const events: [EventTarget, string][] = [
    [viewport, "resize"],
    [viewport, "scroll"],
    [window, "scroll"],
    [document, "focusout"],
  ];
  for (const [target, name] of events) target.addEventListener(name, schedule);
  return () => {
    clearTimeout(timer);
    for (const [target, name] of events) target.removeEventListener(name, schedule);
  };
}
