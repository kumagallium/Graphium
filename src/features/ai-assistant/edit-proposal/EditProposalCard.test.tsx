// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../../i18n";
import type { ChatEditProposal } from "../../../lib/document-types";
import { EditProposalCard } from "./EditProposalCard";

afterEach(cleanup);

const config = (over: object, series: object) => JSON.stringify({ chartType: "line", series: [series], ...over });

const proposal: ChatEditProposal = {
  id: "p",
  target: { kind: "note", id: "n1", title: "ノート" },
  changes: [
    {
      id: "c1",
      op: "chart",
      blockId: "b",
      before: config({}, { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }),
      // 値の文字は HTML として解釈されず、そのままテキストで出る
      after: config(
        { xAxisDetail: { inverse: true }, yAxisName: "<img src=x onerror=alert(1)>" },
        { sourceBlockId: "t1", xColumn: "alpha", yColumn: "gamma" },
      ),
    },
  ],
};

describe("チャートの提案のカード", () => {
  it("変わる点を箇条で出し、列の割り当ては別枠で出す。値はテキストとして描く", () => {
    const { container } = render(
      <LocaleProvider>
        <EditProposalCard proposal={proposal} statuses={{}} onApply={() => {}} onDecline={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByText("X axis Reverse direction: Off → On")).toBeTruthy();
    expect(screen.getByText("Series 1 Y column: beta → gamma")).toBeTruthy();
    expect(screen.getByText("Which columns are plotted changes")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("値に {to} のような差し込み記号があっても、表示が崩れない", () => {
    const p: ChatEditProposal = {
      ...proposal,
      changes: [{ ...proposal.changes[0], after: config({ xAxisName: "{to} {from}" }, { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }) }],
    };
    render(
      <LocaleProvider>
        <EditProposalCard proposal={p} statuses={{}} onApply={() => {}} onDecline={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByText("X axis Label: Auto → {to} {from}")).toBeTruthy();
  });

  it("反映・やめるは既存と同じ操作で、変更の ID を渡す", () => {
    const onApply = vi.fn();
    const onDecline = vi.fn();
    render(
      <LocaleProvider>
        <EditProposalCard proposal={proposal} statuses={{}} onApply={onApply} onDecline={onDecline} />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Apply/ }));
    fireEvent.click(screen.getByRole("button", { name: /Skip/ }));
    expect(onApply).toHaveBeenCalledWith(["c1"]);
    expect(onDecline).toHaveBeenCalledWith(["c1"]);
  });

  it("反映済みなら状態を出し、元に戻すを出す", () => {
    const onUndo = vi.fn();
    render(
      <LocaleProvider>
        <EditProposalCard proposal={proposal} statuses={{ c1: "applied" }} onApply={() => {}} onDecline={() => {}} onUndo={onUndo} />
      </LocaleProvider>,
    );
    expect(screen.getByText("Applied")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    expect(onUndo).toHaveBeenCalledWith(["c1"]);
  });
});

describe("新しいチャートの提案のカード", () => {
  const newChart = (configJson: string): ChatEditProposal => ({
    id: "p",
    target: { kind: "note", id: "n1", title: "ノート" },
    changes: [{ id: "c1", op: "block", blockId: "t1", before: "", after: JSON.stringify({ type: "chart", props: { config: configJson } }) }],
  });
  const show = (p: ChatEditProposal) =>
    render(
      <LocaleProvider>
        <EditProposalCard proposal={p} statuses={{}} onApply={() => {}} onDecline={() => {}} />
      </LocaleProvider>,
    );

  it("題・使う列・既定から変える見た目を出す。列名はテキストとして描く", () => {
    const { container } = show(
      newChart(
        JSON.stringify({
          chartType: "line",
          xAxisDetail: { inverse: true },
          series: [{ sourceBlockId: "t1", xColumn: "<b>alpha</b>", yColumn: "{to}", errorColumn: "sd" }],
        }),
      ),
    );
    expect(screen.getByText("New chart")).toBeTruthy();
    expect(screen.getByText("Data it draws")).toBeTruthy();
    // 置く場所: 使う表の直後
    expect(screen.getByText("Right after the table of series 1")).toBeTruthy();
    expect(container.textContent).toContain("Series 1: X column <b>alpha</b> / Y column {to}");
    expect(container.textContent).toContain("sd");
    expect(container.textContent).toContain("X axis Reverse direction: On");
    expect(container.querySelector("b")).toBeNull();
  });

  it("読めない案は、反映できない旨を出す", () => {
    const p = newChart("{}");
    p.changes[0].after = "not json";
    const { container } = show(p);
    expect(container.textContent).toContain("Couldn't apply");
  });
});

describe("Python ブロックの提案のカード", () => {
  const code = 'tables["合計"] = {"x": [1]}\nprint("<img src=x onerror=alert(1)>")';
  const p: ChatEditProposal = {
    id: "p",
    target: { kind: "note", id: "n1", title: "ノート" },
    changes: [
      {
        id: "c1",
        op: "block",
        blockId: "a",
        before: "予算の入力",
        after: JSON.stringify({ type: "python", props: { code, tables: [] } }),
      },
    ],
  };

  it("題・置く場所・使う表・コードと、動かないことの注記を出す。コードはテキストとして描く", () => {
    const { container } = render(
      <LocaleProvider>
        <EditProposalCard proposal={p} statuses={{}} onApply={() => {}} onDecline={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByText("Add Python")).toBeTruthy();
    expect(container.textContent).toContain("合計");
    expect(container.textContent).toContain(code);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('[data-test="edit-proposal-python-note"]')?.textContent).toMatch(/does not run it/);
  });
});
