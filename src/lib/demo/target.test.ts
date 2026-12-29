import { describe, expect, it } from "vitest";
import type { StorageProvider } from "../storage/types";
import { demoTargetExists } from "./target";

const provider = {
  listFiles: async () => [{ id: "n1" }, { id: "n2" }],
  listWikiFiles: async () => [{ id: "w1" }],
} as unknown as StorageProvider;

describe("demoTargetExists", () => {
  it.each([
    ["#note/n1", true],
    ["#note/gone", false],
    ["#note/wiki:w1", true],
    ["#note/wiki:n1", false],
    ["#note/n1?peek=gone", true],
    ["#knowledge/topic/w1", true],
    ["#knowledge/topic/gone", false],
    ["#compare/n1/n2", true],
    ["#compare/n1/gone", false],
    ["#unknown", false],
    ["#knowledge/topic", true],
    ["#chats/x", true],
    ["#notes", true],
  ])("%s → %s", async (hash, expected) => {
    expect(await demoTargetExists(hash, provider)).toBe(expected);
  });

  it("読み取りに失敗したら true", async () => {
    const broken = { listFiles: async () => { throw new Error("x"); } } as unknown as StorageProvider;
    expect(await demoTargetExists("#note/n1", broken)).toBe(true);
  });
});
