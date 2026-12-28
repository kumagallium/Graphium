// ノートに紐づかないチャットの入力欄のストーリー。
// 一覧の先頭（新しいチャットを始める）と会話画面の下（続きを送る）で共用する部品。
// 送信・停止・渡す範囲チップ・エラー表示の見た目だけを確認する（AI 呼び出しはしない）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent } from "storybook/test";
import { LocaleProvider, syncLocale } from "../../i18n";
import type { GroundingScope } from "../../lib/grounding-scope";
import { StandaloneChatComposer, type ChatAttachControl } from "./StandaloneChatComposer";
import { standaloneChatScopes } from "./scope";
import type { FolderNode } from "../note-context/folder-tree-model";

const meta: Meta<typeof StandaloneChatComposer> = {
  title: "Molecules/StandaloneChatComposer",
  component: StandaloneChatComposer,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "ノートに紐づかないチャットの入力欄。渡す範囲は Web / Graphium の記録 / 使い方。ノート・素材を添えたときだけ「このノート」が加わる。",
      },
    },
  },
  decorators: [
    (Story, context) => {
      syncLocale("ja");
      const width = (context.parameters.frameWidth as number | undefined) ?? 640;
      return (
        <LocaleProvider>
          <div style={{ width, padding: 12, background: "var(--paper, #fff)" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj<typeof StandaloneChatComposer>;

function WithScopeState({ initial, ...rest }: { initial: GroundingScope } & Partial<React.ComponentProps<typeof StandaloneChatComposer>>) {
  const [scope, setScope] = useState<GroundingScope>(initial);
  return (
    <StandaloneChatComposer
      onSend={(text) => console.info("[story] onSend", text, scope)}
      scope={scope}
      onScopeChange={setScope}
      {...rest}
    />
  );
}

export const Default: Story = {
  name: "既定（ナレッジ）",
  render: () => <WithScopeState initial="internal" />,
};

export const External: Story = {
  name: "外部参照を選んだ状態",
  render: () => <WithScopeState initial="external" />,
};

export const WithAttachments: Story = {
  name: "添えたものあり（このノートも選べる）",
  render: () => <WithScopeState initial="notes" scopes={standaloneChatScopes(true)} />,
};

export const Loading: Story = {
  name: "応答待ち（停止ボタン）",
  render: () => <WithScopeState initial="internal" loading onStop={() => console.info("[story] onStop")} />,
};

export const WithError: Story = {
  name: "エラー表示",
  render: () => (
    <WithScopeState initial="internal" error="応答の取得に失敗しました。しばらくしてからもう一度お試しください。" />
  ),
};

export const WithoutScopeChip: Story = {
  name: "チップなし（onScopeChange 未指定）",
  args: {
    onSend: (text) => console.info("[story] onSend", text),
  },
};

/** ピークと同じ 320px 幅。チップは送信ヒントの右に収まらず 2 行目に折り返す */
export const Narrow: Story = {
  name: "狭い幅（320px）",
  parameters: { frameWidth: 320 },
  render: () => <WithScopeState initial="internal" />,
};

/** ストーリー用のフォルダツリー（パン作りの世界観） */
const DEMO_FOLDERS: FolderNode[] = [
  {
    name: "AI 会話",
    path: "AI 会話",
    directCount: 3,
    totalCount: 12,
    children: [
      { name: "パン作り", path: "AI 会話/パン作り", directCount: 7, totalCount: 7, children: [] },
      { name: "道具選び", path: "AI 会話/道具選び", directCount: 2, totalCount: 2, children: [] },
    ],
  },
  { name: "発酵の記録", path: "発酵の記録", directCount: 18, totalCount: 18, children: [] },
];

function WithFolderState({ initialFolder, folders = DEMO_FOLDERS }: { initialFolder?: string; folders?: FolderNode[] }) {
  const [scope, setScope] = useState<GroundingScope>("internal");
  const [folder, setFolder] = useState<string | undefined>(initialFolder);
  return (
    <StandaloneChatComposer
      onSend={(text) => console.info("[story] onSend", text, scope, folder)}
      scope={scope}
      onScopeChange={setScope}
      folderScope={{ value: folder, onChange: setFolder, folders }}
    />
  );
}

/** 探すフォルダのチップ（未選択 = すべてのフォルダ）。押すとフォルダの一覧が開く */
export const FolderScopeAll: Story = {
  name: "探すフォルダ: すべて",
  render: () => <WithFolderState />,
};

/** フォルダを選んだ状態。チップが濃くなり、× で「すべて」に戻せる */
export const FolderScopeSelected: Story = {
  name: "探すフォルダ: 子フォルダを選んだ状態",
  render: () => <WithFolderState initialFolder="AI 会話/パン作り" />,
};

export const FolderScopeEmpty: Story = {
  name: "探すフォルダ: フォルダがまだ無い",
  render: () => <WithFolderState folders={[]} />,
};

export const FolderScopeNarrow: Story = {
  name: "探すフォルダ: 狭い幅（320px）",
  parameters: { frameWidth: 320 },
  render: () => <WithFolderState initialFolder="AI 会話/パン作り" />,
};

// ── 会話に添える（@ とファイル） ──

const DEMO_NOTE_INDEX = {
  version: 1,
  notes: [
    { noteId: "n1", title: "発酵の記録 2026-11", modifiedAt: "2026-11-20T00:00:00Z" },
    { noteId: "n2", title: "ライ麦パンの配合", modifiedAt: "2026-11-02T00:00:00Z" },
  ],
} as unknown as NonNullable<ChatAttachControl["noteIndex"]>;

const DEMO_MEDIA_INDEX = {
  version: 1,
  media: [
    { fileId: "a1", name: "パン酵母の研究.pdf", type: "pdf", mimeType: "application/pdf", url: "", thumbnailUrl: "", uploadedAt: "2026-12-01T00:00:00Z", usedIn: [] },
    { fileId: "a2", name: "配合表.xlsx", type: "document", mimeType: "", url: "", thumbnailUrl: "", uploadedAt: "2026-11-28T00:00:00Z", usedIn: [] },
    { fileId: "a3", name: "発酵温度.csv", type: "data", mimeType: "text/csv", url: "", thumbnailUrl: "", uploadedAt: "2026-11-25T00:00:00Z", usedIn: [] },
  ],
} as unknown as NonNullable<ChatAttachControl["mediaIndex"]>;

function attachControl(overrides: Partial<ChatAttachControl> = {}): ChatAttachControl {
  return {
    noteIndex: DEMO_NOTE_INDEX,
    mediaIndex: DEMO_MEDIA_INDEX,
    attachedNoteIds: [],
    attachedAssetIds: [],
    targetKey: "story",
    onAttachNote: (id) => console.info("[story] onAttachNote", id),
    onAttachAsset: (asset) => console.info("[story] onAttachAsset", asset),
    onUploadAsset: async (file) => {
      await new Promise((r) => setTimeout(r, 1500));
      return { fileId: "uploaded", entry: { name: file.name, type: "document" } as never };
    },
    ...overrides,
  };
}

/** `@` を打つと、ノート・ナレッジと並んで素材（PDF・Word・Excel・データ・URL）が候補に出る。素材の行は空色のアイコン */
export const MentionWithAssets: Story = {
  name: "@ の候補に素材が出ている",
  render: () => <WithScopeState initial="internal" attach={attachControl()} />,
  play: async ({ canvasElement }) => {
    const textarea = canvasElement.querySelector("textarea");
    if (!textarea) return;
    await userEvent.type(textarea, "この資料を要約して @");
  },
};

/** 文書を素材に入れている途中。チップに「入れています」が出て、その間は送信できない */
export const PuttingFile: Story = {
  name: "ファイルを入れている途中",
  render: () => <WithScopeState initial="internal" attach={attachControl()} />,
  play: async ({ canvasElement }) => {
    const textarea = canvasElement.querySelector("textarea");
    const input = canvasElement.querySelector<HTMLInputElement>('input[type="file"]');
    if (!textarea || !input) return;
    await userEvent.type(textarea, "この報告書の結論は？");
    await userEvent.upload(input, new File(["x"], "月例報告書.docx"));
  },
};
