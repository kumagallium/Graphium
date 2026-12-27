// Python ブロックの「ふだんは結果だけ」の表示で使う部品
//
// 結果が残っているブロックは、図・文字とキャプションだけを出し、下の 1 行からコードを開く。
// 閉じている間は「実行」を出さない（人から受け取ったノートのコードを、読まずに動かさないため）。

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import type { PythonOutput } from "../../features/python-block/python";
import { PYTHON_CAPTION_MAX_CHARS } from "./caption";

/**
 * コードを閉じて結果だけにできるか。
 * エラーで終わった結果・何も出なかった結果は、直すためにコードが要るので閉じない
 */
export function canFoldPythonCode(code: string, output: PythonOutput | null): boolean {
  if (!output || !code.trim() || output.error) return false;
  return !!(
    output.stdout.trim() ||
    output.repr ||
    output.stderr.trim() ||
    output.images.length > 0 ||
    output.writes?.length ||
    output.tableWrites?.length
  );
}

// 開いているかは、開いているノートの間だけ覚える（ノートには保存しない）。
// ブロックの描画は移動・ドラッグで作り直されるので、部品の state だけだと、書いている途中で閉じてしまう
const openByEditor = new WeakMap<object, Map<string, boolean>>();

/** コードを開いているか。最初は、結果だけにできるブロックなら閉じておく */
export function usePythonCodeOpen(
  editor: object,
  blockId: string,
  foldableAtFirst: boolean,
): [boolean, (open: boolean) => void] {
  const memory = openByEditor.get(editor) ?? new Map<string, boolean>();
  if (!openByEditor.has(editor)) openByEditor.set(editor, memory);
  const [open, setOpen] = useState(() => {
    const kept = memory.get(blockId);
    if (kept !== undefined) return kept;
    memory.set(blockId, !foldableAtFirst);
    return !foldableAtFirst;
  });
  return [
    open,
    (next) => {
      memory.set(blockId, next);
      setOpen(next);
    },
  ];
}

/** 結果の下のキャプション。書いてあれば出し、押すと直せる。editing は「キャプションを書く」でも開く */
export function PythonCaption({
  caption,
  editable,
  editing,
  onEditing,
  onChange,
}: {
  caption: string;
  editable: boolean;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  onChange: (caption: string) => void;
}) {
  if (editable && editing) {
    return <CaptionInput initial={caption} onChange={onChange} onDone={() => onEditing(false)} />;
  }
  if (!caption.trim()) return null;
  if (!editable) return <div style={styles.caption} data-test="python-caption">{caption}</div>;
  return (
    <button
      type="button"
      onClick={() => onEditing(true)}
      title={t("chart.quickEditCaption")}
      className="gph-python-caption"
      style={{ ...styles.caption, ...styles.captionButton }}
      data-test="python-caption"
    >
      {caption}
    </button>
  );
}

function CaptionInput({
  initial,
  onChange,
  onDone,
}: {
  initial: string;
  onChange: (caption: string) => void;
  onDone: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const ime = useImeEnterGuard();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  // 行数に合わせて伸ばす
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      aria-label={t("chart.caption")}
      placeholder={t("python.captionPlaceholder")}
      maxLength={PYTHON_CAPTION_MAX_CHARS}
      onChange={(e) => {
        setValue(e.target.value);
        // 入力のたびに残す（コードと同じ。保存漏れを作らない）
        onChange(e.target.value);
      }}
      onBlur={onDone}
      {...ime.compositionHandlers}
      onKeyDown={(e) => {
        // BlockNote 側にキーを渡すとブロックが消える・改行が入るため止める
        e.stopPropagation();
        if (ime.isImeKey(e)) return;
        if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
          e.preventDefault();
          // 欄が消えるので、キーで続けられるようにフォーカスをキャプションのボタンへ移す
          const block = e.currentTarget.closest('[data-test="python-block"]');
          onDone();
          requestAnimationFrame(() =>
            block?.querySelector<HTMLElement>('button[data-test="python-caption"], [data-test="python-add-caption"]')?.focus({ preventScroll: true }),
          );
        }
      }}
      style={styles.captionInput}
      data-test="python-caption-input"
    />
  );
}

const styles: Record<string, React.CSSProperties> = {
  caption: {
    fontSize: 13,
    lineHeight: 1.6,
    color: "var(--color-foreground)",
    textAlign: "center",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  captionButton: { width: "100%", padding: "0 6px", border: 0, borderRadius: 6, background: "transparent", cursor: "text", fontFamily: "inherit" },
  captionInput: {
    display: "block",
    width: "100%",
    padding: "3px 6px",
    fontSize: 13,
    lineHeight: 1.6,
    fontFamily: "inherit",
    textAlign: "center",
    resize: "none",
    overflow: "hidden",
    border: "1px solid var(--color-input)",
    borderRadius: 6,
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    outline: "none",
  },
};
