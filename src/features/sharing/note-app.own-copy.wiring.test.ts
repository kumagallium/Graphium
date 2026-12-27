// 自分の共有物への操作（移す・解除する）と版の復元の配線のテスト。
// note-app.tsx は単体で描画できる大きさではないので、ソースの字面で不変条件を守る。

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(import.meta.dirname, "..", "..", "note-app.tsx"), "utf-8");

function body(start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from, start).toBeGreaterThan(-1);
  const to = source.indexOf(end, from);
  expect(to, end).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe("自分の共有物への操作の配線", () => {
  it("移す元は、更新の出し先と同じ規則で決める", () => {
    const open = body("const openMoveShared = useCallback(async () => {", "const handleMoveShared");
    expect(open).toContain("decideOwnCopyRoot(sharedRefState.id, null)");
    expect(open).toContain("ownCopyBlockedMessage(decision)");
    expect(open).toContain("decision.root ?? (await findOwnCopyByContent(sharedRefState))");
    expect(open).toContain("setMoveFromRoot(fromRoot)");
  });

  it("共有解除は unshareOwnCopy を通し、残りがありうるときは知らせる", () => {
    const unshare = body("const handleSharedUnshare = useCallback(", "const handleSharedImportBlob");
    expect(unshare).toContain("unshareOwnCopy(entry.id, author)");
    expect(unshare).not.toContain("getSharedEntryRoot(");
    expect(unshare).toContain('tStatic("share.unshare.mayRemain")');
  });

  it("提案の取り下げも unshareOwnCopy を通す", () => {
    const withdraw = body("const handleWithdrawProposal = useCallback(", "// ── PROV 生成 ──");
    expect(withdraw).toContain("unshareOwnCopy(sharedRefState.id, sharedAuthor)");
    expect(withdraw).not.toContain("getSharedEntryRoot(");
    expect(withdraw).toContain('"share.unshare.mayRemain"');
  });

  it("版の復元は、固定時の文書を優先して読む", () => {
    expect(source.match(/await loadSnapshotPreferringSeal\(provider, snapshotId\)/g)).toHaveLength(2);
    expect(source).not.toMatch(/await loadSnapshot\(/);
  });
});
