// 「続きを別のページへ」の提案を、実際のエディタで確かめるストーリー。
//
// ステップの ⠿ メニュー「ここから新しいノートを作る」を押した直後に、新しいページが
// どう見えるかを、元のステップのできたものの数ごとに並べる。
//
// 提案の中身:
//   - 新しいページの先頭に、最初のステップを作る
//   - できたものが 1 つ: 何も聞かずに、最初のステップが受け取る
//   - 2 つ以上: 「使ったもの」の欄に候補を出す（押したものだけ受け取る）
//   - 0 個: 最初のステップだけ。ページどうしの線（どのステップから作ったか）は今と同じ
//   - 受け取った物は、欄の中に青い名前で出す（今は欄に入らず、表のまま下に残る）
//
// この試作に入っているのは、欄の表示（受け取った物・候補）と受け取りの処理まで。
// ページを作る側の配線（最初のステップを作る・1 つなら受け取る・同じフォルダに入れる・
// 候補をいつまで出すか）は、形が決まってから入れる。
//
// 見るべきところ:
//   - 受け取った物が、ほかの物と同じ並びに、リンクと分かる色で入っているか
//   - 候補が「足すボタン」と同じ並びで、何が増えるかを言えているか
//   - 候補の代わりに、今ある選ぶ窓を開く形（比べる用）とどちらがよいか
//   - 新しいページの題: 今の決まり（↳ ＋ 元のブロックの題）のままでよいか
//
// 受け取った行・候補・選ぶ窓は、play で本物の操作をたどって出している（見た目を
// 作り込んだモックではない）。

import { useEffect, useMemo, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SandboxEditor } from "../../base/editor";
import { stepBlock } from "./index";
import "../../app.css";
import { LabelStoreProvider, ProvLabelsEnabledProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider } from "../../features/table-meta/store";
import { MediaInlineLabelProvider } from "../../features/inline-label/media-store";
import { BlockAlignmentProvider } from "../../features/block-alignment/store";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import {
  buildProcessEntry,
  clearLatestProcessIndex,
  setLatestProcessIndex,
  type ProcessIndex,
} from "../../features/network-graph/process-index";
import { PROCESS_INDEX_VERSION } from "../../features/network-graph/process-index-version";
import { normalizeTableRowIdentities } from "../../lib/table-row-identity";
import type { GraphiumDocument } from "../../lib/document-types";
import { t } from "../../i18n";
import { setPageOrigin } from "./step-handoff";

const SOURCE_NOTE_ID = "story-source-note";
const NEW_NOTE_ID = "story-new-note";
const SOURCE_TITLE = "LiCoO₂ の合成（12/24）";
const SOURCE_STEP_ID = "src-fire";
const SOURCE_STEP = "焼成";
const STAMP = "2026-12-24T09:00:00.000Z";

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) },
});
const step = (id: string, title: string, children: any[]) => ({
  id,
  type: "step",
  content: title ? [text(title)] : [],
  children,
});

/** 元のページ。最後のステップ「焼成」のできたものを、場合ごとに変える */
function sourceDoc(outputs: string[][]): GraphiumDocument {
  const fire: any[] = [
    table("src-fire-cond", [["温度", "時間"], ["850 ℃", "12 時間"]]),
    ...(outputs.length > 1 ? [table("src-fire-out", outputs)] : []),
  ];
  return normalizeTableRowIdentities({
    version: 1,
    title: SOURCE_TITLE,
    pages: [
      {
        id: "main",
        title: SOURCE_TITLE,
        blocks: [
          step("src-mix", "混合", [table("src-mix-out", [["名前"], ["混合粉"]])]),
          step(SOURCE_STEP_ID, SOURCE_STEP, fire),
        ],
        labels: {
          "src-mix-out": "output",
          "src-fire-cond": "attribute",
          ...(outputs.length > 1 ? { "src-fire-out": "output" } : {}),
        },
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: STAMP,
    modifiedAt: STAMP,
  } as unknown as GraphiumDocument);
}

function indexFor(outputs: string[][]): ProcessIndex {
  const entry = buildProcessEntry(SOURCE_NOTE_ID, sourceDoc(outputs), { modifiedTime: STAMP });
  return { version: PROCESS_INDEX_VERSION, updatedAt: STAMP, processes: entry ? [entry] : [] };
}

/** 押した直後の新しいページ。空の最初のステップ */
function newPageContent() {
  return [step("new-first", "", [{ type: "paragraph" }])];
}

function PageTitle({ children }: { children: ReactNode }) {
  // アプリではノートの題の欄。ここでは位置と大きさだけ合わせた見本
  return (
    <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.25, padding: "0 54px 12px" }}>
      {children}
    </div>
  );
}

