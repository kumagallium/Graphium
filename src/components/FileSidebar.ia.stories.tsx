// 左サイドバーの情報アーキテクチャ（IA）見直し用ストーリー
// - Current: 現状の FileSidebar
// - Proposed: 新 IA（ノート→ナレッジ → 区切り → 素材→ラベル / Skill はフッターへ）
//
// 本ストーリーは Storybook 上での視覚合意用。確定したら FileSidebar.tsx に反映する。

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Image, FileText as FileTextIcon, FileText, Video, Volume2, Link, StickyNote, Bot, History,
  PanelLeftClose, Trash2, Settings as SettingsIcon, Wrench, Scissors, ArrowRight,
  ChevronDown, ChevronRight, Table, Folder,
} from "lucide-react";
import { FileSidebar } from "./FileSidebar";
import { BrandLockup } from "../ui/brand-lockup";
import { StandaloneChatNav } from "../features/standalone-chat/StandaloneChatNav";
import { FolderTree } from "../features/note-context/FolderTree";
import { CollapsibleSection } from "./CollapsibleSection";
import { StepsHubView } from "../features/network-graph/StepsHubView";
import { NOTE_INDEX as STEPS_NOTE_INDEX, PROCESS_INDEX as STEPS_PROCESS_INDEX } from "../features/network-graph/StepsHubView.fixtures";
import { type RecentNote } from "../features/navigation";
import type { GraphiumIndex } from "../features/navigation/index-file";
import type { MediaIndex, MediaType } from "../features/asset-browser";
import { useT, getDisplayLabelName, LocaleProvider, syncLocale, type Locale } from "../i18n";
import "../app.css";

// ── モックデータ ─────────────────────────────────────────

const now = new Date();
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();

const MOCK_RECENT: RecentNote[] = [
  { noteId: "n1", title: "低温度差で相変態を観察したメモ", lastAccessedAt: hoursAgo(2) },
  { noteId: "n2", title: "微量置換で格子定数を変える試み", lastAccessedAt: hoursAgo(5) },
  { noteId: "n3", title: "ゼーベック係数の温度依存性", lastAccessedAt: daysAgo(1) },
];

const MOCK_INDEX: GraphiumIndex = {
  version: 1,
  updatedAt: now.toISOString(),
  notes: [
    {
      noteId: "n1", title: "低温度差で相変態を観察したメモ",
      modifiedAt: hoursAgo(2), createdAt: daysAgo(14),
      headings: [],
      labels: [
        { blockId: "b1", label: "procedure", preview: "降温プロトコル" },
        { blockId: "b2", label: "material", preview: "Bi2Te3 薄膜" },
        { blockId: "b3", label: "result", preview: "相変態を確認" },
      ],
      outgoingLinks: [],
    },
    {
      noteId: "n2", title: "微量置換で格子定数を変える試み",
      modifiedAt: hoursAgo(5), createdAt: daysAgo(20),
      headings: [],
      labels: [
        { blockId: "b4", label: "material", preview: "Sb 0.1at% 置換" },
        { blockId: "b5", label: "attribute", preview: "格子定数: 10.47 Å" },
      ],
      outgoingLinks: [],
    },
    {
      noteId: "n3", title: "ゼーベック係数の温度依存性",
      modifiedAt: daysAgo(1), createdAt: daysAgo(10),
      headings: [],
      labels: [
        { blockId: "b6", label: "result", preview: "300 K で 180 µV/K" },
        { blockId: "b7", label: "tool", preview: "ZEM-3" },
      ],
      outgoingLinks: [],
    },
  ],
};

const MOCK_MEDIA: MediaIndex = {
  version: 1,
  updatedAt: now.toISOString(),
  media: [
    ...Array.from({ length: 8 }, (_, i) => ({
      fileId: `img-${i}`, name: `image-${i}.png`, type: "image" as const,
      mimeType: "image/png", url: "", thumbnailUrl: "", uploadedAt: now.toISOString(), usedIn: [],
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      fileId: `pdf-${i}`, name: `paper-${i}.pdf`, type: "pdf" as const,
      mimeType: "application/pdf", url: "", thumbnailUrl: "", uploadedAt: now.toISOString(), usedIn: [],
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      fileId: `url-${i}`, name: `link-${i}`, type: "url" as const,
      mimeType: "text/uri-list", url: "", thumbnailUrl: "", uploadedAt: now.toISOString(), usedIn: [],
    })),
  ],
};

const COMMON_PROPS = {
  activeFileId: null,
  onSelect: () => {},
  onNewNote: () => {},
  onRefresh: () => {},
  onShowReleaseNotes: () => {},
  onShowSettings: () => {},
  agentConfigured: true,
  recentNotes: MOCK_RECENT,
  onShowNoteList: () => {},
  mediaIndex: MOCK_MEDIA,
  onShowAssetGallery: (_type: MediaType) => {},
  noteIndex: MOCK_INDEX,
  onShowLabelGallery: (_label: string) => {},
  activeAssetType: null,
  activeLabel: null,
  filesLoading: false,
  memoCount: 0,
  onShowMemos: () => {},
  memosActive: false,
  wikiCounts: { summary: 9, claim: 14, atom: 3, synthesis: 4 },
  showAtomLayer: true,
  onShowWikiList: (_kind: import("../lib/document-types").WikiKind) => {},
  activeWikiKind: null,
  aiAvailable: true,
  skillCount: 2,
  onShowSkillList: () => {},
  skillActive: false,
  onShowTrash: () => {},
  onShowGlobalGraph: () => {},
  onAskHowTo: () => {},
  trashActive: false,
  trashCount: 0,
} as const;

// ── 提案版 FileSidebar（IA 見直し版） ─────────────────────────
//
// 違い:
//   1) 並び: 最近のノート → メモ → ナレッジ → ─── → 素材 → ラベル
//   2) 改名: "データ" → "素材"
//   3) 視覚区切り: ドキュメント本体（脳の中身）と入口（網を辿る）の間に divider
//   4) Skill: ナレッジセクションから外し、フッター（メタ）に移動
//   5) ヘッダー: Quick Memo（プライマリ）+ New Note（セカンダリ）を 2 段で配置
//   6) メモ: 素材から独立させ、ノートと同列の第一級セクションに昇格

const LABEL_HEX: Record<string, string> = {
  procedure: "#5b8fb9",
  material: "#4B7A52",
  tool: "#c08b3e",
  attribute: "#c08b3e",
  result: "#c26356",
};

const MEDIA_NAV_ITEMS: { type: MediaType; icon: ReactNode }[] = [
  { type: "image", icon: <Image size={14} /> },
  { type: "pdf", icon: <FileText size={14} /> },
  { type: "video", icon: <Video size={14} /> },
  { type: "audio", icon: <Volume2 size={14} /> },
  { type: "url", icon: <Link size={14} /> },
];

