// IngestToast — AI 処理（Ingest / Wiki パイプライン）の進捗トースト
// 画面右下に fixed 表示される。ヘッダーの ∨ で最小化（ピル表示）、ピルをクリックで再展開。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { t } from "../../i18n";
import { contradictionNoticeItem } from "./contradiction-notice";
import { IngestToast, type IngestToastState } from "./IngestToast";

const meta: Meta<typeof IngestToast> = {
  title: "Molecules/IngestToast",
  component: IngestToast,
  parameters: { layout: "fullscreen" },
};
export default meta;

type Story = StoryObj<typeof IngestToast>;

/** dismiss 後に再表示できるラッパー（完了トーストは実挙動どおり 5 秒で自動的に消える） */
function ToastPlayground({ initial }: { initial: IngestToastState }) {
  const [state, setState] = useState<IngestToastState>(initial);
  return (
    <div className="min-h-[420px] p-4 space-y-2">
      <p className="text-xs text-muted-foreground max-w-md">
        トーストは画面右下に fixed 表示されます。ヘッダーの ∨ ボタンで最小化（進捗ピルに切り替え）、
        ピルをクリックすると再展開します。完了トーストは 5 秒で自動的に消えます。
      </p>
      {state === null && (
        <button
          className="text-xs underline text-primary"
          onClick={() => setState(initial)}
        >
          トーストを再表示
        </button>
      )}
      <IngestToast state={state} onDismiss={() => setState(null)} />
    </div>
  );
}

/** 大量アイテム処理中 — 最小化が効くケース（チャット欄と重なる高さまで成長する） */
export const ManyItemsActive: Story = {
  name: "処理中（大量アイテム）",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          { id: "1", status: "success", noteTitle: "Cu粉末の焼結実験（第1回）", result: "3 claims" },
          { id: "2", status: "success", noteTitle: "シリカ管の前処理手順", result: "2 claims" },
          { id: "3", status: "success", noteTitle: "XRD 分析結果", result: "4 claims" },
          {
            id: "4",
            status: "generating",
            noteTitle: "ゼーベック係数の温度依存性",
            detail: "claims...",
            stages: [
              { key: "topics", label: "Topics", status: "done", detail: "1 topic" },
              { key: "atomize", label: "Atomize", status: "running" },
              { key: "lint", label: "Lint", status: "pending" },
            ],
          },
          { id: "5", status: "queued", noteTitle: "第2回焼結実験の計画" },
          { id: "6", status: "queued", noteTitle: "SPS 装置の操作メモ" },
          { id: "7", status: "queued", noteTitle: "熱電材料レビュー論文の抜粋" },
          { id: "8", status: "queued", noteTitle: "粒界偏析と伝導率の関係" },
        ],
      }}
    />
  ),
};

/** 全件成功（5 秒で自動 dismiss） */
export const AllSuccess: Story = {
  name: "全件完了",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          { id: "1", status: "success", noteTitle: "Cu粉末の焼結実験（第1回）", result: "3 claims" },
          { id: "2", status: "success", noteTitle: "シリカ管の前処理手順", result: "2 claims" },
        ],
      }}
    />
  ),
};

/** トピック改訂後、未照合の文があるときに添える「出典照合を開く」導線 */
export const WithSourceCheckPrompt: Story = {
  name: "出典照合の導線あり",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          { id: "1", status: "success", noteTitle: "Al3V の格子熱伝導率", result: "1 wiki(s) · トピック: 作成 0 件・更新 1 件" },
          {
            id: "source-check-prompt:demo",
            status: "success",
            noteTitle: "出典照合",
            result: "未照合 3 文",
            action: { label: "出典照合を開く", onClick: () => alert("open source check") },
            // 案内の行なので見出しの件数には数えない（実装と揃える）
            excludeFromCount: true,
          },
        ],
      }}
    />
  ),
};

/** 破棄した frame 項目の注記 — 結果行は truncate されるので独立行に折り返して出す */
export const WithDroppedFramesNotice: Story = {
  name: "構造の破棄件数あり",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          {
            id: "1",
            status: "success",
            noteTitle: "ボールミル粉砕と κ_lat の関係",
            result: "2 wiki(s) · トピック: 作成 1 件・更新 0 件",
            notice: "原文で確認できなかった構造を 2 件破棄",
          },
        ],
      }}
    />
  ),
};

/** エラー混じり — 最小化ピルにも赤いエラー件数が出る */
export const WithErrors: Story = {
  name: "エラーあり",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          { id: "1", status: "success", noteTitle: "Cu粉末の焼結実験（第1回）", result: "3 claims" },
          {
            id: "2",
            status: "error",
            noteTitle: "シリカ管の前処理手順",
            result: "LLM API error: 401 Unauthorized — サブスクリプションの再認証が必要です",
          },
          {
            id: "3",
            status: "generating",
            noteTitle: "XRD 分析結果",
            detail: "claims...",
          },
          { id: "4", status: "queued", noteTitle: "第2回焼結実験の計画" },
        ],
      }}
    />
  ),
};

