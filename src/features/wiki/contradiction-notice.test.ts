import { describe, expect, it, vi } from "vitest";
import type { LintIssue, LintReport } from "../../server/services/wiki-linter";
import { contradictionNoticeItem, dropReconciledContradictions } from "./contradiction-notice";
import { summarizeIngestToastCounts } from "./IngestToast";

const issue = (type: LintIssue["type"], affectedWikiIds: string[]): LintIssue => ({
  type, severity: "error", title: "t", description: "d", suggestion: "s", affectedWikiIds,
});
const report = (issues: LintIssue[]): LintReport => ({
  issues,
  summary: {
    total: issues.length,
    contradictions: issues.filter((i) => i.type === "contradiction").length,
    orphans: 0, gaps: 0, stale: 0, redundant: 0, missingSource: 0,
  },
  analyzedAt: "2026-12-23T00:00:00.000Z",
});
const loader = (map: Record<string, string[]>) => async (id: string) => map[id] ?? [];
const labels = { title: (n: number) => `食い違い ${n} 件`, notice: "n", action: "開く" };

describe("dropReconciledContradictions", () => {
  it("両側に相手の見方を書き終えた組だけを除き、件数も数え直す", async () => {
    const r = report([issue("contradiction", ["a", "b"]), issue("contradiction", ["c", "d"]), issue("orphan", ["a"])]);
    const out = await dropReconciledContradictions(r, loader({ a: ["b"], b: ["a"], c: ["d"] }));
    expect(out.issues.map((i) => [i.type, i.affectedWikiIds])).toEqual([
      ["contradiction", ["c", "d"]], // 片側だけでは除かない
      ["orphan", ["a"]],
    ]);
    expect(out.summary).toMatchObject({ total: 2, contradictions: 1 });
  });

  it("ページを読めないとき・3 ページ以上の食い違いは残す", async () => {
    const r = report([issue("contradiction", ["a", "b"]), issue("contradiction", ["a", "b", "c"])]);
    const out = await dropReconciledContradictions(r, async () => { throw new Error("読めない"); });
    expect(out).toBe(r);
  });
});

describe("contradictionNoticeItem", () => {
  it("食い違いが無ければ出さない", () => {
    expect(contradictionNoticeItem(report([issue("orphan", ["a"])]), labels, () => {})).toBeNull();
  });

  it("何件あっても 1 行で、エラーに数えず、押すと開ける", () => {
    const onOpen = vi.fn();
    const item = contradictionNoticeItem(
      report([issue("contradiction", ["a", "b"]), issue("contradiction", ["c", "d"])]), labels, onOpen,
    )!;
    expect(item.noteTitle).toBe("食い違い 2 件");
    expect(summarizeIngestToastCounts([item])).toEqual({ completed: 0, error: 0, aborted: 0, total: 0 });
    expect(item.status).not.toBe("error");
    item.action!.onClick();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
