// 自作の HTML のブロックの「表を渡す」の部品のストーリー（editor に依存しない props の部品だけを描く）
// 名前の行（CustomBlockCaption）・チップの列・小窓を、実際の並びで見せる。

import { useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { CUSTOM_BLOCK_FRAME, CustomBlockCaption } from "./block-parts";
import { HtmlTablesButton, HtmlTablesChipRow, HtmlTablesPopover, type TableChipItem, type TableOption } from "./html-tables-ui";

const OPTIONS: TableOption[] = [
  { id: "t1", name: "表 1", size: { columns: 3, rows: 1 } },
  { id: "t2", name: "測定データ（2026-12）", size: { columns: 8, rows: 120 } },
  { id: "t3", name: "試料の一覧", size: { columns: 4, rows: 24 } },
  { id: "t4", name: "表 4", size: { columns: 2, rows: 5 } },
];

const nameOf = (id: string) => OPTIONS.find((o) => o.id === id)?.name ?? "";

/** 状態を持たせた見本（選び・小窓の開閉）。実物の html-source.tsx と同じ並びで部品を置く */
function Demo({
  initial,
  canEdit = true,
  usesTables = true,
  initialOpen = false,
  missing = [],
  children,
}: {
  initial: string[];
  canEdit?: boolean;
  /** HTML が graphiumTables を使うか（使わなければ見出しのアイコンを出さない） */
  usesTables?: boolean;
  initialOpen?: boolean;
  /** ノートから消えた表の id */
  missing?: string[];
  children?: ReactNode;
}) {
  const [ids, setIds] = useState(initial);
  const [open, setOpen] = useState(initialOpen);
  const items: TableChipItem[] = ids.map((id) => ({ id, name: nameOf(id), found: !missing.includes(id) }));
  const popover = (align: "left" | "right") => (
    <HtmlTablesPopover options={OPTIONS} selected={ids} onChange={setIds} align={align} />
  );
  return (
    <div className="w-full">
      <CustomBlockCaption kind="html" name="熱伝導率の換算" label="自作の HTML">
        {canEdit && usesTables && ids.length === 0 && (
          <HtmlTablesButton open={open} onClick={() => setOpen((o) => !o)} onClose={() => setOpen(false)} popover={popover("right")} />
        )}
      </CustomBlockCaption>
      <HtmlTablesChipRow
        items={items}
        canEdit={canEdit}
        open={open}
        onAdd={() => setOpen((o) => !o)}
        onClose={() => setOpen(false)}
        onRemove={(id) => setIds((cur) => cur.filter((x) => x !== id))}
        popover={popover("left")}
      />
      <div className={CUSTOM_BLOCK_FRAME}>
        <div className="h-24 text-xs text-muted-foreground">（HTML の画面）</div>
      </div>
      {children}
    </div>
  );
}

const meta: Meta = {
  title: "Blocks/McpApp/PassTables",
  decorators: [
    (Story, ctx) => (
      <LocaleProvider>
        <div style={{ padding: 24, paddingBottom: 220, width: ctx.parameters.width ?? 520, background: "var(--paper)" }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;
type Story = StoryObj;

/** 渡していない: 見出しの右に丸いアイコン（HTML が graphiumTables を使うときだけ出る） */
export const NotPassing: Story = { render: () => <Demo initial={[]} /> };

/** 表を使わない HTML: アイコンを出さない */
export const HtmlWithoutTables: Story = { render: () => <Demo initial={[]} usesTables={false} /> };

/** 1 つ渡している: チップの列と点線の「＋ 表」 */
export const PassingOne: Story = { render: () => <Demo initial={["t1"]} /> };

/** 3 つ渡している: 「＋ 表」は出ない。長い名前は切れる（全文は title） */
export const PassingThree: Story = { render: () => <Demo initial={["t1", "t2", "t3"]} /> };

/** 見つからない表がある: 琥珀色のチップ */
export const WithMissingTable: Story = { render: () => <Demo initial={["t1", "t4"]} missing={["t4"]} /> };

/** 読み取り専用: チップだけ（× と「＋ 表」なし） */
export const ReadOnly: Story = { render: () => <Demo initial={["t1", "t2"]} canEdit={false} /> };

/** 小窓が開いた状態（「＋ 表」に付けて浮かぶ。下に注意の 1 行） */
export const PopoverOpenFromChip: Story = { render: () => <Demo initial={["t1"]} initialOpen /> };

/** 小窓が開いた状態（見出しのアイコンに付く） */
export const PopoverOpenFromButton: Story = { render: () => <Demo initial={[]} initialOpen /> };

/** 狭い幅（320px） */
export const Narrow320: Story = { parameters: { width: 320 }, render: () => <Demo initial={["t1", "t2", "t3"]} /> };
