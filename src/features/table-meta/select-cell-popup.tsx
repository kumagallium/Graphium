// 選択肢の列のセルの下に出す一覧（見た目だけ。開閉と書き込みは select-cell-layer.tsx）

import { useState } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import { t } from "../../i18n";
import { normalizeChoices } from "./select-column";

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

/** 一覧の編集。1 行に 1 つ。欄の外を押すか「完了」で入り、Esc でやめる */
export function SelectChoicesEditor({
  choices,
  onCommit,
  onCancel,
}: {
  choices: string[];
  onCommit: (choices: string[]) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(choices.join("\n"));
  const commit = () => onCommit(normalizeChoices(draft.split("\n")));
  return (
    <div className="p-2" data-test="select-choices-editor">
      <label className="block text-xs text-muted-foreground">
        {t("tableMeta.selectEditHint")}
        <textarea
          autoFocus
          rows={Math.min(10, Math.max(4, choices.length + 1))}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape" && !e.nativeEvent.isComposing) onCancel();
          }}
          className="mt-1 block w-full resize-y rounded-sm border border-border bg-background px-2 py-1 text-xs text-foreground"
        />
      </label>
      <div className="mt-1.5 flex justify-end">
        <button
          type="button"
          // 押した時点の blur で確定すると、離す前にボタンが消える。確定は click だけで行う
          onMouseDown={(e) => e.preventDefault()}
          onClick={commit}
          className="rounded-sm bg-primary px-2 py-1 text-xs text-primary-foreground"
        >
          {t("tableMeta.selectEditDone")}
        </button>
      </div>
    </div>
  );
}
