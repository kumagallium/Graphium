// @vitest-environment jsdom
// ステップの画面（流れ ＋ ラベルの種類のタブ）のテスト。
//
// 対象の不変条件:
// - 最初は流れ（ノートごとの手順）を開く
// - タブの件数がラベル一覧の行数と一致する（FileSidebar と同じ数え方 =
//   block preview / インラインの文字列 / 工程名のユニーク数。数字と行数がずれると
//   どちらが本当か分からなくなる）
// - タブで種類を切り替えると一覧の中身も切り替わる
// - タブはステップの中の読み順（流れ → ステップ → インプット → ツール …）に並ぶ
// - kind を渡すと呼び出し側の値に従い、押すと onChangeKind を呼ぶ
// - onBack を渡さなければ戻るボタンを出さない（共有ライブラリ）
// - 共有側: まだ投影されていない共有ノートは数にも一覧にも出ない（読めた分だけ増える）

import { describe, it, expect, afterEach } from "vitest";
import { render, fireEvent, cleanup, within } from "@testing-library/react";
import { StepsHubView, FLOWS_KIND } from "./StepsHubView";
import type { ProcessIndex } from "./process-index";
import {
  buildSharedPseudoIndex,
  createEmptySharedProjection,
  projectSharedNote,
  type SharedProjection,
} from "../sharing/shared-projection";
import { LocaleProvider, t, getDisplayLabelName } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import type { SharedEntry } from "../../lib/storage/shared";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const styled = (text: string, styles: Record<string, string | boolean> = {}) => ({
  type: "text",
  text,
  styles,
});
const para = (id: string, content: any[]) => ({ id, type: "paragraph", content, children: [] });
const step = (id: string, title: string, children: any[] = []) => ({
  id,
  type: "step",
  content: [styled(title)],
  children,
});
const doc = (blocks: any[], title: string): GraphiumDocument =>
  ({
    version: 6,
    title,
    pages: [{ id: "p1", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
  }) as any;

function sharedNote(id: string, title: string): SharedEntry {
  return {
    id,
    type: "note",
    author: { name: "Ada", email: "ada@example.com" },
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    hash: `sha256:${id}`,
    prov: { derived_from: [] },
    version: 1,
    extra: { title },
  };
}

const NOTE_A = sharedNote("s-a", "焼成の記録");
const NOTE_B = sharedNote("s-b", "粉砕の記録");

// procedure: 焼成 / 粉砕 = 2、material: 前駆体粉末 / アルミナ = 2、tool: 電気炉 = 1
const DOC_A = doc(
  [
    step("a-s1", "焼成", [
      para("a-b1", [styled("前駆体粉末", { inlineMaterial: "m1" })]),
      para("a-b2", [styled("電気炉", { inlineTool: "t1" })]),
    ]),
  ],
  "焼成の記録",
);
const DOC_B = doc(
  [
    step("b-s1", "粉砕", [
      para("b-b1", [styled("前駆体粉末", { inlineMaterial: "m1" })]),
      para("b-b2", [styled("アルミナ", { inlineMaterial: "m2" })]),
    ]),
  ],
  "粉砕の記録",
);

function projectionOf(...pairs: [SharedEntry, GraphiumDocument][]): SharedProjection {
  const projection = createEmptySharedProjection();
  for (const [entry, d] of pairs) projection.entries[entry.id] = projectSharedNote(entry, d);
  return projection;
}

const EMPTY_PROCESSES: ProcessIndex = { version: 1, updatedAt: "2026-01-01T00:00:00.000Z", processes: [] };

function renderHub(
  projection: SharedProjection,
  props: Partial<React.ComponentProps<typeof StepsHubView>> = {},
  entries: SharedEntry[] = [NOTE_A, NOTE_B],
) {
  return render(
    <LocaleProvider>
      <StepsHubView
        processIndex={EMPTY_PROCESSES}
        noteIndex={buildSharedPseudoIndex(projection, entries)}
        onNavigateNote={() => {}}
        onForkProcess={async () => null}
        {...props}
      />
    </LocaleProvider>,
  );
}

/** 見方のタブを表示名で引く */
function tab(container: HTMLElement, name: string): HTMLElement {
  const hit = [...container.querySelectorAll('[role="tab"]')].find((b) => b.textContent?.includes(name));
  if (!hit) throw new Error(`tab not found: ${name}`);
  return hit as HTMLElement;
}
const labelTab = (container: HTMLElement, label: string) => tab(container, getDisplayLabelName(label));

const tableTexts = (container: HTMLElement) =>
  [...container.querySelectorAll("tbody tr")].map((r) => r.querySelector("td")?.textContent);

afterEach(cleanup);

describe("StepsHubView", () => {
  it("最初は流れを開く", () => {
    const { container } = renderHub(projectionOf([NOTE_A, DOC_A]));
    expect(tab(container, t("process.flows")).getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("table")).toBeNull();
  });

  it("タブの件数がラベル一覧の行数と一致する", () => {
    const { container } = renderHub(projectionOf([NOTE_A, DOC_A], [NOTE_B, DOC_B]));

    expect(labelTab(container, "material").textContent).toContain("2");
    expect(labelTab(container, "procedure").textContent).toContain("2");
    expect(labelTab(container, "tool").textContent).toContain("1");

    fireEvent.click(labelTab(container, "material"));
    expect(tableTexts(container)).toEqual(expect.arrayContaining(["前駆体粉末", "アルミナ"]));
    expect(tableTexts(container)).toHaveLength(2);
  });

  it("タブで種類を切り替えると一覧の中身も切り替わる", () => {
    const { container } = renderHub(projectionOf([NOTE_A, DOC_A], [NOTE_B, DOC_B]), {
      initialKind: "material",
    });
    fireEvent.click(labelTab(container, "procedure"));
    expect(tableTexts(container)).toEqual(expect.arrayContaining(["焼成", "粉砕"]));
    expect(tableTexts(container)).not.toContain("アルミナ");
  });

  it("タブはステップの中の読み順に並ぶ（件数順ではない）", () => {
    // material（2）が procedure（1）より多くても、ステップ → インプットの順
    const { container } = renderHub(projectionOf([NOTE_B, DOC_B]));
    const names = [...container.querySelectorAll('[role="tab"]')].map((b) => b.textContent ?? "");
    const at = (name: string) => names.findIndex((n) => n.includes(name));
    expect(at(t("process.flows"))).toBe(0);
    expect(at(getDisplayLabelName("procedure"))).toBeLessThan(at(getDisplayLabelName("material")));
  });

  it("kind を渡すとその種類を開き、押すと onChangeKind を呼ぶ", () => {
    const calls: string[] = [];
    const { container } = renderHub(projectionOf([NOTE_A, DOC_A]), {
      kind: "tool",
      onChangeKind: (k) => calls.push(k),
    });
    expect(labelTab(container, "tool").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab(container, t("process.flows")));
    expect(calls).toEqual([FLOWS_KIND]);
    // 呼び出し側が kind を変えない限り、開いている種類は変わらない
    expect(labelTab(container, "tool").getAttribute("aria-selected")).toBe("true");
  });

  it("無い種類を渡されたら流れに戻す（空の一覧を出さない）", () => {
    const { container } = renderHub(projectionOf([NOTE_A, DOC_A]), { kind: "output" });
    expect(tab(container, t("process.flows")).getAttribute("aria-selected")).toBe("true");
  });

  it("onBack を渡さなければ戻るボタンを出さない", () => {
    const { queryByText } = renderHub(projectionOf([NOTE_A, DOC_A]));
    expect(queryByText(t("common.back"))).toBeNull();
  });

  it("onBack を渡すと戻るボタンを出す", () => {
    let backs = 0;
    const { getByText } = renderHub(projectionOf([NOTE_A, DOC_A]), { onBack: () => backs++ });
    fireEvent.click(getByText(t("common.back")));
    expect(backs).toBe(1);
  });

  it("まだ投影されていない共有ノートは数にも一覧にも出ない", () => {
    // NOTE_B は共有されているが本文をまだ読めていない状態
    const { container } = renderHub(projectionOf([NOTE_A, DOC_A]), { initialKind: "procedure" });
    expect(labelTab(container, "procedure").textContent).toContain("1");
    const table = container.querySelector("table");
    expect(table && within(table).queryByText("粉砕")).toBeNull();
  });

  it("流れが空で flowsEmpty を渡すと、その案内を出す", () => {
    const { getByText } = renderHub(projectionOf([NOTE_A, DOC_A]), {
      flowsEmpty: <div>まだありません</div>,
    });
    expect(getByText("まだありません")).toBeTruthy();
  });
});
