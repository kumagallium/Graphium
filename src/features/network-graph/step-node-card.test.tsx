// @vitest-environment jsdom
// StepNodeCard の段階（stage）表示ロジックのテスト。
//
// 対象の不変条件（docs/internal/stage-rows-contract.md「カード」節）:
// - stageCount ≥ 2 のとき、折りたたみ時の件数表示は t("prov.stageCount", { n })
// - 展開時（showParams）は段階ごとに t("prov.stageHeading", { n }) の小見出しで区切って params を並べる
// - stageCount が無い（または 1 以下の）通常 step は従来どおり件数 / params をそのまま出す

import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { render, cleanup, screen, fireEvent } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { StepNodeCard, groupParamsByStage, type StepNodeData } from "./step-node-card";
import type { ActivityParam } from "./activity-graph-adapter";
import { LocaleProvider, syncLocale } from "../../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

describe("groupParamsByStage", () => {
  it("隣接する同じ stage をひとまとめにする（元の並びは崩さない）", () => {
    const params: ActivityParam[] = [
      { label: "rpm: 300" }, // stage 無し（own params）
      { label: "温度: 100C", stage: 1 },
      { label: "時間: 1h", stage: 1 },
      { label: "温度: 200C", stage: 2 },
    ];
    expect(groupParamsByStage(params)).toEqual([
      { stage: undefined, items: [{ label: "rpm: 300" }] },
      { stage: 1, items: [{ label: "温度: 100C", stage: 1 }, { label: "時間: 1h", stage: 1 }] },
      { stage: 2, items: [{ label: "温度: 200C", stage: 2 }] },
    ]);
  });

  it("stage が無い params はまとめて 1 グループになる", () => {
    const params: ActivityParam[] = [{ label: "a: 1" }, { label: "b: 2" }];
    expect(groupParamsByStage(params)).toEqual([{ stage: undefined, items: params }]);
  });

  it("空配列では空配列を返す", () => {
    expect(groupParamsByStage([])).toEqual([]);
  });
});

const baseActivity = (overrides: Partial<StepNodeData["activity"]> = {}): StepNodeData["activity"] => ({
  id: "step1",
  name: "撹拌",
  params: [],
  ...overrides,
});

// NodeProps<StepFlowNode> は React Flow 内部用の props（dragging/zIndex 等）を
// 多数要求するが、StepNodeCard が実際に使うのは id/data/selected だけ。
// テストでは必要な 3 つだけ渡し、残りは any キャストで埋める。
const renderCard = (data: StepNodeData) =>
  render(
    <LocaleProvider>
      <ReactFlowProvider>
        <StepNodeCard {...({ id: "step1", data, selected: false } as any)} />
      </ReactFlowProvider>
    </LocaleProvider>,
  );

describe("StepNodeCard — 段階（stage）表示", () => {
  beforeEach(() => {
    // 文言をロケール依存にせず日本語で固定して照合する
    syncLocale("ja");
  });
  afterEach(() => {
    syncLocale("en");
  });

  it("stageCount が無い通常 step は params の件数をそのまま出す（段階見出しは出ない）", () => {
    const data: StepNodeData = {
      activity: baseActivity({ params: [{ label: "rpm: 300" }, { label: "time: 1h" }] }),
    };
    const { container } = renderCard(data);
    expect(container.textContent ?? "").toContain("2");
    expect(screen.queryByText(/段階/)).toBeNull();
  });

  it("stageCount >= 2 のとき折りたたみ表示は t(prov.stageCount) の文言になる", () => {
    const data: StepNodeData = {
      activity: baseActivity({
        stageCount: 2,
        params: [
          { label: "温度: 100C", stage: 1 },
          { label: "温度: 200C", stage: 2 },
        ],
      }),
    };
    renderCard(data);
    expect(screen.getByText("段階 2")).toBeTruthy();
  });

  it("showParams かつ stageCount >= 2 のとき、段階ごとに小見出しで区切って params を並べる", () => {
    const data: StepNodeData = {
      activity: baseActivity({
        stageCount: 2,
        params: [
          { label: "温度: 100C", stage: 1 },
          { label: "時間: 1h", stage: 1 },
          { label: "温度: 200C", stage: 2 },
        ],
      }),
      showParams: true,
    };
    const { container } = renderCard(data);
    const text = container.textContent ?? "";
    // 段階見出しが 2 つとも出る
    expect(text).toContain("段階 1");
    expect(text).toContain("段階 2");
    // 各段階の params もそのまま出る
    expect(text).toContain("温度: 100C");
    expect(text).toContain("時間: 1h");
    expect(text).toContain("温度: 200C");
  });

  it("showParams かつ stageCount が無いときは段階見出しを出さず params をそのまま並べる", () => {
    const data: StepNodeData = {
      activity: baseActivity({ params: [{ label: "rpm: 300" }] }),
      showParams: true,
    };
    const { container } = renderCard(data);
    const text = container.textContent ?? "";
    expect(text).toContain("rpm: 300");
    expect(text).not.toMatch(/段階 \d/);
  });
});

describe("StepNodeCard — ステップのメモの印", () => {
  beforeEach(() => {
    syncLocale("ja");
  });
  afterEach(() => {
    syncLocale("en");
  });

  it("件数が 1 以上なら印が出て、押すと onOpen が呼ばれる", () => {
    const calls: unknown[] = [];
    const { container } = renderCard({
      activity: baseActivity(),
      memo: { count: 3, canWrite: true, onOpen: (a) => calls.push(a) },
    });
    const badge = container.querySelector('[data-test="stepMemoBadge"]');
    expect(badge).toBeTruthy();
    const button = badge!.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("このステップのメモ 3 件");
    fireEvent.click(button);
    expect(calls).toHaveLength(1);
  });

  it("工程ノート（noteRef）のカードも、memo を渡されれば印が出る（計画ノートの工程グラフ）", () => {
    const { container } = renderCard({
      activity: baseActivity({ noteRef: { noteId: "n", title: "t" } as any }),
      memo: { count: 2, canWrite: true, onOpen: () => {} },
    });
    expect(container.querySelector('[data-test="stepMemoBadge"]')).toBeTruthy();
  });

  it("0 件・口なし・外部の工程・memo なしの工程ノートでは印を出さない", () => {
    const off = (data: StepNodeData) => {
      const { container, unmount } = renderCard(data);
      expect(container.querySelector('[data-test="stepMemoBadge"]')).toBeNull();
      unmount();
    };
    off({ activity: baseActivity(), memo: { count: 0, canWrite: true, onOpen: () => {} } });
    off({ activity: baseActivity() });
    off({
      activity: baseActivity({ externalOrigin: { noteId: "n", noteTitle: "t" } as any }),
      memo: { count: 2, canWrite: true, onOpen: () => {} },
    });
    // 工程ノート（noteRef）でも、memo が渡されなければ出さない（出すかどうかは渡す側が決める）
    off({ activity: baseActivity({ noteRef: { noteId: "n", title: "t" } as any }) });
  });
});

describe("StepNodeCard — その場で開く札", () => {
  beforeEach(() => {
    syncLocale("ja");
  });
  afterEach(() => {
    syncLocale("en");
  });

  it("noteRef.inline があり action が open でない札は「ここに開く」になる", () => {
    const data: StepNodeData = {
      activity: baseActivity({
        noteRef: { noteId: "n1", tableBlockId: "t", rowIndex: 0, inline: "k1" },
      }),
      onOpenNoteRef: () => {},
    };
    renderCard(data);
    expect(screen.getByText("ここに開く")).toBeTruthy();
  });
});
