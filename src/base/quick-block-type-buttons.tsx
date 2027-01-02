// キーボードの上の書式バーに並べる、見出し・箇条書き・チェックのボタン（触る端末だけ）
//
// 行の種類は、バーの左端の「テキスト ▾」からも変えられるが、開いて選ぶまで見出しにできると分からない。
// 「#」や「/」を打つ書き方を知らない人でも、1 回押せば見出しになるように、よく使う種類を直接並べる。
// もう一度押すと、ふつうの行に戻る。パソコンの、文字を選んだときのバーには出さない（幅を広げない）。

import { useBlockNoteEditor, useComponentsContext, useDictionary, useEditorState, useUIMode } from "@blocknote/react";
import { Heading1, Heading2, Heading3, List, ListChecks, type LucideIcon } from "lucide-react";
import type { ReactElement } from "react";

type QuickType = {
  key: "heading" | "heading_2" | "heading_3" | "bullet_list" | "check_list";
  type: string;
  props?: Record<string, unknown>;
  icon: LucideIcon;
};

const QUICK_TYPES: readonly QuickType[] = [
  { key: "heading", type: "heading", props: { level: 1 }, icon: Heading1 },
  { key: "heading_2", type: "heading", props: { level: 2 }, icon: Heading2 },
  { key: "heading_3", type: "heading", props: { level: 3 }, icon: Heading3 },
  { key: "bullet_list", type: "bulletListItem", icon: List },
  { key: "check_list", type: "checkListItem", icon: ListChecks },
];

const isOfType = (block: any, item: QuickType): boolean =>
  block.type === item.type && Object.entries(item.props ?? {}).every(([k, v]) => block.props?.[k] === v);

/** 選んでいる行（選択が無ければカーソルの行）のうち、行の種類を変えてよいもの（文字を書ける行） */
function convertibleBlocks(editor: any): any[] {
  const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
  // ステップ・表などは中身の作りが違うので、見出しに変えない
  return blocks.filter((b: any) => QUICK_SOURCES.has(b.type));
}
const QUICK_SOURCES = new Set(["paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem", "quote"]);

/** 行の種類を切り替える。すべてがその種類なら、ふつうの行に戻す */
export function toggleBlockType(editor: any, item: Pick<QuickType, "type" | "props">): void {
  const blocks = convertibleBlocks(editor);
  if (blocks.length === 0) return;
  const back = blocks.every((b) => isOfType(b, item as QuickType));
  editor.transact(() => {
    for (const block of blocks) {
      editor.updateBlock(block, back ? { type: "paragraph" } : { type: item.type, props: item.props });
    }
  });
}

/** 触る端末のバーだけに出す。パソコンのバーでは、選択の見張りも始めない */
export function QuickBlockTypeButtons() {
  return useUIMode() === "mobile" ? <QuickButtons /> : null;
}

function QuickButtons() {
  const Components = useComponentsContext()!;
  const dict = useDictionary();
  const editor = useBlockNoteEditor<any, any, any>();
  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor.isEditable) return null;
      const blocks = convertibleBlocks(editor);
      if (blocks.length === 0) return null;
      return QUICK_TYPES.filter((q) => blocks.every((b) => isOfType(b, q))).map((q) => q.key).join(",");
    },
  });
  if (state === null) return null;
  const active = state.split(",");
  return (
    <>
      {QUICK_TYPES.filter((q) => q.type in editor.schema.blockSchema).map((q) => {
        const label = dict.slash_menu[q.key].title;
        const Icon = q.icon;
        return (
          <Components.FormattingToolbar.Button
            key={q.key}
            className="bn-button"
            data-test={`quickType-${q.key}`}
            onClick={() => {
              editor.focus();
              toggleBlockType(editor, q);
            }}
            isSelected={active.includes(q.key)}
            label={label}
            mainTooltip={label}
            icon={<Icon size="1.15em" />}
          />
        );
      })}
    </>
  );
}

/** 標準アイテム列の「行の種類」のすぐ右に差し込む */
export function withQuickBlockTypeButtons(items: ReactElement[]): ReactElement[] {
  const at = items.findIndex((item) => item.key === "blockTypeSelect");
  return [...items.slice(0, at + 1), <QuickBlockTypeButtons key="quickBlockTypeButtons" />, ...items.slice(at + 1)];
}
