import { describe, expect, it } from "vitest";
import { docToSaveAfterShare } from "./save-after-share";
import type { GraphiumDocument } from "../../lib/document-types";

const doc = (title: string, ref?: string) =>
  ({ version: 6, title, pages: [], ...(ref ? { sharedRef: { id: ref } } : {}) }) as unknown as GraphiumDocument;

const base = {
  sharedDoc: doc("共有を始めたとき", "s1"),
  pendingSave: () => null,
  writtenSinceStart: () => null,
};

describe("docToSaveAfterShare", () => {
  it("待つあいだに書き足した本文を残し、共有の目印だけを足す", async () => {
    const saved = await docToSaveAfterShare({ ...base, isOpen: () => true, readLatest: async () => doc("書き足した") });
    expect(saved.title).toBe("書き足した");
    expect(saved.sharedRef?.id).toBe("s1");
  });

  it("画面を離れていたら、離れるときの書き出しを待って、その文書に足す", async () => {
    let written: GraphiumDocument | null = null;
    const saved = await docToSaveAfterShare({
      ...base,
      isOpen: () => false,
      readLatest: async () => {
        throw new Error("閉じたエディタを読んではいけない");
      },
      pendingSave: () => Promise.resolve().then(() => void (written = doc("離れるときに書いた"))),
      writtenSinceStart: () => written,
    });
    expect(saved.title).toBe("離れるときに書いた");
    expect(saved.sharedRef?.id).toBe("s1");
  });

  it("画面を離れて、何も書いていなければ、共有したときの文書を使う", async () => {
    const saved = await docToSaveAfterShare({
      ...base,
      isOpen: () => false,
      readLatest: async () => doc("x"),
      pendingSave: () => Promise.reject(new Error("書けなかった")),
    });
    expect(saved).toBe(base.sharedDoc);
  });
});
