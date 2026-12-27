// 本文の変化を購読して、解除の関数を返す。
//
// BlockNote の editor.onEditorContentChange は解除の関数を返さないので、部品が外れたり依存が
// 変わったりしても古い処理が残る。中身は _tiptapEditor.on("update") だけなので、同じ出来事を
// 元のエディタで受けて off する（呼ばれる条件・時機は同じ）。
// 画面が付く前（_tiptapEditor.view が例外を投げる間）でも、view には触れないので使える。

export function subscribeEditorContentChange(editor: any, changed: () => void): () => void {
  const tiptap = editor?._tiptapEditor;
  if (typeof tiptap?.on !== "function") return () => {};
  // off は同じ関数の登録をまとめて外すので、購読ごとに別の関数にする
  const onUpdate = () => changed();
  tiptap.on("update", onUpdate);
  return () => {
    tiptap.off("update", onUpdate);
  };
}
