// 計算ブロックの式の欄（CodeMirror 6）
//
// 答えの列は持たない。答えは行ごとに、その行の終わりへ置く（右に空きがあれば同じ行の右端、
// 無ければ式のすぐ下の右端。CSS の float が決める）。
//
// 設計の決め事:
// - 式は折り返して全部見せる。続きの行は 2 字ぶん字下げする（ぶら下げ）
// - ふだんは答えを出さない。出すのは「いま書いている行」「触れている行」と、
//   エラー・注意（外挿など）のある行だけ。値の一覧は下の結果の表が受け持つ。
//   表で見せられないとき（共有の閲覧で評価しない等）は showAllAnswers で全部の行に出す
// - 表へ送るボタン（⇥）は答えの後ろに置く。送り先がある行はいつも見せる
// - 答えの中のクリックは CodeMirror に渡さない（ignoreEvent）。コピー・送り先の選択は呼び出し側
// - 外から value が変わったら（undo・別ペイン）、onChange を呼ばずに差し替える
// - 式は色分けする（highlight.ts）。表・列の名前と数値＝入れ替える場所が、黒一色に埋もれないように

import { useEffect, useRef } from "react";
import { Annotation, EditorState, StateEffect, StateField, Prec, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  keymap,
  placeholder as placeholderExt,
  type DecorationSet,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { RangeSetBuilder } from "@codemirror/state";
import { isCommentLine, type CalcLineResult } from "./engine";
import { displayResult } from "./result-display";
import { tokenizeCalcLine, type CalcTokenKind } from "./highlight";
import { t } from "../../i18n";

/** 行ごとの、答えの横に添えるもの（表へ送るボタン） */
export type CalcLineExtra = {
  /** 表へ送るボタンを出せる行か（値が出ている行・編集できる画面） */
  canWriteback: boolean;
  /** 送り先（「表.列」）。送っている行だけ */
  targetLabel?: string;
  /** 変数名（ボタンの説明に使う） */
  varName: string | null;
};

export type CalcSourceEditorHandle = {
  /** カーソルの位置（文字数） */
  caret: () => number;
  /** 本文を差し替えてカーソルを置く。onChange は呼ばない */
  replace: (text: string, caret: number) => void;
  focus: () => void;
};

type Props = {
  value: string;
  editable: boolean;
  placeholder: string;
  results: CalcLineResult[];
  extras: CalcLineExtra[];
  /** 表で見せられないときは、全部の行に答えを出す */
  showAllAnswers: boolean;
  /** コピーした直後の行（「コピーしました」を出す） */
  copiedLine: number | null;
  /** 送り先ピッカーを開いている行（ボタンを出したままにする） */
  pickerLine: number | null;
  onChange: (text: string, caret: number) => void;
  /** 候補を開いているときのキー。true を返せば CodeMirror には渡さない */
  onKey: (key: string) => boolean;
  onBlur: () => void;
  onCopy: (line: number) => void;
  onWriteback: (line: number, button: HTMLElement) => void;
  handleRef: React.MutableRefObject<CalcSourceEditorHandle | null>;
};

/** 答えの見せ方を決める外からの材料 */
type AnswerInput = {
  results: CalcLineResult[];
  extras: CalcLineExtra[];
  showAll: boolean;
  copiedLine: number | null;
  pickerLine: number | null;
  editable: boolean;
};

const setInput = StateEffect.define<AnswerInput>();
const setFocused = StateEffect.define<boolean>();
const setHovered = StateEffect.define<number | null>();
/** 外から差し替えた変更（onChange を呼ばない） */
const external = Annotation.define<boolean>();

const inputField = StateField.define<AnswerInput>({
  create: () => ({ results: [], extras: [], showAll: false, copiedLine: null, pickerLine: null, editable: true }),
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setInput)) v = e.value;
    return v;
  },
});
const focusedField = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setFocused)) v = e.value;
    return v;
  },
});
const hoveredField = StateField.define<number | null>({
  create: () => null,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setHovered)) v = e.value;
    // 行が増減したら、触れている行は次に動いたときに取り直す
    return tr.docChanged ? null : v;
  },
});

