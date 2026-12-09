// 自作の HTML のブロックの「表を渡す」の見た目の部品（editor に依存しない。ストーリーからも描ける）
//
// 形（案 B）:
//   - 名前の行の下に、渡している表のチップの列（「渡す表」＋ 表ごとのチップ（× で外す）＋ 点線の「＋ 表」）。
//     1 つも渡していないときは、この行ごと出さない。読み取り専用のときは × と ＋ を出さない
//   - 渡していない HTML では、見出しの右の丸いアイコン「表を渡す」から始める（HTML が graphiumTables を使うときだけ出すのは呼び出し側）
//   - 「＋ 表」もアイコンも、同じ小窓（ポップオーバー）を、押したものに付けて浮かせる。Esc と外側クリックで閉じる
// 渡す表は利用者が選んだものだけ（最大 3 つ。選びは props.htmlTables に結び先つきで残す。保存は html-source.tsx）。

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { ArrowRightToLine, Plus, ShieldAlert, Table2, TriangleAlert, X } from "lucide-react";
import { t, useLocaleSubscription } from "../../i18n";
import { HTML_TABLES_MAX } from "../../features/custom-blocks/html-tables";
import { CAPTION_ICON_BUTTON } from "./block-parts";

/** 小窓の一覧に出す、ノートの表 1 件 */
export type TableOption = { id: string; name: string; size?: { columns: number; rows: number } };

/** チップの列に出す、渡している表 1 件（found が false は、ノートから消えた表） */
export type TableChipItem = { id: string; name: string; found: boolean };

/** 小窓の外側のクリックと Esc で閉じる（container は、押したものと小窓を両方含む要素。中のクリックでは閉じない） */
function usePopoverDismiss(container: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (container.current && !container.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [container, open, onClose]);
}

/** 表を選ぶ小窓。押したものに付けて浮かせる（枠を押し下げない） */
export function HtmlTablesPopover({
  options,
  selected,
  onChange,
  align = "left",
}: {
  options: TableOption[];
  /** 選んでいる表の id */
  selected: string[];
  onChange: (ids: string[]) => void;
  align?: "left" | "right";
}) {
  useLocaleSubscription();
  const known = new Set(options.map((o) => o.id));
  // ノートに無い表の id は、外せるよう一覧の末尾に出す
  const orphans = selected.filter((id) => !known.has(id));
  const full = selected.length >= HTML_TABLES_MAX;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div
      className={`absolute top-full z-50 mt-1 w-[288px] max-w-[calc(100vw-32px)] rounded-xl border border-border bg-popover p-2 text-xs shadow-lg ${
        align === "right" ? "right-0" : "left-0"
      }`}
      data-test="customBlockTablesPicker"
    >
      <div className="px-1 text-muted-foreground">{t("customBlock.tables.pickerTitle", { max: String(HTML_TABLES_MAX) })}</div>
      {options.length === 0 && orphans.length === 0 && <div className="mt-2 px-1 text-muted-foreground">{t("customBlock.tables.none")}</div>}
      <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto">
        {options.map((o) => {
          const checked = selected.includes(o.id);
          return (
            <li key={o.id}>
              <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 hover:bg-muted">
                <input type="checkbox" checked={checked} disabled={!checked && full} onChange={() => toggle(o.id)} data-test="customBlockTablesOption" />
                <span className="min-w-0 truncate text-[13px] text-foreground">{o.name}</span>
                {o.size && (
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {t("customBlock.tables.size", { columns: String(o.size.columns), rows: String(o.size.rows) })}
                  </span>
                )}
              </label>
            </li>
          );
        })}
        {orphans.map((id) => (
          <li key={id}>
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 hover:bg-muted">
              <input type="checkbox" checked onChange={() => toggle(id)} data-test="customBlockTablesOption" />
              <span className="min-w-0 truncate text-[13px] text-muted-foreground">{t("customBlock.tables.notFound")}</span>
            </label>
          </li>
        ))}
      </ul>
      {full && <div className="mt-1 px-1 text-muted-foreground">{t("customBlock.tables.max", { max: String(HTML_TABLES_MAX) })}</div>}
      <div
        className="mt-2 flex items-center gap-1.5 border-t border-border px-1 pt-2 text-[11px] text-muted-foreground"
        data-tooltip={t("customBlock.tables.trustNote")}
        data-tooltip-usage={t("customBlock.tables.trustNoteDetail")}
        data-test="customBlockTablesWarning"
      >
        <ShieldAlert size={12} strokeWidth={2} className="shrink-0" />
        <span className="min-w-0">{t("customBlock.tables.trustNote")}</span>
      </div>
    </div>
  );
}

