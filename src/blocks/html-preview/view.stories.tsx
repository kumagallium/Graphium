// HTML の画面ブロックと、チャットの回答の ```html のストーリー
//
// 枠は MCP Apps と同じ隔離ページ（/mcp-app-sandbox）を読む。Storybook にはその隔離ページが無いので、
// 「実行して見る」を押すと 5 秒後に「隔離ページに届かない」の 1 行になる（公開 Web 版と同じ見え方）。
// 実際に動くところはアプリ（pnpm dev）で確かめる。

import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { userEvent, within } from "storybook/test";
import { SandboxEditor } from "../../base/editor";
import { LocaleProvider } from "../../i18n";
import { ChatHtmlPreview } from "../../features/html-preview/ChatHtmlPreview";
import { HTML_PREVIEW_EXAMPLE } from "../../features/html-preview/html-preview";
import { htmlPreviewBlock } from "./index";

const meta: Meta = {
  title: "Blocks/HtmlPreviewBlock",
  parameters: { layout: "padded" },
};
export default meta;

function Frame({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>{children}</div>
    </LocaleProvider>
  );
}

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });

export const Default: StoryObj = {
  name: "ノートのブロック（実行前）",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[htmlPreviewBlock]}
        initialContent={[para("AI が書いた画面:"), { type: "htmlPreview", props: { source: HTML_PREVIEW_EXAMPLE } }]}
      />
    </Frame>
  ),
};

export const Running: StoryObj = {
  name: "ノートのブロック（押したあと）",
  render: () => (
    <Frame>
      <SandboxEditor blocks={[htmlPreviewBlock]} initialContent={[{ type: "htmlPreview", props: { source: HTML_PREVIEW_EXAMPLE } }]} />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /Run and view|実行して見る/ }, { timeout: 10000 }));
  },
};

export const Empty: StoryObj = {
  name: "ノートのブロック（空）",
  render: () => (
    <Frame>
      <SandboxEditor blocks={[htmlPreviewBlock]} initialContent={[{ type: "htmlPreview", props: { source: "" } }]} />
    </Frame>
  ),
};

export const ReadOnly: StoryObj = {
  name: "ノートのブロック（読み取り専用）",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[htmlPreviewBlock]}
        editable={false}
        initialContent={[{ type: "htmlPreview", props: { source: HTML_PREVIEW_EXAMPLE } }]}
      />
    </Frame>
  ),
};

const chatBox = (child: ReactNode) => (
  <LocaleProvider>
    <div style={{ width: 380, padding: 12 }} className="bg-muted rounded-lg text-sm">{child}</div>
  </LocaleProvider>
);

export const ChatBefore: StoryObj = {
  name: "チャット（実行前）",
  render: () => chatBox(<ChatHtmlPreview source={HTML_PREVIEW_EXAMPLE} onKeep={async () => {}} />),
};

export const ChatAfter: StoryObj = {
  name: "チャット（実行後・ノートに残す）",
  render: () => chatBox(<ChatHtmlPreview source={HTML_PREVIEW_EXAMPLE} onKeep={async () => {}} />),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /Run and view|実行して見る/ }));
  },
};

export const ChatNewNote: StoryObj = {
  name: "チャット（ノートなし・新しいノートに）",
  render: () => chatBox(<ChatHtmlPreview source={HTML_PREVIEW_EXAMPLE} onKeep={async () => {}} keepKind="newNote" />),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /Run and view|実行して見る/ }));
  },
};
