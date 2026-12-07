// MCP Apps のパネルの「出せないとき」と読み込み中のストーリー（実際の枠は描かない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { McpAppPanelLoading, McpAppPanelNotice } from "./McpAppPanel";

const meta: Meta = {
  title: "Molecules/McpAppPanel",
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ padding: 24, width: 360, background: "var(--paper)" }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj;

/** リソースを取っているあいだ */
export const Loading: Story = { render: () => <McpAppPanelLoading /> };

/** 枠を開けない環境（canShowAppPanels が false。v0.201.x までの Windows のデスクトップ版） */
export const UnsupportedPlatform: Story = {
  render: () => <McpAppPanelNotice reason="unsupported-platform" server="chart-server" />,
};

/** 結果が大きくてサーバーが載せなかった */
export const Omitted: Story = { render: () => <McpAppPanelNotice reason="omitted" server="chart-server" /> };

/** リソースの取得に失敗（サーバー名を出し、設定の確認を促す） */
export const ResourceFailed: Story = {
  render: () => <McpAppPanelNotice reason="resource-failed" server="chart-server" />,
};

/** Web 版で裏のサービス（sidecar）に届かない */
export const Unreachable: Story = { render: () => <McpAppPanelNotice reason="unreachable" server="chart-server" /> };