type Handlers = Pick<Props, "onCopy" | "onWriteback">;

// lucide の alert-triangle と arrow-right-to-line（ISC）。widget は素の DOM なので文字列で持つ
const ICON_WARN =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
const ICON_WRITEBACK =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 12H3"/><path d="m11 18 6-6-6-6"/><path d="M21 5v14"/></svg>';

type AnswerSpec = {
  line: number;
  /** 値（出すときだけ） */
  value?: { text: string; full: string; count?: number; detail?: string; warn?: string; copied: boolean };
  error?: string;
  writeback?: { label: string; active: boolean };
};

class AnswerWidget extends WidgetType {
  constructor(
    readonly spec: AnswerSpec,
    readonly handlers: { current: Handlers },
  ) {
    super();
  }
  eq(other: AnswerWidget) {
    return JSON.stringify(other.spec) === JSON.stringify(this.spec);
  }
  ignoreEvent() {
    return true;
  }
  toDOM() {
    const { spec, handlers } = this;
    const box = document.createElement("span");
    box.className = "cm-calc-answer";
    box.setAttribute("data-calc-answer", String(spec.line));
    // 答えの中の押下は、式の欄にもノートのエディタにも渡さない。
    // 渡すとノート側がブロックを選び、式の欄のフォーカスが外れて答え（とボタン）が消える
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    if (spec.error !== undefined) {
      const err = document.createElement("span");
      err.className = "cm-calc-error";
      err.textContent = `${t("calc.errorMark")} ${spec.error}`;
      err.setAttribute("data-tooltip", spec.error);
      box.appendChild(err);
    }
    if (spec.value) {
      const v = spec.value;
      const val = document.createElement("span");
      val.className = "cm-calc-value";
      val.textContent = v.copied ? t("calc.copied") : v.text || " ";
      const countLabel = v.count !== undefined ? t("calc.resultCount", { n: v.count.toLocaleString() }) : undefined;
      // 縮めた値・補足（フィットの範囲など）は、ツールチップで全部読める
      val.setAttribute(
        "data-tooltip",
        v.detail ?? (countLabel !== undefined ? `${v.text}\n${countLabel}\n${t("calc.clickToCopy")}` : t("calc.clickToCopy")),
      );
      val.addEventListener("click", () => handlers.current.onCopy(spec.line));
      box.appendChild(val);
      if (v.warn) {
        const warn = document.createElement("span");
        warn.className = "cm-calc-warn";
        warn.setAttribute("role", "img");
        warn.setAttribute("aria-label", t("calc.warnMark"));
        warn.setAttribute("data-tooltip", v.warn);
        warn.innerHTML = ICON_WARN;
        box.appendChild(warn);
      }
    }
    if (spec.writeback) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = spec.writeback.active ? "cm-calc-writeback cm-calc-writeback-active" : "cm-calc-writeback";
      btn.setAttribute("data-test", "calc-writeback-btn");
      btn.setAttribute("aria-label", spec.writeback.label);
      btn.setAttribute("data-tooltip", spec.writeback.label);
      btn.innerHTML = ICON_WRITEBACK;
      btn.addEventListener("click", () => handlers.current.onWriteback(spec.line, btn));
      box.appendChild(btn);
    }
    return box;
  }
}

/** 行の中の、注釈（# から行末。文字列の中の # は除く）の始まり。無ければ -1 */
function commentStart(text: string): number {
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') inStr = !inStr;
    else if (c === "#" && !inStr) return i;
  }
  return -1;
}

const commentMark = Decoration.mark({ class: "cm-calc-comment" });
const tokenMarks: Record<CalcTokenKind, Decoration> = {
  string: Decoration.mark({ class: "cm-calc-string" }),
  number: Decoration.mark({ class: "cm-calc-number" }),
  function: Decoration.mark({ class: "cm-calc-function" }),
  name: Decoration.mark({ class: "cm-calc-name" }),
};
const activeLine = Decoration.line({ class: "cm-calc-active" });
const hoverLine = Decoration.line({ class: "cm-calc-hover" });

