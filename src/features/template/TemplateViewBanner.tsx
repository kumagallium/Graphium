// 公式・共有のテンプレートを見ている画面の帯（エディタの上に出す）。
// 編集の帯（TemplateEditBanner）と同じ置き場所・高さにそろえ、「いまテンプレートを見ている
// （直せない）」ことと、次の一手（ノートを作る・複製して直す・閉じる）をここにまとめる。

import { Copy, FilePlus, LayoutTemplate, X } from "lucide-react";
import { useT } from "../../i18n";

type Props = {
  /** 公式か共有か（帯の言い方を変える） */
  kind: "official" | "shared";
  /** このテンプレートから新しいノートを作る */
  onCreateNote: () => void;
  /** 自分のテンプレートに複製して、編集画面を開く。省くと出さない（自分のテンプレートを持てない保存先） */
  onDuplicate?: () => void;
  /** 一覧へ戻る */
  onClose: () => void;
  /** 複製の途中（ボタンを押せなくする） */
  busy?: boolean;
};

export function TemplateViewBanner({ kind, onCreateNote, onDuplicate, onClose, busy = false }: Props) {
  const t = useT();
  return (
    <div
      data-testid="template-view-banner"
      data-kind={kind}
      className="flex items-center gap-2 px-3 py-1.5 bg-muted/40 border-b border-border text-xs"
    >
      <LayoutTemplate size={12} className="shrink-0 text-muted-foreground" />
      <span className="font-medium text-foreground shrink-0">
        {t(kind === "official" ? "template.view.badgeOfficial" : "template.view.badgeShared")}
      </span>
      <span
        className="min-w-0 truncate text-muted-foreground"
        title={t(onDuplicate ? "template.view.hint" : "template.view.hintNoCopy")}
      >
        {t(onDuplicate ? "template.view.hint" : "template.view.hintNoCopy")}
      </span>
      <div className="flex-1" />
      {onDuplicate && (
        <button
          type="button"
          onClick={onDuplicate}
          disabled={busy}
          data-testid="template-view-duplicate"
          className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
        >
          <Copy size={11} />
          <span>{t("template.view.duplicate")}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onCreateNote}
        disabled={busy}
        data-testid="template-view-create"
        className="flex shrink-0 items-center gap-1 rounded border border-border bg-background px-2 py-1 font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50"
      >
        <FilePlus size={11} />
        <span>{t("template.view.createNote")}</span>
      </button>
      <button
        type="button"
        onClick={onClose}
        disabled={busy}
        aria-label={t("template.view.close")}
        data-tooltip={t("template.view.close")}
        data-testid="template-view-close"
        className="flex shrink-0 items-center rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
      >
        <X size={12} />
      </button>
    </div>
  );
}
