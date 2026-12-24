// MathLive の <math-field> を React から扱うラッパ。
//
// LaTeX を知らなくても数式を書けるようにするための視覚的な数式エディタ。
// `x/y` と打てば分数に、`sqrt` で根号になり、記号パレット（仮想キーボード）からも
// 入力できる。値は LaTeX 文字列なので、保存形式は LaTeX 直書きのときと同じ。
//
// JSX ではなく document.createElement で組み立てる。カスタム要素は mathlive を
// 動的 import した後でないと定義されず、JSX で書くと型定義も別途必要になるため。

import { useEffect, useRef, useState } from "react";
import { loadMathLive } from "./mathlive-setup";
import { isImeKeyEvent } from "../../lib/ime-enter";
import { t } from "../../i18n";

export type MathCommitReason = "enter" | "other";

export type MathFieldProps = {
  /** LaTeX ソース */
  value: string;
  /** 入力のたびに呼ばれる（逐次保存用） */
  onChange: (latex: string) => void;
  /**
   * 編集を終えたときに呼ばれる。reason が "enter" は Enter で確定したとき
   *（呼び出し側は続きを書ける場所へカーソルを移せる）。それ以外（Escape・フォーカスが外れた）は "other"
   */
  onCommit?: (reason: MathCommitReason) => void;
  /** マウント時にフォーカスする */
  autoFocus?: boolean;
  /** 本文中に置くコンパクト表示にする */
  inline?: boolean;
};

/**
 * math-field の「編集を終えた」を、Enter で確定したのかそれ以外かに分けて知らせる。
 *
 * MathLive は Enter でも blur でも change を飛ばすので、change だけでは区別できない。
 * Enter（画面のキーボードの確定キーを含む）は change の直前に改行の beforeinput を飛ばす。
 * また、多段の式（align など）では Enter が change のあとに行を足すので、
 * そのときは編集を続ける。日本語変換の確定の Enter では何もしない。
 */
export function watchCommit(
  mf: HTMLElement & { value: string },
  onCommit: (reason: MathCommitReason) => void,
): void {
  let composing = false;
  let lastCompositionEndAt = 0;
  let imeKey = false;
  let lineBreak: { before: string; ime: boolean } | null = null;

  mf.addEventListener("compositionstart", () => {
    composing = true;
  });
  mf.addEventListener("compositionend", () => {
    composing = false;
    lastCompositionEndAt = Date.now();
  });
  // MathLive の内側の処理より先に判定したいので capture で受ける
  mf.addEventListener(
    "keydown",
    (e) => {
      const event = e as KeyboardEvent;
      imeKey = isImeKeyEvent({
        composingNow: composing,
        isComposing: event.isComposing,
        keyCode: event.keyCode,
        msSinceCompositionEnd: Date.now() - lastCompositionEndAt,
      });
    },
    true,
  );
  mf.addEventListener("beforeinput", (e) => {
    const event = e as InputEvent;
    // WebKit は inputType を落とすことがあり、MathLive は同じ値を data にも入れる
    if (event.inputType !== "insertLineBreak" && event.data !== "insertLineBreak") return;
    const pressed = { before: mf.value, ime: imeKey };
    lineBreak = pressed;
    // change が続かなかった改行は持ち越さない（次の blur を Enter と取り違えない）
    setTimeout(() => {
      if (lineBreak === pressed) lineBreak = null;
    }, 0);
  });
  mf.addEventListener("change", () => {
    const pressed = lineBreak;
    lineBreak = null;
    if (!pressed) {
      onCommit("other");
      return;
    }
    if (pressed.ime) return;
    setTimeout(() => {
      // 式に行が足された（多段の式の Enter）: 編集を続ける
      if (mf.value !== pressed.before) return;
      onCommit("enter");
    }, 0);
  });
}

export function MathField({ value, onChange, onCommit, autoFocus, inline }: MathFieldProps) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const fieldRef = useRef<any>(null);
  const [ready, setReady] = useState(false);

  // イベントリスナーは 1 回だけ張るので、最新のコールバックを ref 経由で参照する
  const onChangeRef = useRef(onChange);
  const onCommitRef = useRef(onCommit);
  const valueRef = useRef(value);
  onChangeRef.current = onChange;
  onCommitRef.current = onCommit;
  valueRef.current = value;

  useEffect(() => {
    let cancelled = false;
    loadMathLive().then(() => {
      if (cancelled || !hostRef.current) return;

      const mf = document.createElement("math-field") as any;
      mf.value = valueRef.current;
      // 仮想キーボードはタッチ端末で自動表示。デスクトップは物理キーボードで入力する
      mf.mathVirtualKeyboardPolicy = "auto";
      mf.style.width = "100%";
      mf.style.fontSize = inline ? "1em" : "1.15em";

      mf.addEventListener("input", () => onChangeRef.current(mf.value));
      watchCommit(mf, (reason) => onCommitRef.current?.(reason));
      // BlockNote 側にキーを渡すとブロック削除・改行挿入と競合するため止める
      mf.addEventListener("keydown", (e: KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onCommitRef.current?.("other");
        }
      });

      hostRef.current.appendChild(mf);
      fieldRef.current = mf;
      setReady(true);
      if (autoFocus) mf.focus();
    });

    return () => {
      cancelled = true;
      fieldRef.current?.remove();
      fieldRef.current = null;
    };
    // マウント時に 1 回だけ組み立てる（value の同期は下の effect が担当）
  }, [inline, autoFocus]);

  // 外部（undo / LaTeX ソース編集）で値が変わったときだけ書き戻す。
  // 毎回代入するとユーザーの入力中にカーソルが先頭へ飛ぶ。
  useEffect(() => {
    const mf = fieldRef.current;
    if (mf && mf.value !== value) mf.value = value;
  }, [value]);

  return (
    <span ref={hostRef} style={{ display: "block", width: "100%" }}>
      {!ready && (
        <span style={{ fontSize: 13, color: "var(--color-text-tertiary)" }}>
          {t("math.loadingEditor")}
        </span>
      )}
    </span>
  );
}
