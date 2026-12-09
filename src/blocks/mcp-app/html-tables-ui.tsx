// 自作の HTML のブロックの「表を渡す」: 見出しのボタン・ラベルと、表を選ぶ小さなパネル
//
// 渡す表は利用者がここで選んだものだけ（最大 3 つ。選びは props.htmlTables に id だけ残す）。
// ボタンは編集できるときだけ出す。ラベルは渡しているあいだ出し、押すと同じパネルが開く。

import { useMemo } from "react";
import { ArrowRightToLine } from "lucide-react";
import { t, useLocaleSubscription } from "../../i18n";
import { HTML_TABLES_MAX } from "../../features/custom-blocks/html-tables";
import { CAPTION_ICON_BUTTON } from "./block-parts";
import { collectNoteTables } from "./table-columns";
import { noteTableName } from "./use-html-tables";

/** 見出しの「表を渡す」丸いアイコンのボタン */
export function HtmlTablesButton({ onClick, open }: { onClick: () => void; open: boolean }) {
  useLocaleSubscription();
  const label = t("customBlock.tables.pass");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={open}
      data-tooltip={label}
      data-tooltip-usage={t("customBlock.tables.passHint")}
      className={CAPTION_ICON_BUTTON}
      data-test="customBlockTablesButton"
    >
      <ArrowRightToLine size={11} strokeWidth={2} />
    </button>
  );
}

/** 渡している表のラベルの文言（1 つなら名前、複数なら数。見つからない表があればその旨） */
export function htmlTablesLabelText(passing: { names: string[]; missing: number }): string {
  if (passing.missing > 0) return t("customBlock.tables.missing");
  if (passing.names.length === 1) return t("customBlock.tables.passingOne", { name: passing.names[0] });
  return t("customBlock.tables.passingN", { n: String(passing.names.length) });
}

/** 見出しの行の小さなラベル「表『…』を渡しています」。押せるとき（編集できるとき）は押すとパネルが開く */
export function HtmlTablesLabel({ text, onClick }: { text: string; onClick?: () => void }) {
  const cls =
    "max-w-[40%] shrink-0 truncate rounded-full border border-primary/40 bg-primary/10 px-1.5 text-[11px] leading-[18px] text-primary";
  if (!onClick) {
    return (
      <span className={cls} data-test="customBlockTablesLabel">
        {text}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={text}
      className={`${cls} transition-colors hover:bg-primary/15`}
      data-test="customBlockTablesLabel"
    >
      {text}
    </button>
  );
}

/**
 * 表を選ぶパネル。このノートの表の一覧（名前・列数・行数）にチェックを付けて選ぶ。
 * 選ぶたびに onChange へ選んだ id を渡す（3 つまで。ノートに無い表の id は、外せるよう一覧の末尾に出す）
 */
export function HtmlTablesPicker({
  editor,
  selected,
  onChange,
  onClose,
}: {
  editor: any;
  /** 選んでいる表の id */
  selected: string[];
  onChange: (ids: string[]) => void;
  onClose: () => void;
}) {
  useLocaleSubscription();
  // 開いている間は、開いた時点のノートの表を一覧にする（読み直すのは開き直したとき）
  const tables = useMemo(() => collectNoteTables(editor?.document), [editor]);
  const known = new Set(tables.map((x) => x.id));
  const orphans = selected.filter((id) => !known.has(id));
  const full = selected.length >= HTML_TABLES_MAX;
  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  return (
    <div className="mb-1 rounded-lg border border-border bg-card p-2 text-xs" data-test="customBlockTablesPicker">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{t("customBlock.tables.pickerTitle", { max: String(HTML_TABLES_MAX) })}</span>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto shrink-0 rounded px-1 text-[11px] text-muted-foreground hover:text-foreground"
        >
          {t("mcpApp.setup.pickClose")}
        </button>
      </div>
      <div className="mt-1 text-muted-foreground" data-test="customBlockTablesWarning">
        {t("customBlock.tables.trustNote")}
      </div>
      {tables.length === 0 && orphans.length === 0 && (
        <div className="mt-2 text-muted-foreground">{t("customBlock.tables.none")}</div>
      )}
      <ul className="mt-1 space-y-0.5">
        {tables.map((nt) => {
          const checked = selected.includes(nt.id);
          return (
            <li key={nt.id}>
              <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-muted">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && full}
                  onChange={() => toggle(nt.id)}
                  data-test="customBlockTablesOption"
                />
                <span className="min-w-0 truncate text-[13px] text-foreground">{noteTableName(nt)}</span>
                {nt.data && (
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {t("customBlock.tables.size", { columns: String(nt.data.headers.length), rows: String(nt.data.rows.length) })}
                  </span>
                )}
              </label>
            </li>
          );
        })}
        {orphans.map((id) => (
          <li key={id}>
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-muted">
              <input type="checkbox" checked onChange={() => toggle(id)} data-test="customBlockTablesOption" />
              <span className="min-w-0 truncate text-[13px] text-muted-foreground">{t("customBlock.tables.notFound")}</span>
            </label>
          </li>
        ))}
      </ul>
      {full && <div className="mt-1 text-muted-foreground">{t("customBlock.tables.max", { max: String(HTML_TABLES_MAX) })}</div>}
    </div>
  );
}