/** 見出しの右の丸いアイコン「表を渡す」（押したものに小窓を付ける。小窓は呼び出し側が popover に渡す） */
export function HtmlTablesButton({
  onClick,
  open,
  popover,
  onClose,
}: {
  onClick: () => void;
  open: boolean;
  /** 開いているときに出す小窓 */
  popover?: ReactNode;
  onClose: () => void;
}) {
  useLocaleSubscription();
  const ref = useRef<HTMLSpanElement>(null);
  usePopoverDismiss(ref, open, onClose);
  const label = t("customBlock.tables.pass");
  return (
    <span ref={ref} className="relative inline-flex">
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
      {open && popover}
    </span>
  );
}

const CHIP_BASE = "inline-flex h-[20px] min-w-0 items-center gap-1 rounded-full border px-2 text-[11px] leading-[18px]";

/**
 * 名前の行の下の、渡している表のチップの列。items が空なら何も描かない。
 * canEdit が偽（読み取り専用）のときは、× と「＋ 表」を出さず、チップだけ
 */
export function HtmlTablesChipRow({
  items,
  canEdit,
  open,
  onAdd,
  onRemove,
  onClose,
  popover,
}: {
  items: TableChipItem[];
  canEdit: boolean;
  open: boolean;
  /** 「＋ 表」を押した（小窓を開く／閉じる） */
  onAdd: () => void;
  /** その表だけ外す */
  onRemove: (id: string) => void;
  onClose: () => void;
  /** 開いているときに出す小窓 */
  popover?: ReactNode;
}) {
  useLocaleSubscription();
  const ref = useRef<HTMLDivElement>(null);
  usePopoverDismiss(ref, open, onClose);
  if (items.length === 0) return null;
  return (
    <div ref={ref} className="relative mb-1 flex flex-wrap items-center gap-1.5" data-test="customBlockTablesRow">
      <span className="text-[11px] text-muted-foreground">{t("customBlock.tables.rowLabel")}</span>
      {items.map((it) => {
        const name = it.found ? it.name : t("customBlock.tables.missingChip");
        const tone = it.found ? "border-primary/30 bg-primary/10 text-primary" : "border-amber-300 bg-amber-50 text-amber-700";
        return (
          <span key={it.id} className={`${CHIP_BASE} max-w-[200px] ${tone}`} title={name} data-test="customBlockTablesChip">
            {it.found ? <Table2 size={11} strokeWidth={2} className="shrink-0" /> : <TriangleAlert size={11} strokeWidth={2} className="shrink-0" />}
            <span className="min-w-0 truncate">{name}</span>
            {canEdit && (
              <button
                type="button"
                onClick={() => onRemove(it.id)}
                aria-label={t("customBlock.tables.removeLabel", { name })}
                className="-mr-1 flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full hover:bg-primary/20"
                data-test="customBlockTablesRemove"
              >
                <X size={10} strokeWidth={2.25} />
              </button>
            )}
          </span>
        );
      })}
      {canEdit && items.length < HTML_TABLES_MAX && (
        <button
          type="button"
          onClick={onAdd}
          aria-label={t("customBlock.tables.pass")}
          aria-expanded={open}
          className={`${CHIP_BASE} border-dashed border-border text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground`}
          data-test="customBlockTablesAdd"
        >
          <Plus size={11} strokeWidth={2} className="shrink-0" />
          {t("customBlock.tables.addChip")}
        </button>
      )}
      {open && popover}
    </div>
  );
}
