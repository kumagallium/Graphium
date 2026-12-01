// ノート間ネットワークグラフのストーリー
// NetworkGraphPanel の各状態を Storybook で確認する

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, type ReactNode } from "react";
import { NetworkGraphPanel } from "./view";
import type { NoteGraphData } from "./graph-builder";
import { LocaleProvider } from "../../i18n";
import { installMemoryReactionProvider } from "../reactions/story-provider";

// ── エラーバウンダリ（Cytoscape 初期化エラーを吸収） ──
class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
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

function Safe({ children }: { children: ReactNode }) {
  return <ErrorBoundary>{children}</ErrorBoundary>;
}

const meta: Meta = {
  title: "Organisms/NetworkGraph",
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <Story />
      </LocaleProvider>
    ),
  ],
};
export default meta;

// ── モックデータ ──

// シンプルな3ノート（直線的な派生関係）
const simpleGraph: NoteGraphData = {
  nodes: [
    { id: "note-1", title: "Cu粉末のアニール実験", isCurrent: true, hop: 0 },
    { id: "note-2", title: "アニール温度の最適化", isCurrent: false, hop: 1 },
    { id: "note-3", title: "粉末の前処理手順", isCurrent: false, hop: 1 },
  ],
  edges: [
    { source: "note-3", target: "note-1" },
    { source: "note-1", target: "note-2" },
  ],
};

// 複数ホップ（2ホップ先まで表示）
const multiHopGraph: NoteGraphData = {
  nodes: [
    { id: "note-1", title: "Cu粉末のアニール実験", isCurrent: true, hop: 0 },
    { id: "note-2", title: "アニール温度の最適化", isCurrent: false, hop: 1 },
    { id: "note-3", title: "粉末の前処理手順", isCurrent: false, hop: 1 },
    { id: "note-4", title: "XRD 測定結果", isCurrent: false, hop: 1 },
    { id: "note-5", title: "温度プロファイル設計", isCurrent: false, hop: 2 },
    { id: "note-6", title: "Cu原料の調達記録", isCurrent: false, hop: 2 },
    { id: "note-7", title: "SEM 観察記録", isCurrent: false, hop: 2 },
  ],
  edges: [
    { source: "note-3", target: "note-1" },
    { source: "note-1", target: "note-2" },
    { source: "note-1", target: "note-4" },
    { source: "note-2", target: "note-5" },
    { source: "note-6", target: "note-3" },
    { source: "note-4", target: "note-7" },
  ],
};

// 分岐が多いグラフ（ハブ型）
const hubGraph: NoteGraphData = {
  nodes: [
    { id: "hub", title: "焼結実験マスターノート", isCurrent: true, hop: 0 },
    { id: "a", title: "温度条件の検討", isCurrent: false, hop: 1 },
    { id: "b", title: "圧力条件の検討", isCurrent: false, hop: 1 },
    { id: "c", title: "粉末粒度の影響", isCurrent: false, hop: 1 },
    { id: "d", title: "雰囲気ガスの比較", isCurrent: false, hop: 1 },
    { id: "e", title: "SPS vs HP 比較", isCurrent: false, hop: 1 },
    { id: "f", title: "温度1200℃の詳細", isCurrent: false, hop: 2 },
    { id: "g", title: "温度1400℃の詳細", isCurrent: false, hop: 2 },
  ],
  edges: [
    { source: "hub", target: "a" },
    { source: "hub", target: "b" },
    { source: "hub", target: "c" },
    { source: "hub", target: "d" },
    { source: "hub", target: "e" },
    { source: "a", target: "f" },
    { source: "a", target: "g" },
  ],
};

// 派生元 1 件 + 提案 2 件（共有ライブラリ由来の shared / proposal ノード）
const sharedProposalGraph: NoteGraphData = {
  nodes: [
    { id: "note-1", title: "Cu粉末のアニール実験（fork）", isCurrent: true, hop: 0 },
    { id: "note-2", title: "アニール温度の最適化", isCurrent: false, hop: 1 },
    {
      id: "shared:origin-1",
      title: "Cu粉末のアニール実験",
      isCurrent: false,
      hop: 1,
      sharedKind: "shared",
    },
    {
      id: "proposal:proposal-1",
      title: "誤字修正の提案",
      isCurrent: false,
      hop: 1,
      sharedKind: "proposal",
    },
    {
      id: "proposal:proposal-2",
      title: "手順3の追記提案",
      isCurrent: false,
      hop: 1,
      sharedKind: "proposal",
    },
  ],
  edges: [
    { source: "note-1", target: "note-2" },
    { source: "note-1", target: "shared:origin-1", relation: "derived", dashed: true },
    { source: "proposal:proposal-1", target: "note-1", relation: "derived", dashed: true },
    { source: "proposal:proposal-2", target: "note-1", relation: "derived", dashed: true },
  ],
};