/** 全部終わって失敗があるとき — 赤い地。下の本文が透けないこと（明暗とも） */
export const DoneWithErrors: Story = {
  name: "完了（エラーあり）",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          { id: "1", status: "success", noteTitle: "Cu粉末の焼結実験（第1回）", result: "3 claims" },
          { id: "2", status: "error", noteTitle: "シリカ管の前処理手順", result: "LLM API error: 401 Unauthorized" },
        ],
      }}
    />
  ),
};

/** 停止ボタン付き — 処理中に onStop を渡すとヘッダー右に ■ が出る。押すと「停止しています…」に変わり、
 *  実装側が fetch を abort → 残りを aborted に畳む。ここでは 800ms 後にその結果を再現する */
function StoppableToast() {
  const running: IngestToastState = {
    items: [
      { id: "1", status: "success", noteTitle: "Cu粉末の焼結実験（第1回）", result: "3 claims" },
      { id: "2", status: "generating", noteTitle: "XRD 分析結果（Kimi で数分かかる）", detail: "AI analyzing..." },
      { id: "3", status: "queued", noteTitle: "第2回焼結実験の計画" },
      { id: "4", status: "queued", noteTitle: "シリカ管の前処理手順" },
    ],
  };
  const [state, setState] = useState<IngestToastState>(running);
  return (
    <div className="min-h-[420px] p-4 space-y-2">
      <p className="text-xs text-muted-foreground max-w-md">
        ヘッダー右端の ■ が「停止」。押すと処理中の 1 件と残りのキューが「中断しました」に畳まれ、
        完了済み（✓）はそのまま残る。
      </p>
      {state === null && (
        <button className="text-xs underline text-primary" onClick={() => setState(running)}>
          トーストを再表示
        </button>
      )}
      <IngestToast
        state={state}
        onDismiss={() => setState(null)}
        onStop={() => {
          setTimeout(() => {
            setState({
              items: [
                { id: "1", status: "success", noteTitle: "Cu粉末の焼結実験（第1回）", result: "3 claims" },
                { id: "2", status: "aborted", noteTitle: "XRD 分析結果（Kimi で数分かかる）", result: "中断しました" },
                { id: "3", status: "aborted", noteTitle: "第2回焼結実験の計画", result: "中断しました" },
                { id: "4", status: "aborted", noteTitle: "シリカ管の前処理手順", result: "中断しました" },
              ],
            });
          }, 800);
        }}
      />
    </div>
  );
}

export const Stoppable: Story = {
  name: "停止ボタン（処理中 → 中断）",
  render: () => <StoppableToast />,
};

/**
 * マニュアル用（英語・パン作りの世界観）。長い資料を窓に分けて読んでいる最中の進捗。
 * 「窓 5/32」まで進んだところを撮る想定（scripts/manual-screenshots-windows.mjs）。
 */
export const ManualWindowProgress: Story = {
  name: "Manual (English, window progress)",
  render: () => (
    <div className="min-h-[360px] p-4">
      <IngestToast
        state={{
          items: [
            {
              id: "1",
              status: "success",
              noteTitle: "Sourdough starter — week 1",
              result: "2 claims",
            },
            {
              id: "2",
              status: "generating",
              noteTitle: "Fermentation science (handbook, 118 pages)",
              detail: "Reading the source",
              stages: [
                { key: "topics", label: "Topics", status: "running", detail: "Source 2/6 · window 5/32" },
                { key: "atomize", label: "Insights", status: "pending" },
                { key: "lint", label: "Check", status: "pending" },
              ],
            },
          ],
        }}
        onDismiss={() => {}}
        onStop={() => {}}
      />
    </div>
  ),
};

/** 補完だけが走っている（件数に数えない項目のみ）— 見出しは項目タイトル。最小化ピルも 0/0 にならない */
export const UncountedOnlyActive: Story = {
  name: "補完のみ（実行中）",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          {
            id: "bf",
            status: "generating",
            noteTitle: "判断・規則の構造を補完",
            detail: "3 / 12",
            excludeFromCount: true,
          },
        ],
      }}
    />
  ),
};

/** 手入れの長い進み具合 — 題の下の行に折り返して全文を出す（横にはみ出さない） */
export const UncountedLongProgress: Story = {
  name: "手入れ（長い進み具合）",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          {
            id: "st",
            status: "generating",
            noteTitle: "資料からトピックを作る",
            progress:
              "作っています… 資料 1/337 · 作成・更新したトピック 3 件 · 2 本目「全粒粉の加水率と発酵時間の関係を調べた記録…」のトピックを書いています（5/12）（窓 2/9）",
            excludeFromCount: true,
          },
          { id: "l1", status: "error", noteTitle: "⚠ 加水率の不一致", result: "どちらの値がより信頼できるかを確認し、記述を整理してください。" },
        ],
      }}
    />
  ),
};

