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
import { useLinkStore } from "../../features/block-link/store";
import { useLabelStore, useProvLabelsEnabled } from "../../features/context-label/store";
import { useMediaInlineLabelStoreOptional } from "../../features/inline-label/media-store";
import { useTableMetaStoreOptional } from "../../features/table-meta/store";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { splitAttrLabel } from "../../features/network-graph/activity-graph-adapter";
import { syncLinksWithHistory } from "../../features/network-graph/step-rewire";
import {
  getLatestProcessIndex,
  subscribeLatestProcessIndex,
  type CrossNoteOutputOccurrence,
} from "../../features/network-graph/process-index";
import { t } from "../../i18n";
import {
  computeStepFields,
  joinAttrText,
  MAX_PARAM_COLUMNS,
  MAX_STAGE_COLUMNS,
  needsStageNumbers,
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
  keepWritingLine,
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
  type WriteResult,
} from "./step-fields-actions";
import { REVEAL_TABLE_EVENT } from "./reveal";
import {
  getPageOrigin,
  handoffCandidates,
  receiveCrossNoteOutput,
  receivedRowIdentities,
  receivedRowsKey,
  subscribePageOrigin,
} from "./step-handoff";
import { columnsClass, stageCellClass } from "./stage-layout";
import { queueStepHiddenTables, setStepHiddenTables } from "./step-fields-hidden-plugin";

/** ステップごとの、最後に足したのが材料か道具か（開いている間だけ覚える） */
const lastKinds = new WeakMap<object, Map<string, "material" | "tool">>();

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
  return useEditorSnapshot(editor, () => stepNumber(readDocument(editor), stepId));
}

const documents = new WeakMap<object, any[]>();

/** 同じ版の文書は 1 回だけ読む（ステップの数だけ全体を読み直さない） */
function readDocument(editor: any): any[] {
  const key = editor.prosemirrorState?.doc;
  if (!key) return editor.document ?? [];
  let blocks = documents.get(key);
  if (!blocks) documents.set(key, (blocks = editor.document ?? []));
  return blocks!;
}

function useStepFields(editor: any, stepId: string, received: ReadonlySet<string>): StepFields {
  const { labels } = useLabelStore();
  // 中身が同じなら同じ文字列にして、関係ないリンクの変化では読み直さない
  const receivedKey = receivedRowsKey(received);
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
          computeStepFields({
            doc: readDocument(editor),
            labels,
            mediaLabels,
            stepId,
            metas,
            calcTableIds,
            receivedRows: new Set(receivedKey ? receivedKey.split("\n") : []),
          }),
        );
      }
      return last;
    };
  }, [editor, stepId, labels, mediaLabels, metas, calcWritebacks, receivedKey]);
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

