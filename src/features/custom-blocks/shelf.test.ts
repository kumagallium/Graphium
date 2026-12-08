import { describe, expect, it } from "vitest";
import { groupShelf, newerVersionFor, shelfNameForBlock, shelfNameOf, type ShelfMaterial } from "./shelf";

function m(fileId: string, name: string, uploadedAt: string, extra: Partial<ShelfMaterial> = {}): ShelfMaterial {
  return { fileId, name, type: "other", mimeType: "text/html", uploadedAt, usedIn: [], ...extra };
}
const use = (noteId: string) => ({ noteId, noteTitle: noteId, blockId: "b" });

describe("shelfNameOf / shelfNameForBlock", () => {
  it("拡張子と前後の空白を落とす", () => {
    expect(shelfNameOf("圧力換算.html")).toBe("圧力換算");
    expect(shelfNameOf(" a.HTM ")).toBe("a");
    expect(shelfNameOf("x.html.html")).toBe("x.html");
  });
  it("ブロックの名前は、ファイル名にするときの加工を通して比べる", () => {
    expect(shelfNameForBlock("  a/b  ")).toBe("a_b");
    expect(shelfNameForBlock("圧力換算")).toBe("圧力換算");
  });
});

describe("groupShelf", () => {
  it("名前でまとめ、版は新しい順・まとまりは更新の新しい順", () => {
    const media = [
      m("a1", "A.html", "2026-12-08T01:00:00Z"),
      m("b1", "B.html", "2026-12-08T05:00:00Z"),
      m("a2", "A.html", "2026-12-08T03:00:00Z"),
    ];
    const g = groupShelf(media);
    expect(g.map((x) => x.name)).toEqual(["B", "A"]);
    expect(g[1].versions.map((v) => v.fileId)).toEqual(["a2", "a1"]);
    expect(g[1].latest.fileId).toBe("a2");
    expect(g[1].updatedAt).toBe("2026-12-08T03:00:00Z");
  });
  it("同時刻・日時なしは索引の後ろを新しいとみなす", () => {
    const g = groupShelf([m("x1", "X.html", ""), m("x2", "X.html", ""), m("x0", "X.html", "2026-01-01T00:00:00Z")]);
    expect(g[0].versions.map((v) => v.fileId)).toEqual(["x0", "x2", "x1"]);
    const same = groupShelf([m("y1", "Y.html", "2026-12-08T00:00:00Z"), m("y2", "Y.html", "2026-12-08T00:00:00Z")]);
    expect(same[0].latest.fileId).toBe("y2");
  });
  it("アーカイブと HTML でない素材は含めない", () => {
    const g = groupShelf([
      m("a", "A.html", "2026-12-08T00:00:00Z", { archivedAt: "2026-12-09T00:00:00Z" }),
      m("p", "pic.png", "2026-12-08T00:00:00Z", { mimeType: "image/png", type: "image" }),
      m("u", "u.html", "2026-12-08T00:00:00Z", { type: "url" }),
    ]);
    expect(g).toEqual([]);
  });
  it("使っているノートは全版の和集合（重複なし）", () => {
    const g = groupShelf([
      m("a1", "A.html", "2026-12-08T01:00:00Z", { usedIn: [use("n1"), use("n2")] }),
      m("a2", "A.html", "2026-12-08T02:00:00Z", { usedIn: [use("n2"), use("n3")] }),
    ]);
    expect(g[0].usedNoteIds.sort()).toEqual(["n1", "n2", "n3"]);
  });
});

describe("newerVersionFor", () => {
  const media = [
    m("a1", "A.html", "2026-12-08T01:00:00Z"),
    m("a2", "A.html", "2026-12-08T02:00:00Z"),
  ];
  it("同じ名前に新しい版があれば最新を返す", () => {
    expect(newerVersionFor(media, { htmlFileId: "a1" })?.fileId).toBe("a2");
  });
  it("すでに最新なら null", () => {
    expect(newerVersionFor(media, { htmlFileId: "a2" })).toBeNull();
  });
  it("最新のほうが古い（ブロックが新しい素材を使っている）なら null", () => {
    const withArchived = [
      m("a1", "A.html", "2026-12-08T01:00:00Z"),
      m("a2", "A.html", "2026-12-08T02:00:00Z", { archivedAt: "2026-12-09T00:00:00Z" }),
    ];
    expect(newerVersionFor(withArchived, { htmlFileId: "a2" })).toBeNull();
  });
  it("索引に素材が無い・fileId が空のときは null", () => {
    expect(newerVersionFor(media, { htmlFileId: "zzz" })).toBeNull();
    expect(newerVersionFor(media, { htmlFileId: "" })).toBeNull();
  });
  it("自分の素材が別のまとまり（dashboard.html を使う tool Sales のブロック＋別の Sales.html）なら出ない", () => {
    const other = [
      m("d1", "dashboard.html", "2026-12-08T01:00:00Z"),
      m("s1", "Sales.html", "2026-12-08T09:00:00Z"),
    ];
    expect(newerVersionFor(other, { htmlFileId: "d1" })).toBeNull();
  });
  it("A/B と A_B は別のまとまり", () => {
    const g = groupShelf([m("x", "A_B.html", "2026-12-08T01:00:00Z"), m("y", "A/B.html", "2026-12-08T02:00:00Z")]);
    expect(g.map((e) => e.name).sort()).toEqual(["A/B", "A_B"]);
    expect(newerVersionFor([m("x", "A_B.html", "2026-12-08T01:00:00Z"), m("y", "A/B.html", "2026-12-08T02:00:00Z")], { htmlFileId: "x" })).toBeNull();
  });
  it("NFD と NFC の名前は同じまとまり", () => {
    const nfd = "が".normalize("NFD");
    const nfc = "が".normalize("NFC");
    expect(nfd).not.toBe(nfc);
    const media2 = [m("x", `${nfd}.html`, "2026-12-08T01:00:00Z"), m("y", `${nfc}.html`, "2026-12-08T02:00:00Z")];
    expect(groupShelf(media2)).toHaveLength(1);
    expect(newerVersionFor(media2, { htmlFileId: "x" })?.fileId).toBe("y");
  });
});
