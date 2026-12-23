// 選択肢の列のセルにカーソルが入ったら、セルの下に一覧を出す層
//
// メインエディタと SidePeek のどちらにも置く（それぞれ自分のエディタと外枠を渡す）。
// - 出すとき: クリック・Tab・Enter でセルに入ったとき、セルで文字を打ったとき。
//   ↑ ↓ ← → で通りかかっただけでは出さない（一覧が ↑ ↓ を受けるので、表の中を動けなくなる）
// - ↓ で選んで Enter / クリックで入る。選んでいなければ Enter も Tab もふだんの動きのまま
//   （打った文字を勝手に候補へ置き換えない）
// - 見出しの改名・列の削除にも、ここで追従する

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SuggestionMenu } from "@blocknote/core/extensions";
import { useLocaleSubscription } from "../../i18n";
import { useTableMetaStore } from "./store";
import { readCellText } from "./table-cells";
import {
  caretCell,
  choiceSuggestions,
  columnChoices,
  followSelectColumns,
  selectColumnNames,
  writeCaretCell,
  type CaretCell,
  type SelectColumnTrack,
} from "./select-column";
import { setSelectCellKeyHandler } from "./select-cell-keys";
import { SelectCellPopup, SelectChoicesEditor } from "./select-cell-popup";

const POPUP_WIDTH = 220;
/** 一覧の高さの見込み。下にこれだけの余りが無ければ上に出す */
const POPUP_HEIGHT = 250;

type Open = {
  cell: CaretCell;
  /** セルに入ってから文字を打ったか（打つまでは絞り込まない） */
  typed: boolean;
  editing: boolean;
  /** 外枠の中の位置。bottom があれば上向きに出す */
  left: number;
  top?: number;
  bottom?: number;
};

/** 生きている view。エディタを閉じたあと（tiptap は view の中身に触ると投げる）は null */
function viewOf(editor: any): any | null {
  try {
    const view = editor?._tiptapEditor?.view;
    return view?.dom && !view.isDestroyed ? view : null;
  } catch {
    return null;
  }
}
const keyOf = (c: CaretCell) => `${c.blockId}:${c.row}:${c.col}`;

