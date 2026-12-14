// mcpApp ブロックの「パネルを出せないとき」のストーリー（静止画あり・なし）
// 実際の枠は描かない。出せない理由は McpAppPanel と同じ（canShowAppPanels が false・サーバー未登録など）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { LocaleProvider, t, useLocaleSubscription } from "@/i18n";
import { McpAppAiFillNote, McpAppBlockFallback, McpAppBlockGate, McpAppExtractButton, McpAppSnapshot } from "./view";
import {
  CAPTION_ICON_BUTTON,
  CAPTION_KEEP_BUTTON,
  CAPTION_QUIET_BUTTON,
  CUSTOM_BLOCK_FRAME,
  CustomBlockCaption,
  CustomBlockFixButton,
} from "./block-parts";
import { CustomBlockSetupTiles } from "./setup-tiles";
import type { HtmlMaterialItem } from "./html-source";
import { Save, SlidersHorizontal } from "lucide-react";
import { setMcpAppAskAiCallback } from "./callbacks";
import { McpAppAskRow, McpAppSetup, type McpAppSetupDeps } from "./setup";
import { McpAppServerChooser, McpAppServerOpenedAs } from "./server-choice";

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

// 既定は「見出し（名前の行）＋枠」で包んで描く（枠の中だけを見せるストーリー用）。
// 見出しや準備画面そのものを見せるストーリーは parameters: { bare: true } で包みを外す（二重にならないように）
const meta: Meta = {
  title: "Blocks/McpApp",
  decorators: [
    (Story, ctx) => (
      <LocaleProvider>
        <div style={{ padding: 24, width: 520, background: "var(--paper)" }}>
          {ctx.parameters.bare ? (
            <Story />
          ) : (
            <div className="w-full">
              <CustomBlockCaption kind="tool" name="show_chart" label="chart-server" />
              <div className={CUSTOM_BLOCK_FRAME}>
                <Story />
              </div>
            </div>
          )}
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

/** 保存したときの接続が無い・同じ相手が 2 つ: どの接続で開くかを選ぶ（自分のノートでは選んだものが残る） */
export const ChooseConnectionSeveral: Story = {
  render: () => (
    <McpAppBlockFallback
      server="chart-server"
      tool="show_chart"
      reason="resource-failed"
      input={{ q: "Bi2Te3" }}
      notice={
        <McpAppServerChooser saved="chart-server" candidates={["chart (lab)", "chart (home)", "pdf"]} matched={["chart (lab)", "chart (home)"]} persist onChoose={() => {}} />
      }
    />
  ),
};

/** 手掛かりでも見分けられない・他人のノート: 有効な接続から選ぶ（この表示の間だけ） */
export const ChooseConnectionShared: Story = {
  render: () => (
    <McpAppBlockFallback
      server="chart-server"
      tool="show_chart"
      reason="resource-failed"
      notice={<McpAppServerChooser saved="chart-server" candidates={["charts", "pdf"]} matched={[]} persist={false} onChoose={() => {}} />}
    />
  ),
};

/** 名前は違うが、手掛かりが 1 つに一致して開いたときの 1 行 */
export const OpenedWithSameServer: Story = {
  render: () => <McpAppServerOpenedAs saved="chart-server" current="charts" how="hint" />,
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
  parameters: { bare: true },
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

/** 文字列の欄は自動で伸びる複数行（楽譜の ABC 記譜）。format 付き・enum は 1 行のまま。Enter は改行、⌘Enter で描く */
export const SetupMultilineSheetMusic: Story = {
  render: () => (
    <McpAppSetup
      deps={storyDeps({
        loadTools: async () => [
          {
            name: "play_sheet_music",
            title: "Play Sheet Music",
            description: "Plays and displays ABC notation.",
            readOnly: true,
            resourceUri: "ui://music/play.html",
            inputSchema: {
              type: "object",
              required: ["abcNotation"],
              properties: {
                abcNotation: { type: "string", description: "ABC notation of the tune" },
                source: { type: "string", format: "uri", description: "Source URL" },
                clef: { type: "string", enum: ["treble", "bass"], default: "treble" },
              },
            },
          },
        ],
      })}
      initial={{
        server: "chart-server",
        tool: "play_sheet_music",
        input: { abcNotation: "X:1\nT:Scale\nM:4/4\nL:1/4\nK:C\nCDEF|GABc|cBAG|FEDC|\nCEGc|GEC2|DFAd|c4|]" },
      }}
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

/** 見出しの行に並ぶ丸いアイコンのボタン（取り出すものの種類でアイコンと説明が変わる） */
function ExtractRow({ result, image }: { result: string; image?: { url: string; name: string } | null }) {
  return (
    <LocaleBound>
      {(tt) => (
        <CustomBlockCaption kind="tool" name="e4m_get_weigh" label="e4m-materials">
          <McpAppExtractButton props={{ result }} tool="e4m_get_weigh" editor={storyEditor} blockId="b1" imageOverride={image ?? null} />
          <button type="button" className={CAPTION_ICON_BUTTON} aria-label={tt("mcpApp.changeInput")} data-tooltip={tt("mcpApp.changeInput")}>
            <SlidersHorizontal size={11} strokeWidth={2} />
          </button>
        </CustomBlockCaption>
      )}
    </LocaleBound>
  );
}

/** 表の結果: 「表をノートに取り出す」 */
export const ExtractTable: Story = { parameters: { bare: true }, render: () => <ExtractRow result={WEIGH_RESULT} /> };

/** 画像だけ（静止画）: 「画像をノートに取り出す」 */
export const ExtractImage: Story = {
  parameters: { bare: true },
  render: () => <ExtractRow result={JSON.stringify({ content: [] })} image={{ url: SNAPSHOT, name: "chart.png" }} />,
};

/** 文字の結果: 「文字をノートに取り出す」 */
export const ExtractText: Story = { parameters: { bare: true }, render: () => <ExtractRow result={TEXT_RESULT} /> };

/** 表と静止画の両方: 「結果をノートに取り出す」 */
export const ExtractAll: Story = {
  parameters: { bare: true },
  render: () => <ExtractRow result={WEIGH_RESULT} image={{ url: SNAPSHOT, name: "chart.png" }} />,
};

/** 取り出せるものが無い（音声だけ・エラーなど）: ボタンを出さない */
export const ExtractNothing: Story = {
  parameters: { bare: true },
  render: () => <ExtractRow result={JSON.stringify({ content: [{ type: "audio", mimeType: "audio/wav", data: "AAAA" }] })} />,
};

// ---- 置いた直後の準備画面（作り方を選ぶタイル） ----

// ホストの受け口を登録した編集役（登録が無いエディタ = SidePeek ではタイルが 2 つになる）
const askAiStoryEditor = { isEditable: true, updateBlock: () => {} };
setMcpAppAskAiCallback(askAiStoryEditor, () => {});
const plainStoryEditor = { isEditable: true, updateBlock: () => {} };

const storyMaterials = (n: number): HtmlMaterialItem[] =>
  Array.from({ length: n }, (_, i) => ({
    fileId: `story-html-${i}`,
    name: ["リン酸バッファー秤量", "希釈の計算", "反応時間の見積もり", "モル濃度の換算", "pH の補正", "培地の調製", "Dilution Calc", "試薬の在庫"][i % 8],
    at: new Date(2026, 11, 8, 11, 52 - i * 7).toISOString(),
  }));

/** AI が使える: タイルが 3 つ（どれも開いていない） */
export const SetupTilesWithAi: Story = {
  parameters: { bare: true },
  render: () => (
    <CustomBlockSetupTiles editor={askAiStoryEditor} blockId="story-block" aiAvailable toolSetup={<McpAppSetup deps={storyDeps()} onDone={async () => {}} />} materials={storyMaterials(3)} />
  ),
};

/** AI が使えない（設定が無い・受け口が無い）: タイルが 2 つ */
export const SetupTilesWithoutAi: Story = {
  parameters: { bare: true },
  render: () => (
    <CustomBlockSetupTiles editor={plainStoryEditor} blockId="story-block" aiAvailable={false} toolSetup={<McpAppSetup deps={storyDeps()} onDone={async () => {}} />} materials={storyMaterials(3)} />
  ),
};

/** 「自作の HTML」を開いた: 前に使った HTML が 3 件（検索欄は出ない）。タイルを押して開く */
export const SetupTilesHtmlThree: Story = {
  parameters: { bare: true },
  render: () => (
    <CustomBlockSetupTiles editor={askAiStoryEditor} blockId="story-block" aiAvailable toolSetup={null} materials={storyMaterials(3)} />
  ),
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-test="customBlockTileHtml"]')?.click();
  },
};

/** 「自作の HTML」を開いた: 8 件（検索欄と件数が出る。一覧は 6 行ぶんで止まって中でスクロール） */
export const SetupTilesHtmlEight: Story = {
  parameters: { bare: true },
  render: () => (
    <CustomBlockSetupTiles editor={askAiStoryEditor} blockId="story-block" aiAvailable toolSetup={null} materials={storyMaterials(8)} />
  ),
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-test="customBlockTileHtml"]')?.click();
  },
};

/** 「自作の HTML」を開いた: 素材がまだ無い */
export const SetupTilesHtmlNone: Story = {
  parameters: { bare: true },
  render: () => (
    <CustomBlockSetupTiles editor={askAiStoryEditor} blockId="story-block" aiAvailable toolSetup={null} materials={[]} />
  ),
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-test="customBlockTileHtml"]')?.click();
  },
};

