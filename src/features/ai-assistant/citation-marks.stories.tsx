import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ChatMessage } from "../../lib/document-types";
import { ChatBubble } from "./panel";

const meta: Meta = { title: "AI/回答の引用（番号と参考一覧）", parameters: { layout: "centered" } };
export default meta;
type Story = StoryObj;

const PASSAGE = "## 焼成\n加水率 85% では、側面が割れた。\n蒸気は最初の 10 分だけ入れた。\n次は 80% で試す。";

const message: ChatMessage = {
  role: "assistant",
  timestamp: "2026-01-01T00:00:00Z",
  content:
    '加水率を 80% より上げると気泡は大きくなりますが、成形が難しくなります [Source: "高加水の生地の扱い（総説）"]。\n\n' +
    '- 85% では側面が割れました [Source: "高加水 85% 試作"]\n' +
    '- 蒸気は最初の 10 分だけでした [Source: "高加水 85% 試作"]\n\n' +
    '---\n**📓 ノート内の知識**\n  - [Source: "高加水の生地の扱い（総説）"]\n  - [Source: "高加水 85% 試作"]',
  citations: {
    passages: [
      { title: "高加水の生地の扱い（総説）", ref: "asset:review", text: "加水率が 80% を超えると気泡は大きくなる一方で、生地がだれて成形が難しくなる。" },
      { title: "高加水 85% 試作", ref: "note:trial", blockId: "b1", text: PASSAGE },
    ],
    marks: [0, 1, 1],
  },
};

const links = {
  titleToRef: new Map([
    ["高加水の生地の扱い（総説）", "asset:review"],
    ["高加水 85% 試作", "note:trial"],
  ]),
  onOpenWiki: () => {},
  onOpenNote: () => {},
  onOpenAsset: () => {},
};

const Frame = ({ width, message: m }: { width: number; message: ChatMessage }) => (
  <div style={{ width }} className="bg-background p-3">
    <ChatBubble message={m} sourceLinks={links} />
  </div>
);

export const Default: Story = { name: "番号に乗せると、渡した文が出る", render: () => <Frame width={420} message={message} /> };
export const Narrow: Story = { name: "狭い幅", render: () => <Frame width={280} message={message} /> };
export const OldChat: Story = {
  name: "これまでの会話（渡した文の記録が無い）",
  render: () => <Frame width={420} message={{ ...message, citations: undefined }} />,
};
