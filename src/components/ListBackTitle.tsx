// 一覧画面の見出し（「← 戻る」＋画面名）。素材・メモの一覧と同じ形。

import { useT } from "../i18n";

export function ListBackTitle({
  onBack,
  title,
  hideBack = false,
}: {
  onBack?: () => void;
  title?: string;
  /** 画面の中に別の「戻る」があるときは、こちらを出さない（2 つ並べない） */
  hideBack?: boolean;
}) {
  const t = useT();
  return (
    <>
      {!hideBack && (
        <button
          type="button"
          onClick={onBack}
          className="gph-touch-target text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0"
        >
          {t("common.back")}
        </button>
      )}
      {title && <h1 className="m-0 text-base font-semibold text-foreground whitespace-nowrap shrink-0">{title}</h1>}
    </>
  );
}
