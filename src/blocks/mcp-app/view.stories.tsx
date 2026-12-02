// mcpApp ブロックの「パネルを出せないとき」のストーリー（静止画あり・なし）
// 実際の枠は描かない。出せない理由は McpAppPanel と同じ（Windows デスクトップ・サーバー未登録など）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { McpAppBlockFallback, McpAppBlockGate } from "./view";

// ストーリー用の静止画（折れ線の簡単な絵。素材の保存先は使わず data URL を直接渡す）
const SNAPSHOT =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">
      <rect width="480" height="240" fill="#faf8f4"/>
      <polyline points="20,200 120,150 220,170 320,80 460,40" fill="none" stroke="#c26356" stroke-width="3"/>
    </svg>`,
  );

const meta: Meta = {
  title: "Blocks/McpApp",
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ padding: 24, width: 520, background: "var(--paper)" }}>
          <div className="w-full rounded-md border border-border p-2">
            <div className="mb-1 text-xs text-muted-foreground">chart-server · show_chart</div>
            <Story />
          </div>
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj;

/** 出せない + 静止画なし: 説明 1 行だけ */
export const UnavailableWithoutSnapshot: Story = {
  render: () => <McpAppBlockFallback server="chart-server" tool="show_chart" reason="unsupported-platform" />,
};

/** 出せない + 静止画あり: 残した静止画と説明 1 行 */
export const UnavailableWithSnapshot: Story = {
  render: () => (
    <McpAppBlockFallback
      server="chart-server"
      tool="show_chart"
      reason="unsupported-platform"
      snapshotFileId="story-snapshot"
      snapshotUrlOverride={SNAPSHOT}
    />
  ),
};

/** サーバーが未登録・無効（取得に失敗）+ 静止画あり */
export const ResourceFailedWithSnapshot: Story = {
  render: () => (
    <McpAppBlockFallback
      server="chart-server"
      tool="show_chart"
      reason="resource-failed"
      snapshotFileId="story-snapshot"
      snapshotUrlOverride={SNAPSHOT}
    />
  ),
};

/** 共有フォルダの他人のノート: 「画面を開く」を押すまでパネルを読み込まない（押す前の状態） */
export const SharedBeforeOpen: Story = {
  render: () => (
    <McpAppBlockGate server="chart-server" tool="show_chart" input={{ query: "heat map", rows: 12 }} onOpen={() => {}} />
  ),
};
