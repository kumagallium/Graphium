// 図ブロック（Mermaid）のストーリー
// 実際の mermaid で描く。図・編集中・エラー・空・読み取り専用を確認する

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, type ReactNode } from "react";
import { userEvent, within } from "storybook/test";
import { SandboxEditor } from "../../base/editor";
import { LocaleProvider } from "../../i18n";
import { diagramBlock } from "./index";
import { ChatMermaid } from "../../features/diagram/ChatMermaid";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, color: "#c26356", fontSize: 13 }}>
          <strong>描画エラー:</strong> {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

const FLOW = `flowchart TD
  A[試料を秤量] --> B{乾燥が必要?}
  B -->|はい| C[真空乾燥 12 h]
  B -->|いいえ| D[混合]
  C --> D
  D --> E[焼結]`;

const SEQUENCE = `sequenceDiagram
  participant U as ユーザー
  participant G as Graphium
  U->>G: ノートを書く
  G-->>U: 図を描く`;

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });

function Frame({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <LocaleProvider>
        <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>{children}</div>
      </LocaleProvider>
    </ErrorBoundary>
  );
}

const meta: Meta = {
  title: "Blocks/DiagramBlock",
  parameters: { layout: "padded" },
};
export default meta;

export const Default: StoryObj = {
  name: "デフォルト（図）",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[diagramBlock]}
        initialContent={[
          para("実験の流れ:"),
          { type: "diagram", props: { source: FLOW, kind: "mermaid" } },
          { type: "diagram", props: { source: SEQUENCE, kind: "mermaid" } },
        ]}
      />
    </Frame>
  ),
};

/** 「編集」を押した状態（文の入力欄と下書きの図が並ぶ） */
export const Editing: StoryObj = {
  name: "編集中",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[diagramBlock]}
        initialContent={[{ type: "diagram", props: { source: FLOW, kind: "mermaid" } }]}
      />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Edit" }, { timeout: 10000 }));
  },
};

/** 文が書けていない（文法エラー）。エラーの文と元の文をコードで出す */
export const ErrorState: StoryObj = {
  name: "エラー",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[diagramBlock]}
        initialContent={[{ type: "diagram", props: { source: "flowchart TD\n  A --> \n  B[[", kind: "mermaid" } }]}
      />
    </Frame>
  ),
};

/** 空。案内と例を入れるボタン */
export const Empty: StoryObj = {
  name: "空",
  render: () => (
    <Frame>
      <SandboxEditor blocks={[diagramBlock]} initialContent={[{ type: "diagram", props: { source: "", kind: "mermaid" } }]} />
    </Frame>
  ),
};

/** 読み取り専用（アーカイブ・ゴミ箱・共有の閲覧）。図だけ */
export const ReadOnly: StoryObj = {
  name: "読み取り専用",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[diagramBlock]}
        editable={false}
        initialContent={[{ type: "diagram", props: { source: FLOW, kind: "mermaid" } }]}
      />
    </Frame>
  ),
};

/** 設定を変える書き方（frontmatter と %%{ }%%）は取り除いて描く */
export const ConfigStripped: StoryObj = {
  name: "設定の書き込みは無視する",
  render: () => (
    <Frame>
      <SandboxEditor
        blocks={[diagramBlock]}
        initialContent={[
          {
            type: "diagram",
            props: {
              source: `---\nconfig:\n  theme: forest\n  securityLevel: loose\n---\n%%{init: {"themeCSS": "*{fill:red}"}}%%\nflowchart LR\n  A --> B`,
              kind: "mermaid",
            },
          },
        ]}
      />
    </Frame>
  ),
};

/** チャットの回答の中の図（図とコードの切り替え・ノートに残す） */
export const InChat: StoryObj = {
  name: "チャットの図（コードとの切り替え）",
  render: () => (
    <LocaleProvider>
      <div style={{ width: 360, padding: 12 }} className="bg-muted rounded-lg text-sm">
        <ChatMermaid source={FLOW} onKeep={async () => {}} />
      </div>
    </LocaleProvider>
  ),
};

/** チャットの図が描けないとき（コードのまま・小さくエラー） */
export const InChatFailed: StoryObj = {
  name: "チャットの図（描けない）",
  render: () => (
    <LocaleProvider>
      <div style={{ width: 360, padding: 12 }} className="bg-muted rounded-lg text-sm">
        <ChatMermaid source={"flowchart TD\n  A --> \n  B[["} />
      </div>
    </LocaleProvider>
  ),
};
