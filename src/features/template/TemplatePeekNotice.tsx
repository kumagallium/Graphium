// テンプレート一覧のピークで、本文の上に出す知らせと操作。
// ピークは読むだけ。直すときは全画面へ移る（自分のものは編集画面、公式・共有は複製してから）。
// 手動で残した版（snapshot:）の知らせと同じ置き場所・同じ見た目にそろえる。

import { Copy, FilePlus, LayoutTemplate, Pencil } from "lucide-react";
import { useT } from "../../i18n";

type Props = {
  kind: "official" | "user" | "shared";
  /** このテンプレートから新しいノートを作る */
  onCreateNote: () => void;
  /** 自分のテンプレート: 編集画面を開く */
  onEdit?: () => void;
  /** 公式・共有: 自分のテンプレートに複製して編集画面を開く。省くと出さない */
  onDuplicate?: () => void;
  busy?: boolean;
};

const HINT_KEY = {
  official: "template.peek.hintOfficial",
  user: "template.peek.hintUser",
  shared: "template.peek.hintShared",
} as const;

const buttonClass =
  "flex shrink-0 items-center gap-1 rounded border border-border bg-background px-2 py-1 text-xs text-foreground hover:bg-muted transition-colors disabled:opacity-50";

export function TemplatePeekNotice({ kind, onCreateNote, onEdit, onDuplicate, busy = false }: Props) {
  const t = useT();
  return (
    <div
      data-testid="template-peek-notice"
      data-kind={kind}
      style={{
        marginBottom: 12,
        padding: "8px 12px",
        borderRadius: "var(--r-1)",
        background: "var(--paper)",
        border: "1px solid var(--rule)",
        color: "var(--ink-2)",
        fontSize: 13,
      }}
    >
      <div className="flex items-start gap-2">
        <LayoutTemplate size={14} className="mt-0.5 shrink-0 text-primary" />
        <span className="flex-1 leading-snug">{t(HINT_KEY[kind])}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {onEdit && (
          <button type="button" onClick={onEdit} disabled={busy} data-testid="template-peek-edit" className={buttonClass}>
            <Pencil size={11} />
            <span>{t("template.peek.edit")}</span>
          </button>
        )}
        {onDuplicate && (
          <button
            type="button"
            onClick={onDuplicate}
            disabled={busy}
            data-testid="template-peek-duplicate"
            className={buttonClass}
          >
            <Copy size={11} />
            <span>{t("template.view.duplicate")}</span>
          </button>
        )}
        <button type="button" onClick={onCreateNote} disabled={busy} data-testid="template-peek-create" className={buttonClass}>
          <FilePlus size={11} />
          <span>{t("template.view.createNote")}</span>
        </button>
      </div>
    </div>
  );
}
