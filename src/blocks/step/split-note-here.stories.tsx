// 「ここから下を新しいノートへ移す」の提案を、実際のエディタで見せるストーリー。
//
// 見せたいこと（一手間の無い流れ）:
//   1. ステップの ⠿ メニューに 1 つ足す。押したら、何も聞かずに移す
//      （題は今の「ここから新しいノートを作る」と同じ決まり = ↳ ＋ 押したステップの題）
//   2. 押した直後は、移した先のノートが開く。押したステップが、そのまま先頭にある。
//      右下に「元に戻す」（ゴミ箱へ送るときと同じ知らせ）
//   3. つなぎ目は、今ある口で見せる。新しい部品は足さない
//        - 移した先: 最初のステップの「使ったもの」に、元のノートの物が青い名前で入る
//        - 元のノート: 切り口のすぐ上のステップの「次のステップ」の口に、続きのノートの題が出る
//   4. 聞くのは、移すと止まるものがあるときだけ
//
// このストーリーの作り:
//   - ⠿ メニューの項目・「次のステップ」の口・受け取った物・知らせは、本物の部品
//   - 移す処理そのものは、まだ無い。押すと、用意しておいた「移したあと」のノートに
//     切り替える（元に戻すと、移す前に戻る）
//   - 青い名前を押すと元のノートへ、続きのノートの行を押すと移した先へ切り替わる
//     （アプリでノートを開く配線の代わり）

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SandboxEditor } from "../../base/editor";
import { stepBlock } from "./index";
import "../../app.css";
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
  useLabelStore,
} from "../../features/context-label/store";
import { LinkStoreProvider, useLinkStore } from "../../features/block-link/store";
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
import { NoteSideMenu } from "../../components/side-menu";
import { UndoToastHost, dismissUndoNotice, showUndoNotice } from "../../ui/undo-toast";
import { ConfirmHost, confirmAction } from "../../ui/confirm-dialog";
import { t } from "../../i18n";
import { setContinueInNewNoteFn, setPageOrigin, setSplitNoteFn } from "./step-handoff";

const ORIGIN_ID = "story-split-origin";
const MOVED_ID = "story-split-moved";
const BRANCH_ID = "story-split-branch";
const STEP_TITLES: Record<string, string> = { weigh: "秤量", mix: "混合", fire: "焼成", grind: "粉砕", xrd: "XRD" };
const ORIGIN_TITLE = "LiCoO₂ の合成（12/24）";
const STAMP = "2026-12-24T09:00:00.000Z";

type View = "before" | "moved" | "origin" | "branch";
type Labels = Record<string, string>;
type StepLink = { from: string; to: string };

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [text(c)]) })) },
});
const step = (id: string, title: string, children: any[]) => ({
  id,
  type: "step",
  content: [text(title)],
  children,
});
const blank = (id: string) => ({ id, type: "paragraph", content: [] });

// ── ノートの中身 ──

const weigh = step("weigh", "秤量", [
  table("weigh-in", [["名前", "質量"], ["Li₂CO₃", "1.85 g"], ["Co₃O₄", "4.01 g"]]),
]);
const mix = step("mix", "混合", [
  table("mix-cond", [["方法", "時間"], ["乳鉢", "30 分"]]),
  table("mix-out", [["名前"], ["混合粉"]]),
]);
/** 移す前の「焼成」。使ったものの「混合粉」は、同じノートの中の物（ふつうの文字） */
const fireBefore = step("fire", "焼成", [
  table("fire-in", [["名前"], ["混合粉"]]),
  table("fire-cond", [["温度", "時間"], ["900 ℃", "12 時間"]]),
  table("fire-out", [["名前"], ["焼成体"]]),
]);
/** 移したあとの「焼成」。使ったものは、元のノートから受け取る（開いたときに受け取らせる） */
const fireMoved = step("fire", "焼成", [
  table("fire-cond", [["温度", "時間"], ["900 ℃", "12 時間"]]),
  table("fire-out", [["名前"], ["焼成体"]]),
]);
const grind = step("grind", "粉砕", [blank("grind-body")]);
const xrd = step("xrd", "XRD", [blank("xrd-body")]);

