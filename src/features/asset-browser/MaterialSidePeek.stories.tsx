// MaterialSidePeek の Storybook
// type 別 viewer + inline モード（list の右側に並べた状態）を確認する

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { MaterialSidePeek } from "./MaterialSidePeek";
import { MaterialListItem, MaterialListHeader } from "./MaterialListItem";
import type { MediaIndexEntry } from "./media-index";
import { LocaleProvider, syncLocale } from "../../i18n";
import "../../app.css";

const now = new Date();
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();

// ── モック素材（type ごと、実画像を含む） ──
// 実画像は picsum.photos のシード固定で安定表示
const IMAGE: MediaIndexEntry = {
  fileId: "mat-img",
  name: "Cu粉末焼結実験のSEM画像.png",
  type: "image",
  mimeType: "image/png",
  url: "https://picsum.photos/seed/sem-cu/1024/768",
  thumbnailUrl: "https://picsum.photos/seed/sem-cu/256/192",
  uploadedAt: hoursAgo(3),
  usedIn: [
    { noteId: "note-1", noteTitle: "Cu粉末の焼結実験（第1回）", blockId: "b1" },
    { noteId: "note-7", noteTitle: "第2回焼結実験の計画", blockId: "b2" },
  ],
};

const PDF: MediaIndexEntry = {
  fileId: "mat-pdf",
  name: "Theory of Sintering by Kingery (1958).pdf",
  type: "pdf",
  mimeType: "application/pdf",
  url: "https://www.africau.edu/images/default/sample.pdf",
  thumbnailUrl: "",
  uploadedAt: daysAgo(2),
  usedIn: [
    { noteId: "note-6", noteTitle: "文献レビュー: Cu焼結の最適条件", blockId: "b3" },
  ],
};

const URL_ENTRY: MediaIndexEntry = {
  fileId: "mat-url",
  name: "Materials Project — Cu phase diagram",
  type: "url",
  mimeType: "text/html",
  url: "https://materialsproject.org/materials/mp-30",
  thumbnailUrl: "",
  uploadedAt: daysAgo(5),
  usedIn: [
    { noteId: "note-1", noteTitle: "Cu粉末の焼結実験（第1回）", blockId: "b4" },
    { noteId: "note-5", noteTitle: "焼結パラメータ最適化メモ", blockId: "b5" },
    { noteId: "note-6", noteTitle: "文献レビュー: Cu焼結の最適条件", blockId: "b6" },
  ],
  urlMeta: {
    domain: "materialsproject.org",
    description: "First-principles calculations of materials properties: phase diagrams, band structures, and more.",
    ogImage: "https://picsum.photos/seed/mp-cu/1200/630",
  },
};

const VIDEO: MediaIndexEntry = {
  fileId: "mat-video",
  name: "焼結実験の様子.mp4",
  type: "video",
  mimeType: "video/mp4",
  url: "",
  thumbnailUrl: "",
  uploadedAt: hoursAgo(8),
  usedIn: [],
};

const AUDIO: MediaIndexEntry = {
  fileId: "mat-audio",
  name: "実験メモ.m4a",
  type: "audio",
  mimeType: "audio/mp4",
  url: "",
  thumbnailUrl: "",
  uploadedAt: daysAgo(1),
  usedIn: [
    { noteId: "note-7", noteTitle: "第2回焼結実験の計画", blockId: "b7" },
  ],
};

const FILE: MediaIndexEntry = {
  fileId: "mat-csv",
  name: "data-cu-sintering-2026.csv",
  type: "other",
  mimeType: "text/csv",
  url: "",
  thumbnailUrl: "",
  uploadedAt: daysAgo(7),
  usedIn: [
    { noteId: "note-3", noteTitle: "XRD 分析結果", blockId: "b9" },
  ],
};

const ALL = [IMAGE, PDF, URL_ENTRY, VIDEO, AUDIO, FILE];

// ── meta ──

const meta: Meta = {
  title: "AssetBrowser/MaterialSidePeek",
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div
        style={{
          minHeight: "100vh",
          background: "var(--color-background)",
          fontFamily: "'Inter', system-ui, sans-serif",
        }}
      >
        <Story />
      </div>
    ),
  ],
};
export default meta;

type Story = StoryObj;

