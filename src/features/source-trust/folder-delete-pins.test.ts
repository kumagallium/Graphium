import { describe, expect, it } from "vitest";
import { pinsBeforeFolderDelete } from "./folder-delete-pins";

const excluded = {
  noteIds: new Set(["n-in", "n-child", "n-other"]),
  mediaIds: new Set(["m-own", "m-used", "m-other"]),
  sourceIds: new Set<string>(),
};

describe("pinsBeforeFolderDelete", () => {
  it("消すフォルダとその子に入っていて、外れているノートと素材だけを選ぶ", () => {
    const pins = pinsBeforeFolderDelete(
      "Students",
      [
        { noteId: "n-in", noteContexts: ["students"] },
        { noteId: "n-child", noteContexts: ["Students/2024"] },
        { noteId: "n-free", noteContexts: ["Students"] }, // 自分の印「信頼できる」などで外れていない
        { noteId: "n-other", noteContexts: ["Studentship"] }, // 名前が前方一致するだけの別フォルダ
      ],
      [
        { fileId: "m-own", noteContexts: ["students/pdf"] },
        { fileId: "m-used", usedIn: [{ noteId: "n-in" }] },
        { fileId: "m-other", noteContexts: ["Papers"] },
        { fileId: "m-free", noteContexts: ["Students"] },
      ],
      excluded,
    );
    expect(pins.noteIds.sort()).toEqual(["n-child", "n-in"]);
    expect(pins.mediaIds.sort()).toEqual(["m-own", "m-used"]);
  });

  it("空のパスでは何も選ばない", () => {
    expect(pinsBeforeFolderDelete("  ", [{ noteId: "n-in", noteContexts: [""] }], [], excluded)).toEqual({
      noteIds: [],
      mediaIds: [],
    });
  });
});