function buildDecorations(state: EditorState, handlers: { current: Handlers }): DecorationSet {
  const input = state.field(inputField);
  const focused = state.field(focusedField);
  const hovered = state.field(hoveredField);
  const head = state.selection.main.head;
  const activeNo = focused && input.editable ? state.doc.lineAt(head).number - 1 : null;
  const builder = new RangeSetBuilder<Decoration>();
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const i = n - 1;
    const isActive = i === activeNo;
    const isHovered = i === hovered;
    if (isActive) builder.add(line.from, line.from, activeLine);
    else if (isHovered) builder.add(line.from, line.from, hoverLine);
    // 式の色分け（行全体が注釈の行は除く。片は注釈の手前で終わる）
    const wholeComment = isCommentLine(line.text);
    if (!wholeComment) {
      for (const tok of tokenizeCalcLine(line.text)) {
        builder.add(line.from + tok.from, line.from + tok.to, tokenMarks[tok.kind]);
      }
    }
    // 注釈は薄く（行全体の注釈も、式の後ろの注釈も）
    const cs = wholeComment ? line.text.indexOf("#") : commentStart(line.text);
    if (cs >= 0 && line.from + cs < line.to) builder.add(line.from + cs, line.to, commentMark);

    const r = input.results[i];
    const extra = input.extras[i];
    const spec: AnswerSpec = { line: i };
    if (r?.kind === "error") spec.error = r.text ?? "";
    if (r?.kind === "value") {
      const show = input.showAll || isActive || isHovered || !!r.warn;
      if (show) {
        const shown = displayResult(r.text ?? "");
        spec.value = {
          text: shown.text,
          full: r.text ?? "",
          count: shown.count,
          detail: r.detail,
          warn: r.warn,
          copied: input.copiedLine === i,
        };
      }
      if (input.editable && extra?.canWriteback && (extra.targetLabel || isActive || isHovered || input.pickerLine === i)) {
        spec.writeback = {
          label: extra.targetLabel ?? (extra.varName ? t("calc.writeToTable") : t("calc.writeToTableAutoName")),
          active: !!extra.targetLabel,
        };
      }
    }
    if (spec.error !== undefined || spec.value || spec.writeback) {
      builder.add(line.to, line.to, Decoration.widget({ widget: new AnswerWidget(spec, handlers), side: 1 }));
    }
  }
  return builder.finish();
}

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

const theme = EditorView.theme({
  "&": {
    fontFamily: mono,
    fontSize: "13px",
    background: "transparent",
    color: "var(--color-foreground)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: mono, lineHeight: "1.7", overflow: "visible" },
  ".cm-content": { padding: "6px 0", caretColor: "var(--color-foreground)" },
  // 折り返した続きの行は 2 字ぶん字下げ。答え（float）を行の中に収めるため flow-root にする
  ".cm-line": {
    padding: "0 10px 0 calc(10px + 2ch)",
    textIndent: "-2ch",
    display: "flow-root",
  },
  ".cm-placeholder": { color: "var(--color-text-tertiary)" },
  ".cm-calc-active": { background: "color-mix(in oklab, var(--color-primary) 7%, transparent)" },
  ".cm-calc-hover": { background: "color-mix(in oklab, var(--color-primary) 4%, transparent)" },
  ".cm-calc-comment": { color: "var(--color-text-tertiary)" },
  // 入れ替える場所（表・列の名前と数値）に色。関数名は読む手がかり、決める変数は太字
  ".cm-calc-string": { color: "var(--color-syntax-string)" },
  ".cm-calc-number": { color: "var(--color-syntax-number)" },
  ".cm-calc-function": { color: "var(--color-syntax-function)" },
  ".cm-calc-name": { fontWeight: "600" },
  ".cm-calc-answer": {
    float: "right",
    display: "flex",
    alignItems: "center",
    gap: "4px",
    maxWidth: "100%",
    marginLeft: "24px",
    textIndent: "0",
    whiteSpace: "nowrap",
  },
  ".cm-calc-value": {
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    padding: "0 6px",
    lineHeight: "1.45",
    borderRadius: "4px",
    border: "1px solid var(--color-border-subtle, var(--color-border))",
    background: "var(--paper-2, var(--color-muted))",
    color: "var(--color-primary)",
    cursor: "pointer",
  },
  ".cm-calc-warn": { display: "inline-flex", color: "var(--color-warning)", cursor: "help" },
  ".cm-calc-error": {
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--color-error)",
    cursor: "help",
  },
  ".cm-calc-writeback": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "20px",
    height: "20px",
    padding: "0",
    border: "none",
    borderRadius: "4px",
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
  },
  ".cm-calc-writeback:hover": { background: "var(--color-muted)", color: "var(--color-foreground)" },
  ".cm-calc-writeback-active": { color: "var(--color-primary)" },
});

