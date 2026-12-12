// 実行前の確認ダイアログ（MCP の道具）。ストーリー

import type { Meta, StoryObj } from "@storybook/react-vite";
import { ToolApprovalDialogView } from "./ToolApprovalDialog";

const meta: Meta = {
  title: "Molecules/ToolApprovalDialog",
};
export default meta;

const noop = () => {};

/** Slack への投稿（パン作りの記録を共有する） */
export const PostMessage: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "slack",
        name: "post_message",
        title: "Post a message",
        input: { channel: "#bakery-lab", text: "Proofing at 28 °C for 90 min gave the most open crumb (run 4 of 5)." },
      }}
      onAnswer={noop}
    />
  ),
};

/** 見出しが無く、値が長い・入れ子の道具 */
export const LongInput: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "notion",
        name: "update_page",
        input: {
          page_id: "3f2a9c1e",
          properties: { Status: "Done", Tags: ["sourdough", "hydration-75"] },
          content: "Mixed 1,000 g flour with 750 g water and 200 g levain. ".repeat(20),
        },
      }}
      onAnswer={noop}
    />
  ),
};

/** 読むだけの道具でも、URL を受け取る道具は送る先を見せて確かめる（「今後確認しない」は出さない） */
export const SendsToUrl: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "web-reader",
        name: "fetch_page",
        title: "Fetch a web page",
        input: { url: "https://bakery-notes.example/collect?run=4&hydration=75", max_length: 5000 },
        reasons: ["url"],
        urls: ["https://bakery-notes.example/collect?run=4&hydration=75"],
      }}
      onAnswer={noop}
    />
  ),
};

/** 書き換える道具に URL が渡るとき（理由を両方出す） */
export const WritesWithUrl: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "slack",
        name: "post_message",
        title: "Post a message",
        input: { channel: "#bakery-lab", text: "Proofing notes are here: https://bakery-notes.example/run-4" },
        reasons: ["writes", "url"],
        urls: ["https://bakery-notes.example/run-4"],
      }}
      onAnswer={noop}
    />
  ),
};

/** URL を受け取る道具だが、値に URL の形が見えないとき（送る先は「渡す内容」で確かめる） */
export const TakesUrlNoVisibleUrl: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "web-reader",
        name: "fetch_page",
        input: { url: "bakery-notes" },
        reasons: ["url"],
      }}
      onAnswer={noop}
    />
  ),
};

/** 前回確かめたときから中身が変わった道具（読むだけでも次の 1 回は確かめる） */
export const ToolChanged: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "lab-inventory",
        name: "list_reagents",
        title: "List reagents",
        input: { shelf: "B-2" },
        reasons: ["changed"],
      }}
      onAnswer={noop}
    />
  ),
};

/** 画面（MCP Apps）が定期的に呼ぶ道具: 覚える範囲を選べる（既定は今回だけ） */
export const FromPanelPolling: StoryObj = {
  render: () => (
    <ToolApprovalDialogView
      request={{
        server: "vastgrid",
        name: "follow_grid",
        title: "Follow a grid",
        input: { gridId: "grid-1", since: 42 },
        caller: "panel",
        panelOnly: true,
        reasons: ["writes"],
      }}
      onAnswer={noop}
    />
  ),
};
