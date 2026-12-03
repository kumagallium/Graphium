// ノート右上（マイクの左隣）の「紙の写真から入れる」アイコンボタン。見た目は隣のマイクのボタンとそろえる

import { ScanText } from "lucide-react";
import { useT } from "../../i18n";

export function PaperNotesButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t("paperNotes.buttonHint")}
      data-tooltip={t("paperNotes.buttonHint")}
      onClick={onClick}
      className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
    >
      <ScanText size={16} />
    </button>
  );
}
