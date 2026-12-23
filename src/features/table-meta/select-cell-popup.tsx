// 選択肢の列のセルの下に出す一覧（見た目だけ。開閉と書き込みは select-cell-layer.tsx）

import { useRef, useState } from "react";
import { ArrowUp, Check, Pencil, Plus, X } from "lucide-react";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { t } from "../../i18n";
import { MAX_CHOICE_LENGTH, normalizeChoices } from "./select-column";

const itemClass =
  "flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-left text-xs text-foreground hover:bg-muted";

export function SelectCellPopup({
  items,
  add,
  current,
  highlighted,
  hasChoices,
  onPick,
  onAdd,
  onEdit,
}: {
  items: string[];
  /** 一覧に足せる値（一覧に無い値が書いてあるとき） */
  add: string | null;
  /** いまセルに書いてある値 */
  current: string;
  /** キーで選んでいる位置（items の次が add）。無ければ -1 */
  highlighted: number;
  hasChoices: boolean;
  onPick: (value: string) => void;
  onAdd: (value: string) => void;
  onEdit: () => void;
}) {
  const mark = (i: number) => (i === highlighted ? " bg-muted" : "");
  return (
    // 押してもエディタからフォーカスを奪わない（奪うとカーソルが消えて一覧も閉じる）
    <div onMouseDown={(e) => e.preventDefault()} data-test="select-cell-popup">
      <div role="listbox" className="max-h-52 overflow-y-auto p-1">
        {!hasChoices && !add && (
          <p className="px-2 py-1 text-xs text-muted-foreground">{t("tableMeta.selectEmpty")}</p>
        )}
        {items.map((value, i) => (
          <button
            key={value}
            type="button"
            role="option"
            aria-selected={i === highlighted}
            ref={i === highlighted ? (el) => el?.scrollIntoView?.({ block: "nearest" }) : undefined}
            className={itemClass + mark(i)}
            onClick={() => onPick(value)}
          >
            <span className="min-w-0 flex-1 truncate" title={value}>{value}</span>
            {value === current && <Check size={12} className="shrink-0 text-muted-foreground" />}
          </button>
        ))}
        {add && (
          <button
            type="button"
            role="option"
            aria-selected={highlighted === items.length}
            className={itemClass + mark(items.length)}
            onClick={() => onAdd(add)}
          >
            <Plus size={12} className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={add}>{t("tableMeta.selectAdd", { value: add })}</span>
          </button>
        )}
      </div>
      <div className="border-t border-border p-1">
        <button type="button" className={itemClass + " text-muted-foreground"} onClick={onEdit}>
          <Pencil size={12} className="shrink-0" />
          {t("tableMeta.selectEdit")}
        </button>
      </div>
    </div>
  );
}

const rowInputClass =
  "min-w-0 flex-1 rounded-sm border border-transparent bg-transparent px-1.5 py-1 text-xs text-foreground hover:border-border focus:border-border focus:bg-background";
const rowButtonClass =
  "flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30";

/**
 * 一覧の編集。1 件ずつの行（書き換え・上へ・削除）と、いちばん下の追加欄。
 * 「完了」か欄の外を押すと入り、Esc でやめる
 */
export function SelectChoicesEditor({
  choices,
  onCommit,
  onCancel,
}: {
  choices: string[];
  /** outside: 欄の外へフォーカスが移って確定した（呼び出し側はフォーカスを奪い返さない） */
  onCommit: (choices: string[], outside: boolean) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState(() => choices.map((value, id) => ({ id, value })));
  const [draft, setDraft] = useState("");
  const nextId = useRef(choices.length);
  const addRef = useRef<HTMLInputElement>(null);
  const { compositionHandlers, isImeKey } = useImeEnterGuard();

  const append = (text: string) => {
    const known = new Set(rows.map((r) => r.value.trim()));
    const added = normalizeChoices(text.split(/\r?\n/)).filter((v) => !known.has(v));
    setRows([...rows, ...added.map((value) => ({ id: nextId.current++, value }))]);
    setDraft("");
  };
  // 追加欄に打ちかけの文字も、確定のときに入れる
  const commit = (outside: boolean) => onCommit(normalizeChoices([...rows.map((r) => r.value), draft]), outside);
  const keep = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div
      className="p-1"
      data-test="select-choices-editor"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit(true);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !isImeKey(e)) onCancel();
      }}
      {...compositionHandlers}
    >
      <ul className="max-h-52 overflow-y-auto">
        {rows.map((row, i) => (
          <li key={row.id} className="flex items-center">
            <input
              value={row.value}
              maxLength={MAX_CHOICE_LENGTH}
              aria-label={t("tableMeta.selectRow", { n: String(i + 1) })}
              onChange={(e) => setRows(rows.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isImeKey(e)) addRef.current?.focus();
              }}
              className={rowInputClass}
            />
            <button
              type="button"
              disabled={i === 0}
              aria-label={t("tableMeta.selectMoveUp", { value: row.value })}
              data-tooltip={t("tableMeta.selectMoveUp", { value: row.value })}
              onMouseDown={keep}
              onClick={() => setRows([...rows.slice(0, i - 1), row, rows[i - 1], ...rows.slice(i + 1)])}
              className={rowButtonClass}
            >
              <ArrowUp size={12} />
            </button>
            <button
              type="button"
              aria-label={t("tableMeta.selectRemove", { value: row.value })}
              data-tooltip={t("tableMeta.selectRemove", { value: row.value })}
              onMouseDown={keep}
              onClick={() => {
                // 消える行の欄にフォーカスがあると、欄の外へ出た扱いになって閉じてしまう
                addRef.current?.focus();
                setRows(rows.filter((r) => r.id !== row.id));
              }}
              className={rowButtonClass}
            >
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex items-center gap-1 border-t border-border pt-1">
        <Plus size={12} className="ml-1 shrink-0 text-muted-foreground" />
        <input
          ref={addRef}
          autoFocus
          value={draft}
          maxLength={MAX_CHOICE_LENGTH}
          placeholder={t("tableMeta.selectAddPlaceholder")}
          aria-label={t("tableMeta.selectAddPlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeKey(e)) append(draft);
          }}
          onPaste={(e) => {
            // 改行のある貼り付け（Excel の列など）は、1 行を 1 件として足す
            const text = e.clipboardData.getData("text/plain");
            if (!/\n/.test(text.trim())) return;
            e.preventDefault();
            append(text);
          }}
          className="min-w-0 flex-1 bg-transparent px-1 py-1 text-xs text-foreground outline-none"
        />
        <button
          type="button"
          onMouseDown={keep}
          onClick={() => commit(false)}
          className="shrink-0 rounded-sm bg-primary px-2 py-1 text-xs text-primary-foreground"
        >
          {t("tableMeta.selectEditDone")}
        </button>
      </div>
    </div>
  );
}
