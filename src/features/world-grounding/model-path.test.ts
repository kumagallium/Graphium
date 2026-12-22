// モデルが判定した経路（照合データに無い主張）で、印と照合データへの残し方を確かめる。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const viaModel = vi.fn();
const append = vi.fn(async (_entry: unknown) => true);
vi.mock("./llm-fallback", () => ({ checkValidityViaModel: (...a: unknown[]) => viaModel(...a) }));
vi.mock("./kb-cache", () => ({
  appendToKbCache: (entry: unknown) => append(entry),
  removeFromKbCache: vi.fn(),
  clearKbCache: vi.fn(),
  isValidForCaching: vi.fn(),
  loadKbCache: vi.fn(async () => null),
  mergeKb: (a: unknown) => a,
}));
vi.mock("./distilled-kb-retriever", () => ({
  checkValidityFromKB: vi.fn(async () => undefined),
  loadKb: vi.fn(),
  loadSeedKb: vi.fn(),
}));

import type { WikiMeta } from "../../lib/document-types";
import { checkValidity } from "./index";
import { isFromModelKnowledge } from "./model-knowledge";

const meta = { kind: "claim" } as WikiMeta;
const answer = (extra: object) => ({
  kind: "ok",
  result: {
    verdict: "established",
    rationale: "r",
    normalizedClaim: "c",
    keywords: ["a", "b"],
    sources: [{ ref: "book" }],
    model: "some-model",
    ...extra,
  },
});

describe("モデルが判定した経路", () => {
  beforeEach(() => {
    viaModel.mockReset();
    append.mockClear();
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("検索結果に基づく判定には印を付けず、照合データに残す", async () => {
    viaModel.mockResolvedValue(answer({ grounded: true }));
    const v = await checkValidity(meta, "x", { baseUrl: "/" });
    expect(v).not.toHaveProperty("fromModelKnowledge");
    expect(v?.checkedBy).toBe("web-search");
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("検索結果が無いときの判定には印を付け、これまでどおり残す", async () => {
    viaModel.mockResolvedValue(answer({ grounded: false }));
    const v = await checkValidity(meta, "x", { baseUrl: "/" });
    expect(v?.fromModelKnowledge).toBe(true);
    expect(append).toHaveBeenCalledTimes(1);
  });

  it("聞き直しの判定には印を付け、照合データには残さない", async () => {
    viaModel.mockResolvedValue(answer({ grounded: false, rechecked: true }));
    const v = await checkValidity(meta, "x", { baseUrl: "/" });
    expect(v?.verdict).toBe("established");
    expect(v?.fromModelKnowledge).toBe(true);
    expect(v?.entryId).toBeUndefined();
    expect(append).not.toHaveBeenCalled();
  });
});

describe("isFromModelKnowledge", () => {
  it("印が入る前の判定は、照合元がモデル名なら AI の知識とみなす", () => {
    expect(isFromModelKnowledge({ verdict: "supported", checkedBy: "some-model" })).toBe(true);
    expect(isFromModelKnowledge({ verdict: "supported", checkedBy: "web-search" })).toBe(false);
    expect(isFromModelKnowledge({ verdict: "supported", checkedBy: "distilled-kb@v1" })).toBe(false);
    expect(
      isFromModelKnowledge({ verdict: "supported", checkedBy: "distilled-kb@v1", fromModelKnowledge: true }),
    ).toBe(true);
  });

  it("判定が無いときと、照合元が分からないときは印を出さない", () => {
    expect(isFromModelKnowledge({ checkedBy: "some-model", checkedAt: "t" })).toBe(false);
    expect(isFromModelKnowledge({ verdict: "supported" })).toBe(false);
    expect(isFromModelKnowledge(undefined)).toBe(false);
  });
});
