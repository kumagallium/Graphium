// ステップ名の下の「欄」（使ったもの・条件・できたもの）。
//
// 表示は step-fields.ts、書き込みは step-fields-actions.ts。ステップのブロックは
// 子の表が変わっても描き直されないので、ここでエディタの変更を購読する。

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Plus, X } from "lucide-react";
import { TextSelection } from "prosemirror-state";
import { useLabelStore } from "../../features/context-label/store";
import { useMediaInlineLabelStoreOptional } from "../../features/inline-label/media-store";
import { useTableMetaStoreOptional } from "../../features/table-meta/store";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { splitAttrLabel } from "../../features/network-graph/activity-graph-adapter";
import { t } from "../../i18n";
import {
  computeStepFields,
  joinAttrText,
  MAX_PARAM_COLUMNS,
  MAX_STAGE_COLUMNS,
  stepNumber,
  type CondRow,
  type MarkRef,
  type EntityRow,
  type Stages,
  type StepFields,
} from "./step-fields";
import {
  addCondition,
  addEntity,
  addEntityParam,
  addStage,
  addStageColumn,
  removeStage,
  renameStageColumn,
  setStageCell,
  removeCondition,
  removeEntityRow,
  renameColumn,
  setExtraValue,
  renameCondition,
  renameEntityRow,
  renameMark,
  setConditionValue,
  startWritingLine,
  type FieldsContext,
} from "./step-fields-actions";
import { setStepHiddenTables } from "./step-fields-hidden-plugin";

/** 「表で開く」にしたステップ。ブロックの DOM は作り直されるので、外に持つ */
const openedSteps = new WeakMap<object, Set<string>>();