// ── 単体 viewer 比較（inline） ──
const SinglePeek = ({ entry }: { entry: MediaIndexEntry }) => (
  <div style={{ display: "flex", height: "100vh" }}>
    {/* ダミー本文（背景に何か必要） */}
    <div
      style={{
        flex: 1,
        padding: 24,
        background: "var(--color-background)",
        overflow: "auto",
      }}
    >
      <h2 className="text-base font-semibold text-foreground mb-2">List view（背景）</h2>
      <p className="text-sm text-muted-foreground">
        サイドピークは右に inline で差し込まれる想定。background は操作可能。
      </p>
    </div>
    <MaterialSidePeek
      entry={entry}
      inline
      onClose={() => console.log("close")}
      onToggleFull={() => console.log("toggleFull")}
      onDelete={(e: MediaIndexEntry) => console.log("delete", e.fileId)}
      onNavigateNote={(id) => console.log("navigateNote", id)}
    />
  </div>
);

export const ImageEntry: Story = {
  name: "image",
  render: () => <SinglePeek entry={IMAGE} />,
};

export const PdfEntry: Story = {
  name: "pdf",
  render: () => <SinglePeek entry={PDF} />,
};

export const UrlEntry: Story = {
  name: "url（OGP + iframe toggle）",
  render: () => <SinglePeek entry={URL_ENTRY} />,
};

export const VideoEntry: Story = {
  name: "video",
  render: () => <SinglePeek entry={VIDEO} />,
};

export const AudioEntry: Story = {
  name: "audio",
  render: () => <SinglePeek entry={AUDIO} />,
};

export const FileEntry: Story = {
  name: "other（汎用ファイル）",
  render: () => <SinglePeek entry={FILE} />,
};