/** ⌘Z / ⇧⌘Z / ⌘Y（Ctrl も） */
function isHistoryKey(e: { metaKey: boolean; ctrlKey: boolean; key: string }): boolean {
  return (e.metaKey || e.ctrlKey) && ["z", "y"].includes(e.key.toLowerCase());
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
  spoken,
}: {
  value: string;
  label: string;
  onCommit: (next: string) => void;
  editable: boolean;
  /** 空のときに出す薄い文字 */
  placeholder?: string;
  className?: string;
  /** ボタンの読み上げ（値だけだと何の値か分からないので項目名を添える） */
  spoken?: string;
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
      aria-label={spoken ? `${spoken} ${value}`.trim() : value ? undefined : label}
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

/**
 * 「+」を押すと名前と値を打つ行になる。Enter で足すと、続けて次を打てる。
 * 空のまま確定するか Esc で終わる。行の外へ出たときも足す
 */
export function AddRow({
  label,
  namePlaceholder,
  valuePlaceholder,
  onAdd,
  options,
  onClose,
  text,
  lead,
}: {
  label: string;
  namePlaceholder: string;
  /** 無ければ名前だけを聞く */
  valuePlaceholder?: string;
  /** false は入力を残す（同じ名前がある）。"close" は足したうえで行を閉じる（もう足せない） */
  onAdd: (name: string, value: string) => void | boolean | "close";
  /** 名前の候補 */
  options?: string[];
  /** 指定すると最初から入力中で、閉じるときに呼ぶ（「+」は出さない） */
  onClose?: () => void;
  /** 「+」の右に出す文字 */
  text?: string;
  /** 入力欄の前に置く操作（材料か道具かの切り替え） */
  lead?: ReactNode;
}) {
  const [draft, setDraft] = useState<{ name: string; value: string } | null>(
    onClose ? { name: "", value: "" } : null,
  );
  const listId = useId();
  const ime = useImeEnterGuard();
  const done = useRef(false);
  const adding = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);

  /** 足している間にフォーカスが動いても二重に足さない */
  const add = (name: string, value: string) => {
    adding.current = true;
    try {
      return onAdd(name, value);
    } finally {
      adding.current = false;
    }
  };

  const finish = (commit: boolean) => {
    if (done.current || adding.current) return false;
    if (commit && draft?.name.trim() && add(draft.name, draft.value) === false) return false;
    done.current = true;
    setDraft(null);
    onClose?.();
    return true;
  };

  if (!draft) {
    return (
      <button
        type="button"
        className={`gph-step-add ${text ? "gph-step-add--text" : ""}`}
        aria-label={text ? undefined : label}
        onClick={() => {
          done.current = false;
          setDraft({ name: "", value: "" });
        }}
      >
        <Plus size={13} strokeWidth={2} />
        {text}
      </button>
    );
  }
  const close = (from: Element) => {
    finish(false);
    focusFields(from);
  };
  /** Enter: 値の欄へ進むか、今の行を足して次の行を打てるようにする */
  const enter = (key: "name" | "value", from: Element) => {
    if (!draft.name.trim()) {
      if (draft.value.trim()) nameRef.current?.focus();
      else close(from);
    } else if (key === "name" && valuePlaceholder !== undefined) {
      valueRef.current?.focus();
    } else {
      const result = add(draft.name, draft.value);
      if (result === false) return;
      if (result === "close") return close(from);
      setDraft({ name: "", value: "" });
      nameRef.current?.focus();
    }
  };
  const input = (key: "name" | "value", placeholder: string) => (
    <input
      ref={key === "name" ? nameRef : valueRef}
      autoFocus={key === "name"}
      aria-label={`${label} ${placeholder}`}
      placeholder={placeholder}
      className={`gph-step-input gph-step-input--${key}`}
      list={key === "name" && options?.length ? listId : undefined}
      value={draft[key]}
      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      data-history-pass={!draft.name && !draft.value ? "" : undefined}
      {...ime.compositionHandlers}
      onKeyDown={(e) => {
        const ignore = ime.isImeKey(e);
        // 打ちかけの無い欄の取り消し・やり直しは、欄の根元へ届けてエディタに任せる
        if (!ignore && isHistoryKey(e) && e.currentTarget.dataset.historyPass !== undefined) return;
        e.stopPropagation();
        if (ignore) return;
        if (e.key === "Enter") {
          e.preventDefault();
          enter(key, e.currentTarget);
        } else if (e.key === "Escape") {
          e.preventDefault();
          close(e.currentTarget);
        }
      }}
    />
  );
  return (
    <div
      className="gph-step-addrow"
      onKeyDown={(e) => {
        // 入力欄の外（切り替え）で押した Esc でも閉じる
        if (e.key !== "Escape") return;
        e.stopPropagation();
        const from = e.currentTarget;
        finish(false);
        focusFields(from);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finish(true);
      }}
    >
      {lead}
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
          spoken={key ?? t("stepFields.value")}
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

/** 足すものが材料か道具か。矢印キーでも切り替える */
function KindToggle({ kind, onChange }: { kind: "material" | "tool"; onChange: (kind: "material" | "tool") => void }) {
  return (
    <span className="gph-step-kind" role="radiogroup" aria-label={t("stepFields.kind")}>
      {(["material", "tool"] as const).map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={kind === value}
          tabIndex={kind === value ? 0 : -1}
          // 押しても入力欄からフォーカスを移さない（移ると行が閉じる環境がある）
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange(value)}
          onKeyDown={(e) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            const next = value === "material" ? "tool" : "material";
            onChange(next);
            const other = e.currentTarget.parentElement?.querySelectorAll("button")[next === "material" ? 0 : 1];
            other?.focus();
          }}
        >
          {t(value === "material" ? "stepFields.material" : "stepFields.tool")}
        </button>
      ))}
    </span>
  );
}

