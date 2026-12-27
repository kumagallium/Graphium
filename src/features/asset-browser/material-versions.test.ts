// material-versions.ts（版のまとまり）のテスト

import { describe, expect, it } from "vitest";
import { acceptRevisionOf, buildVersionGroups, linkedVersionsOf, newerVersionOf, type VersionLike } from "./material-versions";

const v = (fileId: string, uploadedAt: string, over: Partial<VersionLike> = {}): VersionLike => ({
  fileId,
  uploadedAt,
  ...over,
});
const ids = (list: VersionLike[] | undefined) => list?.map((m) => m.fileId);

describe("buildVersionGroups", () => {
  it("つながりが無ければ空", () => {
    const { versionsOf, olderIds } = buildVersionGroups([v("a", "2026-01-01T00:00:00Z"), v("b", "2026-01-02T00:00:00Z")]);
    expect(versionsOf.size).toBe(0);
    expect(olderIds.size).toBe(0);
  });

  it("v1 ← v2 ← v3 は 3 つとも同じ配列（新しい順）を指し、古い 2 つが olderIds", () => {
    const { versionsOf, olderIds } = buildVersionGroups([
      v("v1", "2026-01-01T00:00:00Z"),
      v("v2", "2026-01-02T00:00:00Z", { revisionOf: "v1" }),
      v("v3", "2026-01-03T00:00:00Z", { revisionOf: "v2" }),
    ]);
    expect(ids(versionsOf.get("v1"))).toEqual(["v3", "v2", "v1"]);
    expect(versionsOf.get("v2")).toBe(versionsOf.get("v1"));
    expect(versionsOf.get("v3")).toBe(versionsOf.get("v1"));
    expect([...olderIds].sort()).toEqual(["v1", "v2"]);
  });

  it("枝分かれ（同じ前の版から 2 つ）も 1 つのまとまり", () => {
    const { versionsOf, olderIds } = buildVersionGroups([
      v("v1", "2026-01-01T00:00:00Z"),
      v("b1", "2026-01-02T00:00:00Z", { revisionOf: "v1" }),
      v("b2", "2026-01-03T00:00:00Z", { revisionOf: "v1" }),
    ]);
    expect(ids(versionsOf.get("v1"))).toEqual(["b2", "b1", "v1"]);
    expect(versionsOf.get("b1")).toBe(versionsOf.get("b2"));
    expect([...olderIds].sort()).toEqual(["b1", "v1"]);
  });

  it("途中の版がアーカイブ済みでも前後は同じまとまり。アーカイブ済みは見える版に入らない", () => {
    const { versionsOf, olderIds } = buildVersionGroups([
      v("v1", "2026-01-01T00:00:00Z"),
      v("v2", "2026-01-02T00:00:00Z", { revisionOf: "v1", archivedAt: "2026-02-01T00:00:00Z" }),
      v("v3", "2026-01-03T00:00:00Z", { revisionOf: "v2" }),
    ]);
    expect(ids(versionsOf.get("v1"))).toEqual(["v3", "v1"]);
    expect(versionsOf.has("v2")).toBe(false);
    expect(olderIds.has("v2")).toBe(false);
    expect([...olderIds]).toEqual(["v1"]);
  });

  it("見える版が 1 つだけならまとまりは載らない", () => {
    const { versionsOf, olderIds } = buildVersionGroups([
      v("v1", "2026-01-01T00:00:00Z", { archivedAt: "2026-02-01T00:00:00Z" }),
      v("v2", "2026-01-02T00:00:00Z", { revisionOf: "v1" }),
    ]);
    expect(versionsOf.size).toBe(0);
    expect(olderIds.size).toBe(0);
  });

  it("自分自身を指す・輪・索引に無い id を指す revisionOf でも投げず、止まる", () => {
    expect(() => buildVersionGroups([v("a", "2026-01-01T00:00:00Z", { revisionOf: "a" })])).not.toThrow();
    expect(buildVersionGroups([v("a", "2026-01-01T00:00:00Z", { revisionOf: "a" })]).versionsOf.size).toBe(0);
    expect(buildVersionGroups([v("a", "2026-01-01T00:00:00Z", { revisionOf: "nothing" })]).versionsOf.size).toBe(0);

    const loop = buildVersionGroups([
      v("a", "2026-01-01T00:00:00Z", { revisionOf: "b" }),
      v("b", "2026-01-02T00:00:00Z", { revisionOf: "a" }),
    ]);
    expect(ids(loop.versionsOf.get("a"))).toEqual(["b", "a"]);
    expect([...loop.olderIds]).toEqual(["a"]);
  });

  it("uploadedAt が同じときは、前の版をたどった段数が深いほうが先頭", () => {
    const t = "2026-01-01T00:00:00Z";
    const { versionsOf } = buildVersionGroups([
      v("v1", t),
      v("v2", t, { revisionOf: "v1" }),
      v("v3", t, { revisionOf: "v2" }),
    ]);
    expect(ids(versionsOf.get("v1"))).toEqual(["v3", "v2", "v1"]);
  });
});

