// 前後の文を 1 つにまとめ、消す所に取り消し線、足す所に下線を付けて見せる（カードの一覧で使う）

import { useMemo } from "react";
import { diffText } from "./text-diff";

export function DiffText({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffText(before, after), [before, after]);
  return (
    <p className="min-w-0 whitespace-pre-wrap break-words px-2 pb-1.5 text-xs text-foreground">
      {parts.map((p, i) =>
        p.kind === "same" ? (
          <span key={i}>{p.text}</span>
        ) : p.kind === "del" ? (
          <span key={i} role="deletion" className="gph-edit-del">{p.text}</span>
        ) : (
          <span key={i} role="insertion" className="gph-edit-add">{p.text}</span>
        ),
      )}
    </p>
  );
}