/** 「つないだツール」を開いた: 下に設定の欄（サーバーが無いときは案内） */
export const SetupTilesToolOpen: Story = {
  parameters: { bare: true },
  render: () => (
    <CustomBlockSetupTiles editor={askAiStoryEditor} blockId="story-block" aiAvailable toolSetup={<McpAppSetup deps={storyDeps({ servers: [] })} onDone={async () => {}} />} materials={storyMaterials(3)} />
  ),
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-test="customBlockTileTool"]')?.click();
  },
};

// ---- 動いているブロックの見出し（隔離枠は Storybook で動かないので、中は絵で置く） ----

type HeaderState = "kept" | "pending" | "changed";

function HeaderStory({ state }: { state: HeaderState }) {
  return (
    <LocaleBound>
      {(tt) => (
        <div className="w-full">
          <CustomBlockCaption kind="html" name="希釈の計算" label={tt("customBlock.html.label")} changed={state === "changed"}>
            {state === "pending" && (
              <button type="button" className={CAPTION_KEEP_BUTTON} title={tt("customBlock.html.keepHint")}>
                <Save size={10} strokeWidth={2} />
                {tt("customBlock.html.keep")}
              </button>
            )}
            <McpAppExtractButton props={{ result: WEIGH_RESULT }} tool="希釈の計算" editor={storyEditor} blockId="b1" imageOverride={null} />
            <CustomBlockFixButton editor={askAiStoryEditor} blockId="b1" htmlFileId="f1" name="希釈の計算" aiAvailable />
          </CustomBlockCaption>
          <div className={CUSTOM_BLOCK_FRAME}>
            <div className="px-1 py-6 text-center text-xs text-muted-foreground">（ここに隔離した枠で HTML の画面が出ます）</div>
          </div>
        </div>
      )}
    </LocaleBound>
  );
}