describe("acceptRevisionOf", () => {
  const known = () => true;

  it("正しい指定はそのまま返す", () => {
    expect(acceptRevisionOf("new", "old", known)).toBe("old");
    expect(acceptRevisionOf("new", "x".repeat(255), known)).toBe("x".repeat(255));
  });

  it("文字列でない・空・自分自身・known が false・255 字超は undefined", () => {
    expect(acceptRevisionOf("new", 1, known)).toBeUndefined();
    expect(acceptRevisionOf("new", null, known)).toBeUndefined();
    expect(acceptRevisionOf("new", "", known)).toBeUndefined();
    expect(acceptRevisionOf("new", "new", known)).toBeUndefined();
    expect(acceptRevisionOf("new", "old", () => false)).toBeUndefined();
    expect(acceptRevisionOf("new", "x".repeat(256), known)).toBeUndefined();
  });
});

describe("buildVersionGroups（種類・規模・キャッシュ）", () => {
  it("種類が違う版（image v1 ← document v2 ← image v3）は v1 だけが olderIds。versionsOf は 3 つとも入る", () => {
    const { versionsOf, olderIds } = buildVersionGroups([
      v("v1", "2026-01-01T00:00:00Z", { type: "image" }),
      v("v2", "2026-01-02T00:00:00Z", { type: "document", revisionOf: "v1" }),
      v("v3", "2026-01-03T00:00:00Z", { type: "image", revisionOf: "v2" }),
    ]);
    expect([...olderIds]).toEqual(["v1"]);
    expect(ids(versionsOf.get("v1"))).toEqual(["v3", "v2", "v1"]);
    expect(versionsOf.has("v2")).toBe(true);
    expect(versionsOf.has("v3")).toBe(true);
  });

  it("type が無い素材同士は従来どおり、先頭以外が olderIds", () => {
    const { olderIds } = buildVersionGroups([
      v("v1", "2026-01-01T00:00:00Z"),
      v("v2", "2026-01-02T00:00:00Z", { revisionOf: "v1" }),
      v("v3", "2026-01-03T00:00:00Z", { revisionOf: "v2" }),
    ]);
    expect([...olderIds].sort()).toEqual(["v1", "v2"]);
  });

  it("1 本につながった 20000 件（uploadedAt は同じ）が 2 秒以内に終わり、先頭は最後の id", () => {
    const n = 20000;
    const t = "2026-01-01T00:00:00Z";
    const list: VersionLike[] = [];
    for (let i = 0; i < n; i++) list.push(v(`m${i}`, t, i === 0 ? {} : { revisionOf: `m${i - 1}` }));
    const start = performance.now();
    const { versionsOf } = buildVersionGroups(list);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(versionsOf.get("m0")?.[0].fileId).toBe(`m${n - 1}`);
    expect(versionsOf.get("m0")).toHaveLength(n);
  });

  it("同じ配列なら同じ結果オブジェクト、中身が同じでも別の配列なら別のオブジェクト", () => {
    const make = () => [v("v1", "2026-01-01T00:00:00Z"), v("v2", "2026-01-02T00:00:00Z", { revisionOf: "v1" })];
    const a = make();
    expect(buildVersionGroups(a)).toBe(buildVersionGroups(a));
    expect(buildVersionGroups(make())).not.toBe(buildVersionGroups(a));
  });
});

