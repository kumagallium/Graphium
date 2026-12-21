// 手書きの欄をエディタにつなぐ部品（note-app / SidePeek が、自分のエディタごとに 1 つ置く）
//
// - 書き終えた欄の画像を素材に保存する口を、このエディタに結んで登録する
// - 「カーソルを置いたことがあるか」を覚える（ペンのボタンで入れる場所を決めるため）
// 画面には何も出さない（ペンのボタンは、ノートの上と、触る端末では右下の道具のまとまりにある）

import { useEffect } from "react";
import { markInkEditorFocused, setInkUpload, type InkUpload } from "./insert-ink-image";

type InkHostProps = {
  editor: any;
  /** 画像を素材に保存して、ノートに書く URL を返す。無ければ入口を登録しない */
  upload?: InkUpload;
};

export function InkHost({ editor, upload }: InkHostProps) {
  useEffect(() => {
    if (!editor || !upload) return;
    setInkUpload(editor, upload);
    return () => setInkUpload(editor, null);
  }, [editor, upload]);

  useEffect(() => {
    const tiptap = editor?._tiptapEditor;
    if (!tiptap?.on) return;
    const onFocus = () => markInkEditorFocused(editor);
    tiptap.on("focus", onFocus);
    return () => tiptap.off?.("focus", onFocus);
  }, [editor]);

  return null;
}
