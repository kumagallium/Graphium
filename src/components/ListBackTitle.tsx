// 一覧画面の見出し（「← 戻る」＋画面名）。素材・メモの一覧と同じ形。

import { useT } from "../i18n";

export function ListBackTitle({ onBack, title }: { onBack?: () => void; title?: string }) {
  const t = useT();
  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0"
      >
        {t("common.back")}
      </button>
      {title && <h1 className="m-0 text-base font-semibold text-foreground whitespace-nowrap shrink-0">{title}</h1>}
    </>
  );
}
