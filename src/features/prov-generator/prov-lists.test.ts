import { describe, expect, it } from "vitest";
import { NodeList, RelationList, relationKey } from "./prov-lists";

/** 種を固定した乱数（0 以上 n 未満） */
const random = (seed: number) => (n: number) => (seed = (seed * 48271) % 2147483647) % n;

// どちらも、一覧を頭から読むだけの素直な形と同じ結果になることを確かめる
describe("NodeList", () => {
  it("探す・外す・一族を引く結果が、頭から読むのと同じ", () => {
    const r = random(1);
    const id = () => ["a", "a_1", "a_2", "ab", "b", "b_1", "b_1_2", "c"][r(8)];
    for (let round = 0; round < 300; round++) {
      const list = new NodeList<{ "@id": string; n: number }>();
      let plain: { "@id": string; n: number }[] = [];
      for (let n = 0; n < 40; n++) {
        if (r(4)) {
          const node = { "@id": id(), n };
          list.push(node);
          plain.push(node);
        } else {
          const ids = new Set([id(), id()]);
          list.remove(ids);
          plain = plain.filter((x) => !ids.has(x["@id"]));
        }
        const key = id();
        expect(list.get(key)).toBe(plain.find((x) => x["@id"] === key));
        expect(list.has(key)).toBe(plain.some((x) => x["@id"] === key));
        const family = plain.filter((x) => x["@id"] === key || x["@id"].startsWith(`${key}_`));
        expect(new Set(list.family(key))).toEqual(new Set(family));
        expect(list.family(key)).toHaveLength(family.length);
        if (r(3) === 0) expect([...list]).toEqual(plain);
      }
      expect(list.toArray()).toEqual(plain);
    }
  });
});

describe("RelationList", () => {
  it("付け替え・重なりの片付けの結果が、頭から読むのと同じ", () => {
    const r = random(2);
    const id = () => "abcde"[r(5)];
    for (let round = 0; round < 600; round++) {
      const list = new RelationList<{ "@type": string; from: string; to: string; n: number }>();
      const plain: { "@type": string; from: string; to: string; n: number }[] = [];
      for (let n = 0; n < 40; n++) {
        const rel = { "@type": ["used", "wasGeneratedBy"][r(2)], from: id(), to: id(), n };
        const [from, to] = [id(), id()];
        switch (r(6)) {
          case 0:
            list.reroute(from, to);
            for (const x of plain) {
              if (x.from === from) x.from = to;
              if (x.to === from) x.to = to;
            }
            break;
          case 1: {
            list.dedupeAround(from);
            const seen = new Set<string>();
            for (let i = 0; i < plain.length; i++) {
              if (plain[i].from !== from && plain[i].to !== from) continue;
              if (seen.has(relationKey(plain[i]))) plain.splice(i--, 1);
              else seen.add(relationKey(plain[i]));
            }
            break;
          }
          case 2:
            list.pushUnique({ ...rel });
            if (!plain.some((x) => relationKey(x) === relationKey(rel))) plain.push({ ...rel });
            break;
          default:
            list.push({ ...rel });
            plain.push({ ...rel });
        }
        expect(list.toArray()).toEqual(plain);
      }
    }
  });
});
