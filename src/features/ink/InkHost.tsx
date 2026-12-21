// 手書きの欄をエディタにつなぐ部品（note-app / SidePeek が、自分のエディタごとに 1 つ置く）
//
// - 書き終えた欄の画像を素材に保存する口を、このエディタに結んで登録する
// - 「カーソルを置いたことがあるか」を覚える（ノートの上のペンのボタンで入れる場所を決めるため）
// - 触る端末でキーボードが出ている間、キーボードのすぐ上にペンのボタンを浮かべる。
//   iPad は行を選ぶとキーボードが出て画面ごと上へずれ、ノートの上のボタンが見えなくなる。
//   「入れたい行を選ぶ → ペンを押す」を、そのまま続けられるようにする

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PenLine } from "lucide-react";
import { useT } from "../../i18n";
import {
  floatingButtonPosition,
  isKeyboardUp,
  markInkEditorFocused,
  openInkSpace,
  setInkUpload,
  type InkUpload,
} from "./insert-ink-image";

type InkHostProps = {
  editor: any;
  /** 画像を素材に保存して、ノートに書く URL を返す。無ければ入口を登録しない */
  upload?: InkUpload;
};

const BUTTON_SIZE = 44;

function isTouchDevice(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 0 &&
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(pointer: coarse)").matches
  );
}

export function InkHost({ editor, upload }: InkHostProps) {
  const t = useT();
  const [focused, setFocused] = useState(false);
  const [spot, setSpot] = useState<{ top: number; rightEdge: number } | null>(null);

  useEffect(() => {
    if (!editor || !upload) return;
    setInkUpload(editor, upload);
    return () => setInkUpload(editor, null);
  }, [editor, upload]);

  useEffect(() => {
    const tiptap = editor?._tiptapEditor;
    if (!tiptap?.on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onFocus = () => {
      clearTimeout(timer);
      markInkEditorFocused(editor);
      setFocused(true);
    };
    // 焦点が外れてもすぐには消さない（ボタンを押した指で焦点が外れても、押した分は届くように）
    const onBlur = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setFocused(false), 250);
    };
    tiptap.on("focus", onFocus);
    tiptap.on("blur", onBlur);
    return () => {
      clearTimeout(timer);
      tiptap.off?.("focus", onFocus);
      tiptap.off?.("blur", onBlur);
    };
  }, [editor]);

  // キーボードが出ている間だけ、見えている範囲の右下に置く（画面のずれ・大きさに追従する）
  useEffect(() => {
    const viewport = typeof window !== "undefined" ? window.visualViewport : null;
    if (!viewport || !upload || !focused || !isTouchDevice()) {
      setSpot(null);
      return;
    }
    // いちばん大きかった見える高さ（キーボードが無いときの高さ）と比べる
    let full = Math.max(window.innerHeight, viewport.height);
    const update = () => {
      full = Math.max(full, viewport.height);
      if (!isKeyboardUp(full, viewport.height)) {
        setSpot(null);
        return;
      }
      const at = floatingButtonPosition(viewport, BUTTON_SIZE);
      // 右端は「見えている範囲の右端」。ボタンの幅は文字で変わるので、右端をそろえて左へ伸ばす
      setSpot({ top: at.top, rightEdge: at.left + BUTTON_SIZE });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [upload, focused]);

  if (!spot || !upload || editor?.isEditable === false) return null;
  return createPortal(
    <button
      type="button"
      aria-label={t("ink.buttonHint")}
      // 押してもエディタの選択を動かさない（カーソルの行に入れるため）
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => openInkSpace(editor, "cursor")}
      // アイコンだけだと、ふだん何も無い場所に出ても気づきにくい。何のボタンかを文字で添える
      className="fixed z-50 flex items-center gap-2 rounded-full border border-border bg-background px-4 text-sm font-semibold text-foreground shadow-md"
      style={{ left: spot.rightEdge, top: spot.top, height: BUTTON_SIZE, transform: "translateX(-100%)", whiteSpace: "nowrap" }}
      data-test="inkFloatingButton"
    >
      <PenLine size={18} />
      {t("ink.floatingLabel")}
    </button>,
    document.body,
  );
}