const ORIGIN_LABELS: Labels = { "weigh-in": "material", "mix-cond": "attribute", "mix-out": "output" };
const MOVED_LABELS: Labels = { "fire-cond": "attribute", "fire-out": "output" };

const BEFORE = {
  blocks: [weigh, mix, fireBefore, grind, xrd],
  labels: { ...ORIGIN_LABELS, ...MOVED_LABELS, "fire-in": "material" } as Labels,
  links: [
    { from: "mix", to: "weigh" },
    { from: "fire", to: "mix" },
    { from: "grind", to: "fire" },
    { from: "xrd", to: "grind" },
  ] as StepLink[],
};
const ORIGIN_AFTER = {
  blocks: [weigh, mix],
  labels: ORIGIN_LABELS,
  links: [{ from: "mix", to: "weigh" }] as StepLink[],
};
const MOVED = {
  blocks: [fireMoved, grind, xrd],
  labels: MOVED_LABELS,
  links: [
    { from: "grind", to: "fire" },
    { from: "xrd", to: "grind" },
  ] as StepLink[],
};

// ── 工程の索引（ほかのノートの物と、続きのノートは、ここから読まれる） ──

function docOf(title: string, part: { blocks: any[]; labels: Labels }, crossTo?: string): GraphiumDocument {
  return normalizeTableRowIdentities({
    version: 1,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: part.blocks,
        labels: part.labels,
        // 続きのノートは、元のノートの「混合」から物を受け取っている
        provLinks: crossTo
          ? [
              {
                id: `cross-${title}`,
                sourceBlockId: "fire",
                targetBlockId: "mix",
                targetNoteId: crossTo,
                targetEntityId: "混合粉",
                type: "informed_by",
                layer: "prov",
                createdBy: "human",
                createdAt: STAMP,
              },
            ]
          : [],
        knowledgeLinks: [],
      },
    ],
    createdAt: STAMP,
    modifiedAt: STAMP,
  } as unknown as GraphiumDocument);
}

/** 移したあとの索引。続きのノートの題を渡すと、その数だけ続きができる */
function indexAfter(movedTitles: string[]): ProcessIndex {
  const entries = [
    buildProcessEntry(ORIGIN_ID, docOf(ORIGIN_TITLE, ORIGIN_AFTER), { modifiedTime: STAMP }),
    ...movedTitles.map((title, i) =>
      buildProcessEntry(i === 0 ? MOVED_ID : `${MOVED_ID}-${i}`, docOf(title, MOVED, ORIGIN_ID), {
        modifiedTime: STAMP,
      }),
    ),
  ];
  return {
    version: PROCESS_INDEX_VERSION,
    updatedAt: STAMP,
    processes: entries.filter((entry): entry is NonNullable<typeof entry> => !!entry),
  };
}

// ── 画面 ──

function PageTitle({ children }: { children: ReactNode }) {
  // アプリではノートの題の欄。ここでは位置と大きさだけ合わせた見本
  return (
    <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.25, padding: "0 54px 12px" }}>
      {children}
    </div>
  );
}

