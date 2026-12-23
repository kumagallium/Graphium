// ステップの「欄」（実験ノートの形）を、実際のエディタで確かめるストーリー。
// 仕様: docs/internal/step-fields-design-2026-12.md

import { useEffect, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SandboxEditor } from "../../base/editor";
import { stepBlock } from "./index";
import "../../app.css";
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
  useLabelStore,
} from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider } from "../../features/table-meta/store";
import { MediaInlineLabelProvider } from "../../features/inline-label/media-store";
import { BlockAlignmentProvider } from "../../features/block-alignment/store";
import { AiAssistantProvider } from "../../features/ai-assistant/store";

const text = (value: string, styles: Record<string, string> = {}) => ({ type: "text", text: value, styles });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) },
});
const paragraph = (content: any[]) => ({ type: "paragraph", content });

const LABELS: [string, string][] = [
  ["mix-material", "material"],
  ["mix-tool", "tool"],
  ["mix-cond", "attribute"],
  ["mix-out", "output"],
  ["fire-cond", "attribute"],
];

// 毎回まっさらな内容を返す（BlockNote が書き換えるため共有しない）
function content() {
  const step = (id: string, title: string, children: any[]) => ({
    id,
    type: "step",
    content: [text(title)],
    children,
  });
  return [
    paragraph([text("BaTiO₃ を固相法で作り、900 ℃ で単相になるかを確かめる。")]),
    step("mix", "粉を混ぜる", [
      table("mix-material", [["名前", "量 (g)"], ["BaCO₃", "12.0"], ["TiO₂", "4.9"]]),
      table("mix-tool", [["名前"], ["乳鉢"]]),
      table("mix-cond", [["時間"], ["30 分"]]),
      table("mix-out", [["名前"], ["混合粉"]]),
      paragraph([text("湿気で少し固まったので、途中で一度ほぐした。")]),
    ]),
    step("fire", "焼く", [
      paragraph([
        text("混合粉", { inlineMaterial: "ent_powder" }),
        text(" を "),
        text("電気炉", { inlineTool: "ent_furnace" }),
        text(" に入れて焼き、"),
        text("焼成体", { inlineOutput: "ent_body" }),
        text(" "),
        text("14.1 g", { inlineAttribute: "ent_mass@ent_body" }),
        text(" を得た。"),
      ]),
      // 多段の条件表は欄にすると段が落ちるので、表のまま残る
      table("fire-cond", [["温度", "時間"], ["600 ℃", "2 時間"], ["900 ℃", "12 時間"]]),
    ]),
    step("measure", "測る", [{ type: "paragraph" }]),
    paragraph([text("25° 付近に BaCO₃ の残りが見えた。次は 950 ℃ で試す。")]),
  ];
}

function SeedLabels({ children }: { children: ReactNode }) {
  const { setLabel } = useLabelStore();
  useEffect(() => {
    for (const [id, label] of LABELS) setLabel(id, label);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <>{children}</>;
}

function Demo({ width = 680, editable = true }: { width?: number; editable?: boolean }) {
  return (
    <ProvLabelsEnabledProvider enabled={false}>
      <LabelStoreProvider>
        <LinkStoreProvider>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <BlockAlignmentProvider>
                <AiAssistantProvider aiAvailable={false}>
                  <SeedLabels>
                    <div style={{ width, maxWidth: "100%", margin: "0 auto", paddingTop: 16 }}>
                      <SandboxEditor blocks={[stepBlock]} initialContent={content()} editable={editable} />
                    </div>
                  </SeedLabels>
                </AiAssistantProvider>
              </BlockAlignmentProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

const meta: Meta = {
  title: "Blocks/ステップの欄",
  parameters: { layout: "padded" },
};
export default meta;
type Story = StoryObj;

export const Default: Story = { name: "混ぜる→焼く→測る", render: () => <Demo /> };
export const Narrow: Story = { name: "狭い幅", render: () => <Demo width={340} /> };
export const ReadOnly: Story = { name: "読み取り専用", render: () => <Demo editable={false} /> };
