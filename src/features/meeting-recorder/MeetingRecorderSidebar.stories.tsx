// 録音中の表示を左ナビに組み込む見本。画面に浮かせず、ロゴの行（畳んだときは細いレール）に出す。
// 拡大 150% は、ウィンドウの CSS 幅・高さが狭くなるのと同じ（既定 1200×700 → 800×467）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { PanelLeftOpen } from "lucide-react";
import { FileSidebar } from "../../components/FileSidebar";
import { LocaleProvider } from "../../i18n";
import { MeetingRecorderInline, MeetingRecorderRail, type MeetingRecorderViewProps } from "./MeetingRecorderSidebar";
import { MeetingTranscriptCard } from "../../blocks/meeting-transcript/card";
import "../../app.css";

const meta: Meta<MeetingRecorderViewProps> = {
  title: "Molecules/MeetingRecorderSidebar",
  parameters: { layout: "fullscreen" },
  args: { elapsedMs: 754_000, level: { system: 0.3, mic: 0.08 }, onStop: () => {} },
  decorators: [(Story) => <LocaleProvider><Story /></LocaleProvider>],
};
export default meta;
type Story = StoryObj<MeetingRecorderViewProps>;

const noop = () => {};
const NOTES = ["バゲットの焼成", "加水率の比較", "発酵の温度", "こね時間の記録", "週次の打ち合わせ", "カンパーニュ"];
const SIDEBAR = {
  activeFileId: null,
  onSelect: noop, onNewNote: noop, onRefresh: noop, onShowReleaseNotes: noop, onShowSettings: noop,
  agentConfigured: true, aiAvailable: true,
  recentNotes: NOTES.map((title, i) => ({ noteId: `n${i}`, title, lastAccessedAt: "2026-11-30T09:00:00Z" })),
  onShowNoteList: noop, mediaIndex: null, onShowAssetGallery: noop, noteIndex: null, onShowLabelGallery: noop,
  activeAssetType: null, activeLabel: null, onShowRecords: noop, onOpenSearch: noop, onOpenIntake: noop,
  onShowMobile: noop, mobileCount: 2, onBack: noop, canGoBack: true, onCollapse: noop,
  onShowSkillList: noop, skillCount: 2, onShowGlobalGraph: noop, onShowTrash: noop, onAskHowTo: noop,
};

/** 右側は下端に入力欄のある画面の代わり */
function Frame({ nav, children }: { nav: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex h-dvh bg-background font-sans text-foreground">
      {nav}
      <main className="flex min-w-0 flex-1 flex-col justify-end p-4">
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
        <div className="rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">質問を入力（被らないことの確認用）</div>
      </main>
    </div>
  );
}

export const Idle: Story = {
  name: "録音していない（今と同じ）",
  render: () => <Frame nav={<FileSidebar {...SIDEBAR} />} />,
};
export const Recording: Story = {
  name: "録音中（左ナビを開いている）",
  render: (args) => <Frame nav={<FileSidebar {...SIDEBAR} recorderSlot={<MeetingRecorderInline {...args} />} />} />,
};
const LINES = ["今日は加水率を 70% に上げます", "こね時間はそのままですか", "はい、10 分で揃えます"].map((text, i) => ({
  track: i === 1 ? ("system" as const) : ("mic" as const), startMs: i * 8000, endMs: i * 8000 + 5000, text,
}));
export const JustStarted: Story = {
  name: "録音が始まった直後（知らせ＋ブロックの「止める」）",
  args: { elapsedMs: 3_000, startHint: true },
  render: (args) => (
    <Frame nav={<FileSidebar {...SIDEBAR} recorderSlot={<MeetingRecorderInline {...args} />} />}>
      <MeetingTranscriptCard
        status="recording" segments={LINES} startedAt="2026-11-30T09:00:00Z" durationMs={args.elapsedMs}
        collapsed={false} expanded={false} showAll={false} editable
        onToggleCollapsed={noop} onToggleShowAll={noop} onExpand={noop} onTakeMemo={noop} onStopRecording={noop}
      />
    </Frame>
  ),
};
export const VoiceWriting: Story = {
  name: "声で書いている（同じ部品・見出しと止めるを替え、レベルは 1 本）",
  args: {
    elapsedMs: 3_000,
    level: { system: 0, mic: 0.12 },
    title: "声で書いています",
    tracks: "mic",
    stopLabel: "終える",
    stopTooltip: "声で書くを終えます",
    startHint: true,
    startHintText: "「次へ」「取り消し」「終わり」と話すと操作できます",
  },
  render: Recording.render,
};
export const OverOneHour: Story = {
  name: "録音中（10 時間超え・いちばん長い表示）",
  args: { elapsedMs: 36_925_000 },
  render: Recording.render,
};
export const WithWarning: Story = {
  name: "録音中に片方の音が録れていない",
  args: { warning: "システム音声の取得に失敗しました" },
  render: Recording.render,
};
export const Collapsed: Story = {
  name: "録音中（左ナビを畳んでいる）",
  render: (args) => (
    <Frame
      nav={
        <div className="flex w-9 shrink-0 flex-col items-center border-r border-sidebar-border bg-sidebar-background py-3">
          <button className="rounded p-1 text-muted-foreground" aria-label="開く"><PanelLeftOpen size={16} /></button>
          <MeetingRecorderRail {...args} />
        </div>
      }
    />
  ),
};
