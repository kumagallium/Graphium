import { describe, expect, it } from "vitest";
import { parseExternalSource } from "../network-graph/external-source";
import { isExternalSourceId } from "./source-id";

describe("isExternalSourceId", () => {
  it.each(["pdf", "document", "url", "chat", "memo", "conversation", "shared", "data", "image"])(
    "%s: は外部資料",
    (prefix) => {
      expect(isExternalSourceId(`${prefix}:abc`)).toBe(true);
    },
  );

  it("ノート ID（接頭辞なし・似た名前）は外部資料ではない", () => {
    expect(isExternalSourceId("note-1")).toBe(false);
    expect(isExternalSourceId("pdfx:abc")).toBe(false);
    expect(isExternalSourceId("")).toBe(false);
  });

  it("network-graph の外部ソース規約（parseExternalSource）と判定が食い違わない", () => {
    for (const id of ["pdf:1", "document:1", "url:https://x", "chat:1", "memo:1", "conversation:1", "shared:1", "data:1", "image:1", "n1", "foo:1"]) {
      expect(isExternalSourceId(id)).toBe(parseExternalSource(id) !== null);
    }
  });
});
