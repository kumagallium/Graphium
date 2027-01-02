// チャットの入力欄の枠（ノート横のチャットと、全画面のチャットで共用）
//
// 以前は、欄の右の外にボタン、欄の下に範囲と案内、と 3 つが別々の線に並び、右端がそろっていなかった。
// 欄・添付・範囲・送るボタンを 1 つの枠に入れ、右端を 1 本にそろえる。案内は枠の下に右寄せで置く。

import type { ReactNode } from "react";

/** 枠の中に置く Textarea に付けるクラス（枠線は外側の枠が持つ） */
export const CHAT_INPUT_TEXTAREA_CLASS =
  "w-full min-h-[64px] text-xs resize-none border-0 bg-transparent shadow-none focus:ring-0 focus:ring-offset-0";

export function ChatInputBox({
  textarea,
  tools,
  scope,
  send,
  hint,
}: {
  textarea: ReactNode;
  /** 送るボタンの左: 画像・声 */
  tools?: ReactNode;
  /** 左下: 探す範囲 */
  scope?: ReactNode;
  /** 右端: 送る／止める */
  send: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div>
      <div
        className="rounded-lg border border-border bg-background transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20"
        data-test="chatInputBox"
      >
        {textarea}
        {/* 範囲を先に置く。入り切らない幅（英語・韓国語の長い名前）では、範囲が上の段、添付と送るが下の段になる。
            添付を範囲の左に置くと、狭いときに 3 段に割れる */}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 px-1.5 pb-1.5 text-xs text-muted-foreground">
          {scope}
          <span className="ml-auto flex items-center gap-1.5">
            {tools}
            {send}
          </span>
        </div>
      </div>
      {hint && <div className="mt-1.5 flex justify-end text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
