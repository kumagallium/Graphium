// メモ一覧（ギャラリーのカード・一覧の行）の本文。
// 既定は決まった行数で切り、切れているメモにだけ「続きを表示」を出して、その場で全文に伸ばす。
// 切れていないメモには何も足さない（一覧の見渡しやすさを保つ）。

import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useT } from "../../i18n";

type Props = {
  text: string;
  /**
   * card: 4 行で切り、本文の下に文字のボタンを置く（ギャラリー）
   * row: 1 行で切り、本文の右に小さな矢印を置く（一覧。切れていない行と高さをそろえる）
   */
  variant: "card" | "row";
  /** 本文の <p> / <span> に足すクラス（字下げなど） */
  textClassName?: string;
};

export function ExpandableMemoText({ text, variant, textClassName = "" }: Props) {
  const t = useT();
  const textRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  // 畳んだ状態で本文があふれているか。開いている間は測れないので、最後に測った値を持ち続ける
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || expanded) return;
    const measure = () => {
      // 1px は小数の行高による端数のずれを吸収する
      setOverflowing(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    // カードの幅が変わると折り返しが変わるので測り直す（サイドバーの開閉・ウィンドウ幅）
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  const toggle = (e: ReactMouseEvent) => {
    // カード・行のクリック（詳細を開く）にしない
    e.stopPropagation();
    setExpanded((v) => !v);
  };
  // 一覧の行は mousedown でドラッグ範囲選択が始まるので、そちらも止める
  const stopMouseDown = (e: ReactMouseEvent) => e.stopPropagation();

  const label = expanded ? t("memo.showLess") : t("memo.showMore");
  const showToggle = overflowing || expanded;

  if (variant === "row") {
    return (
      <div className="flex items-start gap-1 min-w-0">
        <span
          ref={(el) => { textRef.current = el; }}
          className={`flex-1 min-w-0 text-foreground whitespace-pre-wrap break-all ${expanded ? "" : "line-clamp-1"} ${textClassName}`}
          // 畳んでいる間だけ、ホバーで全文を見られるようにする（従来どおり）
          title={expanded ? undefined : text}
        >
          {text}
        </span>
        {showToggle && (
          <button
            type="button"
            onClick={toggle}
            onMouseDown={stopMouseDown}
            aria-expanded={expanded}
            aria-label={label}
            data-tooltip={label}
            className="shrink-0 p-0.5 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
          >
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mb-2">
      <p
        ref={(el) => { textRef.current = el; }}
        className={`text-sm text-foreground whitespace-pre-wrap break-words ${expanded ? "" : "line-clamp-4"} ${textClassName}`}
      >
        {text}
      </p>
      {showToggle && (
        <button
          type="button"
          onClick={toggle}
          onMouseDown={stopMouseDown}
          aria-expanded={expanded}
          className="mt-1 inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-primary transition-colors"
        >
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          {label}
        </button>
      )}
    </div>
  );
}
