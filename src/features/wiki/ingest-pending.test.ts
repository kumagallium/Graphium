import { describe, expect, it } from "vitest";
import { createIngestPending } from "./ingest-pending";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

describe("ingest-pending", () => {
  it("両方の仕事が済むまで残り、別の起動からも読める", () => {
    const store = memory();
    const a = createIngestPending(store);
    a.add("n1", "ノート 1");
    a.add("n2", "ノート 2");
    a.start("n1");
    a.finish("n1", "claims");
    const b = createIngestPending(store);
    expect(b.takeForResume().resume).toEqual([
      { id: "n1", title: "ノート 1", done: ["claims"], attempts: 1 },
      { id: "n2", title: "ノート 2", done: [], attempts: 0 },
    ]);
    b.finish("n1", "topics");
    b.finish("n2", "topics");
    b.finish("n2", "topics");
    expect(b.takeForResume().resume.map((i) => i.id)).toEqual(["n2"]);
    b.drop("n2");
    expect(store.map.size).toBe(0);
  });

  it("始めては落ちる資料は、3 回でやめる。待っていただけの資料は数えない", () => {
    const store = memory();
    for (let i = 0; i < 3; i++) {
      const p = createIngestPending(store);
      expect(p.takeForResume().givenUp).toEqual([]);
      p.add("bad", "落ちる");
      p.add("waiting", "待つ");
      p.start("bad");
    }
    const { resume, givenUp } = createIngestPending(store).takeForResume();
    expect(resume.map((i) => i.id)).toEqual(["waiting"]);
    expect(givenUp.map((i) => i.id)).toEqual(["bad"]);
    expect(createIngestPending(store).takeForResume().givenUp).toEqual([]);
  });

  it("トピックが先に済んでも、知見が済むまで残る", () => {
    const store = memory();
    const p = createIngestPending(store);
    p.add("n1", "x");
    p.finish("n1", "topics");
    expect(p.takeForResume().resume).toHaveLength(1);
    p.finish("n1", "claims");
    expect(store.map.size).toBe(0);
  });

  it("形の合わない控え（回数が負・小数、知らない段）は読まない。書けなくても投げない", () => {
    const store = memory();
    store.setItem("graphium-ingest-pending", JSON.stringify([
      { id: "a", title: "a", done: [], attempts: -5 },
      { id: "b", title: "b", done: [], attempts: 0.5 },
      { id: "c", title: "c", done: ["other"], attempts: 0 },
      { id: "d", title: "d", done: ["claims"], attempts: 1 },
    ]));
    expect(createIngestPending(store).takeForResume().resume.map((i) => i.id)).toEqual(["d"]);
    const full = { ...memory(), setItem: () => { throw new Error("full"); } };
    expect(() => createIngestPending(full).add("n1", "x")).not.toThrow();
  });

  it("控えが壊れていても、置き場が無くても落ちない", () => {
    const store = memory();
    store.setItem("graphium-ingest-pending", '[{"id":1},null');
    expect(createIngestPending(store).takeForResume()).toEqual({ resume: [], givenUp: [] });
    const none = createIngestPending(null);
    none.add("n1", "x");
    none.start("n1");
    expect(none.takeForResume().resume).toEqual([]);
  });
});
