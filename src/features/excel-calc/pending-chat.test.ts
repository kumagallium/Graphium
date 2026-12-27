import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";
import { queueMaterialNoteChat, takeNoteChat } from "./pending-chat";

beforeEach(() => {
  setAiGateIndexes({ notes: [], media: [{ fileId: "book" }], memos: [] });
  __setTrustFileForTest(emptyTrustFile());
});
afterEach(() => {
  __resetAiGateForTest();
  __setTrustFileForTest(null);
});

describe("素材から作ったノートの質問", () => {
  it("印の無い素材なら預け、1 回だけ取り出せる", async () => {
    expect(await queueMaterialNoteChat("n1", "残りの列は？", "book")).toBeNull();
    expect(takeNoteChat("n1")).toBe("残りの列は？");
    expect(takeNoteChat("n1")).toBeNull();
  });

  it("「参照しない」の素材なら預けず、理由を返す", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), media: { book: "excluded" } });
    expect(await queueMaterialNoteChat("n1", "残りの列は？", "book")).toBe("excluded");
    expect(takeNoteChat("n1")).toBeNull();
  });
});
