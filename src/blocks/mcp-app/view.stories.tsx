// mcpApp ブロックの「パネルを出せないとき」のストーリー（静止画あり・なし）
// 実際の枠は描かない。出せない理由は McpAppPanel と同じ（canShowAppPanels が false・サーバー未登録など）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { LocaleProvider, t, useLocaleSubscription } from "@/i18n";
import { McpAppAiFillNote, McpAppBlockFallback, McpAppBlockGate, McpAppBlockView, McpAppExtractButton, McpAppSnapshot } from "./view";
import { setMcpAppAskAiCallback } from "./callbacks";
import { McpAppAskRow, McpAppSetup, type McpAppSetupDeps } from "./setup";

/** 言語の切り替えに合わせて文言を引き直す（ストーリーで i18n の文言を渡すとき用） */
function LocaleBound({ children }: { children: (tt: typeof t) => ReactNode }) {
  useLocaleSubscription();
  return <>{children(t)}</>;
}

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

/** 道具の一覧が読めなかった: サーバーの言葉（起動の失敗）と「もう一度読み込む」 */
export const SetupToolsFailedWithReason: Story = {
  render: () => (
    <McpAppSetup
      deps={storyDeps({
        loadTools: async () =>
          Promise.reject(
            Object.assign(new Error("MCP Apps API error 500"), {
              detail: "Connection closed. The server's last output: /lab-tools/.venv/bin/python: No module named lab_tools",
            }),
          ),
      })}
      initial={{ server: "lab-tools", tool: "", input: {} }}
      onDone={async () => {}}
    />
  ),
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

// ---- AI に頼む（一言で入力を埋める。AI のモデルがあるときだけ出る） ----

const MOLECULE_TOOLS = [
  {
    name: "draw_molecule",
    title: "分子を描く",
    description: "SMILES から分子の構造を描きます。",
    readOnly: true,
    resourceUri: "ui://chem/molecule.html",
    inputSchema: {
      type: "object",
      required: ["smiles"],
      properties: {
        smiles: { type: "string", description: "分子の SMILES" },
        style: { type: "string", enum: ["stick", "ball-and-stick", "space-filling"], default: "stick" },
        width: { type: "integer", default: 400 },
        hydrogens: { type: "boolean" },
      },
    },
  },
];

const askDeps = (over: Partial<McpAppSetupDeps> = {}): McpAppSetupDeps =>
  storyDeps({
    servers: ["chem"],
    loadTools: async () => MOLECULE_TOOLS,
    askModel: "Claude Haiku",
    fillArgs: async () => {
      await new Promise((r) => setTimeout(r, 600));
      return { args: { smiles: "CN1C=NC2=C1C(=O)N(C(=O)N2C)C", style: "ball-and-stick" }, missing: [], model: "Claude Haiku" };
    },
    ...over,
  });

/** 道具を選んだあと、AI のモデルがあるとき: 入力欄の上に「AI に頼む」が出る（一言を入れて「入力を埋める」） */
export const AskInSetup: Story = {
  render: () => (
    <McpAppSetup deps={askDeps()} initial={{ server: "chem", tool: "draw_molecule", input: {} }} onDone={async () => {}} />
  ),
};

/** AI のモデルが無いとき: 今までどおり（「AI に頼む」は出ない） */
export const AskHiddenWithoutModel: Story = {
  render: () => (
    <McpAppSetup
      deps={askDeps({ fillArgs: undefined, askModel: undefined })}
      initial={{ server: "chem", tool: "draw_molecule", input: {} }}
      onDone={async () => {}}
    />
  ),
};

/** 「AI に頼む」の欄だけ: 埋めている間 */
export const AskRowBusy: Story = {
  render: () => <McpAppAskRow modelLabel="Claude Haiku" status={{ kind: "busy" }} onAsk={() => {}} />,
};

/** 「AI に頼む」の欄だけ: 埋めたあと（必須の欄が残ったとき） */
export const AskRowFilledMissing: Story = {
  render: () => (
    <McpAppAskRow modelLabel="Claude Haiku" status={{ kind: "filled", model: "Claude Haiku", missing: ["smiles"], empty: false }} onAsk={() => {}} />
  ),
};

/** 「AI に頼む」の欄だけ: AI の値が入力の形に合わず、使わなかったとき */
export const AskRowMismatch: Story = {
  render: () => (
    <LocaleBound>{(tt) => <McpAppAskRow modelLabel="Claude Haiku" status={{ kind: "error", message: tt("mcpApp.ask.mismatch") }} onAsk={() => {}} />}</LocaleBound>
  ),
};

/** 描いたあとのブロックの見出しの下: どの一言から・どのモデルが埋めたかの 1 行 */
export const AiFillNoteInBlock: Story = {
  render: () => (
    <>
      <McpAppAiFillNote
        fill={{ request: "カフェインを描いて", model: "Claude Haiku", args: { smiles: "CN1C=NC2=C1C(=O)N(C(=O)N2C)C", style: "ball-and-stick" }, at: "2026-12-07T04:00:00.000Z" }}
      />
      <McpAppSnapshot fileId="story-snapshot" alt="" urlOverride={SNAPSHOT} />
    </>
  ),
};

// ── 「ノートに取り出す」: 結果の種類でボタンの文言が変わる（取り出せるものが無ければ出さない） ──

const WEIGH_RESULT = JSON.stringify({
  content: [],
  structuredContent: {
    result: [
      { element: "Bi", atomic_mass: 208.98, value: 2.6097731057764073, unit: "gram" },
      { element: "Te", atomic_mass: 127.6, value: 2.3902268942235936, unit: "gram" },
    ],
  },
});
const TEXT_RESULT = JSON.stringify({ content: [{ type: "text", text: "Bi2Te3 を 5 g 秤量します。" }] });
const storyEditor = { insertBlocks: (blocks: unknown[]) => blocks.map((b, i) => ({ ...(b as object), id: `s${i}` })) };

/** 見出しの行に並ぶボタン（表の結果） */
function ExtractRow({ result, image }: { result: string; image?: { url: string; name: string } | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      <span>e4m-materials · e4m_get_weigh</span>
      <button type="button" className="underline hover:text-foreground">
        <LocaleBound>{(tt) => tt("mcpApp.changeInput")}</LocaleBound>
      </button>
      <McpAppExtractButton
        props={{ result }}
        tool="e4m_get_weigh"
        editor={storyEditor}
        blockId="b1"
        imageOverride={image ?? null}
      />
    </div>
  );
}

/** 表の結果: 「表をノートに取り出す」 */
export const ExtractTable: Story = { render: () => <ExtractRow result={WEIGH_RESULT} /> };

/** 画像だけ（静止画）: 「画像をノートに取り出す」 */
export const ExtractImage: Story = {
  render: () => <ExtractRow result={JSON.stringify({ content: [] })} image={{ url: SNAPSHOT, name: "chart.png" }} />,
};

/** 文字の結果: 「文字をノートに取り出す」 */
export const ExtractText: Story = { render: () => <ExtractRow result={TEXT_RESULT} /> };

/** 表と静止画の両方: 「結果をノートに取り出す」 */
export const ExtractAll: Story = {
  render: () => <ExtractRow result={WEIGH_RESULT} image={{ url: SNAPSHOT, name: "chart.png" }} />,
};

/** 取り出せるものが無い（音声だけ・エラーなど）: ボタンを出さない */
export const ExtractNothing: Story = {
  render: () => <ExtractRow result={JSON.stringify({ content: [{ type: "audio", mimeType: "audio/wav", data: "AAAA" }] })} />,
};

// 置いた直後の準備画面（3 段そろい）の編集役。ホストの受け口を登録して、「AI に作ってもらう」の段が出るようにする
const askAiStoryEditor = { isEditable: true, updateBlock: () => {} };
setMcpAppAskAiCallback(askAiStoryEditor, () => {});

/** 置いた直後の準備画面: 「AI に作ってもらう」「自作の HTML を使う」「つないだツールを使う」の 3 段 */
export const SetupThreeSteps: Story = {
  render: () => (
    <McpAppBlockView
      props={{ server: "", tool: "", resourceUri: "", input: "{}", result: "", resultOmitted: false, snapshotFileId: "" }}
      editor={askAiStoryEditor}
      blockId="story-block"
      setupDeps={storyDeps()}
    />
  ),
};