function useEditorSnapshot<T>(editor: any, read: () => T): T {
  const subscribe = useCallback(
    (notify: () => void) => {
      const unsubscribe = editor.onChange?.(() => notify());
      return () => {
        if (typeof unsubscribe === "function") unsubscribe();
      };
    },
    [editor],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/** トップレベルのステップ番号（入れ子は null）。前のステップが増減したら追従する */
export function useStepNumber(editor: any, stepId: string): number | null {
  return useEditorSnapshot(editor, () => stepNumber(editor.document ?? [], stepId));
}

function useStepFields(editor: any, stepId: string): StepFields {
  const { labels } = useLabelStore();
  const tableMeta = useTableMetaStoreOptional();
  const mediaLabels = useMediaInlineLabelStoreOptional()?.labels;
  const metas = tableMeta?.metas;
  const calcWritebacks = tableMeta?.calcWritebacks;
  // 中身が同じなら文字列が同じになるので、関係ない編集では描き直さない
  const read = useMemo(() => {
    const calcTableIds = new Set<string>(
      Object.values(calcWritebacks ?? {}).flatMap((requests: any) =>
        requests.map((r: any) => r?.tableBlockId).filter(Boolean),
      ),
    );
    let lastDoc: unknown;
    let last = "";
    return () => {
      const current = editor.prosemirrorState?.doc;
      if (current !== lastDoc || !last) {
        lastDoc = current;
        last = JSON.stringify(
          computeStepFields({ doc: editor.document ?? [], labels, mediaLabels, stepId, metas, calcTableIds }),
        );
      }
      return last;
    };
  }, [editor, stepId, labels, mediaLabels, metas, calcWritebacks]);
  const json = useEditorSnapshot(editor, read);
  return useMemo(() => JSON.parse(json) as StepFields, [json]);
}

/**
 * 入力欄が消えるとフォーカスが body へ落ちて ⌘Z がどこにも届かなくなるので、
 * 欄の根元へ移す（根元がキーを受けてエディタへ渡す）
 */
function focusFields(from: Element) {
  from.closest<HTMLElement>(".gph-step-fields")?.focus({ preventScroll: true });
}

/** 行を消す ×。行に触れたときに出す（タッチ端末では常に） */
function RemoveButton({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      className="gph-step-remove"
      aria-label={`${name} ${t("stepFields.removeRow")}`}
      title={t("stepFields.removeRow")}
      onClick={(e) => {
        focusFields(e.currentTarget);
        onRemove();
      }}
    >
      <X size={13} strokeWidth={2} />
    </button>
  );
}

/** 押すとその場で直せる文字。Enter / blur で確定、Esc で取り消し */
export function FieldText({
  value,
  label,
  onCommit,
  editable,
  placeholder,
  className,
}: {
  value: string;
  label: string;
  onCommit: (next: string) => void;
  editable: boolean;
  /** 空のときに出す薄い文字 */
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const ime = useImeEnterGuard();
  const done = useRef(false);
  const refocus = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // 入力欄は自分の欄の中に収める（隣の欄の見出しや値に重ねない）
  useLayoutEffect(() => {
    const input = inputRef.current;
    const column = input?.closest<HTMLElement>(".gph-step-column");
    if (!input?.parentElement || !column) return;
    input.style.left = "0px";
    const box = column.getBoundingClientRect();
    const start = input.parentElement.getBoundingClientRect().left;
    const width = Math.min(input.offsetWidth, box.width);
    input.style.maxWidth = `${box.width}px`;
    input.style.left = `${Math.min(0, box.right - start - width)}px`;
  }, [draft]);
  useEffect(() => {
    if (draft === null && refocus.current) {
      refocus.current = false;
      buttonRef.current?.focus({ preventScroll: true });
    }
  }, [draft]);

  if (!editable) return <span className={className}>{value}</span>;

  const finish = (commit: boolean, keepFocus: boolean) => {
    if (done.current) return;
    done.current = true;
    refocus.current = keepFocus;
    if (commit && draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };

  if (draft !== null) {
    return (
      <span className={`gph-step-edit ${className ?? ""}`}>
        <span className="gph-step-text gph-step-ghost" aria-hidden>
          {value || placeholder || "—"}
        </span>
        <input
          ref={inputRef}
          autoFocus
          aria-label={label}
          className="gph-step-input"
          value={draft}
          // 元の文字より狭くはせず、打つぶんの余裕を持たせる
          style={{ width: `max(100%, ${Math.min(Math.max(draft.length + 2, 7), 20)}em)` }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(true, false)}
          {...ime.compositionHandlers}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (ime.isImeKey(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true, true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              finish(false, true);
            }
          }}
        />
      </span>
    );
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={value ? undefined : label}
      className={`gph-step-text ${value ? "" : "gph-step-text--empty"} ${className ?? ""}`}
      onClick={() => {
        done.current = false;
        setDraft(value);
      }}
    >
      {value || placeholder || "—"}
    </button>
  );
}

/** 「+」を押すと名前と値を打つ行になる。Enter か、行の外へ出たら足す */
export function AddRow({
  label,
  namePlaceholder,
  valuePlaceholder,
  onAdd,
  options,
  onClose,
  text,
}: {
  label: string;
  namePlaceholder: string;
  /** 無ければ名前だけを聞く */
  valuePlaceholder?: string;
  onAdd: (name: string, value: string) => void;
  /** 名前の候補 */
  options?: string[];
  /** 指定すると最初から入力中で、閉じるときに呼ぶ（「+」は出さない） */
  onClose?: () => void;
  /** 「+」の右に出す文字 */
  text?: string;
}) {
  const [draft, setDraft] = useState<{ name: string; value: string } | null>(
    onClose ? { name: "", value: "" } : null,
  );
  const listId = useId();
  const ime = useImeEnterGuard();
  const done = useRef(false);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit && draft?.name.trim()) onAdd(draft.name, draft.value);
    setDraft(null);
    onClose?.();
  };

  if (!draft) {
    return (
      <button
        type="button"
        className={`gph-step-add ${text ? "gph-step-add--text" : ""}`}
        aria-label={text ? `${label} ${text}` : label}
        onClick={() => {
          done.current = false;
          setDraft({ name: "", value: "" });
        }}
      >
        <Plus size={text ? 11 : 13} strokeWidth={2} />
        {text}
      </button>
    );
  }
  const input = (key: "name" | "value", placeholder: string) => (
    <input
      autoFocus={key === "name"}
      aria-label={`${label} ${placeholder}`}
      placeholder={placeholder}
      className={`gph-step-input gph-step-input--${key}`}
      list={key === "name" && options?.length ? listId : undefined}
      value={draft[key]}
      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      {...ime.compositionHandlers}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (ime.isImeKey(e)) return;
        if (e.key === "Enter") {
          e.preventDefault();
          const input = e.currentTarget;
          finish(true);
          focusFields(input);
        } else if (e.key === "Escape") {
          e.preventDefault();
          const input = e.currentTarget;
          finish(false);
          focusFields(input);
        }
      }}
    />
  );
  return (
    <div
      className="gph-step-addrow"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finish(true);
      }}
    >
      {input("name", namePlaceholder)}
      {valuePlaceholder !== undefined && input("value", valuePlaceholder)}
      {!!options?.length && (
        <datalist id={listId}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
    </div>
  );
}