// 空状態
const emptyGraph: NoteGraphData = { nodes: [], edges: [] };

// ── ストーリーコンテナ ──
const noop = () => {};

function Container({ children, height = 400 }: { children: ReactNode; height?: number }) {
  return (
    <Safe>
      <div style={{ width: 600, height, border: "1px solid #d5e0d7", borderRadius: 8, overflow: "hidden" }}>
        {children}
      </div>
    </Safe>
  );
}

// ── ストーリー ──

export const Empty: StoryObj = {
  name: "空状態（派生関係なし）",
  render: () => (
    <Container>
      <NetworkGraphPanel data={emptyGraph} onNavigate={noop} />
    </Container>
  ),
};

export const Simple: StoryObj = {
  name: "シンプル（3ノート）",
  render: () => (
    <Container>
      <NetworkGraphPanel data={simpleGraph} onNavigate={noop} />
    </Container>
  ),
};

export const MultiHop: StoryObj = {
  name: "2ホップ（7ノート）",
  render: () => (
    <Container height={500}>
      <NetworkGraphPanel data={multiHopGraph} onNavigate={noop} />
    </Container>
  ),
};

export const Hub: StoryObj = {
  name: "ハブ型（分岐が多い）",
  render: () => (
    <Container height={500}>
      <NetworkGraphPanel data={hubGraph} onNavigate={noop} />
    </Container>
  ),
};

export const SharedAndProposals: StoryObj = {
  name: "派生元 + 提案（shared / proposal ノード）",
  render: () => (
    <Container height={500}>
      <NetworkGraphPanel data={sharedProposalGraph} onNavigate={noop} onOpenSharedEntry={noop} />
    </Container>
  ),
};

// 外部の出典・素材（種類ごとに lucide のアイコンを背景に置く）
const externalIconGraph: NoteGraphData = {
  nodes: [
    { id: "note-1", title: "発酵温度の検討", isCurrent: true, hop: 0 },
    { id: "pdf:1", title: "パンの教科書.pdf", isCurrent: false, hop: 1, external: "pdf" },
    { id: "document:1", title: "実験プロトコル.docx", isCurrent: false, hop: 1, external: "document" },
    { id: "url:1", title: "https://example.com/bread", isCurrent: false, hop: 1, external: "url", externalUrl: "https://example.com/bread" },
    { id: "chat:1", title: "AI Chat", isCurrent: false, hop: 1, external: "chat" },
    { id: "memo:1", title: "Memo", isCurrent: false, hop: 1, external: "memo" },
    { id: "media:img", title: "生地の写真", isCurrent: false, hop: 1, external: "media", mediaType: "image" },
    { id: "media:vid", title: "こねる動画", isCurrent: false, hop: 1, external: "media", mediaType: "video" },
    { id: "media:aud", title: "オーブンの音", isCurrent: false, hop: 1, external: "media", mediaType: "audio" },
    { id: "media:tbl", title: "発酵ログ.csv", isCurrent: false, hop: 1, external: "media", mediaType: "data" },
    { id: "media:oth", title: "レシピ.zip", isCurrent: false, hop: 1, external: "media", mediaType: "other" },
  ],
  edges: [
    { source: "pdf:1", target: "note-1" },
    { source: "document:1", target: "note-1" },
    { source: "url:1", target: "note-1" },
    { source: "chat:1", target: "note-1" },
    { source: "memo:1", target: "note-1" },
    { source: "media:img", target: "note-1" },
    { source: "media:vid", target: "note-1" },
    { source: "media:aud", target: "note-1" },
    { source: "media:tbl", target: "note-1" },
    { source: "media:oth", target: "note-1" },
  ],
};

