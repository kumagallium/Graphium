// 素材ピークの印の列（MaterialPeekShortcuts）に並ぶ、文字つきの印 1 つ。
// アイコンだけだと何の入口か分からないので、必ず文字を添える。
// 0 件（まだ何も無いが、押せば始められる）は薄く出す。

import type { MouseEvent, ReactNode } from "react";

export type PeekShortcutPillProps = {
  icon: ReactNode;
  label: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  /** ツールチップ（押すと何が起きるか） */
  tooltip?: string;
  /** まだ中身が無い（薄く出す） */
  empty?: boolean;
  /** 小窓を開いている間 true */
  active?: boolean;
  /** テストが印を引き当てるための値（data-peek-shortcut） */
  testId: string;
};

export function PeekShortcutPill({ icon, label, onClick, tooltip, empty = false, active = false, testId }: PeekShortcutPillProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      // 本文の選択やフォーカスを奪わない
      onMouseDown={(e) => e.preventDefault()}
      {...(tooltip ? { "data-tooltip": tooltip } : {})}
      data-peek-shortcut={testId}
      aria-pressed={active || undefined}
      className={
        "inline-flex items-center gap-1 rounded-full border border-border text-xs leading-none transition-colors " +
        (active
          ? "bg-muted text-foreground"
          : "bg-background text-muted-foreground hover:text-foreground hover:bg-muted")
      }
      style={{ height: 22, padding: "0 8px", opacity: empty && !active ? 0.7 : 1 }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
