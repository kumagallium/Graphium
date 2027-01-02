import { describe, it, expect } from "vitest";
import { cleanFolderPath, folderKey, isFolderOrChild, rebaseFolderPath } from "./folder-path";
import { normalizeNoteContexts, removeNoteContext } from "../features/note-context/context-tags";
import { renameFolderPath } from "../features/note-context/folder-rename";
import { remapMediaContexts, createEmptyIndex } from "../features/asset-browser/media-index";

describe("フォルダの道筋の揃え方", () => {
  it("区切りの空白と空の段を落とす", () => {
    expect(cleanFolderPath(" 研究 // XRD / ")).toBe("研究/XRD");
    expect(cleanFolderPath(" / ")).toBe("");
    expect(normalizeNoteContexts(["研究 / XRD", "研究/xrd", "/"])).toEqual(["研究/XRD"]);
    expect(normalizeNoteContexts(["/"])).toBeUndefined();
  });

  it("全角の名前は残し、合成の違いと大文字小文字は同じと見る", () => {
    expect(cleanFolderPath("研究　/　ＸＲＤ")).toBe("研究/ＸＲＤ");
    expect(folderKey("か\u3099くしゅう/ABC")).toBe(folderKey("がくしゅう / abc"));
  });

  it("親子の判定と差し替えは段の単位（長さの違いに影響されない）", () => {
    expect(isFolderOrChild("研究室", "研究")).toBe(false);
    expect(isFolderOrChild("研究 / XRD", "研究")).toBe(true);
    expect(isFolderOrChild("a", "")).toBe(false);
    expect(rebaseFolderPath("か\u3099っか / 子", "がっか", "新")).toBe("新/子");
    expect(rebaseFolderPath("A / B / C", "a/b", "x/y")).toBe("x/y/C");
    expect(renameFolderPath("研究 / XRD", { from: "研究", to: "実験" })).toBe("実験/XRD");
  });

  it("外す・素材の付け替えも区切りの空白に左右されない", () => {
    expect(removeNoteContext(["研究 / XRD"], "研究/XRD")).toBeUndefined();
    const index = {
      ...createEmptyIndex(),
      media: [{ fileId: "m", noteContexts: ["研究 / XRD"] }],
    } as unknown as ReturnType<typeof createEmptyIndex>;
    expect(remapMediaContexts(index, "研究", "実験").index.media[0].noteContexts).toEqual(["実験/XRD"]);
  });
});
