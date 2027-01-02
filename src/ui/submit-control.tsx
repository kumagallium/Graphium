// 複数行の欄で共用する「送る」の部品。
//
// 複数行の欄は、どこでも Enter が改行、⌘+Enter（Windows / Linux は Ctrl+Enter）が保存・投稿。
// ⌘ の無いスマホや iPad でも送れるように、欄の右下にはいつも同じボタンを置く。

import { ArrowUp } from "lucide-react";
import { formatShortcut } from "../lib/shortcut-label";
import { cn } from "../lib/utils";
import { Button } from "./button";

/** 保存・投稿のキーか。変換中のキーは呼び出し側が先に除く */
export function isSubmitKey(e: { key: string; metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.key === "Enter" && (e.metaKey || e.ctrlKey);
}

/** ヒント文に入れるキーの表記（⌘+Enter / Ctrl+Enter） */
export function submitShortcut(): string {
  return formatShortcut(["mod", "Enter"], { macSeparator: "+" });
}

/** 欄の右下に置くボタン。メモの保存にも使うので、外へ送るように見える紙飛行機は使わない */
export function SubmitIconButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      className="h-7 w-7 shrink-0 self-end p-0"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      data-tooltip={label}
    >
      <ArrowUp size={14} aria-hidden />
    </Button>
  );
}

/** 送るキーの案内。キーボードの無いタッチの画面では出さない（ボタンで送れる） */
export function SubmitKeyHint({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn("text-[10px] text-text-tertiary [@media(pointer:coarse)]:hidden", className)}>
      {children}
    </span>
  );
}
