// 「いま入れている中身の出どころ」の控え: 処理の間だけ立ち、入れ子では厳しい方を保つこと
import { describe, expect, it } from "vitest";
import { insertScope, stricterOrigin, whileInserting, type InsertOrigin } from "./insert-scope";

describe("whileInserting", () => {
  it("処理の間だけ立つ。終われば外れる（途中で投げても外れる）", () => {
    expect(insertScope()).toBeNull();
    expect(whileInserting("shared", () => insertScope()?.origin)).toBe("shared");
    expect(insertScope()).toBeNull();
    expect(() =>
      whileInserting("own", () => {
        throw new Error("x");
      }),
    ).toThrow("x");
    expect(insertScope()).toBeNull();
  });

  it("返り値は、処理の返り値", () => {
    expect(whileInserting("foreign", () => 42)).toBe(42);
  });

  const ORIGINS: InsertOrigin[] = ["own", "shared", "foreign"];
  const RANK: Record<InsertOrigin, number> = { own: 0, shared: 1, foreign: 2 };

  it.each(ORIGINS.flatMap((outer) => ORIGINS.map((inner) => [outer, inner] as const)))(
    "%s の中で %s を立てると、厳しい方になる。内側が終われば外側に戻る",
    (outer, inner) => {
      const expected = RANK[outer] >= RANK[inner] ? outer : inner;
      whileInserting(outer, () => {
        expect(whileInserting(inner, () => insertScope()?.origin)).toBe(expected);
        expect(insertScope()?.origin).toBe(outer);
      });
      expect(stricterOrigin(outer, inner)).toBe(expected);
    },
  );

  it("表の控えは、立てるたびに空から始まる（外側の控えを引き継がない・内側の控えを残さない）", () => {
    whileInserting("shared", () => {
      insertScope()!.tables = ["t1"];
      whileInserting("shared", () => {
        expect(insertScope()?.tables).toBeNull();
        insertScope()!.tables = ["t2"];
      });
      expect(insertScope()?.tables).toEqual(["t1"]);
    });
  });
});
