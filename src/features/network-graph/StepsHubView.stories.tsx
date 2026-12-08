// ステップの画面（流れ ＋ ラベルの種類）のストーリー。
//
// 見るべきところ:
//   - 左ナビから「ラベル」の節を無くしても、インプットやツールの一覧に迷わず辿り着けるか
//   - 「流れ」とラベルの種類が、同じステップを別の切り口で見ているものとして読めるか
//   - チップの並び（流れ → ステップ → インプット → ツール → パラメータ → アウトプット）が
//     ステップの中での読み順として自然か

import type { Meta, StoryObj } from "@storybook/react-vite";
import { StepsHubView } from "./StepsHubView";
import { NOTE_INDEX, PROCESS_INDEX } from "./StepsHubView.fixtures";
import { LocaleProvider } from "../../i18n";
import "../../app.css";

const meta = {
  title: "Process/StepsHubView",
  component: StepsHubView,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ height: 620, display: "flex", width: 1180 }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
} satisfies Meta<typeof StepsHubView>;

export default meta;
type Story = StoryObj<typeof meta>;

const base = {
  processIndex: PROCESS_INDEX,
  noteIndex: NOTE_INDEX,
  onBack: () => {},
  onNavigateNote: () => {},
  onForkProcess: async () => "forked",
};

/** 左ナビの「ステップ」から開いた最初の姿（流れ） */
export const Flows: Story = { args: base };

/** インプットに切り替えた姿（旧: 左ナビのラベル › インプット） */
export const Inputs: Story = { args: { ...base, initialKind: "material" } };

/** ツールに切り替えた姿 */
export const Tools: Story = { args: { ...base, initialKind: "tool" } };

/** ラベルがまだ 1 つも無いとき（チップは流れだけ） */
export const FlowsOnly: Story = {
  args: { ...base, noteIndex: { ...NOTE_INDEX, notes: [] } },
};