/** 補完が失敗で終わった — 赤系の配色とエラーアイコン（最小化ピルも同じ） */
export const UncountedOnlyError: Story = {
  name: "補完のみ（エラー）",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          {
            id: "bf",
            status: "error",
            noteTitle: "判断・規則の構造を補完",
            result: "モデルに接続できませんでした",
            excludeFromCount: true,
          },
        ],
      }}
    />
  ),
};

/** 補完の完了 — 「詳細」で結果ダイアログを開く */
export const UncountedOnlyWithDetails: Story = {
  name: "補完のみ（完了・詳細ボタン）",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          {
            id: "bf",
            status: "success",
            noteTitle: "判断・規則の構造を補完",
            result: "完了 8 件・スキップ 2 件",
            notice: "原文で確認できなかった構造を 3 件破棄",
            excludeFromCount: true,
            action: { label: "詳細", onClick: () => {} },
          },
        ],
      }}
    />
  ),
};

/**
 * 所要時間つき。終わった行には確定値（1m 23s）、走っているステージには経過（1 秒ごとに進む）。
 * 時刻は note-app の stampIngestTimings が刻む（このストーリーでは手で与えている）。
 */
export const WithElapsed: Story = {
  name: "所要時間（確定値と経過）",
  render: () => {
    const now = Date.now();
    return (
      <div className="min-h-[360px] p-4">
        <IngestToast
          state={{
            items: [
              { id: "1", status: "success", noteTitle: "熱電材料の測定ノート", result: "3 wiki(s)", startedAt: now - 83_000, endedAt: now - 60_000 },
              { id: "2", status: "success", noteTitle: "焼結条件の比較", result: "1 wiki(s)", startedAt: now - 60_000, endedAt: now - 42_000 },
              {
                id: "p",
                status: "generating",
                noteTitle: "🧠 Knowledge pipeline",
                stages: [
                  { key: "topics", label: "Topics", status: "running", detail: "資料 2/2・窓 5/9", startedAt: now - 42_000 },
                  { key: "atomize", label: "Atomize", status: "pending" },
                  { key: "lint", label: "Lint", status: "pending" },
                ],
              },
            ],
          }}
          onDismiss={() => {}}
          onStop={() => {}}
        />
      </div>
    );
  },
};

/** 残り時間つき。3 件以上終わると見出しに「残り 約 N 分」が付く */
export const WithRemainingEstimate: Story = {
  name: "残り時間の目安",
  render: () => {
    const now = Date.now();
    const min = 60_000;
    return (
      <div className="min-h-[360px] p-4">
        <IngestToast
          state={{
            items: [
              { id: "1", status: "success", noteTitle: "バゲットの発酵メモ", result: "3 wiki(s)", startedAt: now - 8 * min, endedAt: now - 6 * min },
              { id: "2", status: "success", noteTitle: "クロワッサンの折り込み", result: "2 wiki(s)", startedAt: now - 6 * min, endedAt: now - 4 * min },
              { id: "3", status: "success", noteTitle: "食パンの焼成温度", result: "1 wiki(s)", startedAt: now - 4 * min, endedAt: now - 2 * min },
              { id: "4", status: "generating", noteTitle: "天然酵母の育て方", startedAt: now - 2 * min },
              { id: "5", status: "queued", noteTitle: "ライ麦パンの配合" },
              { id: "6", status: "queued", noteTitle: "ベーグルのボイル時間" },
            ],
          }}
          onDismiss={() => {}}
          onStop={() => {}}
        />
      </div>
    );
  },
};

/** 自動の点検が食い違いを見つけたとき — 失敗ではないので赤くせず、件数と行き先だけを出す */
export const ContradictionNotice: Story = {
  name: "食い違いの案内",
  render: () => (
    <ToastPlayground
      initial={{
        items: [
          contradictionNoticeItem(
            {
              issues: ["1", "2"].map((n) => ({
                type: "contradiction" as const, severity: "error" as const,
                title: n, description: "", suggestion: "", affectedWikiIds: [`a${n}`, `b${n}`],
              })),
              summary: { total: 2, contradictions: 2, orphans: 0, gaps: 0, stale: 0, redundant: 0, missingSource: 0 },
              analyzedAt: "2026-12-23T00:00:00Z",
            },
            {
              title: (count) => t("ingest.contradictionNotice", { count: String(count) }),
              notice: t("ingest.contradictionNoticeHint"),
              action: t("ingest.openUpkeep"),
            },
            () => console.info("[story] open upkeep"),
          )!,
        ],
      }}
    />
  ),
};