/** 印と、同じノートの中の線を、開いたときの姿にする */
function Seed({ labels, links }: { labels: Labels; links: StepLink[] }) {
  const labelStore = useLabelStore();
  const linkStore = useLinkStore();
  useLayoutEffect(() => {
    labelStore.restoreSnapshot({ labels: Object.entries(labels), attributes: [] });
    for (const link of links) {
      linkStore.addLink({
        sourceBlockId: link.from,
        targetBlockId: link.to,
        type: "informed_by",
        createdBy: "human",
      });
    }
    // 開いたときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/** 移した先を開いたとき、元のノートの物を受け取らせる（移す処理が線を付け替えるのと同じ結果にする） */
function ReceiveOnOpen({ name }: { name: string }) {
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      const button = document.querySelector<HTMLElement>(`[data-step-candidate="${name}"]`);
      if (button) {
        button.click();
        window.clearInterval(timer);
      } else if (Date.now() - started > 5000) {
        window.clearInterval(timer);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [name]);
  return null;
}

function Page({
  noteId,
  title,
  part,
  receive,
  fromStep,
}: {
  noteId: string;
  title: string;
  part: { blocks: any[]; labels: Labels; links: StepLink[] };
  receive?: string;
  /** 元のノートのどのステップの続きか（題の下の行に出す） */
  fromStep?: string;
}) {
  return (
    <ProvLabelsEnabledProvider enabled>
      <LabelStoreProvider>
        <LinkStoreProvider noteId={noteId}>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <BlockAlignmentProvider>
                <AiAssistantProvider aiAvailable={false}>
                  <Seed labels={part.labels} links={part.links} />
                  {receive && <ReceiveOnOpen name={receive} />}
                  <PageTitle>{title}</PageTitle>
                  {fromStep && (
                    <div style={{ padding: "0 54px 14px" }}>
                      {/* 元のノートへ戻る行。アプリでは、ノートの派生元（derivedFromNoteId）から描く */}
                      <button type="button" className="gph-note-continued-from" data-open-origin>
                        ← {t("step.continuedFrom", { note: ORIGIN_TITLE, step: fromStep })}
                      </button>
                    </div>
                  )}
                  <SandboxEditor
                    blocks={[stepBlock]}
                    initialContent={part.blocks}
                    sideMenu={NoteSideMenu}
                  />
                </AiAssistantProvider>
              </BlockAlignmentProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

const NOTES: Record<View, string> = {
  before:
    "移す前。「焼成」の見出しにポインタを置くと、上の境目に「ここでノートを分ける」が出る（左の ⠿ のメニューにも同じ項目がある）。押しても、聞かれることは無い。",
  moved:
    "押した直後。移した先のノートが開き、押した「焼成」がそのまま先頭にある。使ったものの青い「混合粉」は元のノートの物で、押すと元のノートが開く。右下の「元に戻す」で、移す前に戻る。",
  branch:
    "「新しいノートで続ける」を押した直後。空のノートが開く。元のノートのステップは動かない。元のステップのできたものは、最初のステップの候補に出る。",
  origin:
    "元のノート。「混合」の右の口に、続きのノートの題が出る。押すと、続きのノートの一覧が開く。",
};

function Flow({
  start = "before",
  movedTitles = ["↳ 焼成"],
  toastOnOpen = false,
  askOnOpen = false,
}: {
  start?: View;
  /** 続きのノートの題。2 つ渡すと、同じステップから 2 本の続きがある姿になる */
  movedTitles?: string[];
  /** 開いたときから「元に戻す」を出しておく（押した直後の姿を見せる用） */
  toastOnOpen?: boolean;
  /** 開いたときに、止まるものがあるときの確かめを出す */
  askOnOpen?: boolean;
}) {
  const [view, setView] = useState<View>(start);
  // 枝を出したステップと、そのときの元のノートの姿
  const [branch, setBranch] = useState<{ stepId: string; from: View } | null>(null);
  const movedTitle = movedTitles[0];

  const moveNow = useMemo(
    () => () => {
      setView("moved");
      showUndoNotice({
        message: t("editor.splitNoteDone", { title: movedTitle }),
        onUndo: () => setView("before"),
      });
    },
    [movedTitle],
  );

  // 選ぶ窓・候補・続きの口は「最新の工程の索引」を読む。描く前にそろえておく
  useMemo(() => {
    if (view === "branch" && branch) {
      const part = branch.from === "before" ? BEFORE : ORIGIN_AFTER;
      const entry = buildProcessEntry(ORIGIN_ID, docOf(ORIGIN_TITLE, part), { modifiedTime: STAMP });
      setLatestProcessIndex({ version: PROCESS_INDEX_VERSION, updatedAt: STAMP, processes: entry ? [entry] : [] });
      setPageOrigin(BRANCH_ID, { noteId: ORIGIN_ID, stepId: branch.stepId });
    } else if (view === "before") {
      clearLatestProcessIndex();
      setPageOrigin(MOVED_ID, null);
    } else {
      setLatestProcessIndex(indexAfter(movedTitles));
      setPageOrigin(MOVED_ID, { noteId: ORIGIN_ID, stepId: "mix" });
    }
  }, [view, movedTitles, branch]);

  useEffect(() => {
    // ⠿ メニューの項目の受け口。アプリでは、ここで移す処理を呼ぶ
    setSplitNoteFn("*", () => moveNow());
    // 「新しいノートで続ける」の受け口。アプリでは「ここから新しいノートを作る」と同じ処理を呼ぶ
    setContinueInNewNoteFn("*", (stepId) => {
      setView((current) => {
        setBranch({ stepId, from: current === "before" ? "before" : "origin" });
        return "branch";
      });
    });
    return () => {
      setSplitNoteFn("*", null);
      setContinueInNewNoteFn("*", null);
    };
  }, [moveNow]);

  useEffect(() => {
    if (toastOnOpen) {
      showUndoNotice({
        message: t("editor.splitNoteDone", { title: movedTitle }),
        onUndo: () => setView("before"),
      });
    }
    if (askOnOpen) {
      void confirmAction(
        "ここから下を移すと、次の 2 つが止まります。\n・計算「収率」（上の「秤量」の値を使っています）\n・チャート「XRD」（上の表を見ています）",
        { confirmLabel: "移す", cancelLabel: "やめる" },
      ).then((ok) => {
        if (ok) moveNow();
      });
    }
    return () => {
      dismissUndoNotice();
      clearLatestProcessIndex();
      setPageOrigin(MOVED_ID, null);
    };
    // 開いたときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ノートを開く配線の代わり: 青い名前 → 元のノート、続きのノートの行 → 移した先
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".gph-step-received, [data-open-origin]")) setView((c) => (c === "branch" && branch?.from === "before" ? "before" : "origin"));
      else if (target?.closest("[data-open-note-id]")) setView("moved");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [branch]);

  return (
    <div style={{ width: 720, maxWidth: "100%", margin: "0 auto", paddingTop: 16 }}>
      <p
        style={{
          margin: "0 54px 20px",
          fontSize: 12,
          lineHeight: 1.6,
          color: "var(--color-text-tertiary)",
        }}
      >
        {NOTES[view]}
      </p>
      {view === "before" && <Page key="before" noteId={ORIGIN_ID} title={ORIGIN_TITLE} part={BEFORE} />}
      {view === "moved" && (
        <Page key="moved" noteId={MOVED_ID} title={movedTitle} part={MOVED} receive="混合粉" fromStep="混合" />
      )}
      {view === "branch" && branch && (
        <Page
          key="branch"
          noteId={BRANCH_ID}
          title={`↳ ${STEP_TITLES[branch.stepId] ?? ""}`}
          part={{ blocks: [{ id: "b1", type: "step", content: [], children: [blank("b1-body")] }], labels: {}, links: [] }}
          fromStep={STEP_TITLES[branch.stepId]}
        />
      )}
      {view === "origin" && (
        <Page key="origin" noteId={ORIGIN_ID} title={ORIGIN_TITLE} part={ORIGIN_AFTER} />
      )}
      {/* 見せる用に、知らせは消えないようにしておく（アプリでは 6 秒で消える） */}
      <UndoToastHost durationMs={toastOnOpen ? 3_600_000 : undefined} />
      <ConfirmHost />
    </div>
  );
}

const meta: Meta = {
  title: "Blocks/Step/ここから下を新しいノートへ移す（提案）",
  parameters: { layout: "padded" },
};
export default meta;
type Story = StoryObj;

export const Before: Story = {
  name: "1 移す前（境目か ⠿ から押す）",
  render: () => <Flow />,
};

export const JustMoved: Story = {
  name: "2 押した直後（移した先が開く）",
  render: () => <Flow start="moved" toastOnOpen />,
};

export const OriginAfter: Story = {
  name: "3 元のノート（続きの口）",
  render: () => <Flow start="origin" />,
};

export const TwoContinuations: Story = {
  name: "4 続きが 2 本あるとき",
  render: () => <Flow start="origin" movedTitles={["↳ 焼成 900 ℃", "↳ 焼成 1000 ℃"]} />,
};

export const AskOnlyWhenSomethingStops: Story = {
  name: "5 止まるものがあるときだけ聞く",
  render: () => <Flow askOnOpen />,
};
