import { describe, expect, it } from "vitest";
import { isValidChatAppPanel, validChatAppPanels } from "./valid-panel";

const ok = { server: "chem", tool: "gen", resourceUri: "ui://chem/index.html", input: {} };

describe("isValidChatAppPanel", () => {
  it("正しい形は通る", () => {
    expect(isValidChatAppPanel(ok)).toBe(true);
    expect(isValidChatAppPanel({ ...ok, result: { content: [] }, resultOmitted: true })).toBe(true);
  });
  it("壊れた形は通らない", () => {
    for (const bad of [
      null, undefined, 1, "x", [], [null],
      { ...ok, server: "" }, { ...ok, server: 1 }, { ...ok, tool: "a".repeat(300) },
      { ...ok, resourceUri: "https://x" }, { ...ok, resourceUri: 5 },
      { ...ok, input: null }, { ...ok, input: [] }, { ...ok, input: "x" },
      { ...ok, result: null }, { ...ok, result: "x" },
      { ...ok, resultOmitted: "yes" },
    ]) {
      expect(isValidChatAppPanel(bad)).toBe(false);
    }
  });
  it("validChatAppPanels は通ったものだけ残し、配列でなければ空", () => {
    expect(validChatAppPanels([null, ok, { ...ok, input: 1 }])).toEqual([ok]);
    expect(validChatAppPanels({ 0: ok })).toEqual([]);
    expect(validChatAppPanels(undefined)).toEqual([]);
  });
});
