// チャット失敗時の案内（ChatFailureNotice）のストーリー
// 理由 1 行＋AI なしで探せる記録＋次の一手。生のエラーは「くわしく」の中。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { ChatFailureNotice, type ChatFailureHit } from "./ChatFailureNotice";
import { StandaloneChatView } from "./StandaloneChatView";
import type { ChatMessage } from "../../lib/document-types";

const meta: Meta<typeof ChatFailureNotice> = {
  title: "Molecules/ChatFailureNotice",
  component: ChatFailureNotice,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "チャットが失敗したときの案内。サーバーの生のメッセージは「くわしく」の中だけに出し、記録は AI なしで探せることと次の一手を見せる。",
      },
    },
  },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <div style={{ width: 420, background: "var(--paper)" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj<typeof ChatFailureNotice>;

const QUERY = "二次発酵 温度";

const HITS: ChatFailureHit[] = [
  {
    id: "n-bread-proof",
    title: "食パンの二次発酵 35℃ と 28℃ の比較",
    snippet: "35℃ は 40 分で型の縁まで、28℃ は 70 分かかった",
  },
  {
    id: "n-bread-rye",
    title: "ライ麦サワー種の起こし方",
    snippet: "二次発酵の前に、種の香りと泡の大きさを確かめる",
  },
  {
    id: "n-bread-wholewheat",
    title: "全粒粉 30% の吸水率メモ",
    snippet: "吸水を 2% 増やすと二次発酵が早まった",
  },
];

const RAW_UNREACHABLE = "Failed after 3 attempts. Last error: Cannot connect to API: bad port";
const RAW_LIMIT = "429 Too Many Requests: You exceeded your current quota";
const RAW_AUTH = "401 Unauthorized: Invalid API key provided";
const RAW_UNKNOWN = "Unexpected response from provider";

const handlers = {
  onOpenHit: (id: string) => console.info("[story] onOpenHit", id),
  onOpenSearch: (q: string) => console.info("[story] onOpenSearch", q),
  onRetry: () => console.info("[story] onRetry"),
  onOpenAiSettings: () => console.info("[story] onOpenAiSettings"),
};

export const Unreachable: Story = {
  name: "つながらない",
  args: { kind: "unreachable", raw: RAW_UNREACHABLE, query: QUERY, hits: HITS, ...handlers },
};

export const Limit: Story = {
  name: "上限に達した",
  args: { kind: "limit", title: "ChatGPT の利用上限に達しました", raw: RAW_LIMIT, query: QUERY, hits: HITS, ...handlers },
};

export const Auth: Story = {
  name: "認証が通らない",
  args: { kind: "auth", raw: RAW_AUTH, query: QUERY, ...handlers },
};

export const NotConfigured: Story = {
  name: "AI が未登録",
  args: { kind: "notConfigured", title: "AI モデルが登録されていません。設定 → AI からモデルを追加してください。", raw: "AI モデルが登録されていません。設定 → AI からモデルを追加してください。", query: QUERY, ...handlers },
};

export const Unknown: Story = {
  name: "その他",
  args: { kind: "unknown", raw: RAW_UNKNOWN, query: QUERY, ...handlers },
};

export const NoHits: Story = {
  name: "記録が見つからない",
  args: { kind: "unreachable", raw: RAW_UNREACHABLE, query: "ベーグルの釜伸び", hits: [], ...handlers },
};


// ── 画面全体に入った姿 ──

function msg(role: ChatMessage["role"], content: string): ChatMessage {
  return { role, content, timestamp: "2026-12-18T10:00:00Z" };
}

export const InChatView: Story = {
  name: "失敗（案）— 会話画面に入った姿",
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div style={{ width: 760, height: 620, background: "var(--paper, #fff)" }}>
        <Story />
      </div>
    ),
  ],
  render: () => (
    <StandaloneChatView
      title="二次発酵の温度"
      messages={[msg("user", "二次発酵の温度は何℃がよいですか？")]}
      loading={false}
      failure={<ChatFailureNotice kind="limit" raw={RAW_LIMIT} query={QUERY} hits={HITS} {...handlers} />}
      onSend={(text) => console.info("[story] onSend", text)}
      onBack={() => console.info("[story] onBack")}
    />
  ),
};