function ProposedFileSidebar(props: typeof COMMON_PROPS) {
  const t = useT();
  const {
    recentNotes, activeFileId, onSelect, onShowNoteList, filesLoading,
    mediaIndex, onShowAssetGallery, activeAssetType,
    memoCount, onShowMemos, memosActive,
    noteIndex, onShowLabelGallery, activeLabel,
    wikiCounts, onShowWikiList, activeWikiKind,
    skillCount, onShowSkillList, skillActive,
    onNewNote, onShowSettings, onShowReleaseNotes,
    onShowTrash, trashActive, trashCount,
    agentConfigured, aiAvailable,
  } = props;

  const mediaCounts = useMemo(() => {
    const acc: Record<MediaType, number> = { image: 0, pdf: 0, video: 0, audio: 0, url: 0, document: 0, data: 0, memo: 0, conversation: 0, other: 0 };
    for (const m of mediaIndex?.media ?? []) acc[m.type] = (acc[m.type] ?? 0) + 1;
    return acc;
  }, [mediaIndex]);

  const dataCount = (mediaCounts.image ?? 0) + (mediaCounts.pdf ?? 0)
    + (mediaCounts.video ?? 0) + (mediaCounts.audio ?? 0) + (mediaCounts.url ?? 0);

  const wikiTotalCount = (wikiCounts?.summary ?? 0) + (wikiCounts?.claim ?? 0)
    + (wikiCounts?.atom ?? 0) + (wikiCounts?.synthesis ?? 0);

  const labelCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of noteIndex?.notes ?? []) {
      for (const l of note.labels) map.set(l.label, (map.get(l.label) ?? 0) + 1);
    }
    return map;
  }, [noteIndex]);

  return (
    <aside className="w-full md:w-64 shrink-0 border-r border-sidebar-border bg-sidebar-background flex flex-col h-full">
      {/* ヘッダー */}
      <div className="p-4 border-b border-sidebar-border">
        <div className="flex items-center justify-between mb-3">
          <BrandLockup className="h-7" />
          <button title="collapse" className="text-muted-foreground hover:text-foreground transition-colors">
            <PanelLeftClose size={14} />
          </button>
        </div>
        <button
          onClick={onNewNote}
          className="w-full text-left rounded-lg px-3 py-1.5 text-sm font-medium border border-sidebar-border text-sidebar-foreground/85 bg-transparent hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
        >
          {t("sidebar.newNote")}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-2">
        {/* ── ① ノート（見出し風リンク） ── */}
        <button
          onClick={onShowNoteList}
          className="w-full flex items-center gap-1 px-4 pt-2 pb-1 text-xs font-semibold text-sidebar-foreground/40 hover:text-sidebar-foreground/70 transition-colors"
        >
          <span className="shrink-0 -ml-0.5" aria-hidden>
            <ArrowRight size={12} />
          </span>
          <span className="flex-1 text-left">{t("nav.notes")}</span>
          <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">{recentNotes.length}</span>
        </button>

        {/* ── ①' メモ（見出し風リンク） — ノートと同列 ── */}
        <button
          onClick={onShowMemos}
          className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 mb-1.5 text-xs font-semibold transition-colors ${
            memosActive
              ? "text-primary"
              : "text-sidebar-foreground/40 hover:text-sidebar-foreground/70"
          }`}
        >
          <span className="shrink-0 -ml-0.5" aria-hidden>
            <ArrowRight size={12} />
          </span>
          <span className="flex-1 text-left">{t("memo.title")}</span>
          {memoCount > 0 && (
            <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">{memoCount}</span>
          )}
        </button>

        {/* ── ② ナレッジ（AI が編む脳） — Notes の直下に昇格 ── */}
        <CollapsibleSection
          storageKey="proposal-knowledge"
          title={t("sidebar.knowledge")}
          defaultOpen={true}
          count={wikiTotalCount}
        >
          {(["summary", "claim", "atom", "synthesis"] as const).map((kind) => {
            const count = wikiCounts?.[kind] ?? 0;
            const label =
              kind === "summary" ? t("wikiList.kindSummary")
              : kind === "claim" ? t("wikiList.kindClaim")
              : kind === "atom" ? t("wikiList.kindAtom")
              : t("wikiList.kindSynthesis");
            const isExp = kind === "atom" || kind === "synthesis";
            return (
              <button
                key={kind}
                onClick={() => onShowWikiList(kind)}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                  activeWikiKind === kind
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                }`}
              >
                <span className="text-muted-foreground shrink-0"><Bot size={14} /></span>
                <span className="flex-1 text-left flex items-center gap-1.5">
                  {label}
                  {isExp && (
                    <span className="text-[9px] uppercase tracking-wide text-muted-foreground/70 border border-muted-foreground/30 rounded px-1 py-px">
                      exp
                    </span>
                  )}
                </span>
                {count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
              </button>
            );
          })}
          {/* Log / Health（現状実装と同じ位置） */}
          <div className="flex items-center gap-1 px-2 pt-1">
            <button
              title="Activity Log"
              aria-label="Activity Log"
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
            >
              <History size={12} />
              <span>Log</span>
            </button>
            <button
              title="Upkeep"
              aria-label="Upkeep"
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1 rounded text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground transition-colors"
            >
              <Scissors size={12} />
              <span>Upkeep</span>
            </button>
          </div>
        </CollapsibleSection>

        {/* ── divider（脳の中身 / 入口 の区切り、見出し無し） ── */}
        <div className="mx-4 my-3 border-t border-sidebar-border/50" aria-hidden />

        {/* ── ③ 素材（旧: データ） ── */}
        <CollapsibleSection
          storageKey="proposal-materials"
          title="素材"
          defaultOpen={true}
          count={dataCount}
        >
          {MEDIA_NAV_ITEMS.map(({ type, icon }) => {
            const count = mediaCounts[type] ?? 0;
            return (
              <button
                key={type}
                onClick={() => onShowAssetGallery(type)}
                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                  activeAssetType === type
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                }`}
              >
                <span className="text-muted-foreground shrink-0">{icon}</span>
                <span className="flex-1 text-left">{t(`asset.type.${type}`)}</span>
                {count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
              </button>
            );
          })}
        </CollapsibleSection>

        {/* ── ④ ラベル ── */}
        {labelCounts.size > 0 && (
          <CollapsibleSection
            storageKey="proposal-labels"
            title={t("label.section")}
            defaultOpen={true}
            count={labelCounts.size}
          >
            {[...labelCounts.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([label, count]) => {
                const color = LABEL_HEX[label] ?? "#8fa394";
                return (
                  <button
                    key={label}
                    onClick={() => onShowLabelGallery(label)}
                    className={`w-full flex items-center gap-2 px-2 py-1 rounded text-sm transition-colors ${
                      activeLabel === label
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    }`}
                  >
                    <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                    <span className="flex-1 text-left truncate">{getDisplayLabelName(label)}</span>
                    <span className="text-xs text-muted-foreground">{count}</span>
                  </button>
                );
              })}
          </CollapsibleSection>
        )}
      </div>

      {/* ── フッター（メタ群） ── */}
      <div className="p-2 border-t border-sidebar-border space-y-0.5">
        {/* Skill はナレッジから移動 */}
        <button
          onClick={onShowSkillList}
          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors ${
            skillActive
              ? "text-primary font-semibold bg-sidebar-accent/40"
              : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50"
          }`}
        >
          <Wrench size={12} className="shrink-0" />
          <span className="flex-1 text-left">Skill</span>
          {skillCount > 0 && <span className="text-xs">{skillCount}</span>}
        </button>
        <button
          onClick={onShowSettings}
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50 transition-colors"
        >
          <SettingsIcon size={12} className="shrink-0" />
          <span className="flex-1 text-left">{t("common.settings")}</span>
          {aiAvailable && (agentConfigured ? (
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
          ) : (
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-orange-400" />
          ))}
        </button>
        {onShowTrash && (
          <button
            onClick={onShowTrash}
            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors ${
              trashActive
                ? "text-primary font-semibold bg-sidebar-accent/40"
                : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50"
            }`}
          >
            <Trash2 size={12} className="shrink-0" />
            <span className="flex-1 text-left">{t("nav.trashAndArchive")}</span>
            {trashCount > 0 && <span className="text-xs">{trashCount}</span>}
          </button>
        )}
        <button
          onClick={onShowReleaseNotes}
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50 transition-colors"
        >
          <History size={12} className="shrink-0" />
          <span className="flex-1 text-left">{t("sidebar.releaseNotes")}</span>
        </button>
      </div>
    </aside>
  );
}

// ── ストーリー ─────────────────────────────────────────

const meta: Meta = {
  title: "Components/FileSidebar IA Proposal",
  excludeStories: ["TABS_COMPARISON_PROPS"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "左サイドバーの情報アーキテクチャ見直し案。Current（現状）と Proposed（提案）を比較する。",
      },
    },
  },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <Story />
      </LocaleProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj;

export const Current: Story = {
  name: "現状",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar {...COMMON_PROPS} />
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">現状の構造</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>最近のノート</li>
          <li>データ（素材）</li>
          <li>ラベル</li>
          <li>ナレッジ（Skill を内包）</li>
        </ol>
        <p className="mt-4 text-xs">
          フラットな縦並び。ノート本体と入口（ラベル・素材）が混在し、Skill は AI の中。
        </p>
      </div>
    </div>
  ),
};

/** チャットのタブの見本用の会話一覧 */
const CHAT_SUMMARIES = [
  { id: "a", title: "発酵の温度について", firstQuestion: "発酵の温度は？", messageCount: 4, modifiedAt: hoursAgo(1) },
  { id: "b", title: "焼き色を濃くするには", firstQuestion: "焼き色", messageCount: 2, modifiedAt: daysAgo(1) },
  { id: "c", title: "加水率の決め方", firstQuestion: "加水率", messageCount: 6, modifiedAt: daysAgo(4) },
];

export const ChatTab: Story = {
  name: "チャットのタブ（4 つ目）",
  parameters: {
    docs: {
      description: {
        story:
          "会話一覧（chatNav）を渡すと、チャットが ノート / ナレッジ / 素材 に並ぶ 4 つ目のタブになり、上段のチャットの行は消える。チャット画面を開くとタブもチャットに追従する。モバイルの Sheet では渡さないので、従来どおり上段の行。",
      },
    },
  },
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar
        {...COMMON_PROPS}
        onOpenSearch={() => {}}
        onOpenIntake={() => {}}
        onShowChatList={() => {}}
        chatActive
        chatCount={CHAT_SUMMARIES.length}
        chatNav={<StandaloneChatNav chats={CHAT_SUMMARIES} activeChatId="a" onSelect={() => {}} onNew={() => {}} onDelete={() => {}} />}
      />
    </div>
  ),
};

export const NoAiConfigured: Story = {
  name: "AI 未登録（ナレッジ/スキル非表示）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar
        {...COMMON_PROPS}
        agentConfigured={false}
        wikiCounts={{ summary: 0, claim: 0, atom: 0, synthesis: 0 }}
        skillCount={0}
      />
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">AI モデル未登録時</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>ナレッジセクション非表示（wiki データも空の場合）</li>
          <li>スキル非表示</li>
          <li>設定に橙ドット（AI 未設定の導線）だけ残る</li>
        </ol>
        <p className="mt-4 text-xs">
          既存の wiki データが残っている場合（wikiCounts &gt; 0）はナレッジセクションを
          閲覧用に維持する（データ喪失に見せないため）。
        </p>
      </div>
    </div>
  ),
};

export const InsightsHidden: Story = {
  name: "洞察を隠した状態（features.insights OFF）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar
        {...COMMON_PROPS}
        defaultTab="knowledge"
        showAtomLayer={false}
      />
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">設定「洞察を使う」OFF</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>ナレッジの Atom 行が消え、合計件数からも除かれる</li>
          <li>作成済みの Atom ファイル自体は削除されない（再度 ON で復帰）</li>
        </ol>
        <p className="mt-4 text-xs">
          COMMON_PROPS の wikiCounts.atom は 3 のまま渡しているが、行としては出ない。
        </p>
      </div>
    </div>
  ),
};

export const WithTopics: Story = {
  name: "話題あり（話題 / 要約 / 知見 / 洞察の 4 種類）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar
        {...COMMON_PROPS}
        defaultTab="knowledge"
        wikiCounts={{ summary: 9, claim: 14, atom: 3, synthesis: 4, topic: 6 }}
      />
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">話題（topic）導入後</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>ナレッジ行の先頭に 話題 が追加される（話題 → 要約 → 知見 → 洞察）</li>
          <li>要約（summary）の並び・ラベル・表示位置はこの PR では変更しない（生成停止は別 PR）</li>
        </ol>
      </div>
    </div>
  ),
};

export const WikiLintBadge: Story = {
  name: "点検に「見てほしいことがある」印",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar
        {...COMMON_PROPS}
        defaultTab="knowledge"
        onShowWikiLog={() => {}}
        onShowWikiLint={() => {}}
        wikiLintBadge={{ count: 4, hasError: true }}
      />
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">点検ボタンの件数バッジ</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>最後の点検が見つけた「手当ての要る」件数（自動アーカイブ済みを除く）を出す</li>
          <li>矛盾（error）を含むときだけセマンティックな error 色、それ以外は通常の件数バッジと同じ見え方</li>
          <li>点検画面を開くと消える。次に新しく見つかったときだけまた出る</li>
          <li>0 件のときは何も出さない（段階的開示）</li>
        </ol>
      </div>
    </div>
  ),
};

// サイドバーの「起動中」表示はデスクトップ版だけのもので、判定は platform.ts の
// isTauri() がモジュール直呼びで行う。Storybook で見るには Tauri の注入ポイントを
// 差し込むしかないので、描画前に立てて、ストーリーを離れたら必ず戻す。
function WithFakeTauri({ children }: { children: ReactNode }) {
  const w = window as unknown as Record<string, unknown>;
  if (!("__TAURI_INTERNALS__" in w)) w.__TAURI_INTERNALS__ = {};
  useEffect(() => () => { delete w.__TAURI_INTERNALS__; }, [w]);
  return <>{children}</>;
}

export const BackendStarting: Story = {
  name: "起動中（バックエンド待ち）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <WithFakeTauri>
        <FileSidebar {...COMMON_PROPS} defaultTab="knowledge" aiAvailable={null} />
      </WithFakeTauri>
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">デスクトップ版の起動直後</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>ナレッジセクションは出したまま（判定が付いても場所が動かない）</li>
          <li>中身は「バックエンドを起動しています…」</li>
          <li>設定の点は灰色で脈動（緑/橙に色が変わる）</li>
        </ol>
        <p className="mt-4 text-xs">
          以前はここで web 版向けの「デスクトップ版を入手」が数秒出ていた。
          デスクトップアプリの中でデスクトップ版を勧める矛盾した表示だった。
        </p>
      </div>
    </div>
  ),
};

export const Proposed: Story = {
  name: "提案（IA見直し）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <ProposedFileSidebar {...COMMON_PROPS} />
      <div className="flex-1 p-8 text-sm text-muted-foreground">
        <h2 className="text-base font-semibold mb-2">提案の構造</h2>
        <ol className="list-decimal list-inside space-y-1">
          <li>最近のノート（自分が書く脳）</li>
          <li>ナレッジ（AI が編む脳）— Notes 直下に昇格</li>
          <li>── divider（区切り線のみ・見出しなし）──</li>
          <li>素材（旧: データ）</li>
          <li>ラベル</li>
        </ol>
        <p className="mt-4 text-xs">
          フッターに Skill / 設定 / ゴミ箱 / Release Notes を集約（メタ群）。
        </p>
        <p className="mt-2 text-xs">
          砂時計：素材 → ノート → ラベル(bottleneck) → ナレッジ。UI は頻度順、概念は別軸として保持。
        </p>
      </div>
    </div>
  ),
};

export const SideBySide: Story = {
  name: "並列比較",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <div className="flex flex-col border-r-2 border-amber-200">
        <div className="px-3 py-1.5 bg-amber-50 text-[11px] font-semibold text-amber-900 border-b">CURRENT</div>
        <div className="flex-1 flex">
          <FileSidebar {...COMMON_PROPS} />
        </div>
      </div>
      <div className="flex flex-col">
        <div className="px-3 py-1.5 bg-emerald-50 text-[11px] font-semibold text-emerald-900 border-b">PROPOSED</div>
        <div className="flex-1 flex">
          <ProposedFileSidebar {...COMMON_PROPS} />
        </div>
      </div>
    </div>
  ),
};

// ── フォルダ入り（現行ベース・feat/folder-tree） ─────────────
//
// noteContexts を「フォルダ」として見せるセクションを、ノート見出しの直下に挟んだ姿。
// 現行の実物（左）と、導入後の初期状態（中央: 畳み）・使用中（右: 展開）を並べ、
// 左ナビのゴチャつきがどれだけ増えるかを判断する。確定したら FileSidebar.tsx に反映する。
// 件数は左の実物（MOCK_INDEX = 3 ノート）と矛盾しないよう合わせてある。

const FOLDER_DEMO = [
  { value: "プロジェクトA/実験シリーズ1", count: 1 },
  { value: "プロジェクトA/実験シリーズ2", count: 1 },
  { value: "材料X", count: 1 },
];

function HeadingLink({ label, count, mb }: { label: string; count?: number; mb?: boolean }) {
  return (
    <div className={`w-full flex items-center gap-1 px-4 pt-2 pb-1 ${mb ? "mb-1.5 " : ""}text-xs font-semibold text-sidebar-foreground/40`}>
      <span className="shrink-0 -ml-0.5" aria-hidden><ArrowRight size={12} /></span>
      <span className="flex-1 text-left">{label}</span>
      {typeof count === "number" && count > 0 && (
        <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">{count}</span>
      )}
    </div>
  );
}

function StaticSectionHeader({ title, count, open }: { title: string; count?: number; open: boolean }) {
  return (
    <div className="w-full flex items-center gap-1 text-xs font-semibold text-sidebar-foreground/40 mb-1.5">
      <span className="shrink-0 -ml-0.5">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
      <span className="flex-1 text-left">{title}</span>
      {typeof count === "number" && count > 0 && (
        <span className="text-xs text-muted-foreground/70 font-normal">{count}</span>
      )}
    </div>
  );
}

function ItemRow({ icon, label, count }: { icon: ReactNode; label: string; count?: number }) {
  return (
    <div className="w-full flex items-center gap-2 px-2 py-1 rounded text-sm text-sidebar-foreground/70">
      <span className="text-muted-foreground shrink-0">{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {typeof count === "number" && count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
    </div>
  );
}

function FooterRow({ icon, label, count, dot }: { icon: ReactNode; label: string; count?: number; dot?: boolean }) {
  return (
    <div className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-muted-foreground">
      <span className="shrink-0">{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {typeof count === "number" && count > 0 && <span className="text-xs">{count}</span>}
      {dot && <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />}
    </div>
  );
}

function MockCurrentWithFolders({ folderOpen, folderSelected = null }: { folderOpen: boolean; folderSelected?: string | null }) {
  const t = useT();
  return (
    <aside className="w-full md:w-64 shrink-0 border-r border-sidebar-border bg-sidebar-background flex flex-col h-full">
      <div className="p-4 border-b border-sidebar-border">
        <div className="flex items-center justify-between mb-3">
          <BrandLockup className="h-7" />
          <PanelLeftClose size={14} className="text-muted-foreground" />
        </div>
        {/* 実物（COMMON_PROPS）は onNewMemo 無しなので「＋ノート」のみ。条件を揃える */}
        <div className="w-full text-left rounded-lg px-3 py-1.5 text-sm font-medium border border-sidebar-border text-sidebar-foreground/85">
          {t("sidebar.newNote")}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-2">
        <HeadingLink label={t("nav.notes")} count={3} />

        {/* ★ 新設: フォルダ（ノート直下）。実体は noteContexts */}
        <div className="px-4 pt-2 pb-1">
          <StaticSectionHeader title={t("nav.folders")} count={3} open={folderOpen} />
          {folderOpen && (
            <FolderTree
              folders={FOLDER_DEMO}
              unfiledCount={0}
              selected={folderSelected}
              onSelectFolder={() => {}}
              onSelectUnfiled={() => {}}
              onCreateFolder={() => {}}
            />
          )}
        </div>

        <HeadingLink label={t("memo.title")} mb />

        {/* ナレッジは実物の初期状態（defaultOpen=false）に合わせて畳みで描く */}
        <div className="px-4 pt-2 pb-1">
          <StaticSectionHeader title={t("sidebar.knowledge")} count={26} open={false} />
        </div>

        <div className="mx-4 my-3 border-t border-sidebar-border/50" aria-hidden />

        <div className="px-4 pt-2 pb-1">
          <StaticSectionHeader title={t("asset.dataSection")} count={14} open />
          <div className="space-y-0.5">
            <ItemRow icon={<Image size={14} />} label={t("asset.type.image")} count={8} />
            <ItemRow icon={<FileText size={14} />} label={t("asset.type.document")} count={2} />
            <ItemRow icon={<Table size={14} />} label={t("asset.type.data")} />
            <ItemRow icon={<Video size={14} />} label={t("asset.type.video")} />
            <ItemRow icon={<Volume2 size={14} />} label={t("asset.type.audio")} />
            <ItemRow icon={<Link size={14} />} label={t("asset.type.url")} count={4} />
          </div>
        </div>

        <div className="px-4 pt-2 pb-1">
          <StaticSectionHeader title={t("label.section")} count={5} open />
          <div className="space-y-0.5">
            {([["material", 2], ["result", 2], ["procedure", 1], ["attribute", 1], ["tool", 1]] as const).map(([label, count]) => (
              <div key={label} className="w-full flex items-center gap-2 px-2 py-1 rounded text-sm text-sidebar-foreground/70">
                <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: LABEL_HEX[label] ?? "#8fa394" }} />
                <span className="flex-1 text-left truncate">{getDisplayLabelName(label)}</span>
                <span className="text-xs text-muted-foreground">{count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="p-2 border-t border-sidebar-border space-y-0.5">
        <FooterRow icon={<Wrench size={12} />} label={t("sidebar.skill")} count={2} />
        <FooterRow icon={<SettingsIcon size={12} />} label={t("common.settings")} dot />
        <FooterRow icon={<Trash2 size={12} />} label={t("nav.trashAndArchive")} />
        <FooterRow icon={<History size={12} />} label={t("sidebar.releaseNotes")} />
      </div>
    </aside>
  );
}

export const ProposedFolders: Story = {
  name: "フォルダ入り（現行ベース比較）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }} className="overflow-x-auto">
      <div className="flex flex-col border-r-2 border-amber-200 shrink-0">
        <div className="px-3 py-1.5 bg-amber-50 text-[11px] font-semibold text-amber-900 border-b">現行</div>
        <div className="flex-1 flex min-h-0">
          <FileSidebar {...COMMON_PROPS} />
        </div>
      </div>
      <div className="flex flex-col border-r-2 border-emerald-200 shrink-0">
        <div className="px-3 py-1.5 bg-emerald-50 text-[11px] font-semibold text-emerald-900 border-b">フォルダ入り・初期（畳み）</div>
        <div className="flex-1 flex min-h-0">
          <MockCurrentWithFolders folderOpen={false} />
        </div>
      </div>
      <div className="flex flex-col shrink-0">
        <div className="px-3 py-1.5 bg-emerald-50 text-[11px] font-semibold text-emerald-900 border-b">フォルダ入り・使用中（展開）</div>
        <div className="flex-1 flex min-h-0">
          <MockCurrentWithFolders folderOpen folderSelected="プロジェクトA/実験シリーズ1" />
        </div>
      </div>
      <div className="flex-1 p-6 text-xs text-muted-foreground min-w-[200px] space-y-2">
        <p className="text-sm font-semibold text-foreground">フォルダはノート直下・初期は畳み</p>
        <p>初期状態（中央）で増えるのは「フォルダ」ヘッダ 1 行だけ。開閉は localStorage に永続化する（既存 CollapsibleSection と同じ仕組み）。</p>
        <p>実体は noteContexts なので、運用をやめてセクションを消してもタグ・一覧・グラフは元のまま（データ影響なし）。</p>
        <p>件数は左の実物（3 ノート）と整合させてある: 実験シリーズ1 に 1 件・実験シリーズ2 に 1 件・材料X に 1 件。</p>
      </div>
    </div>
  ),
};

// ── IA 第 2 ラウンド: 「見方の重複」をどう束ねるか ─────────────
//
// ユーザー指摘（2026-08-31）: すべてのノート / フォルダ / プロセス / メモ は
// どれも「同じノート集合の見方違い」で、4 行が対等に並んでいて関係が読めない。
// フォルダ導入で行が 1 つ増えたのを機に、束ね方を 3 案で比べる。
//
// 判断材料にしたいのは「1 行あたりの意味の重さ」と「初見で関係が読めるか」。

/** 案の説明を右側に出す共通の枠 */
function CaseNote({ title, points }: { title: string; points: string[] }) {
  return (
    <div className="flex-1 p-6 text-xs text-muted-foreground min-w-[220px] space-y-2">
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {points.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

/** サイドバーの外枠（ヘッダ・フッタは共通） */
function MockShell({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <aside className="w-full md:w-64 shrink-0 border-r border-sidebar-border bg-sidebar-background flex flex-col h-full">
      <div className="p-4 border-b border-sidebar-border">
        <div className="flex items-center justify-between mb-3">
          <BrandLockup className="h-7" />
          <PanelLeftClose size={14} className="text-muted-foreground" />
        </div>
        <div className="w-full text-left rounded-lg px-3 py-1.5 text-sm font-medium border border-sidebar-border text-sidebar-foreground/85">
          {t("sidebar.newNote")}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto pb-2">{children}</div>
      <div className="p-2 border-t border-sidebar-border space-y-0.5">
        <FooterRow icon={<Wrench size={12} />} label={t("sidebar.skill")} count={2} />
        <FooterRow icon={<SettingsIcon size={12} />} label={t("common.settings")} dot />
        <FooterRow icon={<Trash2 size={12} />} label={t("nav.trashAndArchive")} />
      </div>
    </aside>
  );
}

/** 共通の下半分（ナレッジ・素材・ラベル）— どの案でも変えない */
function LowerSections() {
  const t = useT();
  return (
    <>
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("sidebar.knowledge")} count={26} open={false} />
      </div>
      <div className="mx-4 my-3 border-t border-sidebar-border/50" aria-hidden />
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("asset.dataSection")} count={14} open={false} />
      </div>
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("label.section")} count={5} open={false} />
      </div>
    </>
  );
}

/** 案 A: 現状（フォルダを足しただけ） */
function CaseCurrent() {
  const t = useT();
  return (
    <MockShell>
      <HeadingLink label={t("nav.noteList")} count={7} />
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("nav.folders")} count={3} open />
        <div className="space-y-0.5">
          <ItemRow icon={<Folder size={14} />} label="Sourdough" count={5} />
          <ItemRow icon={<Folder size={14} />} label="Kiln study" count={1} />
          <ItemRow icon={<FileTextIcon size={14} />} label={t("nav.unfiled")} count={1} />
        </div>
      </div>
      <HeadingLink label={t("process.title")} count={4} />
      <HeadingLink label={t("memo.title")} count={1} mb />
      <LowerSections />
    </MockShell>
  );
}

/** 案 B: ノートの下に見方をぶら下げる（1 つの入口に集約） */
function CaseNested() {
  const t = useT();
  return (
    <MockShell>
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("nav.noteList")} count={7} open />
        <div className="space-y-0.5">
          <ItemRow icon={<Folder size={14} />} label="Sourdough" count={5} />
          <ItemRow icon={<Folder size={14} />} label="Kiln study" count={1} />
          <ItemRow icon={<FileTextIcon size={14} />} label={t("nav.unfiled")} count={1} />
          <div className="pt-1 mt-1 border-t border-sidebar-border/40 space-y-0.5">
            <ItemRow icon={<ArrowRight size={13} />} label={t("process.title")} count={4} />
            <ItemRow icon={<ArrowRight size={13} />} label={t("memo.title")} count={1} />
          </div>
        </div>
      </div>
      <LowerSections />
    </MockShell>
  );
}

/** 案 C: フォルダだけノート直下に入れ、プロセス・メモはフッタのメタ群へ移す */
function CaseDemoted() {
  const t = useT();
  return (
    <MockShell>
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("nav.noteList")} count={7} open />
        <div className="space-y-0.5">
          <ItemRow icon={<Folder size={14} />} label="Sourdough" count={5} />
          <ItemRow icon={<Folder size={14} />} label="Kiln study" count={1} />
          <ItemRow icon={<FileTextIcon size={14} />} label={t("nav.unfiled")} count={1} />
        </div>
      </div>
      <LowerSections />
      <div className="mx-4 my-3 border-t border-sidebar-border/50" aria-hidden />
      <div className="px-2 space-y-0.5">
        <FooterRow icon={<ArrowRight size={12} />} label={t("process.title")} count={4} />
        <FooterRow icon={<ArrowRight size={12} />} label={t("memo.title")} count={1} />
      </div>
    </MockShell>
  );
}

export const IaRound2: Story = {
  name: "IA 第 2 ラウンド（見方の重複を束ねる 3 案）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }} className="overflow-x-auto">
      <div className="flex flex-col border-r-2 border-amber-200 shrink-0">
        <div className="px-3 py-1.5 bg-amber-50 text-[11px] font-semibold text-amber-900 border-b">A. 現状</div>
        <div className="flex-1 flex min-h-0"><CaseCurrent /></div>
      </div>
      <div className="flex flex-col border-r-2 border-emerald-200 shrink-0">
        <div className="px-3 py-1.5 bg-emerald-50 text-[11px] font-semibold text-emerald-900 border-b">B. ノートの下に集約</div>
        <div className="flex-1 flex min-h-0"><CaseNested /></div>
      </div>
      <div className="flex flex-col border-r-2 border-emerald-200 shrink-0">
        <div className="px-3 py-1.5 bg-emerald-50 text-[11px] font-semibold text-emerald-900 border-b">C. フォルダだけ残し、他はメタへ</div>
        <div className="flex-1 flex min-h-0"><CaseDemoted /></div>
      </div>
      <CaseNote
        title="見るべき点"
        points={[
          "A: 「見方」が 4 行、同じ階層に対等に並ぶ。関係が読めないという指摘そのままの状態。",
          "B: ノートが唯一の入口になり、フォルダ・プロセス・メモはその中の見方として畳まれる。トップレベルは 4 行に減るが、プロセス／メモが 1 段深くなる。",
          "C: ノートの中はフォルダだけ（＝分類）。プロセスとメモは「別の見方」としてフッタのメタ群に降ろす。トップは最も軽いが、メモは使用頻度が高いと遠くなる。",
          "共通: ナレッジ・素材・ラベルは別のものを指しているので触らない。",
        ]}
      />
    </div>
  ),
};

// ── IA 第 2 ラウンド その 2: 「在り処」で束ねる ─────────────
//
// ユーザー案（2026-09-03）: 並べる軸を「何であるか（種類）」から
// 「どこにあるか（在り処）」へ変える。3 ブロックに区切る:
//   ① 記録と知識 ② 外部連携 ③ 保管庫
// 「この PC」とは呼ばない — 保存先は同期フォルダや Google Drive にもできるため
// （welcome.saveLocationHint）。
// 保管庫に素材・プロセス・ラベルをまとめたのは、プロセスとラベルを将来その場でも
// 作れるようにする方針（2026-09-03）による。そうなると「ノートを書いて生まれるもの」
// ではなくなり、画像などと同じ「取っておいて使い回す部品」になる。
//
// D と E の違いは「プロセスとラベル群を素材の中に置くか、素材と並べるか」の 1 点だけ。

/** 区切りの見出し（グループのラベル）。セクション見出しよりさらに小さく、薄く */
function GroupLabel({ text }: { text: string }) {
  return (
    <div className="px-4 pt-3 pb-1">
      <div className="border-t border-sidebar-border/50 pt-2">
        <span className="text-[10px] text-sidebar-foreground/35">{text}</span>
      </div>
    </div>
  );
}

/** PROV ラベルの色ドット付き行 */
function LabelRow({ label, count }: { label: string; count?: number }) {
  return (
    <div className="w-full flex items-center gap-2 px-2 py-1 rounded text-sm text-sidebar-foreground/70">
      <span
        className="inline-block w-2 h-2 rounded-full shrink-0"
        style={{ backgroundColor: LABEL_HEX[label] ?? "#8fa394" }}
      />
      <span className="flex-1 text-left truncate">{getDisplayLabelName(label)}</span>
      {typeof count === "number" && count > 0 && (
        <span className="text-xs text-muted-foreground">{count}</span>
      )}
    </div>
  );
}

/** ① と ② は D / E 共通 */
function LocusUpperBlocks() {
  const t = useT();
  return (
    <>
      <GroupLabel text="記録と知識 / Records & knowledge" />
      <div className="px-4 pb-1">
        <StaticSectionHeader title={t("nav.noteList")} count={7} open />
        <div className="space-y-0.5">
          <ItemRow icon={<Folder size={14} />} label="Sourdough" count={5} />
          <ItemRow icon={<Folder size={14} />} label="Kiln study" count={1} />
          <ItemRow icon={<FileTextIcon size={14} />} label={t("nav.unfiled")} count={1} />
        </div>
      </div>
      <div className="px-4 pt-2 pb-1">
        <StaticSectionHeader title={t("sidebar.knowledge")} count={26} open />
        <div className="space-y-0.5">
          <ItemRow icon={<Bot size={14} />} label={t("wikiList.kindSummary")} count={9} />
          <ItemRow icon={<Bot size={14} />} label={t("wikiList.kindClaim")} count={14} />
          <ItemRow icon={<Bot size={14} />} label={t("wikiList.kindAtom")} count={3} />
        </div>
      </div>

      <GroupLabel text="外部連携 / External" />
      <div className="px-4 pb-1">
        <div className="w-full flex items-center gap-1 px-0 pt-1 pb-1 text-xs font-semibold text-sidebar-foreground/40">
          <span className="shrink-0 -ml-0.5" aria-hidden><ArrowRight size={12} /></span>
          <span className="flex-1 text-left">{t("mobile.title")}</span>
          <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">2</span>
        </div>
      </div>
      <div className="px-4 pt-1 pb-1">
        <StaticSectionHeader title={t("sidebar.library")} open />
        <div className="space-y-0.5">
          <ItemRow icon={<FileTextIcon size={14} />} label={t("nav.notes")} count={12} />
          <ItemRow icon={<Bot size={14} />} label={t("sidebar.knowledge")} count={4} />
          <ItemRow icon={<Table size={14} />} label={t("asset.type.data")} count={3} />
        </div>
      </div>
    </>
  );
}

/** 素材の中身（メモ入り）。プロセス群を差し込めるようにする */
function MaterialItems({ children }: { children?: ReactNode }) {
  const t = useT();
  return (
    <div className="space-y-0.5">
      <ItemRow icon={<StickyNote size={14} />} label={t("memo.title")} count={1} />
      <ItemRow icon={<FileTextIcon size={14} />} label={t("asset.type.document")} count={6} />
      {children}
      <ItemRow icon={<Table size={14} />} label={t("asset.type.data")} count={2} />
      <ItemRow icon={<Link size={14} />} label={t("asset.type.url")} count={5} />
      <ItemRow icon={<Image size={14} />} label={t("asset.type.image")} count={4} />
      <ItemRow icon={<Video size={14} />} label={t("asset.type.video")} />
      <ItemRow icon={<Volume2 size={14} />} label={t("asset.type.audio")} />
    </div>
  );
}

/** 案 D: いただいた案そのまま（プロセスとラベル群を素材の中に入れる） */
function CaseLocusAsProposed() {
  const t = useT();
  return (
    <MockShell>
      <LocusUpperBlocks />
      <GroupLabel text="保管庫 / Repository" />
      <div className="px-4 pb-1">
        <StaticSectionHeader title={t("asset.dataSection")} count={14} open />
        <MaterialItems>
          {/* 素材の中の 3 段目 */}
          <div className="pl-2">
            <StaticSectionHeader title={t("process.title")} count={4} open />
            <div className="space-y-0.5 pl-2">
              <LabelRow label="procedure" count={4} />
              <LabelRow label="material" count={2} />
              <LabelRow label="tool" count={1} />
              <LabelRow label="output" count={2} />
              <LabelRow label="attribute" count={1} />
            </div>
          </div>
        </MaterialItems>
      </div>
    </MockShell>
  );
}

/** 案 E: 3 ブロック目を「原料」と「横断して見る」に割る */
function CaseLocusRefined() {
  const t = useT();
  return (
    <MockShell>
      <LocusUpperBlocks />
      <GroupLabel text="保管庫 / Repository" />
      <div className="px-4 pb-1">
        <StaticSectionHeader title={t("asset.dataSection")} count={14} open />
        <MaterialItems />
      </div>
      <div className="px-4 pb-1">
        <div className="w-full flex items-center gap-1 pt-1 pb-1 text-xs font-semibold text-sidebar-foreground/40">
          <span className="shrink-0 -ml-0.5" aria-hidden><ArrowRight size={12} /></span>
          <span className="flex-1 text-left">{t("process.title")}</span>
          <span className="text-xs text-muted-foreground/70 font-normal tabular-nums">4</span>
        </div>
      </div>
      <div className="px-4 pb-1">
        <StaticSectionHeader title={t("label.section")} count={5} open />
        <div className="space-y-0.5">
          <LabelRow label="procedure" count={4} />
          <LabelRow label="material" count={2} />
          <LabelRow label="tool" count={1} />
          <LabelRow label="output" count={2} />
          <LabelRow label="attribute" count={1} />
        </div>
      </div>
    </MockShell>
  );
}

export const IaRound2Locus: Story = {
  name: "IA 第 2 ラウンド その 2（在り処で束ねる D / E）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }} className="overflow-x-auto">
      <div className="flex flex-col border-r-2 border-amber-200 shrink-0">
        <div className="px-3 py-1.5 bg-amber-50 text-[11px] font-semibold text-amber-900 border-b">A. 現状（比較用）</div>
        <div className="flex-1 flex min-h-0"><CaseCurrent /></div>
      </div>
      <div className="flex flex-col border-r-2 border-sky-200 shrink-0">
        <div className="px-3 py-1.5 bg-sky-50 text-[11px] font-semibold text-sky-900 border-b">D. 在り処（提案そのまま）</div>
        <div className="flex-1 flex min-h-0"><CaseLocusAsProposed /></div>
      </div>
      <div className="flex flex-col border-r-2 border-emerald-200 shrink-0">
        <div className="px-3 py-1.5 bg-emerald-50 text-[11px] font-semibold text-emerald-900 border-b">E. 在り処（3 ブロック目を割る）</div>
        <div className="flex-1 flex min-h-0"><CaseLocusRefined /></div>
      </div>
      <CaseNote
        title="D と E の違いは 1 点"
        points={[
          "共通: 並べる軸が「種類」から「在り処」へ。モバイルとライブラリが「外部連携」として並び、プロセス・メモがトップから降りる。フォルダは「すべてのノート」の中。",
          "D: プロセスとラベル群を素材の中に置く。保管庫 > 素材 > プロセス > ステップ で 3 段になる。",
          "E: 保管庫の中で素材・プロセス・ラベルを対等に並べる。どこも 2 段に収まる。",
          "判断材料: プロセスとラベルは将来その場でも作れるようにする方針なので、画像などと同じ「使い回す部品」になる。素材の一項目（D）ではなく素材と対等（E）の方がその立場に合う。",
          "未確認: ライブラリの references は現状のコードに無い（今は「共有」1 項目のみ）。D/E とも仮置きせず省いてある。",
          "注意: ここは全セクションを開いた状態で描いてある。D で 976px、E で 1057px あり、実画面（800px 前後）には収まらずスクロールになる。実運用では既定でいくつか畳む前提で見てください。",
        ]}
      />
    </div>
  ),
};

/**
 * E 案を実物の FileSidebar に反映したあとの姿。
 * モバイル・ライブラリ・プロセス・ラベルは条件付き表示なので、
 * すべて揃った状態を見るために props を足してある。
 */
export const IaRound2Applied: Story = {
  name: "IA 第 2 ラウンド（実装後の実物 / 全項目あり）",
  render: () => (
    <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FileSidebar
        {...COMMON_PROPS}
        layout="sections"
        onShowMobile={() => {}}
        mobileCount={2}
        onShowSharedLibrary={() => {}}
        onShowProcessGallery={() => {}}
        processCount={4}
        memoCount={3}
        onSelectFolder={() => {}}
        onSelectUnfiledFolder={() => {}}
        onCreateFolder={() => {}}
        emptyFolders={["Sourdough", "Kiln study"]}
      />
      <div className="flex-1 p-6 text-xs text-muted-foreground space-y-2">
        <p className="text-sm font-semibold text-foreground">実装後の実物（E 案・節の並び = layout="sections"）</p>
        <p>記録と知識: すべてのノート（シェブロンでフォルダ開閉 / 文字で一覧へ）→ ナレッジ</p>
        <p>外部連携: モバイル → ライブラリ</p>
        <p>保管庫: 素材（中にメモ）→ プロセス → ラベル</p>
        <p>
          条件付き表示のため、実データによってはモバイル（デスクトップ版のみ）・ライブラリ（共有設定時）・
          プロセス（手順あり）・ラベル（1 件以上）が出ない。ここでは全部出した状態。
        </p>
      </div>
    </div>
  ),
};

// ── 低い画面（Windows 150% 表示・拡大時）でフッターが中段と一緒にスクロールする ────
// 切り替えは max-height:620px のメディアクエリ（ビューポートの高さ基準）なので、
// ストーリーの枠ではなく Storybook のビューポート（iframe の高さ）を下げて確かめる。
const LOW_HEIGHT_VIEWPORTS = {
  win150: { name: "Windows 150%（1280×660・境目の上）", styles: { width: "1280px", height: "660px" }, type: "desktop" },
  zoomed: { name: "拡大時（853×440）", styles: { width: "853px", height: "440px" }, type: "desktop" },
} as const;

const lowHeightRender = () => (
  <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
    <FileSidebar
      {...COMMON_PROPS}
      onShowMobile={() => {}}
      mobileCount={2}
      onShowSharedLibrary={() => {}}
      onShowProcessGallery={() => {}}
      processCount={4}
      memoCount={3}
      onSelectFolder={() => {}}
      onSelectUnfiledFolder={() => {}}
      onCreateFolder={() => {}}
      emptyFolders={["Sourdough", "Kiln study"]}
    />
    <div className="flex-1 p-6 text-xs text-muted-foreground space-y-2">
      <p className="text-sm font-semibold text-foreground">高さが 620px 以下のとき</p>
      <p>下の 5 項目（スキル〜Release Notes）の固定をやめ、中段（タブの中身）と一緒にスクロールする。タブの列は上に固定のまま。</p>
      <p>下にまだ項目があるあいだは、入れ物の下端に薄いフェードが出る（一番下までスクロールすると消える）。</p>
      <p>高さが 620px を超えると、今まで通り下に固定される（1280×660 は境目の上）。</p>
    </div>
  </div>
);

export const LowHeightZoomed: Story = {
  name: "低い画面（853×440・フッターも一緒にスクロール・下端にフェード）",
  parameters: { viewport: { options: LOW_HEIGHT_VIEWPORTS } },
  globals: { viewport: { value: "zoomed", isRotated: false } },
  render: lowHeightRender,
};

export const LowHeightWindowsDefault: Story = {
  name: "Windows 既定（1280×660・フッターは下に固定・フェードなし）",
  parameters: { viewport: { options: LOW_HEIGHT_VIEWPORTS } },
  globals: { viewport: { value: "win150", isRotated: false } },
  render: lowHeightRender,
};

// ── 「ファイルを入れる」の置き方（以前 vs 採用、2026-09-06 確定） ─────────────
//
// 指摘: 「+ メモ」「+ ノート」「資料を入れる」の 3 本が同じ見た目で縦に並び、場所を取りすぎる。
// 4 案（縦並び / 軽い 1 行 / ノート行に同居 / 双子横並び）を実物で比べ、双子を横並びにして
// 投入口を枠線なしの軽い 1 行にする案を採用した。⌘⇧M の keycap は横並びでも残す。
// 言葉は「資料」が「素材」と紛れるため「ファイルを入れる」に改めた。旧配置は比較のために残す。

const INTAKE_COMPARISON_CASES: {
  key: string;
  label: string;
  placement: "stacked" | "twins";
}[] = [
  { key: "current", label: "以前: 3 本縦並び", placement: "stacked" },
  { key: "twins", label: "採用: 双子を横並び + 軽い 1 行", placement: "twins" },
];

export const IntakePlacementComparison: Story = {
  name: "「ファイルを入れる」の置き方（以前 vs 採用）",
  render: () => (
    <div className="flex gap-4 p-4 overflow-x-auto" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
      {INTAKE_COMPARISON_CASES.map(({ key, label, placement }) => (
        <div key={key} className="shrink-0">
          <div className="text-xs text-muted-foreground mb-1">{label}</div>
          <div
            data-variant={key}
            className="border border-sidebar-border rounded-lg overflow-hidden flex"
            style={{ width: 256, height: 640 }}
          >
            <FileSidebar
              {...COMMON_PROPS}
              onNewMemo={() => {}}
              onOpenIntake={() => {}}
              intakePlacement={placement}
            />
          </div>
        </div>
      ))}
    </div>
  ),
};

// ── 左ナビのタブ化（以前 vs 採用） ─────────────────────────────────────────
//
// 指摘: 節の縦並びだと、フォルダが増えるとラベルや素材が画面の外へ押し出され、
// ナレッジ・素材・ラベルへ辿り着くのにスクロールが要る。
// 見に行く場所を ノート / ナレッジ / 素材 の 3 タブに分け、検索・取り込み・モバイル・チャットは
// 動詞・入口としてヘッダーに集めた。タブの下だけがスクロールする。
// 旧配置は layout="sections" で比較のために残す。

// フォルダが 20 個あるノート索引（フォルダ＝ noteContexts 由来なので、1 フォルダにつき 1 冊ずつ足す）
const BREAD_FOLDERS = [
  "Sourdough", "Baguette", "Focaccia", "Ciabatta", "Brioche", "Rye", "Bagel", "Pretzel",
  "Croissant", "Pita", "Naan", "Pizza dough", "Whole wheat", "Spelt", "Milk bread",
  "Scones", "Flatbread", "Sweet buns", "Cinnamon rolls", "Pan de mie",
];

const MANY_FOLDERS_INDEX: GraphiumIndex = {
  ...MOCK_INDEX,
  notes: [
    ...MOCK_INDEX.notes,
    ...BREAD_FOLDERS.map((folder, i) => ({
      noteId: `bread-${i}`,
      title: `${folder} の焼き上がりメモ`,
      modifiedAt: daysAgo(i + 1),
      createdAt: daysAgo(i + 30),
      headings: [],
      labels: [],
      outgoingLinks: [],
      noteContexts: [folder],
    })),
  ],
};

/** 左ナビの見本の中身（ほかの画面の見本でも使う。ストーリーとしては出さない） */
export const TABS_COMPARISON_PROPS = {
  ...COMMON_PROPS,
  noteIndex: MANY_FOLDERS_INDEX,
  onOpenSearch: () => {},
  onShowChatList: () => {},
  chatCount: 12,
  onShowMobile: () => {},
  mobileCount: 3,
  onShowTemplateList: () => {},
  onShowSavedFormulas: () => {},
  savedFormulaCount: 4,
  onShowSavedPython: () => {},
  savedPythonCount: 2,
  onShowCustomBlockShelf: () => {},
  customBlockCount: 3,
  onShowProcessGallery: () => {},
  processCount: 4,
  onShowSharedLibrary: () => {},
  onOpenIntake: () => {},
  onNewMemo: () => {},
  onSelectFolder: () => {},
  onSelectUnfiledFolder: () => {},
  onCreateFolder: () => {},
} as const;

// フォルダの節を開いた状態で見せる（CollapsibleSection は描画時に localStorage を読む）
function WithFoldersOpen({ children }: { children: ReactNode }) {
  try {
    localStorage.setItem("graphium-sidebar-section:folders", "1");
  } catch {
    /* ignore */
  }
  return <>{children}</>;
}

export const TabsComparison: Story = {
  name: "タブ化（以前 vs 採用）",
  render: () => (
    <WithFoldersOpen>
      <div className="flex gap-4 p-4 overflow-x-auto" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
        {([
          { key: "sections", label: "以前: 節の縦並び", layout: "sections" },
          { key: "tabs", label: "採用: 3 タブ", layout: "tabs" },
        ] as const).map(({ key, label, layout }) => (
          <div key={key} className="shrink-0">
            <div className="text-xs text-muted-foreground mb-1">{label}</div>
            <div
              data-variant={key}
              className="border border-sidebar-border rounded-lg overflow-hidden flex"
              style={{ width: 256, height: 720 }}
            >
              <FileSidebar {...TABS_COMPARISON_PROPS} layout={layout} />
            </div>
          </div>
        ))}
      </div>
    </WithFoldersOpen>
  ),
};

/** タブごとの中身のチャットのタブ（マニュアルの図と同じパン作りの会話。英語で撮るので題も英語） */
const TABS_CHAT_SUMMARIES = [
  { id: "c1", title: "Proofing temperature for brioche", firstQuestion: "", messageCount: 4, modifiedAt: hoursAgo(1) },
  { id: "c2", title: "Why the crumb came out dense", firstQuestion: "", messageCount: 2, modifiedAt: hoursAgo(3) },
  { id: "c3", title: "Darker crust on baguettes", firstQuestion: "", messageCount: 6, modifiedAt: daysAgo(1) },
  { id: "c4", title: "Choosing a hydration for ciabatta", firstQuestion: "", messageCount: 3, modifiedAt: daysAgo(3) },
  { id: "c5", title: "Salt timing in the dough", firstQuestion: "", messageCount: 2, modifiedAt: daysAgo(5) },
  { id: "c6", title: "Keeping croissants flaky", firstQuestion: "", messageCount: 5, modifiedAt: daysAgo(12) },
];

export const TabsEachTab: Story = {
  name: "タブごとの中身",
  render: () => (
    <WithFoldersOpen>
      <div className="flex gap-4 p-4 overflow-x-auto" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
        {([
          { key: "notes", label: "ノート" },
          { key: "knowledge", label: "ナレッジ" },
          { key: "materials", label: "素材" },
          { key: "chat", label: "チャット" },
          // 「共有」を選んだときのノートのタブ（共有先 2 つ・中のフォルダつき）
          { key: "shared", label: "共有" },
        ] as const).map(({ key, label }) => (
          <div key={key} className="shrink-0">
            <div className="text-xs text-muted-foreground mb-1">{label}</div>
            <div
              data-variant={key}
              className="border border-sidebar-border rounded-lg overflow-hidden flex"
              style={{ width: 256, height: 780 }}
            >
              <FileSidebar
                {...TABS_COMPARISON_PROPS}
                // 実アプリの左ナビに出るものをそろえる（マニュアルの図に使うので、行が欠けると図が嘘になる）
                onShowGlobalGraph={() => {}}
                onAskHowTo={() => {}}
                onShowWikiLog={() => {}}
                onShowWikiLint={() => {}}
                onCollapse={() => {}}
                layout="tabs"
                defaultTab={key === "shared" ? "notes" : key}
                {...(key === "shared"
                  ? {
                      sharedLibraryActive: true,
                      sharedLibraryNav: {
                        tab: "note" as const,
                        counts: { note: 8, knowledge: 3, asset: 4, labels: 6, process: 2, template: 2, proposal: 1 },
                        scope: null,
                        folder: null,
                        folders: [
                          { root: "/shared/lab", label: "Whole lab" },
                          { root: "/shared/bread", label: "Bread team" },
                        ],
                        innerFolders: [
                          { root: "/shared/lab", folders: [{ value: "Methods", count: 2 }, { value: "Weekly meetings", count: 1 }] },
                          { root: "/shared/bread", folders: [{ value: "Brioche trials", count: 3 }, { value: "Sourdough", count: 2 }] },
                        ],
                      },
                    }
                  : {})}
                chatNav={
                  <StandaloneChatNav chats={TABS_CHAT_SUMMARIES} activeChatId="c1" onSelect={() => {}} onNew={() => {}} />
                }
              />
            </div>
          </div>
        ))}
      </div>
    </WithFoldersOpen>
  ),
};

// ── ヘッダーの入口の並べ方（2026-11-17 提案） ─────────────────────────
//
// 現状（stacked）は、検索・ノート・取り込み・ホームがタブの手前に 4 段積まれている。
// 提案（paired）は、意味で 2 段にまとめる:
//   1 段目 = 行き先（ホーム｜検索）  2 段目 = 入れる（ノート｜取り込み）
// 提案 B（pairedWideNote）は、1 段目だけまとめ、ノートは幅いっぱいのまま残す（ノートがいちばん大事な操作のため）。
// 検索は入力欄ではなく ⌘K を開くボタンなので、幅いっぱいにする理由が無い。
// ホームは、残したものを残した順に振り返る画面（中の見出しは「記録」）。

function HeaderCompare({ locale, active }: { locale: Locale; active?: boolean }) {
  // 表示言語をストーリーの引数に合わせる（アプリと同じ辞書・同じ切り替えの経路を通す）
  useLayoutEffect(() => {
    syncLocale(locale);
  }, [locale]);
  const [home, setHome] = useState(!!active);
  const ja = locale === "ja";
  const shared = {
    ...COMMON_PROPS,
    layout: "tabs" as const,
    onOpenSearch: () => {},
    onOpenIntake: () => {},
    onShowMobile: () => {},
    mobileCount: 2,
    onNewNoteFromTemplate: () => {},
    onShowRecords: () => setHome(true),
    recordsActive: home,
    onShowNoteList: () => setHome(false),
  };
  const column = (title: string, note: string, node: ReactNode) => (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <p style={{ padding: "8px 16px 0", fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{title}</p>
      <p style={{ padding: "0 16px 8px", fontSize: 12, color: "var(--ink-3)", width: 256 }}>{note}</p>
      <div style={{ flex: 1, minHeight: 0, width: 256, borderTop: "1px solid var(--rule)" }}>{node}</div>
    </div>
  );
  return (
    <div style={{ height: "100vh", display: "flex", gap: 32, padding: "0 24px", background: "var(--paper)", fontFamily: "'Inter', system-ui, sans-serif" }}>
      {column(
        ja ? "現状" : "Current",
        ja ? "タブの手前に 4 段。足すたびに 1 段増える" : "Four rows above the tabs; each addition adds a row",
        <FileSidebar {...shared} headerLayout="stacked" />,
      )}
      {column(
        ja ? "提案 A" : "Proposal A",
        ja ? "意味で 2 段に。行き先（ホーム｜検索）と、入れる（ノート｜取り込み）" : "Two rows by meaning: where to go, and what to bring in",
        <FileSidebar {...shared} headerLayout="paired" />,
      )}
      {column(
        ja ? "提案 B" : "Proposal B",
        ja ? "ホームと検索だけ並べる。ノートは幅いっぱいのまま" : "Pair only Home and Search; the note button keeps its full width",
        <FileSidebar {...shared} headerLayout="pairedWideNote" />,
      )}
    </div>
  );
}

export const HeaderComparison: Story = {
  name: "ヘッダーの入口: 現状と提案",
  render: () => <HeaderCompare locale="ja" />,
};

export const HeaderComparisonHomeActive: Story = {
  name: "ヘッダーの入口: ホームを開いているとき",
  render: () => <HeaderCompare locale="ja" active />,
};

export const HeaderComparisonEnglish: Story = {
  name: "ヘッダーの入口: 英語",
  render: () => <HeaderCompare locale="en" />,
};

export const HeaderComparisonKorean: Story = {
  name: "ヘッダーの入口: 韓国語",
  render: () => <HeaderCompare locale="ko" />,
};

// ── ノートのタブの並び: 主役を先頭に（2026-12-06 採用） ─────────────────────────
//
// 指摘: メモ・テンプレート・プロセス（押すと画面）と、ラベル・すべてのノート（開閉する見出し）が入り乱れ、
// 一番の主役の「すべてのノート」が、開閉する見出しの姿で一番下に来ている。
// 採用（notesOrder="notes-first"）:
//   - 「すべてのノート」は先頭のふつうの行（行き先だけ）。フォルダの開閉は「フォルダ」の見出しに分ける
//   - 開閉するのは見出し（ラベル・フォルダ）だけ。行はどれも「押すと画面」
//   - プロセス・テンプレートはノートのタブの中のまま（ノートだけに関わるもの）。メモの下に線で分けて置く。
//     下段へ移す案は、下段が 4 行に混み合うので取り下げた（下段は全部のタブをまたぐものだけ）
// 「長さの決まっているものが先、伸びる一覧が最後」（2026-11-09）は保つ。
const NOTES_FIRST_PROPS = {
  ...TABS_COMPARISON_PROPS,
  memoCount: 122,
  processCount: 15,
  skillCount: 5,
  onNewNoteFromTemplate: () => {},
  onCollapse: () => {},
  layout: "tabs" as const,
  defaultTab: "notes" as const,
};

function WithFoldersOnlyOpen({ children }: { children: ReactNode }) {
  try {
    localStorage.setItem("graphium-sidebar-section:folders", "1");
  } catch {
    /* ignore */
  }
  return <>{children}</>;
}

const notesFirstColumns = (height: number | string) => (
  <WithFoldersOnlyOpen>
    <div className="flex gap-6 p-4 overflow-x-auto" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
      {([
        { key: "tools-first", label: "以前: メモ → テンプレート・プロセス → ラベル → すべてのノート", active: false },
        { key: "notes-first", label: "採用: すべてのノートが先頭。行が先、開閉する見出しが後", active: false },
        { key: "notes-first", label: "採用（すべてのノートを開いているとき）", active: true },
      ] as const).map(({ key, label, active }, i) => (
        <div key={i} className="shrink-0" style={{ width: 256 }}>
          <div className="text-xs text-muted-foreground mb-1" style={{ minHeight: 40 }}>{label}</div>
          <div
            data-variant={`${key}${active ? "-active" : ""}`}
            className="border border-sidebar-border rounded-lg overflow-hidden flex"
            style={{ width: 256, height }}
          >
            <FileSidebar
              {...NOTES_FIRST_PROPS}
              notesOrder={key}
              noteListActive={active}
              // 実アプリと同じく、チャットは 4 つ目のタブ（渡さないと上段の行になる）
              chatNav={<StandaloneChatNav chats={TABS_CHAT_SUMMARIES} activeChatId="c1" onSelect={() => {}} onNew={() => {}} />}
            />
          </div>
        </div>
      ))}
    </div>
  </WithFoldersOnlyOpen>
);

export const NotesFirstComparison: Story = {
  name: "ノートのタブの並び（以前 vs 採用・主役を先頭に）",
  render: () => notesFirstColumns(780),
};

// Windows 150%（1280×660）で中段がどれだけ残るかを確かめる
export const NotesFirstLowHeight: Story = {
  name: "ノートのタブの並び: 低い画面（1280×660）",
  parameters: { viewport: { options: LOW_HEIGHT_VIEWPORTS } },
  globals: { viewport: { value: "win150", isRotated: false } },
  render: () => notesFirstColumns("calc(100vh - 80px)"),
};

// ── ラベルをステップに畳む（提案・2026-12-08） ──
//
// 指摘: ラベルの中身は測定方法や材料など一般化した名詞で、ノートのタブに独立した節として
// 置くと違和感がある。使う頻度のわりに開くと場所を取る。
// 確かめたこと: ラベルの節に並ぶのはステップとその中身（インプット・ツール・パラメータ・
// アウトプット）だけ。「ステップ」は流れの入口とラベルの中の行の 2 か所に出ていた。
// 案: 左ナビからラベルの節を外し、ステップの画面の上のチップ（流れ | ステップ | インプット …）に畳む。
// 素材へは移さない（素材は取り込んだ出どころで、ラベルの値はノートのステップに書いたこと）。
export const LabelsInStepsComparison: Story = {
  name: "ラベルをステップに畳む（今 vs 案）",
  render: () => (
    <WithFoldersOnlyOpen>
      <div className="flex gap-6 p-4 overflow-x-auto" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
        {([
          { label: "今: ラベルの節がノートのタブにある（開いた姿）", inSteps: false },
          { label: "案: ラベルの節を外す。入口はステップの 1 つ", inSteps: true },
        ] as const).map(({ label, inSteps }, i) => (
          <div key={i} className="shrink-0" style={{ width: 256 }}>
            <div className="text-xs text-muted-foreground mb-1" style={{ minHeight: 40 }}>{label}</div>
            <div className="border border-sidebar-border rounded-lg overflow-hidden flex" style={{ width: 256, height: 780 }}>
              <WithLabelsOpen open={!inSteps}>
                <FileSidebar
                  {...NOTES_FIRST_PROPS}
                  labelsInSteps={inSteps}
                  chatNav={<StandaloneChatNav chats={TABS_CHAT_SUMMARIES} activeChatId="c1" onSelect={() => {}} onNew={() => {}} />}
                />
              </WithLabelsOpen>
            </div>
          </div>
        ))}
      </div>
    </WithFoldersOnlyOpen>
  ),
};

/** ラベルの節の開閉の保存値を、描画前に入れておく（比較で「開いた姿」を見せるため） */
function WithLabelsOpen({ open, children }: { open: boolean; children: ReactNode }) {
  try {
    // 案の列ではラベルの節を出さないので、保存値は触らない
    if (open) localStorage.setItem("graphium-sidebar-section:labels", "1");
  } catch {
    /* ignore */
  }
  return <>{children}</>;
}

// 画面全体に入った姿: 左ナビ（案）でステップを押した後
export const LabelsInStepsFullScreen: Story = {
  name: "ラベルをステップに畳む: 画面全体（インプットを開いた姿）",
  render: () => (
    <WithFoldersOnlyOpen>
      <div className="flex" style={{ height: 720, width: 1440, fontFamily: "'Inter', system-ui, sans-serif" }}>
        <div className="flex border-r border-sidebar-border" style={{ width: 256 }}>
          <FileSidebar
            {...NOTES_FIRST_PROPS}
            labelsInSteps
            processGalleryActive
            chatNav={<StandaloneChatNav chats={TABS_CHAT_SUMMARIES} activeChatId="c1" onSelect={() => {}} onNew={() => {}} />}
          />
        </div>
        <StepsHubView
          processIndex={STEPS_PROCESS_INDEX}
          noteIndex={STEPS_NOTE_INDEX}
          initialKind="material"
          onBack={() => {}}
          onNavigateNote={() => {}}
          onForkProcess={async () => "forked"}
        />
      </div>
    </WithFoldersOnlyOpen>
  ),
};