/**
 * 物の行の末尾の「+」。押すと項目名と値を打つ行になる。
 * 確定すると続けて次の項目を打てる。空のまま確定するか Esc で終わる
 */
function ParamAdd({
  ctx,
  row,
  options,
}: {
  ctx: FieldsContext;
  row: EntityRow;
  /** 項目名の候補 */
  options: string[];
}) {
  const [draft, setDraft] = useState<{ name: string; value: string } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const ime = useImeEnterGuard();
  const listId = useId();
  useEffect(() => {
    if (draft === null && refocus.current) {
      refocus.current = false;
      buttonRef.current?.focus({ preventScroll: true });
    }
  }, [draft]);

  const hasItems = row.extras.length + row.attrs.length > 0;
  if (!draft) {
    const label = `${row.name} ${t("stepFields.addParam")}`;
    return (
      <button
        ref={buttonRef}
        type="button"
        className="gph-step-add gph-step-add--param"
        data-step-add-param
        aria-label={hasItems ? label : undefined}
        title={hasItems ? t("stepFields.addParam") : undefined}
        onClick={() => setDraft({ name: "", value: "" })}
      >
        <Plus size={11} strokeWidth={2} />
        {!hasItems && t(row.kind === "output" ? "stepFields.addInfoMade" : "stepFields.addInfo")}
      </button>
    );
  }

  /** 名前と値がそろっていれば書く */
  const write = (): boolean => {
    const name = draft.name.trim();
    const value = draft.value.trim();
    if (!name || !value || name === ctx.nameColumn || !takesParam(row, name)) return false;
    // 本文の印に同じ項目があれば、そこを直す（表にも書くと値が二重になる）
    const attr = row.extras.some((e) => e.name === name) ? undefined : attrNamed(row, name);
    if (attr) renameMark(ctx, attr.entityId, joinAttrText(attr.text, splitAttrLabel(attr.text).key ?? "", value));
    else addEntityParam(ctx, row, name, value);
    return true;
  };
  const close = () => {
    refocus.current = true;
    setDraft(null);
  };
  const next = () => {
    setDraft({ name: "", value: "" });
    nameRef.current?.focus();
  };
  const input = (key: "name" | "value", placeholder: string) => (
    <input
      ref={key === "name" ? nameRef : valueRef}
      autoFocus={key === "name"}
      aria-label={`${row.name} ${placeholder}`}
      placeholder={placeholder}
      className={`gph-step-input gph-step-input--${key}`}
      list={key === "name" ? listId : undefined}
      value={draft[key]}
      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      {...ime.compositionHandlers}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (ime.isImeKey(e)) return;
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (write()) next();
          else if (!draft.name.trim() || (key === "value" && !draft.value.trim())) close();
          else if (key === "name") valueRef.current?.focus();
        } else if (e.key === "Tab" && !e.shiftKey && key === "value" && write()) {
          e.preventDefault();
          next();
        }
      }}
    />
  );
  return (
    <span
      className="gph-step-addrow gph-step-addrow--param"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        write();
        setDraft(null);
      }}
    >
      {input("name", t("stepFields.paramName"))}
      {input("value", t("stepFields.value"))}
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </span>
  );
}

