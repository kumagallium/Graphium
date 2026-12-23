// ゴミ箱の素材を「削除された」扱いにする読み口と、保存失敗の巻き戻し
import { beforeEach, describe, expect, it, vi } from "vitest";

const writeAppData = vi.fn(async () => {});
vi.mock("../../lib/storage/registry", () => ({
  getActiveProvider: () => ({ writeAppData, readAppData: async () => null }),
}));

import { isTrashedSource, readMediaIndex, saveMediaIndex, trashMediaAndSave } from "./media-index";
import { noteRefsByAsset } from "./asset-memo-counts";
import { assetIdsForName } from "../block-link/mention-click";
import { getAssetSuggestions } from "../block-link/mention-menu";
import { resolveAttachedAssetContents } from "../ai-assistant/cited-document-context";
import { resolveSourceText } from "../source-check/resolve-source-text";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

const entry = (fileId: string, extra: Record<string, unknown> = {}) =>
  ({ fileId, name: "secret.pdf", type: "pdf", url: "", usedIn: [], uploadedAt: "2026-01-01T00:00:00.000Z", ...extra }) as any;
const index = (...media: any[]) => ({ version: 1, updatedAt: "2026-01-01T00:00:00.000Z", media }) as any;
const gone = { deletedAt: "2026-02-01T00:00:00.000Z", archivedAt: "2026-02-01T00:00:00.000Z" };
const archived = { archivedAt: "2026-02-01T00:00:00.000Z" };

beforeEach(() => {
  writeAppData.mockClear();
  // 「AI の扱い」の印は読み終えた状態にする（読めていないあいだは、どの素材も AI に渡らない）
  __resetAiGateForTest();
  setAiGateIndexes({ notes: [], media: [], memos: [] });
  __setTrustFileForTest(emptyTrustFile());
});

describe("ゴミ箱の素材", () => {
  it("出典 id で見分ける。アーカイブだけなら読める", () => {
    expect(isTrashedSource([entry("p1", gone)], "pdf:p1")).toBe(true);
    expect(isTrashedSource([entry("p1", archived)], "pdf:p1")).toBe(false);
    const url = (extra = {}) => entry("u", { type: "url", url: "https://example.com", ...extra });
    expect(isTrashedSource([url(gone)], "url:https://example.com")).toBe(true);
    expect(isTrashedSource([url(gone), url()], "url:https://example.com")).toBe(false);
  });

  it("添付しても本文を AI に渡さない", async () => {
    const extractPdfText = vi.fn(async () => ({ text: "秘密の本文" }));
    const deps = {
      captureIndex: null,
      provider: { getMediaBlobUrl: async () => "" },
      loadBlob: async () => new Blob(["x"]),
      extractPdfText,
    };
    expect(await resolveAttachedAssetContents([{ id: "p1" }], { ...deps, mediaIndex: index(entry("p1", gone)) })).toEqual([]);
    expect(extractPdfText).not.toHaveBeenCalled();
    const kept = await resolveAttachedAssetContents([{ id: "p1" }], { ...deps, mediaIndex: index(entry("p1", archived)) });
    expect(kept.join("")).toContain("秘密の本文");
  });

  it("出典の原文は「削除された」で返す", async () => {
    const loadMediaBytes = vi.fn(async () => undefined);
    const got = await resolveSourceText("pdf:p1", {
      isTrashedSource: () => true,
      loadMediaBytes,
      findNote: () => undefined,
      loadNoteDoc: async () => null,
      findCaptureText: () => undefined,
    });
    expect(got).toEqual({ ok: false, kind: "pdf", reason: "deleted" });
    expect(loadMediaBytes).not.toHaveBeenCalled();
  });

  it("@ の候補に出さず、名前の逆引きは生きている方を先に返す", () => {
    expect(getAssetSuggestions(index(entry("p1", gone)), "secret")).toEqual([]);
    expect(assetIdsForName([entry("p1", gone), entry("p2")], "secret.pdf")).toEqual(["pdf:p2"]);
    expect(assetIdsForName([entry("p1", gone)], "secret.pdf")).toEqual(["pdf:p1"]);
  });

  it("使っているノートは、索引にあってゴミ箱でないものだけ数える", () => {
    const used = entry("p1", { usedIn: ["a", "b", "c"].map((noteId) => ({ noteId, noteTitle: noteId, blockId: "x" })) });
    const notes = [{ noteId: "a" }, { noteId: "b", deletedAt: "2026-02-01" }];
    expect(noteRefsByAsset(null, [used], { notes }).get("p1")).toEqual([{ noteId: "a", noteTitle: "a" }]);
  });

  it("ゴミ箱へ送る保存に失敗したら、画面の一覧も控えも元に戻る", async () => {
    await saveMediaIndex(index(entry("p1")));
    writeAppData.mockRejectedValueOnce(new Error("disk full"));
    let shown = index(entry("p1"));
    await expect(trashMediaAndSave(shown, "p1", (next) => { shown = next; }, () => shown)).rejects.toThrow("disk full");
    expect(shown.media[0].deletedAt).toBeUndefined();
    const read = await readMediaIndex();
    expect(read?.media[0].deletedAt).toBeUndefined();
    expect(read?.media[0].archivedAt).toBeUndefined();
  });

  it("ナレッジでの使用（wiki:<id>）も、索引の裸の id と照らして数える", () => {
    const used = entry("p1", { usedIn: [{ noteId: "wiki:w1", noteTitle: "topic", blockId: "__doc__" }] });
    expect(noteRefsByAsset(null, [used], { notes: [{ noteId: "w1" }] }).get("p1")).toHaveLength(1);
    expect(noteRefsByAsset(null, [used], { notes: [{ noteId: "w1", deletedAt: "2026-02-01" }] }).has("p1")).toBe(false);
  });
});
