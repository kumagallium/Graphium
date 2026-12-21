import { describe, expect, it } from "vitest";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import {
  groupMemoConnectionCandidatesByOwn,
  memosConnectedToNote,
  orderedMemoConnectionPairs,
  parseMemoConnectionCandidateFile,
  parseMemoConnectionCandidateFileFull,
  selectMemoConnectionCandidates,
} from "./candidates";
import { memoConnectionKey, type MemoConnectionRecord } from "./memo-connection-store";

const AT = "2026-01-01T00:00:00.000Z";

function memo(id: string, over: Partial<CaptureEntry> = {}): CaptureEntry {
  return { id, text: `本文 ${id}`, createdAt: AT, ...over };
}

function index(captures: CaptureEntry[]): CaptureIndex {
  return { version: 1, updatedAt: AT, captures };
}

function kept(a: string, b: string): Record<string, MemoConnectionRecord> {
  const [x, y] = a <= b ? [a, b] : [b, a];
  return { [memoConnectionKey(a, b)]: { a: x, b: y, at: AT } };
}

describe("parseMemoConnectionCandidateFile", () => {
  it("正しい形を読む", () => {
    expect(parseMemoConnectionCandidateFile({ version: 1, generatedAt: AT, pairs: [{ own: "a", candidate: "b" }] })).toEqual([
      { own: "a", candidate: "b" },
    ]);
  });

  it("version 違い・pairs が配列でない・オブジェクトでないものは空", () => {
    expect(parseMemoConnectionCandidateFile({ version: 2, pairs: [{ own: "a", candidate: "b" }] })).toEqual([]);
    expect(parseMemoConnectionCandidateFile({ version: 1, pairs: {} })).toEqual([]);
    expect(parseMemoConnectionCandidateFile(null)).toEqual([]);
    expect(parseMemoConnectionCandidateFile("x")).toEqual([]);
  });

  it("own と candidate が同じ組・形の違う要素は飛ばす", () => {
    const raw = {
      version: 1,
      pairs: [{ own: "a", candidate: "a" }, null, 3, { own: "a" }, { own: 1, candidate: "b" }, { own: "a", candidate: "c" }],
    };
    expect(parseMemoConnectionCandidateFile(raw)).toEqual([{ own: "a", candidate: "c" }]);
  });
});

describe("selectMemoConnectionCandidates", () => {
  const own = [memo("o1")];
  const idx = index([memo("o1"), memo("x1"), memo("x2"), memo("x3"), memo("x4")]);
  const pairs = [
    { own: "o1", candidate: "x1" },
    { own: "o1", candidate: "x2" },
    { own: "o1", candidate: "x3" },
    { own: "o1", candidate: "x4" },
  ];

  it("captureIndex が null なら空", () => {
    expect(selectMemoConnectionCandidates(own, null, pairs, {}, {})).toEqual([]);
  });

  it("limit で止まる", () => {
    const r = selectMemoConnectionCandidates(own, idx, pairs, {}, {}, 2);
    expect(r.map((c) => c.candidate.id)).toEqual(["x1", "x2"]);
    expect(r[0].key).toBe(memoConnectionKey("o1", "x1"));
  });

  it("残した組は上限に関係なく先頭に出る", () => {
    const r = selectMemoConnectionCandidates(own, idx, pairs, kept("o1", "x4"), {}, 1);
    expect(r.map((c) => c.candidate.id)).toEqual(["x4", "x1"]);
  });

  it("外した組は出ない", () => {
    const r = selectMemoConnectionCandidates(own, idx, pairs, {}, { [memoConnectionKey("o1", "x1")]: {} });
    expect(r.map((c) => c.candidate.id)).toEqual(["x2", "x3", "x4"]);
  });

  it("相手が deletedAt・archivedAt なら出ない", () => {
    const i = index([memo("o1"), memo("x1", { deletedAt: AT }), memo("x2", { archivedAt: AT }), memo("x3")]);
    const r = selectMemoConnectionCandidates(own, i, pairs, {}, {});
    expect(r.map((c) => c.candidate.id)).toEqual(["x3"]);
  });

  it("残した組は archivedAt でも出る（deletedAt は出ない）", () => {
    const i = index([memo("o1"), memo("x1", { archivedAt: AT }), memo("x2", { deletedAt: AT })]);
    const conns = { ...kept("o1", "x1"), ...kept("o1", "x2") };
    const r = selectMemoConnectionCandidates(own, i, [], conns, {});
    expect(r.map((c) => c.candidate.id)).toEqual(["x1"]);
  });

  it("相手が同じ場所のメモなら出ない", () => {
    const o = [memo("o1"), memo("o2")];
    const i = index([memo("o1"), memo("o2"), memo("x1")]);
    const r = selectMemoConnectionCandidates(
      o,
      i,
      [
        { own: "o1", candidate: "o2" },
        { own: "o1", candidate: "x1" },
      ],
      {},
      {},
    );
    expect(r.map((c) => c.candidate.id)).toEqual(["x1"]);
  });

  it("同じ相手は 1 回だけ", () => {
    const o = [memo("o1"), memo("o2")];
    const i = index([memo("o1"), memo("o2"), memo("x1")]);
    const r = selectMemoConnectionCandidates(
      o,
      i,
      [
        { own: "o1", candidate: "x1" },
        { own: "o2", candidate: "x1" },
      ],
      {},
      {},
    );
    expect(r).toHaveLength(1);
    expect(r[0].own.id).toBe("o1");
  });
});