export function SelectCellLayer({
  editor,
  wrapperEl,
  readOnly = false,
}: {
  editor: any;
  /** この層が見るエディタの外枠。省略時は最初の [data-label-wrapper]＝メインエディタ */
  wrapperEl?: HTMLElement | null;
  readOnly?: boolean;
}) {
  useLocaleSubscription();
  const store = useTableMetaStore();
  const storeRef = useRef(store);
  storeRef.current = store;
  const [open, setOpenState] = useState<Open | null>(null);
  const openRef = useRef<Open | null>(null);
  const setOpen = useCallback((next: Open | null) => {
    openRef.current = next;
    setOpenState(next);
  }, []);
  const [highlighted, setHighlighted] = useState(-1);
  const highlightedRef = useRef(highlighted);
  highlightedRef.current = highlighted;
  // いるセルと、そのセルで一覧を出さない理由（通りかかっただけ / 閉じた）
  const visitRef = useRef<{ key: string; text: string; typed: boolean; quiet: "passing" | "closed" | null } | null>(null);
  const arrowRef = useRef(false);

  const rootOf = useCallback(
    () => (wrapperEl !== undefined ? wrapperEl : document.querySelector<HTMLElement>("[data-label-wrapper]")),
    [wrapperEl],
  );

  /** カーソルの場所から、一覧を出すかどうかと位置を決め直す */
  const evaluate = useCallback(() => {
    if (openRef.current?.editing) return;
    const view = viewOf(editor);
    const root = rootOf();
    const cell = view ? caretCell(view.state) : null;
    const choices = cell && columnChoices(storeRef.current.metas.get(cell.blockId), cell.header);
    const el = cell && (view.nodeDOM(cell.pos) as HTMLElement | null);
    if (
      !cell || !choices || !root || !el || readOnly || !view.editable || !view.hasFocus() ||
      el.getAttribute("contenteditable") === "false" || // 保護した列・計算が書いたセル
      editor.getExtension(SuggestionMenu)?.shown()
    ) {
      if (!cell || !choices) visitRef.current = null;
      if (openRef.current) setOpen(null);
      return;
    }
    const key = keyOf(cell);
    let visit = visitRef.current;
    if (visit?.key !== key) {
      visit = { key, text: cell.text, typed: false, quiet: arrowRef.current ? "passing" : null };
      setHighlighted(-1);
    } else if (visit.text !== cell.text) {
      visit = { ...visit, text: cell.text, typed: true, quiet: visit.quiet === "closed" ? "closed" : null };
      setHighlighted(-1);
    }
    visitRef.current = visit;
    if (visit.quiet) {
      if (openRef.current) setOpen(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const up = window.innerHeight - rect.bottom < POPUP_HEIGHT && rect.top > POPUP_HEIGHT;
    const left = Math.min(rect.left - rootRect.left, rootRect.width - POPUP_WIDTH - 8);
    setOpen({
      cell,
      typed: visit.typed,
      editing: false,
      left: Math.max(4, left) + root.scrollLeft,
      ...(up
        ? { bottom: root.clientHeight - (rect.top - rootRect.top + root.scrollTop) + 2 }
        : { top: rect.bottom - rootRect.top + root.scrollTop + 2 }),
    });
  }, [editor, readOnly, rootOf, setOpen]);

  /** 今のセルでは閉じたままにする */
  const close = useCallback(() => {
    if (visitRef.current) visitRef.current = { ...visitRef.current, quiet: "closed" };
    setOpen(null);
  }, [setOpen]);

  const pick = useCallback(
    (value: string) => {
      const view = viewOf(editor);
      const cell = view && caretCell(view.state);
      if (!cell) return;
      if (visitRef.current) visitRef.current = { ...visitRef.current, quiet: "closed" };
      if (cell.text !== value) writeCaretCell(view, cell, value);
      close();
    },
    [editor, close],
  );

  const choices = open ? (columnChoices(store.metas.get(open.cell.blockId), open.cell.header) ?? []) : [];
  const { items, add } = open
    ? choiceSuggestions(choices, open.cell.text, open.typed)
    : { items: [], add: null };

  const addChoice = (value: string) => {
    if (!open) return;
    store.setColumnChoices(open.cell.blockId, open.cell.header, [...choices, value]);
    pick(value);
  };

  // キーの受け口。描き直しのたびに登録し直さず、最新の一覧は ref から読む
  const keyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keyRef.current = (e) => {
    arrowRef.current = e.key.startsWith("Arrow");
    const plain = !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
    if (!openRef.current || openRef.current.editing || !plain) return false;
    const total = items.length + (add ? 1 : 0);
    const at = highlightedRef.current;
    if (e.key === "Escape") {
      close();
      return true;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (total === 0) return false;
      const next = e.key === "ArrowDown" ? (at + 1) % total : at <= 0 ? total - 1 : at - 1;
      setHighlighted(next);
      return true;
    }
    if ((e.key === "Enter" || e.key === "Tab") && at >= 0 && at < total) {
      if (at < items.length) pick(items[at]);
      else if (add) addChoice(add);
      return e.key === "Enter"; // Tab は入れたうえで、ふだんどおり次のセルへ
    }
    return false;
  };

  useEffect(() => {
    if (!editor || readOnly) return;
    setSelectCellKeyHandler(editor, (e) => keyRef.current(e));
    return () => setSelectCellKeyHandler(editor, null);
  }, [editor, readOnly]);

  // 見出しの改名・列の削除への追従
  const tracksRef = useRef(new Map<string, SelectColumnTrack>());
  const follow = useCallback(() => {
    const tracks = tracksRef.current;
    storeRef.current.metas.forEach((meta, blockId) => {
      const names = selectColumnNames(meta);
      const block = names.length > 0 ? editor?.getBlock?.(blockId) : null;
      if (block?.type !== "table") {
        tracks.delete(blockId);
        return;
      }
      const headers = (block.content?.rows?.[0]?.cells ?? []).map((c: any) => readCellText(c));
      const { track, renamed, removed } = followSelectColumns(tracks.get(blockId), headers, names);
      tracks.set(blockId, track);
      for (const [from, to] of renamed) storeRef.current.renameColumn(blockId, from, to);
      for (const name of removed) storeRef.current.setColumnChoices(blockId, name, null);
    });
  }, [editor]);

  useEffect(() => {
    tracksRef.current = new Map();
  }, [editor]);
  useEffect(() => {
    follow();
    evaluate();
  }, [follow, evaluate, store.metas]);

  useEffect(() => {
    // editor.onEditorContentChange は購読を外せないので、同じ出来事を元のエディタで受ける
    const tiptap = editor?._tiptapEditor;
    if (typeof tiptap?.on !== "function") return;
    const onUpdate = () => {
      if (!readOnly) follow();
      evaluate();
    };
    tiptap.on("update", onUpdate);
    tiptap.on("selectionUpdate", evaluate);
    return () => {
      tiptap.off("update", onUpdate);
      tiptap.off("selectionUpdate", evaluate);
    };
  }, [editor, readOnly, evaluate, follow]);

  useEffect(() => {
    const root = rootOf();
    if (!root) return;
    // 押してセルに入った（同じセルを押し直したら、閉じた一覧をもう一度出す）
    const onDown = () => {
      arrowRef.current = false;
      if (visitRef.current) visitRef.current = { ...visitRef.current, quiet: null };
    };
    const inContent = (e: Event) => Boolean((e.target as HTMLElement | null)?.closest?.(".ProseMirror"));
    const down = (e: Event) => inContent(e) && onDown();
    let raf = 0;
    const soon = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(evaluate);
    };
    const later = (e: Event) => inContent(e) && soon();
    // 外へフォーカスが移ったら閉じる（一覧の編集欄へ移ったときは editing なので残る）
    const out = soon;
    root.addEventListener("mousedown", down, true);
    root.addEventListener("click", later);
    root.addEventListener("focusout", out);
    window.addEventListener("scroll", evaluate, true);
    window.addEventListener("resize", evaluate);
    return () => {
      cancelAnimationFrame(raf);
      root.removeEventListener("mousedown", down, true);
      root.removeEventListener("click", later);
      root.removeEventListener("focusout", out);
      window.removeEventListener("scroll", evaluate, true);
      window.removeEventListener("resize", evaluate);
    };
  }, [rootOf, evaluate]);

  const root = rootOf();
  if (!open || !root) return null;
  const { cell } = open;
  const finishEditing = (refocus: boolean) => {
    openRef.current = null;
    close();
    if (refocus) editor.focus?.();
  };
  return createPortal(
    <div
      className="print:hidden"
      contentEditable={false}
      style={{
        position: "absolute",
        left: open.left,
        top: open.top,
        bottom: open.bottom,
        width: POPUP_WIDTH,
        zIndex: 40,
        borderRadius: 6,
        border: "1px solid var(--color-border)",
        background: "var(--color-card)",
        boxShadow: "0 4px 16px rgb(0 0 0 / 0.12)",
      }}
    >
      {open.editing ? (
        <SelectChoicesEditor
          choices={choices}
          onCommit={(next, outside) => {
            if (!openRef.current?.editing) return; // 「完了」のあとの blur
            store.setColumnChoices(cell.blockId, cell.header, next);
            finishEditing(!outside);
          }}
          onCancel={() => finishEditing(true)}
        />
      ) : (
        <SelectCellPopup
          items={items}
          add={add}
          current={cell.text}
          highlighted={highlighted}
          hasChoices={choices.length > 0}
          onPick={pick}
          onAdd={addChoice}
          onEdit={() => setOpen({ ...open, editing: true })}
        />
      )}
    </div>,
    root,
  );
}
