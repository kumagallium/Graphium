// mcpApp ブロックの「パネルを出せないとき」のストーリー（静止画あり・なし）
// 実際の枠は描かない。出せない理由は McpAppPanel と同じ（Windows デスクトップ・サーバー未登録など）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { McpAppBlockFallback, McpAppBlockGate } from "./view";
import { McpAppSetup, type McpAppSetupDeps } from "./setup";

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

// ---- 設定の状態（スラッシュの「MCP アプリ」で置いた直後） ----

const TOOLS = [
  {
    name: "scatter",
    title: "散布図",
    description: "数の列を点で描きます。",
    readOnly: true,
    resourceUri: "ui://chart-server/scatter.html",
    inputSchema: {
      type: "object",
      required: ["title", "xs"],
      properties: {
        title: { type: "string", description: "図の題" },
        kind: { type: "string", enum: ["点", "線"], default: "点" },
        xs: { type: "array", items: { type: "number" }, description: "横軸の値" },
        bins: { type: "integer", default: 10 },
        log: { type: "boolean" },
        options: { type: "object", properties: { color: { type: "string" } } },
      },
    },
  },
];
const storyDeps = (over: Partial<McpAppSetupDeps> = {}): McpAppSetupDeps => ({
  servers: ["chart-server", "lab-tools"],
  loadTools: async () => TOOLS,
  callTool: async () => ({ content: [{ type: "text", text: "ok" }] }),
  getTables: () => [
    { id: "t1", kind: "table", label: "", ordinal: 1, data: { headers: ["温度", "収量"], rows: [["20", "1.2"], ["30", "2,400"], ["40", "3.1"]] } },
    { id: "d1", kind: "dataTable", label: "測定ログ", ordinal: 0, data: { headers: ["time", "value"], rows: [["0", "1"], ["1", "4"]] } },
  ],
  ...over,
});

/** サーバーが 1 つも登録されていない: 登録の案内 1 行 */
export const SetupNoServers: Story = {
  render: () => <McpAppSetup deps={storyDeps({ servers: [] })} onDone={async () => {}} />,
};

/** 道具を選ぶ前（サーバーと道具の選び） */
export const SetupChooseTool: Story = {
  render: () => <McpAppSetup deps={storyDeps()} onDone={async () => {}} />,
};

/** 道具を選んだあと: 入力欄（文字・選択・数・チェック・複数行・JSON）と「表の列から」・渡す値の表示 */
export const SetupWithFields: Story = {
  render: () => (
    <McpAppSetup
      deps={storyDeps()}
      initial={{ server: "chart-server", tool: "scatter", input: { title: "温度と収量", xs: [20, 30, 40] } }}
      onDone={async () => {}}
      onCancel={() => {}}
    />
  ),
};
