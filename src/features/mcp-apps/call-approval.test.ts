import { describe, expect, it } from "vitest";
import { panelToolNeedsApproval } from "./call-approval";

const tools = [
  { name: "read", readOnly: true },
  { name: "write", readOnly: false },
];

describe("panelToolNeedsApproval", () => {
  it("設定が無いサーバーは readOnly の道具だけ確認なし・印の無い／未知の道具は確認", () => {
    expect(panelToolNeedsApproval([], "chem", "read", tools)).toBe(false);
    expect(panelToolNeedsApproval([], "chem", "write", tools)).toBe(true);
    expect(panelToolNeedsApproval([], "chem", "unknown", tools)).toBe(true);
    expect(panelToolNeedsApproval([], "chem", "read", undefined)).toBe(true);
  });
  it("「今後確認しない」のサーバーは確認なし", () => {
    expect(panelToolNeedsApproval([{ name: "chem", skipApproval: true }], "chem", "write", tools)).toBe(false);
  });
  it("確認なしの一覧を持つサーバーは、一覧にある名前だけ確認なし（readOnly でも一覧外は確認）", () => {
    const s = [{ name: "chem", approvalFreeTools: ["write"] }];
    expect(panelToolNeedsApproval(s, "chem", "write", tools)).toBe(false);
    expect(panelToolNeedsApproval(s, "chem", "read", tools)).toBe(true);
  });
  it("同名のサーバーが複数あるときは免除を付けない", () => {
    const s = [{ name: "chem", skipApproval: true }, { name: "chem" }];
    expect(panelToolNeedsApproval(s, "chem", "write", tools)).toBe(true);
  });
});
