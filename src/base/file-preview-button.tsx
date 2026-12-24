// 画像・動画などの「プレビューの切り替え」ボタン。
//
// BlockNote 標準の FilePreviewButton は読み上げ名（label）が英語の直書き（"Toggle preview"）で
// 辞書を通らないので、同じ部品・同じ表示条件で作り直し、辞書の文言を使う。

import { blockHasType, editorHasBlockWithType } from "@blocknote/core";
import { useBlockNoteEditor, useComponentsContext, useDictionary, useEditorState } from "@blocknote/react";
import type { ReactElement } from "react";
import { ImagePlus } from "lucide-react";

export function LocalizedFilePreviewButton() {
  const dict = useDictionary();
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const block = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor.isEditable) return undefined;
      const selected = editor.getSelection()?.blocks || [editor.getTextCursorPosition().block];
      if (selected.length !== 1) return undefined;
      const b = selected[0];
      return blockHasType(b, editor, b.type, { url: "string", showPreview: "boolean" }) ? b : undefined;
    },
  });

  if (block === undefined) return null;
  const label = dict.formatting_toolbar.file_preview_toggle.tooltip;
  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      label={label}
      mainTooltip={label}
      icon={<ImagePlus size={16} />}
      isSelected={(block.props as any).showPreview}
      onClick={() => {
        if (editorHasBlockWithType(editor, block.type, { showPreview: "boolean" })) {
          editor.updateBlock(block.id, { props: { showPreview: !(block.props as any).showPreview } });
        }
      }}
    />
  );
}

/** 標準アイテム列のプレビュー切り替えを、訳したものに差し替える */
export function withLocalizedPreviewButton(items: ReactElement[]): ReactElement[] {
  return items.map((item) =>
    item.key === "filePreviewButton" ? <LocalizedFilePreviewButton key="filePreviewButton" /> : item,
  );
}