/** 「項目名 値」の 1 組。並べ方は CSS（.gph-step-pair）だけで決める */
function Pair({ name, value, param }: { name?: ReactNode; value: ReactNode; param?: string }) {
  return (
    <span className="gph-step-pair" data-step-param={param}>
      {name && <span className="gph-step-pair-name">{name}</span>}
      <span className="gph-step-pair-value">{value}</span>
    </span>
  );
}

/** 本文の値の印（"温度: 900 ℃" や "14 g"）を項目名と値に分けて出す */
function MarkPair({ ctx, attr, editable }: { ctx: FieldsContext; attr: MarkRef; editable: boolean }) {
  const { key, value } = splitAttrLabel(attr.text);
  const canEdit = editable && !attr.readonly;
  const write = (name: string, next: string) => renameMark(ctx, attr.entityId, joinAttrText(attr.text, name, next));
  return (
    <Pair
      param={key ?? undefined}
      name={
        key && (
          <FieldText value={key} label={t("graphTable.paramColumn")} editable={canEdit} onCommit={(v) => write(v, value)} />
        )
      }
      value={
        <FieldText
          value={value}
          label={key ?? t("stepFields.value")}
          editable={canEdit}
          onCommit={(v) => v.trim() && write(key ?? "", v)}
        />
      }
    />
  );
}

/** 項目名の無い値の印は「量」として扱う */
function attrNamed(row: EntityRow, name: string): MarkRef | undefined {
  return row.attrs.find((a) => (splitAttrLabel(a.text).key ?? t("stepFields.amount")) === name);
}

function EntityLine({
  ctx,
  row,
  editable,
  paramInput,
  inputName,
}: {
  ctx: FieldsContext;
  row: EntityRow;
  editable: boolean;
  /** 「+ 項目」で値を入れている間、行の下に出す入力欄 */
  paramInput?: ReactNode;
  /** 入力欄で出している項目名（小さい行に二重に出さない） */
  inputName?: string;
}) {
  const canEdit = editable && !row.readonly;
  const extras = row.extras.filter((e) => e.name !== inputName);
  const editing = inputName ? attrNamed(row, inputName) : undefined;
  const attrs = row.attrs.filter((a) => a !== editing);
  return (
    <div className="gph-step-item">
      <div className="gph-step-row" data-step-row={row.name}>
        <span className={`gph-step-dot gph-step-dot--${row.kind}`} aria-hidden />
        <FieldText
          value={row.name}
          label={row.name}
          editable={canEdit}
          onCommit={(v) => renameEntityRow(ctx, row, v)}
        />
        {canEdit && <RemoveButton name={row.name} onRemove={() => removeEntityRow(ctx, row)} />}
      </div>
      {extras.length + attrs.length > 0 && (
        <div className="gph-step-extras">
          {extras.map((extra) => (
            <Pair
              key={extra.colIndex}
              param={extra.name}
              name={
                extra.name && (
                  <FieldText
                    value={extra.name}
                    label={t("graphTable.paramColumn")}
                    editable={canEdit && !!row.table}
                    onCommit={(v) => row.table && renameColumn(ctx, row.table.tableId, extra.colIndex, v)}
                  />
                )
              }
              value={
                <FieldText
                  value={extra.value}
                  label={`${row.name} ${extra.name}`}
                  editable={canEdit}
                  onCommit={(v) => setExtraValue(ctx, row, extra.colIndex, v)}
                />
              }
            />
          ))}
          {attrs.map((attr) => (
            <MarkPair key={attr.entityId} ctx={ctx} attr={attr} editable={canEdit} />
          ))}
        </div>
      )}
      {paramInput}
    </div>
  );
}