function EntityLine({
  ctx,
  row,
  editable,
  options,
  notify,
  origin,
  onRemove,
}: {
  notify: (name: string, result: WriteResult) => void;
  ctx: FieldsContext;
  row: EntityRow;
  editable: boolean;
  /** 項目名の候補（この行にまだ無いもの） */
  options: string[];
  /** 受け取った物の出どころ（「← ノート › ステップ」）。ツールチップに出す */
  origin?: string;
  onRemove: (row: EntityRow) => void;
}) {
  const canEdit = editable && !row.readonly;
  // 列が上限でも、この行がまだ使っていない列には足せる
  const canAdd =
    canEdit &&
    row.canParam &&
    (row.paramCount < MAX_PARAM_COLUMNS || row.paramOptions.some((o) => !row.extras.some((e) => e.name === o)));
  return (
    <div className="gph-step-item">
      <div className="gph-step-row" data-step-row={row.name}>
        <span className={`gph-step-dot gph-step-dot--${row.kind}`} aria-hidden />
        {row.received ? (
          // 他のノートから受け取った物。表の行と同じリンクの見た目・同じ行 ID にして、
          // 押すと元のノートが開く（note-app / side-peek の data-row-identity の扱い）。
          // 名前は元に従うので、ここでは直さない
          <span
            className="gph-step-text gph-step-received"
            data-row-identity={row.received.rowIdentity}
            data-style-type="textColor"
            data-value={row.received.broken ? "red" : "blue"}
            data-tooltip={origin}
          >
            {row.name}
          </span>
        ) : (
          <FieldText
            value={row.name}
            label={row.name}
            editable={canEdit}
            onCommit={(v) => notify(v, renameEntityRow(ctx, row, v))}
          />
        )}
        {canEdit && <RemoveButton name={row.name} onRemove={() => onRemove(row)} />}
      </div>
      {(canAdd || row.extras.length + row.attrs.length > 0) && (
        <div className="gph-step-extras">
          {row.extras.map((extra) => (
            <Pair
              key={extra.colIndex}
              param={extra.name}
              name={
                extra.name && (
                  <FieldText
                    value={extra.name}
                    label={t("graphTable.paramColumn")}
                    editable={canEdit && !!row.table}
                    onCommit={(v) => row.table && notify(v, renameColumn(ctx, row.table.tableId, extra.colIndex, v))}
                  />
                )
              }
              value={
                <FieldText
                  value={extra.value}
                  label={`${row.name} ${extra.name}`}
                  spoken={`${row.name} ${extra.name}`}
                  editable={canEdit}
                  onCommit={(v) => setExtraValue(ctx, row, extra.colIndex, v)}
                />
              }
            />
          ))}
          {row.attrs.map((attr) => (
            <MarkPair key={attr.entityId} ctx={ctx} attr={attr} editable={canEdit} />
          ))}
          {canAdd && <ParamAdd ctx={ctx} row={row} options={options} />}
        </div>
      )}
    </div>
  );
}

/** 値を書ける行か。列がもう上限の表には、新しい項目名では書けない */
function takesParam(row: EntityRow, key: string): boolean {
  return (
    !row.readonly &&
    row.canParam &&
    (row.paramOptions.includes(key) || !!attrNamed(row, key) || row.paramCount < MAX_PARAM_COLUMNS)
  );
}

function CondLine({
  ctx,
  row,
  editable,
  notify,
}: {
  ctx: FieldsContext;
  row: CondRow;
  editable: boolean;
  notify: (name: string, result: WriteResult) => void;
}) {
  const label = row.name || t("stepFields.conditions");
  const canEdit = editable && !row.readonly;
  const value = (
    <FieldText
      value={row.value}
      label={`${label} ${t("stepFields.value")}`}
      spoken={label}
      placeholder={t("stepFields.value")}
      editable={canEdit}
      onCommit={(v) => setConditionValue(ctx, row, v)}
    />
  );
  return (
    <div className="gph-step-row" data-step-row={row.name || row.value}>
      <span className="gph-step-dot gph-step-dot--condition" aria-hidden />
      <Pair
        name={
          row.name && (
            <FieldText
              value={row.name}
              label={label}
              editable={canEdit}
              onCommit={(v) => notify(v, renameCondition(ctx, row, v))}
            />
          )
        }
        value={value}
      />
      {canEdit && <RemoveButton name={row.name || row.value} onRemove={() => removeCondition(ctx, row)} />}
    </div>
  );
}