// 2 ホップの先を持つ例。ホップ切り替え（既定は 1 ホップ）が見られる
const hopSwitchGraph: NoteGraphData = {
  nodes: [
    { id: "note-1", title: "発酵温度の検討", isCurrent: true, hop: 0 },
    { id: "note-2", title: "生地の水分量", isCurrent: false, hop: 1 },
    { id: "pdf:1", title: "パンの教科書.pdf", isCurrent: false, hop: 1, external: "pdf" },
    { id: "note-3", title: "小麦粉の銘柄比較", isCurrent: false, hop: 2 },
    { id: "media:tbl", title: "吸水率.csv", isCurrent: false, hop: 2, external: "media", mediaType: "data" },
  ],
  edges: [
    { source: "note-2", target: "note-1" },
    { source: "pdf:1", target: "note-1" },
    { source: "note-3", target: "note-2" },
    { source: "media:tbl", target: "note-2" },
  ],
};

export const HopSwitch: StoryObj = {
  name: "ホップ切り替え（既定は 1 ホップ）",
  render: () => (
    <Container height={500}>
      <NetworkGraphPanel data={hopSwitchGraph} onNavigate={noop} />
    </Container>
  ),
};

export const ExternalSourceIcons: StoryObj = {
  name: "外部の出典・素材（種類アイコン）",
  render: () => (
    <Container height={500}>
      <NetworkGraphPanel data={externalIconGraph} onNavigate={noop} />
    </Container>
  ),
};

// 本文の @ でつないだだけのノート（向きの無いつながり）と、派生で作ったノートの見分け。
// 派生は実線＋矢印、@ のつながりは「参照」として破線・矢印なし（lib/note-link-kind.ts）。
// 10/19 の打ち合わせが 9/24 の回を @ で引き、試作 6 は 10/19 の回から「派生」で作った
const mentionGraph: NoteGraphData = {
  nodes: [
    { id: "late", title: "10/19 の打ち合わせ", isCurrent: true, hop: 0 },
    { id: "early", title: "9/24 の打ち合わせ", isCurrent: false, hop: 1 },
    { id: "kid", title: "試作 6", isCurrent: false, hop: 1 },
    { id: "book", title: "読書メモ", isCurrent: false, hop: 1 },
  ],
  edges: [
    { source: "late", target: "early", relation: "reference", sourceBlockLabel: "前回の決めごと" },
    { source: "late", target: "kid", relation: "derived" },
    { source: "book", target: "late", relation: "reference" },
  ],
};

export const MentionConnections: StoryObj = {
  name: "@ のつながり（破線・矢印なし）と派生（実線・矢印）",
  render: () => (
    <Container height={420}>
      <NetworkGraphPanel data={mentionGraph} onNavigate={noop} />
    </Container>
  ),
};

// リアクションの付いたノードを含む近接グラフ。納得（輪）・ワクワク（灯り）の印と、
// 凡例バー右側の「リアクションだけ」（顔のアイコン）が見える。最大化すると、ナレッジ・メモ・ノートを
// タップしたときにカードが出てリアクションを付けられる。リアクションはメモリ上の保存先で動く
const reactionGraph: NoteGraphData = {
  nodes: [
    { id: "note-1", title: "Cu粉末のアニール実験", isCurrent: true, hop: 0 },
    { id: "note-2", title: "アニール温度の最適化", isCurrent: false, hop: 1 },
    { id: "w-claim", title: "高温アニールで相純度が上がる", isCurrent: false, hop: 1, isWiki: true, wikiKind: "claim" },
    { id: "w-atom", title: "アニール温度と相純度", isCurrent: false, hop: 1, isWiki: true, wikiKind: "atom" },
    { id: "w-topic", title: "相純度とアニール", isCurrent: false, hop: 1, isWiki: true, wikiKind: "topic" },
    { id: "memo:m1", title: "測定の前に試料を 10 分置く", isCurrent: false, hop: 1, external: "memo" },
  ],
  edges: [
    { source: "note-1", target: "note-2" },
    { source: "w-claim", target: "note-1", relation: "derived" },
    { source: "w-atom", target: "w-claim", relation: "derived" },
    { source: "w-topic", target: "w-claim", relation: "reference" },
    { source: "memo:m1", target: "note-1", relation: "reference" },
  ],
};

export const WithReactions: StoryObj = {
  name: "リアクションの印と「リアクションだけ」",
  render: () => {
    installMemoryReactionProvider({
      "wiki:w-claim": ["convinced"],
      "wiki:w-atom": ["spark"],
      "memo:m1": ["convinced", "spark"],
    });
    return (
      <Container height={420}>
        <NetworkGraphPanel data={reactionGraph} onNavigate={noop} />
      </Container>
    );
  },
};
