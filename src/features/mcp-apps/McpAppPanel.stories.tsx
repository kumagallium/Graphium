// MCP Apps のパネルの「出せないとき」と読み込み中のストーリー（実際の枠は描かない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { useState } from "react";
import {
  McpAppPanelRestrictedNote,
  McpAppPanelDroppedNote,
  McpAppPanelDownloadRequest,
  McpAppPanelExpandButton,
  McpAppPanelFullscreenBar,
  McpAppPanelLoading,
  McpAppPanelNotice,
  McpAppPanelUnsupportedNote,
  PanelResizeHandle,
} from "./McpAppPanel";

const meta: Meta = {
  title: "Molecules/McpAppPanel",
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ padding: 24, width: 360, background: "var(--paper)" }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj;

/** 画面が宣言した通信先の一部を、厳しい規則で使っていないとき（枠の下に小さく 1 行。理由は種類ごとにまとめる） */
export const DroppedDeclaration: Story = {
  render: () => (
    <McpAppPanelDroppedNote
      dropped={[
        { value: "https://10.0.0.1", reason: "ip-literal" },
        { value: "https://*.co.uk", reason: "public-suffix-wildcard" },
      ]}
    />
  ),
};

/** 専用の場所を使えず制限付きの枠に戻ったとき（落とした宣言の注意と同じ見た目。設定オフ・Windows などでは出ない） */
export const RestrictedFallback: Story = {
  render: () => <McpAppPanelRestrictedNote reason="ready-timeout" />,
};

/** リソースを取っているあいだ */
export const Loading: Story = { render: () => <McpAppPanelLoading /> };

/** デスクトップ版の起動直後。バックエンド（sidecar）が動き出すのを待っている */
export const WaitingBackend: Story = { render: () => <McpAppPanelLoading waiting /> };

/** 枠を開けない環境（canShowAppPanels が false。v0.201.x までの Windows のデスクトップ版） */
export const UnsupportedPlatform: Story = {
  render: () => <McpAppPanelNotice reason="unsupported-platform" server="chart-server" />,
};

/** 結果が大きくてサーバーが載せなかった */
export const Omitted: Story = { render: () => <McpAppPanelNotice reason="omitted" server="chart-server" /> };

/** リソースの取得に失敗（サーバー名を出し、設定の確認を促す） */
export const ResourceFailed: Story = {
  render: () => <McpAppPanelNotice reason="resource-failed" server="chart-server" />,
};

/** Web 版で裏のサービス（sidecar）に届かない */
export const Unreachable: Story = { render: () => <McpAppPanelNotice reason="unreachable" server="chart-server" /> };

/** 枠の下端の取っ手（枠の代わりに点線の箱）。ドラッグ・上下キーで高さを変え、ダブルクリックで画面に任せる（既定 240px） */
function HandleDemo({ initial }: { initial: number | null }) {
  const [user, setUser] = useState<number | null>(initial);
  const [preview, setPreview] = useState<number | null>(initial);
  const h = preview ?? 240;
  return (
    <div>
      <div
        className="flex items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground"
        style={{ height: h }}
      >
        {h}px {user === null && preview === null ? "（画面に任せる）" : ""}
      </div>
      <PanelResizeHandle
        height={h}
        auto={preview === null}
        onPreview={setPreview}
        onCommit={(next) => {
          setUser(next);
          setPreview(next);
        }}
      />
    </div>
  );
}

export const ResizeHandleAuto: Story = { render: () => <HandleDemo initial={null} /> };
export const ResizeHandleUserHeight: Story = { render: () => <HandleDemo initial={360} /> };


/** 画面が大きく開く機能に対応しているとき、枠の右上に重ねる丸いボタン（枠の代わりに点線の箱） */
export const ExpandButton: Story = {
  render: () => (
    <div className="relative">
      <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
        画面の枠
      </div>
      <McpAppPanelExpandButton onClick={() => {}} />
    </div>
  ),
};

/** 大きく開いたときの上の帯（枠の外にあるので画面からは消せない。下は枠の代わりの箱） */
export const FullscreenBar: Story = {
  render: () => (
    <div className="overflow-hidden rounded-md border border-border bg-background">
      <McpAppPanelFullscreenBar tool="render_chart" server="chart-server" onRestore={() => {}} />
      <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">画面の枠（残りの高さをすべて使う）</div>
    </div>
  ),
};

/** 画面がファイルを 1 件保存しようとしているとき（枠の下の確認の行） */
export const DownloadRequestSingle: Story = {
  render: () => (
    <McpAppPanelDownloadRequest
      files={[{ name: "result.csv", mimeType: "text/csv", size: 2048 }]}
      onAccept={() => {}}
      onDismiss={() => {}}
    />
  ),
};

/** 複数件（名前・種類・大きさを並べる） */
export const DownloadRequestMultiple: Story = {
  render: () => (
    <McpAppPanelDownloadRequest
      files={[
        { name: "result.csv", mimeType: "text/csv", size: 2048 },
        { name: "chart.png", mimeType: "image/png", size: 3.5 * 1024 * 1024 },
        { name: "notes", mimeType: "", size: 300 },
      ]}
      onAccept={() => {}}
      onDismiss={() => {}}
    />
  ),
};

/** 画面が求めたが未対応の機能が 1 種類 */
export const UnsupportedSingle: Story = { render: () => <McpAppPanelUnsupportedNote features={["camera"]} /> };

/** 複数（読点でつなぐ） */
export const UnsupportedMultiple: Story = {
  render: () => <McpAppPanelUnsupportedNote features={["camera", "microphone", "frames", "pip", "sampling"]} />,
};