describe("groupMemoConnectionCandidatesByOwn", () => {
  it("メモごとに分かれる", () => {
    const o = [memo("o1"), memo("o2")];
    const i = index([memo("o1"), memo("o2"), memo("x1"), memo("x2")]);
    const g = groupMemoConnectionCandidatesByOwn(
      o,
      i,
      [
        { own: "o1", candidate: "x1" },
        { own: "o2", candidate: "x2" },
      ],
      {},
      {},
    );
    expect(g.get("o1")?.map((c) => c.candidate.id)).toEqual(["x1"]);
    expect(g.get("o2")?.map((c) => c.candidate.id)).toEqual(["x2"]);
  });

  it("残していない候補は perMemo で絞られ、残した組は数に入らない", () => {
    const o = [memo("o1")];
    const i = index([memo("o1"), memo("k1"), memo("x1"), memo("x2"), memo("x3")]);
    const pairs = [
      { own: "o1", candidate: "x1" },
      { own: "o1", candidate: "x2" },
      { own: "o1", candidate: "x3" },
    ];
    const g = groupMemoConnectionCandidatesByOwn(o, i, pairs, kept("o1", "k1"), {}, 2);
    expect(g.get("o1")?.map((c) => c.candidate.id)).toEqual(["k1", "x1", "x2"]);
  });
});

