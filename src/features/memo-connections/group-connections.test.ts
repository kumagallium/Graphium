// 軸ごとにまとめる並べ替えのテスト。
import { describe, expect, it } from "vitest";
import type { MemoConnectionListItem, MemoConnectionListMemo } from "./MemoConnectionList";
import { groupMemoConnections } from "./group-connections";

const memo = (id: string, createdAt = "2026-01-01T00:00:00.000Z"): NonNullable<MemoConnectionListMemo> => ({
  id,
  text: id,
  createdAt,
});

const link = (
  a: MemoConnectionListMemo,
  b: MemoConnectionListMemo,
  keptAt: string,
  note?: string,
): MemoConnectionListItem => ({ key: `${a?.id ?? "x"}|${b?.id ?? "y"}`, a, b, keptAt, note });

describe("groupMemoConnections", () => {
  it("同じメモから出る線は 1 つにまとまり、そのメモは軸として 1 回だけ出る", () => {
    const hub = memo("hub");
    const groups = groupMemoConnections([
      link(memo("p"), hub, "2026-12-01T00:00:00.000Z"),
      link(hub, memo("q"), "2026-12-03T00:00:00.000Z", "一言"),
      link(memo("r"), hub, "2026-12-02T00:00:00.000Z"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].axis?.id).toBe("hub");
    // 新しくつなげた順
    expect(groups[0].branches.map((b) => b.other?.id)).toEqual(["q", "r", "p"]);
    expect(groups[0].branches[0].note).toBe("一言");
  });

  it("どの線もちょうど 1 回だけ出る（鎖になっていても重ならない）", () => {
    const a = memo("a");
    const b = memo("b");
    const c = memo("c");
    const d = memo("d");
    const items = [
      link(a, b, "2026-12-01T00:00:00.000Z"),
      link(b, c, "2026-12-02T00:00:00.000Z"),
      link(c, d, "2026-12-03T00:00:00.000Z"),
    ];
    const groups = groupMemoConnections(items);
    const keys = groups.flatMap((g) => g.branches.map((br) => br.key)).sort();
    expect(keys).toEqual(items.map((i) => i.key).sort());
  });

  it("1 対 1 のつながりは、新しく書いた側が軸になる", () => {
    const older = memo("older", "2026-09-01T00:00:00.000Z");
    const newer = memo("newer", "2026-12-01T00:00:00.000Z");
    const groups = groupMemoConnections([link(older, newer, "2026-12-01T01:00:00.000Z")]);
    expect(groups).toHaveLength(1);
    expect(groups[0].axis?.id).toBe("newer");
    expect(groups[0].branches[0].other?.id).toBe("older");
  });

  it("片方が消えたつながりは、残っている側が軸になる", () => {
    const groups = groupMemoConnections([link(null, memo("left"), "2026-12-01T00:00:00.000Z")]);
    expect(groups[0].axis?.id).toBe("left");
    expect(groups[0].branches[0].other).toBeNull();
  });

  it("まとまりは、いちばん新しくつなげた枝の新しい順に並ぶ", () => {
    const groups = groupMemoConnections([
      link(memo("a"), memo("b"), "2026-11-01T00:00:00.000Z"),
      link(memo("c"), memo("d"), "2026-12-01T00:00:00.000Z"),
    ]);
    expect(groups.map((g) => g.branches[0].keptAt)).toEqual(["2026-12-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z"]);
  });

  it("空なら空", () => {
    expect(groupMemoConnections([])).toEqual([]);
  });
});
