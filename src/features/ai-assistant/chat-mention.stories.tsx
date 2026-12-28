// @ の候補。Knowledge は題を先に、種類（トピック・知見など）を右に小さく出す。
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { ChatMentionMenu, type MentionSuggestion } from "./chat-mention";

const ITEMS: MentionSuggestion[] = [
  { id: "n1", title: "食パン 3 回目", source: "note" },
  { id: "w1", title: "発酵の温度と時間", source: "note", isWiki: true, kind: "topic" },
  { id: "w2", title: "低温で一晩置くと、香りが強く出て、粉の甘みも残る", source: "note", isWiki: true, kind: "claim" },
  { id: "w3", title: "塩を減らすと、どう変わるか", source: "note", isWiki: true, kind: "answer" },
  { id: "a1", title: "オーブンの温度.csv", source: "asset", assetType: "data" },
];

function Menu() {
  const [selected, setSelected] = useState(1);
  return (
    <div className="w-80">
      <ChatMentionMenu suggestions={ITEMS} selectedIdx={selected} onPick={(s) => setSelected(ITEMS.indexOf(s))} />
    </div>
  );
}

const meta: Meta = { title: "Molecules/ChatMentionMenu", parameters: { layout: "padded" } };
export default meta;

export const KnowledgeKinds: StoryObj = { render: () => <Menu /> };