describe("linkedVersionsOf", () => {
  const T = "2026-01-01T00:00:00Z";
  const linkedIds = (list: VersionLike[], id: string) => linkedVersionsOf(list).get(id)?.map((m) => m.fileId).sort();

  it("つながりが無ければ空", () => {
    expect(linkedVersionsOf([v("a", T), v("b", T)]).size).toBe(0);
  });

  it("一覧と違い、アーカイブした版も入る（一覧に見せる版は 1 つのまま）", () => {
    const list = [v("v1", T, { archivedAt: T }), v("v2", T, { revisionOf: "v1" }), v("other", T)];
    expect(linkedIds(list, "v1")).toEqual(["v1", "v2"]);
    expect(linkedIds(list, "v2")).toEqual(["v1", "v2"]);
    expect(linkedIds(list, "other")).toBeUndefined();
    expect(buildVersionGroups(list).versionsOf.size).toBe(0);
  });

  it("自分自身・無い素材を指すつながりは数えず、輪になっていても止まる", () => {
    expect(linkedVersionsOf([v("self", T, { revisionOf: "self" }), v("lost", T, { revisionOf: "gone" })]).size).toBe(0);
    const ring = [v("r1", T, { revisionOf: "r2" }), v("r2", T, { revisionOf: "r1" })];
    expect(linkedIds(ring, "r1")).toEqual(["r1", "r2"]);
  });

  it("同じ配列なら同じ結果を返す", () => {
    const list = [v("v1", T), v("v2", T, { revisionOf: "v1" })];
    expect(linkedVersionsOf(list)).toBe(linkedVersionsOf(list));
  });
});

describe("newerVersionOf", () => {
  const list = () => [
    v("v1", "2026-01-01T00:00:00Z", { type: "image" }),
    v("v2", "2026-01-02T00:00:00Z", { type: "image", revisionOf: "v1" }),
    v("v3", "2026-01-03T00:00:00Z", { type: "image", revisionOf: "v2" }),
  ];

  it("最新は null、古い版は最新を返す", () => {
    const media = list();
    expect(newerVersionOf(media, "v3")).toBeNull();
    expect(newerVersionOf(media, "v1")?.fileId).toBe("v3");
    expect(newerVersionOf(media, "v2")?.fileId).toBe("v3");
  });

  it("種類が違う版があるときは、同じ種類の最新を返す", () => {
    const media = [
      ...list(),
      v("p4", "2026-01-04T00:00:00Z", { type: "pdf", revisionOf: "v3" }),
    ];
    expect(newerVersionOf(media, "v1")?.fileId).toBe("v3");
    expect(newerVersionOf(media, "v3")).toBeNull();
    expect(newerVersionOf(media, "p4")).toBeNull();
  });

  it("アーカイブ済みの最新は選ばない", () => {
    const media = list();
    media[2] = { ...media[2], archivedAt: "2026-02-01T00:00:00Z" };
    expect(newerVersionOf(media, "v1")?.fileId).toBe("v2");
    expect(newerVersionOf(media, "v2")).toBeNull();
  });

  it("まとまりの無い素材・索引に無い id は null", () => {
    const media = [v("a", "2026-01-01T00:00:00Z")];
    expect(newerVersionOf(media, "a")).toBeNull();
    expect(newerVersionOf(media, "nope")).toBeNull();
  });
});
