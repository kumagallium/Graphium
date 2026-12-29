// 書式ツールバーの配置ボタンを、寄せても意味の無いブロックでは出さない

import { useBlockNoteEditor, useEditorState } from "@blocknote/react";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import { supportsAlignment } from "../features/block-alignment/supports-alignment";

function AlignableOnly({ children, ...rest }: { children: ReactElement }): ReactNode {
  const editor = useBlockNoteEditor<any, any, any>();
  const alignable = useEditorState({
    editor,
    // BlockNote の配置ボタンと同じく、選んだ先頭のブロックで決める
    selector: ({ editor }) =>
      supportsAlignment((editor.getSelection()?.blocks?.[0] ?? editor.getTextCursorPosition().block).type),
  });
  return alignable ? cloneElement(children, rest) : null;
}

export function withAlignableButtons(items: ReactElement[]): ReactElement[] {
  return items.map((item) =>
    String(item.key).startsWith("textAlign") ? <AlignableOnly key={item.key}>{item}</AlignableOnly> : item,
  );
}
