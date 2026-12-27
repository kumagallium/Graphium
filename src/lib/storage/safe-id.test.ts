import { describe, expect, it } from "vitest";
import { isSafeStorageId, storageIdKey } from "./safe-id";

describe("isSafeStorageId", () => {
  it("実際に生成される形の id は通す", () => {
    for (const id of [
      "0190f3a2-7b1c-7e4d-9a55-3c2f1b8d6e70",
      "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
      "note_1-a",
      "m1.docx",
      "日本語のid",
    ]) {
      expect(isSafeStorageId(id), id).toBe(true);
    }
  });

  it("相対・絶対パス・UNC・ドライブ指定・制御文字は断る", () => {
    for (const id of [
      "",
      "../../.ssh/id_rsa",
      "..",
      "a/b",
      "/Users/x/.ssh/id_rsa",
      "\\\\attacker.example\\share\\a.png",
      "C:\\Windows\\win.ini",
      "a:b",
      ".hidden",
      "a\u0000b",
      "a\nb",
    ]) {
      expect(isSafeStorageId(id), JSON.stringify(id)).toBe(false);
    }
  });
});

describe("storageIdKey", () => {
  const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

  it("拡張子を足した形・大文字の形は、同じものとして比べる", () => {
    for (const same of [id, `${id}.png`, `${id}.transcript.json`, id.toUpperCase(), `${id.toUpperCase()}.TXT`]) {
      expect(storageIdKey(same), same).toBe(id);
    }
    expect(storageIdKey("url_1766640000000_a1B2c3")).toBe("url_1766640000000_a1b2c3");
    expect(storageIdKey("another-id")).not.toBe(storageIdKey(id));
  });

  it("画面が作る id に無い字を含むものは比べられない", () => {
    for (const odd of ["", ".png", `${id}?x=1`, `${id}/a`, ` ${id}`, `%33${id.slice(1)}`, `wiki:${id}`, "日本語のid"]) {
      expect(storageIdKey(odd), JSON.stringify(odd)).toBeNull();
    }
  });
});
