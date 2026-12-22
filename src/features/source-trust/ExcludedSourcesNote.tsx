// 回答の下に出す 1 行。「参照しない」の印で AI に渡さなかった資料があることを見えるようにする。
//
// 利用者が自分で付けた印でも、外れていることが画面に出ないと「隠れたフィルター」になる。
// 0 件のときは何も出さない。

import { BotOff } from "lucide-react";
import { useT } from "../../i18n";

export function ExcludedSourcesNote({ count }: { count: number }) {
  const t = useT();
  if (count <= 0) return null;
  return (
    <p
      data-testid="excluded-sources-note"
      className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted-foreground"
    >
      <BotOff size={11} aria-hidden className="shrink-0" />
      {t("trust.excludedNote", { count: String(count) })}
    </p>
  );
}