function Case({
  outputs,
  note,
  candidates = true,
}: {
  /** 元のステップのできたものの表（1 行目は見出し）。見出しだけなら 0 個 */
  outputs: string[][];
  note: string;
  /** 元のステップを覚えて、候補を出すか（比べる用のストーリーでは出さない） */
  candidates?: boolean;
}) {
  // 選ぶ窓と候補は「最新の工程の索引」から、他のノートのできたものを読む
  useMemo(() => {
    setLatestProcessIndex(indexFor(outputs));
    setPageOrigin(NEW_NOTE_ID, candidates ? { noteId: SOURCE_NOTE_ID, stepId: SOURCE_STEP_ID } : null);
  }, [outputs, candidates]);
  useEffect(
    () => () => {
      clearLatestProcessIndex();
      setPageOrigin(NEW_NOTE_ID, null);
    },
    [],
  );
  return (
    <ProvLabelsEnabledProvider enabled>
      <LabelStoreProvider>
        <LinkStoreProvider noteId={NEW_NOTE_ID}>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <BlockAlignmentProvider>
                <AiAssistantProvider aiAvailable={false}>
                  <div style={{ width: 720, maxWidth: "100%", margin: "0 auto", paddingTop: 16 }}>
                    <p
                      style={{
                        margin: "0 54px 20px",
                        fontSize: 12,
                        lineHeight: 1.6,
                        color: "var(--color-text-tertiary)",
                      }}
                    >
                      {note}
                    </p>
                    <PageTitle>↳ {SOURCE_STEP}</PageTitle>
                    <SandboxEditor blocks={[stepBlock]} initialContent={newPageContent()} />
                  </div>
                </AiAssistantProvider>
              </BlockAlignmentProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

// ── play: 本物の操作を順にたどる ──

async function waitFor<T>(find: () => T | null | undefined, label: string): Promise<T> {
  const started = Date.now();
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() - started > 5000) throw new Error(`見つからない: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** 欄の候補（「+ 名前 ← 元のステップ」）を押す */
async function takeCandidate(canvasElement: HTMLElement, label: string) {
  const button = await waitFor(
    () => canvasElement.querySelector<HTMLElement>(`[data-step-candidate="${label}"]`),
    `候補 ${label}`,
  );
  button.click();
  await waitFor(() => canvasElement.querySelector(".gph-step-received"), "受け取った物");
}

/** 選ぶ窓（body に出る）の中から、文字で項目を探す */
function menuItem(label: string, role = "menuitem"): HTMLElement | null {
  const items = Array.from(document.querySelectorAll<HTMLElement>(`[role="${role}"]`));
  return items.find((item) => item.textContent?.includes(label)) ?? null;
}

/** 「前のステップ」の口 → 他のノートから選ぶ → 元のページ → 焼成、まで開く */
async function openSourceOutputs(canvasElement: HTMLElement) {
  const chip = await waitFor(
    () => canvasElement.querySelector<HTMLElement>('[data-test="step-prev-link"]'),
    "前のステップの口",
  );
  chip.click();
  (await waitFor(() => menuItem(t("step.chooseExternalNote")), "他のノートから選ぶ")).click();
  (await waitFor(() => menuItem(SOURCE_TITLE), "元のページ")).click();
  (await waitFor(() => menuItem(SOURCE_STEP), "元のステップ")).click();
}

const ONE = [["名前", "質量"], ["焼成粉末", "4.8 g"]];
const TWO = [["名前"], ["焼成粉末"], ["重量変化の記録"]];

const meta: Meta = {
  title: "Blocks/Step/続きを別のページへ（提案）",
  parameters: { layout: "padded" },
};
export default meta;
type Story = StoryObj;

export const OneOutput: Story = {
  name: "できたものが 1 つ",
  render: () => (
    <Case
      outputs={ONE}
      note="元のステップ「焼成」のできたものは「焼成粉末」の 1 つ。押した直後に、最初のステップが受け取っている（選んだ時点の「質量」も写る）。名前を押すと元のページが開く。× で外せる。"
    />
  ),
  // 作るときに自動で受け取るのと同じ結果になるよう、候補を 1 回押す
  play: async ({ canvasElement }) => takeCandidate(canvasElement, "焼成粉末"),
};

export const ManyOutputs: Story = {
  name: "できたものが 2 つ以上",
  render: () => (
    <Case
      outputs={TWO}
      note="できたものが 2 つある。どれを渡すかは決められないので、「使ったもの」に候補として出す。押したものだけ受け取る。"
    />
  ),
};

export const ManyOutputsOneTaken: Story = {
  name: "2 つ以上のうち 1 つを受け取ったあと",
  render: () => (
    <Case outputs={TWO} note="候補の「焼成粉末」を押したあと。もう 1 つは候補のまま残る（要らなければ、そのままでよい）。" />
  ),
  play: async ({ canvasElement }) => takeCandidate(canvasElement, "焼成粉末"),
};

export const NoOutput: Story = {
  name: "できたものが 0 個",
  render: () => (
    <Case
      outputs={[["名前"]]}
      note="元のステップにできたものが書かれていない。最初のステップだけができる。ページどうしの線（どのステップから作ったか）は今と同じく残る。"
    />
  ),
};

export const ComparePicker: Story = {
  name: "（比べる）2 つ以上を、今ある選ぶ窓で選ぶ",
  render: () => (
    <Case
      outputs={TWO}
      candidates={false}
      note="候補を出す代わりに、今ある「前のステップ」の選ぶ窓を、元のステップのできたものの列で開いた姿。新しい部品は増えないが、4 列に広がる。"
    />
  ),
  play: async ({ canvasElement }) => {
    await openSourceOutputs(canvasElement);
    await waitFor(() => menuItem("重量変化の記録", "menuitemcheckbox"), "できたものの列");
  },
};