/** 行を見分ける名前。印の行に値を書いて表の行になっても変わらないようにする */
function rowIds(rows: EntityRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = `${row.kind}:${row.name}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}:${n}`;
  });
}

/** 値を書ける行か。列がもう上限の表には、新しい項目名では書けない */
function takesParam(row: EntityRow, key: string): boolean {
  return (
    !row.readonly &&
    row.canParam &&
    (row.paramOptions.includes(key) || !!attrNamed(row, key) || row.paramCount < MAX_PARAM_COLUMNS)
  );
}

/** 「+ 項目」の 1 行分の入力欄。離れたら書き込む（空のままなら何もしない） */
function ParamInput({
  ctx,
  row,
  name,
  onLeave,
}: {
  ctx: FieldsContext;
  row: EntityRow;
  name: string;
  /** 入力欄の外へ出た */
  onLeave: () => void;
}) {
  const extra = row.extras.find((e) => e.name === name)?.value;
  // 本文の印に同じ項目があれば、そこを直す（表にも書くと値が二重になる）
  const attr = extra === undefined ? attrNamed(row, name) : undefined;
  const current = extra ?? (attr ? splitAttrLabel(attr.text).value : "");
  const [draft, setDraft] = useState(current);
  const written = useRef(current);
  const cancelled = useRef(false);
  const ime = useImeEnterGuard();
  const commit = () => {
    if (cancelled.current || draft.trim() === written.current) return;
    written.current = draft.trim();
    if (!attr) addEntityParam(ctx, row, name, draft);
    else if (draft.trim()) {
      renameMark(ctx, attr.entityId, joinAttrText(attr.text, splitAttrLabel(attr.text).key ?? "", draft));
    }
  };
  /** 同じ欄の次（前）の入力欄へ。無ければ閉じる */
  const move = (input: HTMLInputElement, step: 1 | -1) => {
    const inputs = [
      ...(input.closest(".gph-step-column")?.querySelectorAll<HTMLInputElement>("[data-param-input]") ?? []),
    ];
    const next = inputs[inputs.indexOf(input) + step];
    if (next) {
      next.focus();
      return;
    }
    commit();
    focusFields(input);
    onLeave();
  };
  return (
    <label className="gph-step-param-line">
      <span className="gph-step-extra-name">{name}</span>
      <input
        data-param-input
        aria-label={`${row.name} ${name}`}
        className="gph-step-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          commit();
          if (!(e.relatedTarget as HTMLElement | null)?.hasAttribute("data-param-input")) onLeave();
        }}
        {...ime.compositionHandlers}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (ime.isImeKey(e)) return;
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            move(e.currentTarget, e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelled.current = true;
            const input = e.currentTarget;
            focusFields(input);
            onLeave();
          }
        }}
      />
    </label>
  );
}

/** 「+ 項目」を押した直後の、項目名の入力 */
function ParamName({
  options,
  onName,
  onCancel,
}: {
  options: string[];
  onName: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState("");
  const done = useRef(false);
  const ime = useImeEnterGuard();
  const listId = useId();
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit && draft.trim() && draft.trim() !== t("graphTable.nameColumn")) onName(draft.trim());
    else onCancel();
  };
  return (
    <>
      <input
        autoFocus
        aria-label={t("stepFields.paramName")}
        placeholder={t("stepFields.paramName")}
        className="gph-step-input gph-step-param-name"
        list={options.length ? listId : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(false)}
        {...ime.compositionHandlers}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (ime.isImeKey(e)) return;
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            finish(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            const input = e.currentTarget;
            finish(false);
            focusFields(input);
          }
        }}
      />
      {options.length > 0 && (
        <datalist id={listId}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
    </>
  );
}