/** 段階のある条件。項目 = 列、段階 = 行の小さな表 */
function StageTable({
  ctx,
  stages,
  editable,
  notify,
}: {
  ctx: FieldsContext;
  stages: Stages;
  editable: boolean;
  notify: (name: string, result: WriteResult) => void;
}) {
  const { tableId, headers, rows } = stages;
  // 番号は表示だけ（表にも書き出しにも書かない）。右のパネルと同じく行の順に 1 から
  const numbered = needsStageNumbers(stages);
  return (
    <table className="gph-step-stages" data-test="step-stages">
      <thead>
        <tr>
          {numbered && <th className="gph-step-stage-no">{t("stepFields.stage")}</th>}
          {headers.map((name, col) => (
            <th key={col}>
              <span className="gph-step-stage-head">
                <FieldText
                  value={name}
                  label={t("graphTable.paramColumn")}
                  editable={editable}
                  onCommit={(v) => notify(v, renameStageColumn(ctx, tableId, col, v))}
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
            {numbered && <td className="gph-step-stage-no">{rowIndex + 1}</td>}
            {headers.map((name, col) => (
              <td key={col}>
                <FieldText
                  value={row[col] ?? ""}
                  className={stageCellClass(row[col] ?? "")}
                  label={`${name} ${rowIndex + 1}`}
                  spoken={`${name} ${rowIndex + 1}`}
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

/** 段階の表の下の「+ 条件」と「+ 次の段階」 */
function StageActions({
  ctx,
  stages,
  stageTableId,
  notify,
}: {
  notify: (name: string, result: WriteResult) => void;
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
            <Plus size={13} strokeWidth={2} />
            {t("stepFields.addCondition")}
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
            <Plus size={13} strokeWidth={2} />
            {t("stepFields.nextStage")}
          </button>
        )}
      </>
      {adding && stages && (
        <AddRow
          label={t("stepFields.conditions")}
          namePlaceholder={t("graphTable.paramColumn")}
          valuePlaceholder={t("stepFields.value")}
          onClose={() => setAdding(false)}
          onAdd={(name, value) => {
            const result = addStageColumn(ctx, stages, name, value);
            notify(name, result);
            if (result === "exists") return false;
            // 列が上限になったら、次の行は開かない
            if (stages.headers.length + 1 >= MAX_STAGE_COLUMNS) return "close";
          }}
        />
      )}
    </>
  );
}

export function StepFieldsView({ editor, stepId }: { editor: any; stepId: string }) {
  const linkStore = useLinkStore();
  // 他のノートから受け取った行は、名前がリンクの色でも欄に出す
  const received = useMemo(() => receivedRowIdentities(linkStore.links), [linkStore.links]);
  const receivedRef = useRef(received);
  receivedRef.current = received;
  const fields = useStepFields(editor, stepId, received);
  // ステップから作ったページの最初のステップには、元のステップのできたものを候補に出す
  const origin = useSyncExternalStore(
    subscribePageOrigin,
    () => getPageOrigin(linkStore.noteId),
    () => null,
  );
  const processIndex = useSyncExternalStore(subscribeLatestProcessIndex, getLatestProcessIndex, getLatestProcessIndex);
  const isFirstStep = useStepNumber(editor, stepId) === 1;
  // 来歴ラベルをオフにしている間は欄を出さず、表をそのまま見せる
  const enabled = useProvLabelsEnabled();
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

  const hiddenKey = opened || !enabled ? "" : fields.hiddenTableIds.join("\n");
  useEffect(() => {
    const apply = () => {
      const view = editor.prosemirrorView;
      if (view && !view.isDestroyed) queueStepHiddenTables(view, stepId, hiddenKey ? hiddenKey.split("\n") : []);
    };
    // マウント直後はビューがまだ無いことがある
    if (editor.prosemirrorView) return apply();
    const timer = setTimeout(apply, 0);
    return () => clearTimeout(timer);
  }, [editor, stepId, hiddenKey]);

  // 隠した表へ飛ぶ操作が来たら「表で開く」にする。呼び出し元が続けてスクロールするので同期で出す
  const hiddenIds = useRef(fields.hiddenTableIds);
  hiddenIds.current = fields.hiddenTableIds;
  useEffect(() => {
    const reveal = (event: Event) => {
      const element = (event as CustomEvent<Element>).detail;
      const view = editor.prosemirrorView;
      if (!view || view.isDestroyed || !view.dom.contains(element)) return;
      const id = element.closest("[data-id]")?.getAttribute("data-id");
      if (!id || !hiddenIds.current.includes(id)) return;
      setStepHiddenTables(view, stepId, []);
      toggleOpened(true);
    };
    window.addEventListener(REVEAL_TABLE_EVENT, reveal);
    return () => window.removeEventListener(REVEAL_TABLE_EVENT, reveal);
    // toggleOpened は毎回作り直されるが、中身は editor と stepId だけで決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, stepId]);

  const ctx: FieldsContext = {
    editor,
    stepId,
    labels: () => labelsRef.current,
    setLabel,
    nameColumn: t("graphTable.nameColumn"),
    receivedRows: () => receivedRef.current,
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

  const [kind, setKind] = useState<"material" | "tool">(() => lastKinds.get(editor)?.get(stepId) ?? "material");
  const chooseKind = (next: "material" | "tool") => {
    const map = lastKinds.get(editor) ?? new Map<string, "material" | "tool">();
    map.set(stepId, next);
    lastKinds.set(editor, map);
    setKind(next);
  };

  /** 同じ名前があって何も変えなかったことを、その欄の下で知らせる */
  const [notice, setNotice] = useState<{ column: string; text: string } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const notifyIn = (column: string) => (name: string, result: WriteResult) =>
    setNotice(result === "exists" ? { column, text: t("stepFields.exists", { name: name.trim() }) } : null);

  const candidates = useMemo(
    () => (origin && isFirstStep && editable ? handoffCandidates(processIndex, origin, linkStore.links, stepId) : []),
    [origin, isFirstStep, editable, processIndex, linkStore.links, stepId],
  );

  if (!enabled) return null;

  /** 受け取った物の出どころ（リンクに控えた、選んだ時点の名前） */
  const originOf = (row: EntityRow): string | undefined => {
    const link = row.received && linkStore.links.find((l) => l.sourceEntityId === row.received!.rowIdentity);
    const names = [link?.targetNoteTitle, link?.targetStepTitle].filter(Boolean);
    return names.length > 0 ? `← ${names.join(" › ")}` : undefined;
  };

  /** 行を消す。受け取った物は、ノートをまたぐ線も一緒に外す */
  const removeRow = (row: EntityRow) => {
    const identity = row.received?.rowIdentity;
    const links = identity ? linkStore.links.filter((l) => l.sourceEntityId === identity && l.targetNoteId) : [];
    const ids = links.map((l) => l.id);
    if (ids.length > 0) linkStore.rewriteLinks(ids, []);
    removeEntityRow(ctx, row);
    // 線は本文の取り消し履歴の外にあるので、⌘Z で行が戻ったら線も戻す
    if (ids.length > 0) {
      const tableId = row.table?.tableId;
      syncLinksWithHistory(
        editor,
        () => (tableId && JSON.stringify(editor.getBlock(tableId) ?? null).includes(JSON.stringify(identity)) ? "before" : "after"),
        (state) => linkStore.rewriteLinks(state === "after" ? ids : [], state === "before" ? links : []),
      );
    }
  };

  /** 候補を受け取る（選ぶ窓で選んだときと同じ結果になる） */
  const receive = (output: CrossNoteOutputOccurrence) => {
    const result = receiveCrossNoteOutput({
      editor,
      stepBlockId: stepId,
      output,
      processIndex,
      labels: () => labelsRef.current,
      setLabel,
      linkStore,
      nameColumn: ctx.nameColumn,
    });
    if (result === "done") keepWritingLine(ctx);
    setNotice(result === "cycle" ? { column: t("stepFields.used"), text: t("step.cycleBlocked") } : null);
    leaveTables();
  };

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
        {/* 読み上げに届くよう、中身の無いときも置いておく */}
        <p className="gph-step-notice" role="status">
          {notice?.column === title ? notice.text : ""}
        </p>
      </div>
    );
  };

  const addUsed = () => {
    const { material, tool } = fields.canAdd;
    if (!editable || (!material && !tool)) return null;
    const chosen = (kind === "tool" && tool) || !material ? "tool" : "material";
    return (
      <div className="gph-step-actions">
        {material &&
          candidates.map((output) => (
            <button
              key={output.entityIdentity}
              type="button"
              className="gph-step-add gph-step-add--text gph-step-candidate"
              data-step-candidate={output.label}
              aria-label={`${output.label} ← ${output.noteTitle} › ${output.stepName}`}
              data-tooltip={`← ${output.noteTitle} › ${output.stepName}`}
              onClick={() => receive(output)}
            >
              <Plus size={13} strokeWidth={2} />
              <span>{output.label}</span>
              <span className="gph-step-candidate-origin">← {output.stepName}</span>
            </button>
          ))}
        <AddRow
          label={t("stepFields.used")}
          text={t("stepFields.addUsed")}
          namePlaceholder={t("graphTable.nameColumn")}
          lead={material && tool ? <KindToggle kind={chosen} onChange={chooseKind} /> : undefined}
          onAdd={(name) => {
            const result = addEntity(ctx, chosen, name);
            notifyIn(t("stepFields.used"))(name, result);
            leaveTables();
            return result !== "exists";
          }}
        />
      </div>
    );
  };

  const addMade = editable && fields.canAdd.made && (
    <div className="gph-step-actions">
      <AddRow
        label={t("stepFields.made")}
        text={t("stepFields.addMade")}
        namePlaceholder={t("graphTable.nameColumn")}
        onAdd={(name) => {
          const result = addEntity(ctx, "output", name);
          notifyIn(t("stepFields.made"))(name, result);
          leaveTables();
          return result !== "exists";
        }}
      />
    </div>
  );

  const entityLines = (column: string, rows: EntityRow[]) => {
    const namesOf = (row: EntityRow) => [
      ...row.extras.map((e) => e.name),
      ...row.attrs.map((a) => splitAttrLabel(a.text).key ?? t("stepFields.amount")),
    ];
    // 候補は「量」と、同じ欄で使った名前（この行にもうあるものは出さない）
    const used = [t("stepFields.amount"), ...rows.flatMap((r) => [...namesOf(r), ...r.paramOptions])];
    return rows.map((row) => {
      const own = new Set(namesOf(row));
      return (
        <EntityLine
          // 名前を鍵に入れない（直すと作り直されてフォーカスを失う）。印のある物は印の id
          // （表の行になっても変わらない）
          key={row.markIds[0] ?? row.key}
          notify={notifyIn(column)}
          ctx={ctx}
          row={row}
          editable={editable}
          options={[...new Set(used)].filter((name) => name && !own.has(name))}
          origin={originOf(row)}
          onRemove={removeRow}
        />
      );
    });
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
        // 確定した後は欄のボタンか空の入力欄にフォーカスが残るので、取り消し・やり直しをエディタへ渡す
        const target = e.target as HTMLElement;
        if (!isHistoryKey(e) || (target.tagName === "INPUT" && target.dataset.historyPass === undefined)) return;
        const key = e.key.toLowerCase();
        e.preventDefault();
        e.stopPropagation();
        if (key === "y" || e.shiftKey) editor.redo();
        else editor.undo();
      }}
    >
      <div className="gph-step-body">
      <div className={columnsClass(fields.stages)}>
        {column(
          t("stepFields.used"),
          entityLines(t("stepFields.used"), fields.used),
          addUsed(),
          fields.below.used,
        )}
        {column(
          t("stepFields.conditions"),
          [
            ...(fields.stages
              ? [
                  <StageTable
                    key="stages"
                    ctx={ctx}
                    stages={fields.stages}
                    editable={editable}
                    notify={notifyIn(t("stepFields.conditions"))}
                  />,
                ]
              : []),
            ...fields.conditions.map((row) => (
              <CondLine
                key={row.key}
                ctx={ctx}
                row={row}
                editable={editable}
                notify={notifyIn(t("stepFields.conditions"))}
              />
            )),
          ],
          editable && fields.canAdd.conditions ? (
            <div className="gph-step-actions">
              {!fields.stages && (
                <AddRow
                  text={t("stepFields.addCondition")}
                  label={t("stepFields.conditions")}
                  namePlaceholder={t("graphTable.paramColumn")}
                  valuePlaceholder={t("stepFields.value")}
                  onAdd={(name, value) => {
                    const result = addCondition(ctx, name, value);
                    notifyIn(t("stepFields.conditions"))(name, result);
                    leaveTables();
                    return result !== "exists";
                  }}
                />
              )}
              <StageActions
                ctx={ctx}
                stages={fields.stages}
                stageTableId={fields.stageTableId}
                notify={notifyIn(t("stepFields.conditions"))}
              />
            </div>
          ) : null,
          fields.below.conditions,
        )}
        {column(
          t("stepFields.made"),
          entityLines(t("stepFields.made"), fields.made),
          addMade,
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
