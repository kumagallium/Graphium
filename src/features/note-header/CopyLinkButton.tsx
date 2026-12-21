// ノート右上の「リンクをコピー」アイコン（「…」ボタンのすぐ左）。
// 押すとリンクをコピーし、1 秒ほどチェックの印に変わる。
import { useEffect, useRef, useState } from "react";
import { Check, Link2 } from "lucide-react";

export function CopyLinkButton({ onCopy, t }: { onCopy: () => void; t: (key: string) => string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <button
      type="button"
      onClick={() => {
        onCopy();
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1000);
      }}
      className="shrink-0 p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
      aria-label={t("share.copyLink")}
      data-tooltip={copied ? t("share.linkCopied") : t("share.copyLink")}
    >
      {copied ? <Check size={16} /> : <Link2 size={16} />}
    </button>
  );
}