function CondLine({ ctx, row, editable }: { ctx: FieldsContext; row: CondRow; editable: boolean }) {
  const label = row.name || t("stepFields.conditions");
  const canEdit = editable && !row.readonly;
  const value = (
    <FieldText
      value={row.value}
      label={`${label} ${t("stepFields.value")}`}
      editable={canEdit}
      onCommit={(v) => setConditionValue(ctx, row, v)}
    />
  );
  return (
    <div className="gph-step-row" data-step-row={row.name || row.value}>
      <Pair
        name={
          row.name && (
            <FieldText
              value={row.name}
              label={label}
              editable={canEdit}
              onCommit={(v) => renameCondition(ctx, row, v)}
            />
          )
        }
        value={value}
      />
      {canEdit && <RemoveButton name={row.name || row.value} onRemove={() => removeCondition(ctx, row)} />}
    </div>
  );
}

/** 「+ 項目」で最初の入力欄にカーソルを置く */
function AutoFocus({ on, children }: { on: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on) ref.current?.querySelector("input")?.focus();
    // 出たときだけ（打っている間に移さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={ref}>{children}</div>;
}

/** 段階のある条件。項目 = 列、段階 = 行の小さな表 */
function StageTable({ ctx, stages, editable }: { ctx: FieldsContext; stages: Stages; editable: boolean }) {
  const { tableId, headers, rows } = stages;
  return (
    <table className="gph-step-stages" data-test="step-stages">
      <thead>
        <tr>
          {headers.map((name, col) => (
            <th key={col}>
              <span className="gph-step-stage-head">
                <FieldText
                  value={name}
                  label={t("graphTable.paramColumn")}
                  editable={editable}
                  onCommit={(v) => renameStageColumn(ctx, tableId, col, v)}
                />
                {editable && (
                  <RemoveButton
                    name={name}
                    onRemove={() =>
                      removeCondition(ctx, {
                        key: `${tableId}:${col}`,
                        name,
                        value: "",
                        table: { tableId, colIndex: col },
                      })
                    }
                  />
                )}
              </span>
            </th>
          ))}
          {editable && <th className="gph-step-stage-x" />}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {headers.map((name, col) => (
              <td key={col}>
                <FieldText
                  value={row[col] ?? ""}
                  label={`${name} ${rowIndex + 1}`}
                  editable={editable}
                  onCommit={(v) => setStageCell(ctx, tableId, rowIndex, col, v)}
                />
              </td>
            ))}
            {editable && (
              <td className="gph-step-stage-x">
                <RemoveButton
                  name={`${t("stepFields.stage")} ${rowIndex + 1}`}
                  onRemove={() => removeStage(ctx, tableId, rowIndex)}
                />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 条件の欄の下の「+ 項目」「+ 段階」 */
function StageActions({
  ctx,
  stages,
  stageTableId,
}: {
  ctx: FieldsContext;
  stages: Stages | null;
  stageTableId: string | null;
}) {
  const [adding, setAdding] = useState(false);
  const canColumn = !!stages && stages.headers.length < MAX_STAGE_COLUMNS;
  return (
    <>
      <>
        {canColumn && (
          <button type="button" className="gph-step-add gph-step-add--text" onClick={() => setAdding(true)}>
            <Plus size={11} strokeWidth={2} />
            {t("graphTable.paramColumn")}
          </button>
        )}
        {stageTableId && (
          <button
            type="button"
            className="gph-step-add gph-step-add--text"
            onClick={(e) => {
              focusFields(e.currentTarget);
              addStage(ctx, stageTableId);
            }}
          >
            <Plus size={11} strokeWidth={2} />
            {t("stepFields.stage")}
          </button>
        )}
      </>
      {adding && stages && (
        <AddRow
          label={t("stepFields.conditions")}
          namePlaceholder={t("graphTable.paramColumn")}
          valuePlaceholder={t("stepFields.value")}
          onClose={() => setAdding(false)}
          onAdd={(name, value) => addStageColumn(ctx, stages, name, value)}
        />
      )}
    </>
  );
}

export function StepFieldsView({ editor, stepId }: { editor: any; stepId: string }) {
  const fields = useStepFields(editor, stepId);
  const { labels, setLabel } = useLabelStore();
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const editable = editor.isEditable !== false;

  const [opened, setOpened] = useState(() => !!openedSteps.get(editor)?.has(stepId));
  const toggleOpened = (next: boolean) => {
    const set = openedSteps.get(editor) ?? new Set<string>();
    if (next) set.add(stepId);
    else set.delete(stepId);
    openedSteps.set(editor, set);
    setOpened(next);
  };

  const hiddenKey = opened ? "" : fields.hiddenTableIds.join("\n");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const view = editor.prosemirrorView;
      if (!view || view.isDestroyed) return;
      // 日本語の変換中は流さない（変換中の文字に触る描き直しを避ける）
      if (view.composing) {
        timer = setTimeout(apply, 200);
        return;
      }
      setStepHiddenTables(view, stepId, hiddenKey ? hiddenKey.split("\n") : []);
    };
    timer = setTimeout(apply, 0);
    return () => clearTimeout(timer);
  }, [editor, stepId, hiddenKey]);

  const ctx: FieldsContext = {
    editor,
    stepId,
    labels: () => labelsRef.current,
    setLabel,
    nameColumn: t("graphTable.nameColumn"),
    amountColumn: t("stepFields.amount"),
  };

  /** 表を作った直後などにカーソルが表の中へ移ると隠れないので、ステップ名の末尾へ戻す */
  const leaveTables = () => {
    const view = editor.prosemirrorView;
    if (!view) return;
    const { $head } = view.state.selection;
    for (let d = $head.depth; d > 0; d--) {
      if ($head.node(d).type.name !== "table") continue;
      view.state.doc.descendants((node: any, pos: number) => {
        if (node.attrs?.id !== stepId) return true;
        const end = pos + 2 + node.firstChild.content.size;
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
        return false;
      });
      return;
    }
  };

  /** 「+ 項目」の状態。name が null の間は項目名を聞いている */
  const [param, setParam] = useState<{ side: "used" | "made"; name: string | null; order: string[] } | null>(null);

  const hintLine = editable && fields.noLine && (
    <button type="button" className="gph-step-hintline" onClick={() => startWritingLine(ctx)}>
      {t("step.emptyHint")}
    </button>
  );

  if (opened) {
    return (
      <div className="gph-step-fields" contentEditable={false}>
        <button type="button" className="gph-step-toggle gph-step-toggle--open" onClick={() => {
          leaveTables();
          toggleOpened(false);
        }}>
          {t("stepFields.backToFields")}
        </button>
        {hintLine}
      </div>
    );
  }

  const scrollToTable = (tableId: string) => {
    editor.prosemirrorView?.dom
      .querySelector(`[data-id=${JSON.stringify(tableId)}]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const column = (
    title: string,
    rows: ReactNode[],
    add: ReactNode,
    below: string[],
  ) => {
    if (!editable && rows.length === 0 && below.length === 0 && !(title === t("stepFields.conditions") && fields.stages))
      return <div />;
    return (
      <div className="gph-step-column" data-step-column={title}>
        <p className="gph-step-column-title">{title}</p>
        {rows}
        {below.length > 0 && (
          <button type="button" className="gph-step-below" onClick={() => scrollToTable(below[0])}>
            {t("stepFields.tableBelow")}
          </button>
        )}
        {add}
      </div>
    );
  };

  /** 「使ったもの」「できたもの」の下の「+ 追加　+ 項目」 */
  const entityActions = (
    kind: "material" | "output",
    title: string,
    can: boolean,
    rows: EntityRow[],
  ) => {
    if (!editable) return null;
    const side = kind === "output" ? "made" : "used";
    const writable = rows.filter((r) => !r.readonly && r.canParam);
    const hasRoom = writable.some((r) => r.paramCount < MAX_PARAM_COLUMNS);
    return (
      <div className="gph-step-actions">
        {can && (
          <AddRow
            label={title}
            text={t("stepFields.add")}
            namePlaceholder={t("graphTable.nameColumn")}
            onAdd={(name) => {
              addEntity(ctx, kind, name);
              leaveTables();
            }}
          />
        )}
        {param?.side === side && param.name === null ? (
          <ParamName
            options={[...new Set([t("stepFields.amount"), ...writable.flatMap((r) => r.paramOptions)])]}
            onName={(name) => {
              const ids = rowIds(rows);
              // 書ける行が無い名前なら開かない
              setParam(rows.some((r) => takesParam(r, name)) ? { side, name, order: ids } : null);
            }}
            onCancel={() => setParam(null)}
          />
        ) : (
          hasRoom && (
            <button
              type="button"
              className="gph-step-add gph-step-add--text"
              aria-label={`${title} ${t("stepFields.addParam")}`}
              onClick={() => setParam({ side, name: null, order: [] })}
            >
              <Plus size={11} strokeWidth={2} />
              {t("graphTable.paramColumn")}
            </button>
          )
        )}
      </div>
    );
  };

  const entityLines = (side: "used" | "made", rows: EntityRow[]) => {
    const ids = rowIds(rows);
    const active = param?.side === side && param.name !== null ? param : null;
    const items = rows.map((row, i) => ({ row, id: ids[i] }));
    // 値を入れている間は並びを変えない（印の行が表の行になると順が変わる）
    if (active) items.sort((a, b) => active.order.indexOf(a.id) - active.order.indexOf(b.id));
    const first = active ? items.find((item) => takesParam(item.row, active.name!))?.id : undefined;
    return items.map(({ row, id }) => (
      <EntityLine
        key={id}
        ctx={ctx}
        row={row}
        editable={editable}
        inputName={active && takesParam(row, active.name!) ? active.name! : undefined}
        paramInput={
          active && takesParam(row, active.name!) ? (
            <AutoFocus on={id === first} key={active.name}>
              <ParamInput ctx={ctx} row={row} name={active.name!} onLeave={() => setParam(null)} />
            </AutoFocus>
          ) : undefined
        }
      />
    ));
  };

  if (
    !editable &&
    fields.used.length + fields.conditions.length + fields.made.length === 0 &&
    !fields.stages &&
    Object.values(fields.below).every((ids) => ids.length === 0)
  ) {
    return null;
  }

  return (
    <div
      className="gph-step-fields"
      contentEditable={false}
      data-test="step-fields"
      tabIndex={-1}
      onKeyDown={(e) => {
        // 確定した後は欄のボタンにフォーカスが残るので、取り消し・やり直しをエディタへ渡す
        if (!(e.metaKey || e.ctrlKey) || (e.target as HTMLElement).tagName === "INPUT") return;
        const key = e.key.toLowerCase();
        if (key !== "z" && key !== "y") return;
        e.preventDefault();
        e.stopPropagation();
        if (key === "y" || e.shiftKey) editor.redo();
        else editor.undo();
      }}
    >
      <div className="gph-step-body">
      <div className="gph-step-columns">
        {column(
          t("stepFields.used"),
          entityLines("used", fields.used),
          entityActions("material", t("stepFields.used"), fields.canAdd.used, fields.used),
          fields.below.used,
        )}
        {column(
          t("stepFields.conditions"),
          [
            ...(fields.stages
              ? [<StageTable key="stages" ctx={ctx} stages={fields.stages} editable={editable} />]
              : []),
            ...fields.conditions.map((row) => <CondLine key={row.key} ctx={ctx} row={row} editable={editable} />),
          ],
          editable && fields.canAdd.conditions ? (
            <div className="gph-step-actions">
              {!fields.stages && (
                <AddRow
                  text={t("graphTable.paramColumn")}
                  label={t("stepFields.conditions")}
                  namePlaceholder={t("graphTable.paramColumn")}
                  valuePlaceholder={t("stepFields.value")}
                  onAdd={(name, value) => {
                    addCondition(ctx, name, value);
                    leaveTables();
                  }}
                />
              )}
              <StageActions ctx={ctx} stages={fields.stages} stageTableId={fields.stageTableId} />
            </div>
          ) : null,
          fields.below.conditions,
        )}
        {column(
          t("stepFields.made"),
          entityLines("made", fields.made),
          entityActions("output", t("stepFields.made"), fields.canAdd.made, fields.made),
          fields.below.made,
        )}
      </div>
      {fields.hiddenTableIds.length > 0 && (
        <button type="button" className="gph-step-toggle" onClick={() => toggleOpened(true)}>
          {t("stepFields.openAsTable")}
        </button>
      )}
      </div>
      {hintLine}
    </div>
  );
}
