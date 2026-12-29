// DocumentProvenancePanel（履歴タブ）のビジュアル確認用ストーリー
// #553 で追加された Wiki 成長操作の型ラベルと、取り込みソース（EditActivity.used）
// のチップ表示（成長タイムライン）を確認する。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { DocumentProvenancePanel, type ResolvedRevisionSource } from "./DocumentProvenancePanel";
import type { DocumentProvenance, RevisionSummary } from "./types";

const meta: Meta<typeof DocumentProvenancePanel> = {
  title: "Molecules/DocumentProvenancePanel",
  component: DocumentProvenancePanel,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "右レール「履歴」タブのリビジョンタイムライン。Wiki（Knowledge）では " +
          "ingest / merge / cross-update / 重複統合 / 再生成 / 洞察抽出 の各操作が " +
          "型付きで刻まれ、各操作が取り込んだソース（EditActivity.used）がチップとして並ぶ。" +
          "チップは resolveSource が openId を返した場合クリック可能（SidePeek で開く）。",
      },
    },
  },
  decorators: [
    (Story) => (
      <div style={{ width: 320, border: "1px solid var(--border, #e5e7eb)", borderRadius: 8 }}>
        <Story />
      </div>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof DocumentProvenancePanel>;

function summary(over: Partial<RevisionSummary> = {}): RevisionSummary {
  return {
    blocksAdded: 0,
    blocksRemoved: 0,
    blocksModified: 0,
    labelsChanged: [],
    provLinksAdded: 0,
    provLinksRemoved: 0,
    knowledgeLinksAdded: 0,
    knowledgeLinksRemoved: 0,
    ...over,
  };
}

/** wiki の典型的な成長履歴: ingest → merge → cross-update → 再生成 */
const growthProvenance: DocumentProvenance = {
  agents: [{ id: "agent_ai_claude", type: "ai", label: "claude-sonnet" }],
  activities: [
    {
      id: "edit_001", type: "wiki_ingest",
      startedAt: "2026-07-01T09:00:00Z", endedAt: "2026-07-01T09:00:00Z",
      wasAssociatedWith: "agent_ai_claude",
      used: ["note-anneal"],
    },
    {
      id: "edit_002", type: "wiki_merge",
      startedAt: "2026-07-03T10:00:00Z", endedAt: "2026-07-03T10:00:00Z",
      wasAssociatedWith: "agent_ai_claude",
      used: ["note-oxidation"],
    },
    {
      id: "edit_003", type: "wiki_cross_update",
      startedAt: "2026-07-05T11:00:00Z", endedAt: "2026-07-05T11:00:00Z",
      wasAssociatedWith: "agent_ai_claude",
      used: ["note-followup"],
    },
    {
      id: "edit_004", type: "wiki_regenerate",
      startedAt: "2026-07-08T12:00:00Z", endedAt: "2026-07-08T12:00:00Z",
      wasAssociatedWith: "agent_ai_claude",
      used: ["note-anneal", "note-oxidation", "pdf:paper-2026", "url:https://example.org/ref"],
    },
  ],
  revisions: [
    {
      id: "rev_001", savedAt: "2026-07-01T09:00:00Z",
      summary: summary({ blocksAdded: 5 }),
      contentHash: "aaa1", wasGeneratedBy: "edit_001",
    },
    {
      id: "rev_002", savedAt: "2026-07-03T10:00:00Z",
      summary: summary({ blocksAdded: 2, blocksModified: 3 }),
      contentHash: "bbb2", prevContentHash: "aaa1",
      wasDerivedFrom: "rev_001", wasGeneratedBy: "edit_002",
    },
    {
      id: "rev_003", savedAt: "2026-07-05T11:00:00Z",
      summary: summary({ blocksAdded: 1 }),
      contentHash: "ccc3", prevContentHash: "bbb2",
      wasDerivedFrom: "rev_002", wasGeneratedBy: "edit_003",
    },
    {
      id: "rev_004", savedAt: "2026-07-08T12:00:00Z",
      summary: summary({ blocksAdded: 4, blocksRemoved: 6, blocksModified: 2 }),
      contentHash: "ddd4", prevContentHash: "ccc3",
      wasDerivedFrom: "rev_003", wasGeneratedBy: "edit_004",
    },
  ],
};

const TITLES: Record<string, string> = {
  "note-anneal": "アニール実験メモ 650℃",
  "note-oxidation": "酸化耐性の追試",
  "note-followup": "追加考察: 粒界の影響",
};

const resolveSource = (id: string): ResolvedRevisionSource => {
  if (id.startsWith("pdf:")) return { label: id.slice(4), kind: "pdf" };
  if (id.startsWith("url:")) return { label: id.slice(4), kind: "url" };
  const title = TITLES[id];
  return title
    ? { label: title, kind: "note", openId: id }
    : { label: `${id.slice(0, 8)}…`, kind: "note" };
};

/** Wiki の成長タイムライン（型付き操作 + 取り込み元チップ） */
export const WikiGrowthTimeline: Story = {
  args: {
    provenance: growthProvenance,
    resolveSource,
    onOpenSource: (openId) => alert(`SidePeek open: ${openId}`),
  },
};

/** resolveSource 未指定（生 ID フォールバック表示） */
export const WithoutResolver: Story = {
  args: {
    provenance: growthProvenance,
  },
};

/** 人間編集のみ（従来のノート履歴。ソースチップは出ない） */
export const HumanEditsOnly: Story = {
  args: {
    provenance: {
      agents: [{ id: "agent_human", type: "human", label: "user", author: { name: "Ada", email: "ada@example.org" } }],
      activities: [
        {
          id: "edit_001", type: "human_edit",
          startedAt: "2026-07-10T09:00:00Z", endedAt: "2026-07-10T09:00:00Z",
          wasAssociatedWith: "agent_human",
        },
      ],
      revisions: [
        {
          id: "rev_001", savedAt: "2026-07-10T09:00:00Z",
          summary: summary({ blocksAdded: 3, labelsChanged: ["procedure"] }),
          contentHash: "eee5", wasGeneratedBy: "edit_001",
        },
      ],
    },
  },
};

/** 声で書いた・録音から入れた段落があるリビジョン（「声で 3 段落（うち AI が整えた 2）」） */
export const WithVoiceInputs: Story = {
  args: {
    provenance: {
      agents: [{ id: "agent_human", type: "human", label: "user" }],
      activities: [
        {
          id: "edit_001", type: "human_edit",
          startedAt: "2026-12-03T10:05:00Z", endedAt: "2026-12-03T10:05:00Z",
          wasAssociatedWith: "agent_human",
        },
      ],
      revisions: [
        {
          id: "rev_001", savedAt: "2026-12-03T10:05:00Z",
          summary: summary({
            blocksAdded: 3,
            voiceInputs: [
              { blockId: "b1", via: "live", spokenAt: "2026-12-03T10:01:00Z", tidiedByAi: true },
              { blockId: "b2", via: "live", spokenAt: "2026-12-03T10:02:00Z", tidiedByAi: true },
              { blockId: "b3", via: "recording", offsetMs: 312_000, sourceFileId: "f1" },
            ],
          }),
          contentHash: "fff6", wasGeneratedBy: "edit_001",
        },
      ],
    },
  },
};

/**
 * ナレッジのページを開いているとき: 履歴の上に「保守の操作」の節が付く。
 * そのページが関わった操作だけが並び、「取り消す」で戻せる（他のページの操作は出ない）
 */
export const WithMaintenanceSection: Story = {
  args: {
    ...WikiGrowthTimeline.args,
    maintenance: {
      wikiId: "w-anneal",
      binding: {
        runs: [
          {
            formatVersion: 1,
            id: "maint-run-20261005T010000Z-00000000-0000-4000-8000-000000000002",
            startedAt: "2026-10-05T01:00:00Z",
            trigger: "merge_topics",
            actor: { via: "app" },
            operations: [
              {
                id: "op-merge",
                kind: "merge_topics",
                startedAt: "2026-10-05T01:00:00Z",
                subject: { wikiId: "w-anneal", title: "焼きなましの条件" },
                related: [{ wikiId: "w-anneal-2", title: "アニール温度の目安", role: "absorbed" }],
                pages: [],
                flags: [],
                status: "applied",
              },
            ],
          },
          {
            // 別のページの操作（絞り込まれて出ない）
            formatVersion: 1,
            id: "maint-run-20261004T010000Z-00000000-0000-4000-8000-000000000001",
            startedAt: "2026-10-04T01:00:00Z",
            trigger: "regenerate",
            actor: { via: "app" },
            operations: [
              {
                id: "op-other",
                kind: "regenerate",
                startedAt: "2026-10-04T01:00:00Z",
                subject: { wikiId: "w-other", title: "別のページ" },
                related: [],
                pages: [],
                flags: [],
                status: "applied",
              },
            ],
          },
        ],
        states: new Map(),
        blockersOf: () => [],
        onUndo: () => {},
        undoingKey: null,
        loading: false,
        hasMore: false,
        unreadableCount: 0,
        onLoadMore: () => {},
        ensureLoaded: () => {},
      },
    },
  },
};

/** 履歴なし（空状態） */
export const Empty: Story = {
  args: { provenance: null },
};

/**
 * 細い幅（右パネルの下限付近）。版の ID と日時が詰まらず、収まらないときは日時が
 * 次の行へ落ちる（日時自体は 1 行のまま）。
 */
export const NarrowWidth: Story = {
  args: HumanEditsOnly.args,
  decorators: [
    (Story) => (
      <div style={{ width: 190, border: "1px dashed var(--border, #e5e7eb)", borderRadius: 8 }}>
        <Story />
      </div>
    ),
  ],
};

/** 版と自動の控えが混ざった履歴。控えの行は版より控えめ */
export const WithCheckpoints: Story = {
  args: {
    provenance: growthProvenance,
    snapshots: [{ id: "s1", noteId: "n", version: 1, label: "提出版", savedAt: "2026-07-02T09:00:00Z", contentHash: "a" }],
    checkpoints: [
      { id: "c1", noteId: "n", contentAt: new Date().toISOString(), takenAt: new Date().toISOString(), contentHash: "b", reason: "before_removal" },
      { id: "c2", noteId: "n", contentAt: "2026-07-01T12:00:00Z", takenAt: "2026-07-01T12:00:00Z", contentHash: "c" },
    ],
    onOpenCheckpoint: () => {},
    onRestoreCheckpoint: () => {},
  },
};