export function CalcSourceEditor(props: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // 拡張の中から最新の呼び出し先を引く（作り直さない）
  const latest = useRef(props);
  latest.current = props;
  const handlers = useRef<Handlers>({ onCopy: props.onCopy, onWriteback: props.onWriteback });
  handlers.current = { onCopy: props.onCopy, onWriteback: props.onWriteback };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const extensions: Extension[] = [
      inputField,
      focusedField,
      hoveredField,
      EditorView.decorations.compute(["doc", "selection", inputField, focusedField, hoveredField], (s) =>
        buildDecorations(s, handlers),
      ),
      EditorView.lineWrapping,
      EditorView.editable.of(props.editable),
      EditorState.readOnly.of(!props.editable),
      EditorView.contentAttributes.of({ "data-calc-source": "", spellcheck: "false", "aria-label": t("calc.label") }),
      placeholderExt(props.placeholder),
      history(),
      // 候補の操作は、ふつうのキーより先に見る
      Prec.highest(
        keymap.of(
          ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].map((key) => ({
            key,
            run: () => latest.current.onKey(key),
          })),
        ),
      ),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
      EditorView.updateListener.of((u) => {
        if (u.focusChanged && !u.view.hasFocus) latest.current.onBlur();
        if (!u.docChanged || u.transactions.some((tr) => tr.annotation(external))) return;
        latest.current.onChange(u.state.doc.toString(), u.state.selection.main.head);
      }),
      EditorView.domEventHandlers({
        mousemove: (e, view) => {
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
          const line = view.state.doc.lineAt(pos).number - 1;
          if (line !== view.state.field(hoveredField)) view.dispatch({ effects: setHovered.of(line) });
          return false;
        },
        mouseleave: (_e, view) => {
          if (view.state.field(hoveredField) !== null) view.dispatch({ effects: setHovered.of(null) });
          return false;
        },
      }),
      theme,
    ];
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: props.value, extensions }),
    });
    viewRef.current = view;
    props.handleRef.current = {
      caret: () => view.state.selection.main.head,
      replace: (text, caret) => {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: Math.min(caret, text.length) },
          annotations: external.of(true),
        });
      },
      focus: () => view.focus(),
    };
    // キーをノートのエディタ（BlockNote）へ流さない（ブロックの削除・改行の挿入と競合する）
    const stop = (e: Event) => e.stopPropagation();
    host.addEventListener("keydown", stop);
    return () => {
      host.removeEventListener("keydown", stop);
      view.destroy();
      viewRef.current = null;
      props.handleRef.current = null;
    };
    // 編集できるかは作り直しで切り替える（めったに変わらない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.editable]);

  // 外から本文が変わったら（undo・別ペインの編集）差し替える
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === props.value) return;
    const caret = Math.min(view.state.selection.main.head, props.value.length);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: props.value },
      selection: { anchor: caret },
      annotations: external.of(true),
    });
  }, [props.value]);

  // 答えの材料を渡す
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: setInput.of({
        results: props.results,
        extras: props.extras,
        showAll: props.showAllAnswers,
        copiedLine: props.copiedLine,
        pickerLine: props.pickerLine,
        editable: props.editable,
      }),
    });
  }, [props.results, props.extras, props.showAllAnswers, props.copiedLine, props.pickerLine, props.editable]);

  return <div ref={hostRef} style={{ flex: 1, minWidth: 0 }} />;
}
