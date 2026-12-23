// 選択肢の一覧が開いている間のキー操作（↑ ↓ Enter Tab Esc）を、表の既定のキーより先に受ける
//
// 一覧の状態は React の層（select-cell-layer.tsx）が持つ。ここは受け口だけを置く。

import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey } from "prosemirror-state";
import { createExtension } from "@blocknote/core";

type KeyHandler = (event: KeyboardEvent) => boolean;
const handlers = new WeakMap<object, KeyHandler>();

/** 層が、自分の見ているエディタのキーの受け口を登録する（true を返したキーは表に渡さない） */
export function setSelectCellKeyHandler(editor: object, handler: KeyHandler | null): void {
  if (handler) handlers.set(editor, handler);
  else handlers.delete(editor);
}

const tiptapExt = TiptapExtension.create({
  name: "selectCellKeys",
  // 表の端の Tab / Enter（tableEndKeys = 200）より先、変換の確定 Enter の見張り（300）より後
  priority: 250,
  addProseMirrorPlugins() {
    const editor = (this.options as { editor: object }).editor;
    return [
      new Plugin({
        key: new PluginKey("selectCellKeys"),
        props: {
          handleKeyDown: (_view, event) => {
            if (event.isComposing || event.keyCode === 229) return false;
            return handlers.get(editor)?.(event) ?? false;
          },
        },
      }),
    ];
  },
});

export const selectCellKeysExtension = createExtension(({ editor }) => ({
  key: "selectCellKeys",
  tiptapExtensions: [tiptapExt.configure({ editor })],
}));
