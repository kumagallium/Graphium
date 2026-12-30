// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { LintIssue, LintReport } from "../../server/services/wiki-linter";
import {
  getLintBadgeState, lintIssueKey, markLintIssuesSeen, markLintOpened, recordAutoLintReport, shouldShowLintBadge,
} from "./wiki-lint-badge";

const issue = (type: LintIssue["type"], ids: string[], extra: Partial<LintIssue> = {}): LintIssue => ({
  type, severity: "warning", title: "t", description: "d", suggestion: "s", affectedWikiIds: ids, ...extra,
});
const report = (analyzedAt: string, issues: LintIssue[]): LintReport => ({
  issues, analyzedAt,
  summary: { total: issues.length, contradictions: 0, orphans: 0, gaps: 0, stale: 0, redundant: 0, missingSource: 0 },
});
/** サイドバーに出る件数（印が無ければ 0） */
const badge = () => {
  const s = getLintBadgeState();
  return shouldShowLintBadge(s.summary, s.lastOpenedAt) ? s.summary!.needsAttentionCount : 0;
};

const a = issue("redundant", ["p1", "p2"]);
const b = issue("orphan", ["p3"]);
const gap = issue("gap", ["p4"]);

describe("手入れの件数の印（保存をまたぐ動き）", () => {
  beforeEach(() => localStorage.clear());

  it("穴（次に調べること）は数えない", () => {
    recordAutoLintReport(report("2026-12-01T00:00:00Z", [a, gap]));
    expect(badge()).toBe(1);
    recordAutoLintReport(report("2026-12-01T01:00:00Z", [gap]));
    expect(badge()).toBe(0);
  });

  it("おまかせで残った項目では印が立たず、次の自動の点検で同じ項目が見つかっても戻らない", () => {
    markLintOpened("2026-12-01T00:00:00Z");
    markLintIssuesSeen([a, b, gap], "2026-12-01T00:10:00Z");
    expect(badge()).toBe(0);
    recordAutoLintReport(report("2026-12-02T00:10:00Z", [a, b, gap]));
    expect(badge()).toBe(0);
  });

  it("開いて見た項目は数えず、新しい項目の分だけ数える", () => {
    recordAutoLintReport(report("2026-12-01T00:00:00Z", [a]));
    expect(badge()).toBe(1);
    markLintOpened("2026-12-01T01:00:00Z");
    expect(badge()).toBe(0);
    recordAutoLintReport(report("2026-12-02T00:00:00Z", [a, b]));
    expect(badge()).toBe(1);
  });

  it("開かないまま点検が重なっても、見ていない項目は数え続ける", () => {
    recordAutoLintReport(report("2026-12-01T00:00:00Z", [a]));
    recordAutoLintReport(report("2026-12-02T00:00:00Z", [a, b]));
    expect(badge()).toBe(2);
  });

  it("見た項目に error があっても、新しい項目が warning だけなら error 扱いにしない", () => {
    const c = issue("contradiction", ["p5", "p6"], { severity: "error" });
    markLintIssuesSeen([c], "2026-12-01T00:00:00Z");
    expect(recordAutoLintReport(report("2026-12-02T00:00:00Z", [c, b])).summary?.hasError).toBe(false);
  });

  it("題の言い回しやページの並びが変わっても、同じ項目とみなす", () => {
    expect(lintIssueKey(issue("redundant", ["p2", "p1"], { title: "別の言い方" }))).toBe(lintIssueKey(a));
  });

  it("以前の版の保存データ（項目の印が無い）でも、開けば消える", () => {
    localStorage.setItem("graphium-wiki-lint-badge", JSON.stringify({
      summary: { lastLintAt: "2026-12-01T00:00:00Z", needsAttentionCount: 31, hasError: true },
      lastOpenedAt: "2026-11-30T00:00:00Z",
    }));
    expect(badge()).toBe(31);
    markLintOpened("2026-12-01T01:00:00Z");
    expect(badge()).toBe(0);
  });
});