/** 見出し 1: 結果を残してある（ふだんの姿）。操作は丸いアイコンだけ */
export const HeaderKept: Story = { parameters: { bare: true }, render: () => <HeaderStory state="kept" /> };

/** 見出し 2: 入力を変えた（まだ残していない）。「この結果を残す」が文字つきで出る */
export const HeaderPending: Story = { parameters: { bare: true }, render: () => <HeaderStory state="pending" /> };

/** 見出し 3: 結果を残したあとで HTML が変わった。名前の行に琥珀色のラベルが出る */
export const HeaderChanged: Story = { parameters: { bare: true }, render: () => <HeaderStory state="changed" /> };

// ---- AI の下書き（隔離枠は Storybook で動かないので、中は絵で置く。見出しは実物と同じ部品） ----

function DraftStory({ kind }: { kind: "empty" | "html" }) {
  return (
    <LocaleBound>
      {(tt) => (
        <div className="w-full">
          <CustomBlockCaption
            kind="html"
            name={kind === "empty" ? "希釈の計算" : "希釈の計算（改）"}
            label={tt("customBlock.draft.label")}
            labelTone="primary"
          >
            <button type="button" className={CAPTION_KEEP_BUTTON}>
              {tt("customBlock.draft.use")}
            </button>
            <button type="button" className={CAPTION_QUIET_BUTTON}>
              {tt("customBlock.draft.discard")}
            </button>
          </CustomBlockCaption>
          <div className={CUSTOM_BLOCK_FRAME}>
            <div className="px-1 py-6 text-center text-xs text-muted-foreground">
              {kind === "empty" ? "（置いたままの空のブロックに、AI の下書きが出ます）" : "（自作の HTML のブロックの代わりに、AI の下書きが出ます）"}
            </div>
          </div>
        </div>
      )}
    </LocaleBound>
  );
}

/** 下書き 1: 空のブロックに AI の下書き。丸いラベルは primary、右に「これにする」「やめる」 */
export const DraftInEmptyBlock: Story = { parameters: { bare: true }, render: () => <DraftStory kind="empty" /> };

/** 下書き 2: 自作の HTML のブロックに AI の下書き（直した版）。取り出す・直す・結果を残すは出ない */
export const DraftInHtmlBlock: Story = { parameters: { bare: true }, render: () => <DraftStory kind="html" /> };