// ── インタラクション: list → side peek（実運用シミュレーション） ──
export const ListWithSidePeek: Story = {
  name: "List → SidePeek（実運用フロー）",
  parameters: {
    docs: {
      description: {
        story:
          "list の行をクリックするとサイドピークが開く想定の挙動。サイドピーク表示中も list は操作可能。",
      },
    },
  },
  render: () => {
    const Demo = () => {
      const [activeId, setActiveId] = useState<string | null>(IMAGE.fileId);
      const active = ALL.find((m) => m.fileId === activeId) ?? null;
      return (
        <div style={{ display: "flex", height: "100vh" }}>
          <div style={{ flex: 1, padding: 16, overflow: "auto", background: "var(--color-background)" }}>
            <h2 className="text-base font-semibold text-foreground mb-3">Materials</h2>
            <div className="border border-border rounded-md overflow-hidden overflow-x-auto">
              <table className="w-full min-w-[800px] text-sm">
                <MaterialListHeader sortKey="uploadedAt" sortAsc={false} />
                <tbody>
                  {ALL.map((entry, i) => (
                    <MaterialListItem
                      key={entry.fileId}
                      entry={entry}
                      index={i}
                      selected={activeId === entry.fileId}
                      onOpen={(e) => setActiveId(e.fileId)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {active && (
            <MaterialSidePeek
              entry={active}
              inline
              onClose={() => setActiveId(null)}
              onToggleFull={() => console.log("toggleFull")}
              onDelete={(e: MediaIndexEntry) => console.log("delete", e.fileId)}
              onNavigateNote={(id) => console.log("navigateNote", id)}
            />
          )}
        </div>
      );
    };
    return <Demo />;
  },
};

// ── 未登録 URL（transient エントリ）→「素材に登録」動線 ──
// AI チャットの挿入や手打ちで本文に入ったリンクをクリックすると、
// buildUrlPeekEntry のアドホックエントリ（fileId: "url:<URL>", usedIn 空）で
// ピークが開く。ここから後追いで素材登録するヘッダーボタンの確認用ストーリー。
const TRANSIENT_URL: MediaIndexEntry = {
  fileId: "url:https://www.nature.com/articles/s41467-sintering-review",
  name: "nature.com",
  type: "url",
  mimeType: "text/x-uri",
  url: "https://www.nature.com/articles/s41467-sintering-review",
  thumbnailUrl: "",
  uploadedAt: hoursAgo(1),
  usedIn: [],
  urlMeta: { domain: "nature.com" },
};

export const UnregisteredUrl: Story = {
  name: "url 未登録（素材に登録ボタン）",
  parameters: {
    docs: {
      description: {
        story:
          "未登録 URL の transient ピーク。ヘッダーに「素材に登録」を表示し、押すと登録中→登録済み（ボタン消滅・Full 昇格解禁）に切り替わるデモ。",
      },
    },
  },
  render: () => {
    const Demo = () => {
      const [entry, setEntry] = useState(TRANSIENT_URL);
      const registered = entry.fileId !== TRANSIENT_URL.fileId;
      return (
        <div style={{ display: "flex", height: "100vh" }}>
          <div style={{ flex: 1, padding: 24, background: "var(--color-background)" }}>
            <h2 className="text-base font-semibold text-foreground mb-2">
              本文リンクをクリックした状態（背景）
            </h2>
            <p className="text-sm text-muted-foreground">
              AI チャット由来などの未登録リンク。ピークで精査 → ヘッダーの「素材に登録」で
              その場で素材化する流れ。登録すると実エントリに差し替わる。
            </p>
            <p className="text-sm text-muted-foreground mt-2">
              状態: {registered ? "登録済み（ボタン消滅・Maximize 表示）" : "未登録（登録ボタン表示・Maximize 非表示）"}
            </p>
          </div>
          <MaterialSidePeek
            entry={entry}
            inline
            onClose={() => console.log("close")}
            onToggleFull={registered ? () => console.log("toggleFull") : undefined}
            onNavigateNote={(id) => console.log("navigateNote", id)}
            onRegisterAsset={
              registered
                ? undefined
                : () => {
                    // 実アプリ: registerUrlAsset → OGP 取得 → mediaIndex 追加 → entry 差し替え。
                    // ここではメタデータ取得の待ち時間を模して 1.2 秒後に差し替える。
                    setTimeout(() => {
                      setEntry({
                        ...TRANSIENT_URL,
                        fileId: "url_demo_registered",
                        name: "Sintering mechanisms of Cu nanoparticles — Nature Communications",
                        usedIn: [
                          { noteId: "note-1", noteTitle: "Cu粉末の焼結実験（第1回）", blockId: "b1" },
                        ],
                      });
                    }, 1200);
                  }
            }
          />
        </div>
      );
    };
    return <Demo />;
  },
};

// ── オーバーレイモード（portal、fixed 配置） ──
export const OverlayMode: Story = {
  name: "Overlay（portal モード）",
  parameters: {
    docs: {
      description: {
        story:
          "inline=false で portal + fixed 配置。画面右から被さるパターン。背景は操作可能（薄暗くしない）。",
      },
    },
  },
  render: () => (
    <div style={{ minHeight: "100vh", padding: 24, background: "var(--color-background)" }}>
      <h2 className="text-base font-semibold text-foreground mb-3">
        背景コンテンツ（操作可能）
      </h2>
      <p className="text-sm text-muted-foreground mb-2">
        画面右側に MaterialSidePeek が fixed で被さっている状態。
      </p>
      <MaterialSidePeek
        entry={IMAGE}
        onClose={() => console.log("close")}
        onToggleFull={() => console.log("toggleFull")}
        onDelete={(e: MediaIndexEntry) => console.log("delete", e.fileId)}
        onNavigateNote={(id) => console.log("navigateNote", id)}
      />
    </div>
  ),
};

// ── 狭い幅（853px 幅のウィンドウからサイドバー 256px を引いた 597px） ──
// 幅を保存していないときのピークは 320〜480px の伸縮式（ノートのサイドピークと同じ）に
// 「親の幅 − 360px」の上限を足した幅。固定 480px だと背景側（素材一覧）が 117px まで潰れ、
// ヘッダーの「アップロード」がピークの下に隠れて押せなかった。
export const NarrowContainer: Story = {
  name: "狭い幅（597px・既定幅は 320px で止まる）",
  render: () => (
    <div style={{ width: 597, height: 440, overflow: "hidden", outline: "1px dashed var(--color-border)" }}>
      <SinglePeek entry={IMAGE} />
    </div>
  ),
};

// ── マニュアル用（英語・パン作りの世界観） ──
// manual/materials-and-citations.md「Pasting a copied link」の図。
// scripts/manual-screenshots-copy-link.mjs が ⋯ を開いて、ヘッダーとメニューを切り抜く

const BREAD_PDF: MediaIndexEntry = {
  fileId: "mat-bread-pdf",
  name: "Sourdough guide.pdf",
  type: "pdf",
  mimeType: "application/pdf",
  url: "",
  thumbnailUrl: "",
  uploadedAt: daysAgo(3),
  usedIn: [
    { noteId: "note-bread-1", noteTitle: "Country loaf, 78% hydration", blockId: "b1" },
    { noteId: "note-bread-2", noteTitle: "Rye starter feeding log", blockId: "b4" },
  ],
};

export const ManualEnglish: Story = {
  name: "Manual (English, bread world): copy link",
  decorators: [
    (Story) => {
      syncLocale("en");
      return (
        <LocaleProvider>
          <Story />
        </LocaleProvider>
      );
    },
  ],
  render: () => (
    <div style={{ display: "flex", height: "100vh" }}>
      <div style={{ flex: 1, padding: 24, background: "var(--color-background)" }}>
        <h2 className="text-base font-semibold text-foreground mb-2">Documents</h2>
      </div>
      <MaterialSidePeek
        entry={BREAD_PDF}
        inline
        onClose={() => {}}
        onToggleFull={() => {}}
        onDelete={() => {}}
        onNavigateNote={() => {}}
      />
    </div>
  ),
};

// ── メモの印（ヘッダーの操作の並び）。押すと素材の小窓が開く ──
const MEMO_AT = "2026-10-30T10:00:00.000Z";

/**
 * ヘッダーの「全画面」の右に、メモの印つきの入口が並ぶ。1 件以上は件数が出て、押すと
 * 見出し＝素材名・全画面で開く・書く欄・メモの一覧の小窓が開く。
 */
export const WithMemos: Story = {
  name: "メモの印（画像・2 件）",
  render: () => (
    <div style={{ display: "flex", height: "100vh" }}>
      <div style={{ flex: 1, padding: 24, background: "var(--color-background)" }}>
        <h2 className="text-base font-semibold text-foreground mb-2">背景</h2>
      </div>
      <MaterialSidePeek
        entry={IMAGE}
        inline
        onClose={() => {}}
        onToggleFull={() => {}}
        onNavigateNote={() => {}}
        captureIndex={{
          version: 1,
          updatedAt: MEMO_AT,
          captures: [
            { id: "m1", text: "粒界に析出物が見える", createdAt: MEMO_AT, sourceAsset: { fileId: "mat-img", type: "image" } },
            { id: "m2", text: "倍率は 5000 倍", createdAt: "2026-10-30T09:00:00.000Z", sourceAsset: { fileId: "mat-img", type: "image" } },
          ],
        }}
        onCreateMemo={async () => {}}
        onOpenMemo={() => {}}
      />
    </div>
  ),
};

/** メモが無い素材。薄い「＋付箋」が常に見える（ヘッダーの入口なので hover を待たない） */
export const WithoutMemos: Story = {
  name: "メモの印（0 件・書ける）",
  render: () => (
    <div style={{ display: "flex", height: "100vh" }}>
      <div style={{ flex: 1, padding: 24, background: "var(--color-background)" }} />
      <MaterialSidePeek
        entry={PDF}
        inline
        onClose={() => {}}
        onToggleFull={() => {}}
        onNavigateNote={() => {}}
        captureIndex={{ version: 1, updatedAt: MEMO_AT, captures: [] }}
        onCreateMemo={async () => {}}
      />
    </div>
  ),
};

// ── 近道の印（AI との会話・画像の文字）。ある時だけ出て、押すと全画面のその面へ ──

/** 押した面を画面に出す（全画面に切り替わる代わり） */
const ShortcutPeek = ({ entry, memoCount = 0 }: { entry: MediaIndexEntry; memoCount?: number }) => {
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <div style={{ display: "flex", height: "100vh" }}>
      <div style={{ flex: 1, padding: 24, background: "var(--color-background)" }}>
        <h2 className="text-base font-semibold text-foreground mb-2">背景</h2>
        <p className="text-sm text-muted-foreground" data-test="opened-tab">
          {opened ? `全画面を「${opened}」の面で開く` : "印を押すと、ここに開く面が出る"}
        </p>
      </div>
      <MaterialSidePeek
        entry={entry}
        inline
        onClose={() => {}}
        onToggleFull={(tab) => setOpened(tab ?? "既定")}
        onNavigateNote={() => {}}
        aiAvailable
        captureIndex={{
          version: 1,
          updatedAt: MEMO_AT,
          captures: Array.from({ length: memoCount }, (_, i) => ({
            id: `sm${i}`,
            text: `メモ ${i + 1}`,
            createdAt: MEMO_AT,
            sourceAsset: { fileId: entry.fileId, type: entry.type },
          })),
        }}
        onCreateMemo={async () => {}}
      />
    </div>
  );
};

/** PDF にメモ 3 件・AI との会話が 2 つ残っている。見出しの下に「メモ 3」「AI との会話 2」が並ぶ */
export const ShortcutChats: Story = {
  name: "近道の印（PDF・メモ 3・AI との会話 2）",
  loaders: [
    async () => {
      const { getActiveProvider } = await import("../../lib/storage/registry");
      const { saveAssetChats } = await import("./asset-chat-store");
      const msg = (role: "user" | "assistant", content: string) => ({ role, content, timestamp: MEMO_AT });
      await saveAssetChats(getActiveProvider(), PDF.fileId, [
        { id: "c1", scopeBlockId: "", scopeType: "page", messages: [msg("user", "焼結の初期段階の式は？"), msg("assistant", "…")] },
        { id: "c2", scopeBlockId: "", scopeType: "page", messages: [msg("user", "粒径依存性は？"), msg("assistant", "…")] },
      ] as never);
      return {};
    },
  ],
  render: () => <ShortcutPeek entry={PDF} memoCount={3} />,
};

/** まだ何も無い PDF。薄い「メモを書く」「AI に質問」だけが並ぶ */
export const ShortcutEmpty: Story = {
  name: "近道の印（PDF・まだ何も無い）",
  render: () => <ShortcutPeek entry={{ ...PDF, fileId: "mat-pdf-empty" }} />,
};

/** 画像から文字を読み取り済み。見出しの下に「画像の文字」が出る */
export const ShortcutOcr: Story = {
  name: "近道の印（画像・読み取った文字あり）",
  render: () => <ShortcutPeek entry={{ ...IMAGE, ocrText: "SEM 5000x  Cu 900°C 2h" }} />,
};

/** マニュアル用（英語・パン作り）: PDF のピークの印。メモ 2・AI との会話 1 */
export const ManualPeekMarkers: Story = {
  name: "Manual (English, bread world): peek markers",
  decorators: [
    (Story) => {
      syncLocale("en");
      return (
        <LocaleProvider>
          <Story />
        </LocaleProvider>
      );
    },
  ],
  loaders: [
    async () => {
      const { getActiveProvider } = await import("../../lib/storage/registry");
      const { saveAssetChats } = await import("./asset-chat-store");
      const msg = (role: "user" | "assistant", content: string) => ({ role, content, timestamp: MEMO_AT });
      await saveAssetChats(getActiveProvider(), BREAD_PDF.fileId, [
        { id: "bc1", scopeBlockId: "", scopeType: "page", messages: [msg("user", "Why does a longer bulk ferment open the crumb?"), msg("assistant", "…")] },
      ] as never);
      return {};
    },
  ],
  render: () => (
    <div style={{ display: "flex", height: "100vh" }}>
      <div style={{ flex: 1, padding: 24, background: "var(--color-background)" }}>
        <h2 className="text-base font-semibold text-foreground mb-2">Documents</h2>
      </div>
      <MaterialSidePeek
        entry={BREAD_PDF}
        inline
        aiAvailable
        onClose={() => {}}
        onToggleFull={() => {}}
        onNavigateNote={() => {}}
        captureIndex={{
          version: 1,
          updatedAt: MEMO_AT,
          captures: [
            { id: "bm1", text: "Autolyse 30 min before adding salt", createdAt: MEMO_AT, sourceAsset: { fileId: BREAD_PDF.fileId, type: "pdf" } },
            { id: "bm2", text: "Hydration 75% gives the most open crumb", createdAt: MEMO_AT, sourceAsset: { fileId: BREAD_PDF.fileId, type: "pdf" } },
          ],
        }}
        onCreateMemo={async () => {}}
      />
    </div>
  ),
};