describe("parseMemoConnectionCandidateFileFull / 並び順", () => {
  const raw = {
    version: 1,
    generatedAt: AT,
    basis: "abc",
    model: "m",
    pairs: [{ own: "o1", candidate: "x1" }],
    ai: {
      generatedAt: AT,
      pairs: [
        { own: "o1", candidate: "x2", reason: "  似ている  " },
        { own: "o1", candidate: "x3", reason: "" },
        { own: "o1", candidate: "x4" },
        { own: "o1", candidate: "x1", reason: "あ".repeat(300) },
      ],
    },
  };

  it("basis・ai を読み、reason は 200 字で切り、空は捨てる。pairs の戻り値は変わらない", () => {
    const f = parseMemoConnectionCandidateFileFull(raw)!;
    expect(f.basis).toBe("abc");
    expect(f.ai?.pairs.map((p) => p.candidate)).toEqual(["x2", "x1"]);
    expect(f.ai?.pairs[0].reason).toBe("似ている");
    expect(f.ai?.pairs[1].reason).toHaveLength(200);
    expect(parseMemoConnectionCandidateFile(raw)).toEqual([{ own: "o1", candidate: "x1" }]);
    expect(parseMemoConnectionCandidateFileFull({ version: 1, generatedAt: AT, pairs: [] })?.ai).toBeUndefined();
  });

  it("AI の組が先に並び、reason が candidate に入る（重なる相手は AI 側が勝つ）", () => {
    const pairs = orderedMemoConnectionPairs(parseMemoConnectionCandidateFileFull(raw));
    expect(pairs.map((p) => p.candidate)).toEqual(["x2", "x1", "x1"]);
    const idx = index([memo("o1"), memo("x1"), memo("x2")]);
    const res = selectMemoConnectionCandidates([memo("o1")], idx, pairs, {}, {});
    expect(res.map((c) => c.candidate.id)).toEqual(["x2", "x1"]);
    expect(res[0].reason).toBe("似ている");
    expect(res[1].reason).toHaveLength(200);
  });

  it("AI の組が無ければ reason は付かない", () => {
    const pairs = orderedMemoConnectionPairs({ version: 1, generatedAt: AT, pairs: [{ own: "o1", candidate: "x1" }] });
    const res = selectMemoConnectionCandidates([memo("o1")], index([memo("o1"), memo("x1")]), pairs, {}, {});
    expect(res[0].reason).toBeUndefined();
    expect(res[0].origin).toBeUndefined();
  });

  it("出どころ（near・spread・ai）が candidate に入り、見てもらった印を読む", () => {
    const f = parseMemoConnectionCandidateFileFull({
      version: 1,
      generatedAt: AT,
      pairs: [
        { own: "o1", candidate: "x1", origin: "near" },
        { own: "o1", candidate: "x2", origin: "spread" },
        { own: "o1", candidate: "x3", origin: "bogus" },
      ],
      ai: { generatedAt: AT, pairs: [{ own: "o1", candidate: "x4", reason: "形が同じ" }], checked: { o1: "s1", bad: 3 } },
    })!;
    expect(f.ai?.checked).toEqual({ o1: "s1" });
    const idx = index([memo("o1"), memo("x1"), memo("x2"), memo("x3"), memo("x4")]);
    const res = selectMemoConnectionCandidates([memo("o1")], idx, orderedMemoConnectionPairs(f), {}, {}, 10);
    expect(res.map((c) => [c.candidate.id, c.origin])).toEqual([
      ["x4", "ai"],
      ["x1", "near"],
      ["x2", "spread"],
      ["x3", undefined],
    ]);
  });
});

describe("ノートとのつながり・同じ場所のメモどうし", () => {
  const memo = (id: string, text = id) => ({ id, text, createdAt: "2026-12-01T00:00:00.000Z" }) as CaptureEntry;
  const index = { version: 1, updatedAt: "", captures: [memo("a"), memo("b"), memo("c")] } as CaptureIndex;
  const rec = (a: string, b: string, at = "t") => ({ [`${a}|${b}`]: { a, b, at } });

  it("つなげたノートを題で出す。消えたノートは出さない", () => {
    const conns = { ...rec("a", "note:n1"), ...rec("a", "note:gone") };
    const got = selectMemoConnectionCandidates([memo("a")], index, [], conns, {}, 3, {
      noteOf: (id) => (id === "n1" ? { title: "実験", modifiedAt: "m" } : null),
    });
    expect(got.map((c) => c.candidate)).toEqual([{ id: "note:n1", kind: "note", text: "実験", createdAt: "m" }]);
  });

  it("同じ場所のメモどうしをつなげたら、両方の下に出す", () => {
    const got = selectMemoConnectionCandidates([memo("a"), memo("b")], index, [], rec("a", "b"), {});
    expect(got.map((c) => [c.own.id, c.candidate.id])).toEqual([["a", "b"], ["b", "a"]]);
  });

  it("相手が素材に付けたメモなら、素材の名前を書いた場所として出す", () => {
    const b = { ...memo("b"), sourceAsset: { fileId: "u1", type: "url" } } as CaptureEntry;
    const idx = { version: 1, updatedAt: "", captures: [memo("a"), b] } as CaptureIndex;
    const got = selectMemoConnectionCandidates([memo("a")], idx, [], rec("a", "b"), {}, 3, {
      assetNameOf: (id) => (id === "u1" ? "カレーの基本" : undefined),
    });
    expect(got[0].candidate.sourceLabel).toBe("カレーの基本");
  });

  it("ノートの側から、つなげたメモを新しい順に引く。付けたメモは除く", () => {
    const conns = { ...rec("a", "note:n1", "1"), ...rec("b", "note:n1", "2"), ...rec("c", "note:n1", "3") };
    expect(memosConnectedToNote("wiki:n1", index, conns, new Set(["c"])).map((c) => c.candidate.id)).toEqual(["b", "a"]);
  });
});
