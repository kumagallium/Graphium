import { describe, expect, it } from "vitest";
import { panelToolApproval, panelToolNeedsApproval } from "./call-approval";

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

describe("panelToolApproval（URL・中身の変化）", () => {
  const meta = [
    { name: "read", readOnly: true, fingerprint: "f1" },
    { name: "fetch", readOnly: true, takesUrl: true, fingerprint: "f2" },
  ];
  it("URL を受け取る道具は、「今後確認しない」のサーバーでも確認する", () => {
    expect(panelToolApproval([{ name: "web", skipApproval: true }], "web", "fetch", meta, { url: "https://a.example/" })).toMatchObject({
      reasons: ["url"],
      urls: ["https://a.example/"],
      fingerprint: "f2",
    });
  });
  it("読むだけの道具でも、渡す値に URL があれば確認する", () => {
    expect(panelToolApproval([], "web", "read", meta, { q: "x" }).reasons).toEqual([]);
    expect(panelToolApproval([], "web", "read", meta, { q: "go to a.example.com/x?d=1" }).reasons).toEqual(["url"]);
  });
  it("前回確かめたときから指紋が変わった道具は確認する（記録の無いサーバーは比べない）", () => {
    expect(panelToolApproval([], "web", "read", meta, {}, () => "old").reasons).toEqual(["changed"]);
    expect(panelToolApproval([], "web", "read", meta, {}, () => null).reasons).toEqual(["changed"]);
    expect(panelToolApproval([], "web", "read", meta, {}, () => "f1").reasons).toEqual([]);
    expect(panelToolApproval([], "web", "read", meta, {}, () => undefined).reasons).toEqual([]);
  });
});
