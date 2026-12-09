import { describe, expect, it } from "vitest";
import {
  GRAPHIUM_TABLES_KEY,
  HTML_TABLES_MAX,
  TABLES_MAX_CELL_CHARS,
  TABLES_MAX_COLUMNS,
  TABLES_MAX_ROWS,
  buildGraphiumTables,
  decideOpenLink,
  parseHtmlTables,
  shouldRebuildFrame,
  TABLES_MAX_TOTAL_CHARS,
  stringifyHtmlTables,
  stripGraphiumTables,
  toGraphiumTable,
  withGraphiumTables,
} from "./html-tables";

const B = { noteId: "n1", sha: "abc" };

describe("parseHtmlTables / stringifyHtmlTables", () => {
  it("保存した選びを、同じノート・同じ HTML で読み戻せる", () => {
    const v = stringifyHtmlTables(["a", "b"], B);
    expect(JSON.parse(v)).toEqual({ v: 1, noteId: "n1", sha: "abc", ids: ["a", "b"] });
    expect(parseHtmlTables(v, B)).toEqual(["a", "b"]);
  });

  it("何も選ばない・結び先が分からないときは空文字", () => {
    expect(stringifyHtmlTables([], B)).toBe("");
    expect(stringifyHtmlTables(["a"], { noteId: null, sha: "abc" })).toBe("");
    expect(stringifyHtmlTables(["a"], { noteId: "n1", sha: null })).toBe("");
    expect(parseHtmlTables("", B)).toEqual([]);
    expect(parseHtmlTables(undefined, B)).toEqual([]);
  });

  it("ノート id が違う（共有からの複製・テンプレート）と渡らない", () => {
    const v = stringifyHtmlTables(["a"], B);
    expect(parseHtmlTables(v, { noteId: "n2", sha: "abc" })).toEqual([]);
    expect(parseHtmlTables(v, { noteId: null, sha: "abc" })).toEqual([]);
  });

  it("HTML の sha が違う（差し替え・書き換え）と渡らない", () => {
    const v = stringifyHtmlTables(["a"], B);
    expect(parseHtmlTables(v, { noteId: "n1", sha: "zzz" })).toEqual([]);
    expect(parseHtmlTables(v, { noteId: "n1", sha: null })).toEqual([]);
  });

  it("旧形式（配列だけ）・壊れた値・形の違う値は選んでいない扱い", () => {
    expect(parseHtmlTables('[{"blockId":"a"}]', B)).toEqual([]);
    expect(parseHtmlTables("{oops", B)).toEqual([]);
    expect(parseHtmlTables('{"v":2,"noteId":"n1","sha":"abc","ids":["a"]}', B)).toEqual([]);
    expect(parseHtmlTables('{"v":1,"noteId":"n1","sha":"abc","ids":"a"}', B)).toEqual([]);
    expect(parseHtmlTables('{"v":1,"noteId":"n1","sha":"abc","ids":[1,null,"",{"x":1},"ok"]}', B)).toEqual(["ok"]);
    expect(parseHtmlTables("x".repeat(5000), B)).toEqual([]);
  });

  it("重複を除き、3 つを超える分は捨てる", () => {
    const raw = JSON.stringify({ v: 1, noteId: "n1", sha: "abc", ids: ["a", "a", "b", "c", "d", "e"] });
    expect(parseHtmlTables(raw, B)).toEqual(["a", "b", "c"]);
    expect(JSON.parse(stringifyHtmlTables(["a", "b", "c", "d"], B)).ids).toHaveLength(HTML_TABLES_MAX);
  });
});

describe("shouldRebuildFrame", () => {
  it("表を渡していた枠が渡さなくなったときだけ、作り直す", () => {
    expect(shouldRebuildFrame(true, false)).toBe(true);
    expect(shouldRebuildFrame(true, true)).toBe(false);
    expect(shouldRebuildFrame(false, false)).toBe(false);
    expect(shouldRebuildFrame(false, true)).toBe(false);
  });
});

describe("toGraphiumTable / buildGraphiumTables", () => {
  it("上限内ならそのまま。truncated は付けない", () => {
    const t = toGraphiumTable("表 1", { headers: ["A", "B"], rows: [["1", "2"]] });
    expect(t).toEqual({ name: "表 1", columns: ["A", "B"], rows: [["1", "2"]] });
    expect("truncated" in t).toBe(false);
  });

  it("行は 2,000 まで・列は 50 まで・セルは 1,000 文字までで切り、truncated を付ける", () => {
    const rows = Array.from({ length: TABLES_MAX_ROWS + 5 }, () => ["x"]);
    expect(toGraphiumTable("n", { headers: ["A"], rows })).toMatchObject({ truncated: true });
    expect(toGraphiumTable("n", { headers: ["A"], rows }).rows).toHaveLength(TABLES_MAX_ROWS);

    const headers = Array.from({ length: TABLES_MAX_COLUMNS + 3 }, (_, i) => `c${i}`);
    const wide = toGraphiumTable("n", { headers, rows: [headers.map(() => "v")] });
    expect(wide.columns).toHaveLength(TABLES_MAX_COLUMNS);
    expect(wide.rows[0]).toHaveLength(TABLES_MAX_COLUMNS);
    expect(wide.truncated).toBe(true);

    const long = toGraphiumTable("n", { headers: ["A"], rows: [["y".repeat(TABLES_MAX_CELL_CHARS + 10)]] });
    expect(long.rows[0][0]).toHaveLength(TABLES_MAX_CELL_CHARS);
    expect(long.truncated).toBe(true);
  });

  it("ちょうど上限なら切らない", () => {
    // 2,000 行 × 500 文字 = 全体の上限ちょうど
    const rows = Array.from({ length: TABLES_MAX_ROWS }, () => ["y".repeat(TABLES_MAX_TOTAL_CHARS / TABLES_MAX_ROWS)]);
    expect(toGraphiumTable("n", { headers: ["A"], rows }).truncated).toBeUndefined();
  });

  it("3 つの表の合計が上限を超えたら、以降の行を渡さず truncated を立てる", () => {
    const cellLen = 1000;
    const rowsPerTable = 400; // 1 表 400,000 文字 × 3 = 1,200,000 > 1,000,000
    const mk = (id: string) => ({
      id,
      name: id,
      data: { headers: ["A"], rows: Array.from({ length: rowsPerTable }, () => ["z".repeat(cellLen)]) },
    });
    const r = buildGraphiumTables(["a", "b", "c"], [mk("a"), mk("b"), mk("c")]);
    const total = r.tables.reduce((n, t) => n + t.rows.reduce((m, row) => m + row.join("").length, 0), 0);
    expect(total).toBeLessThanOrEqual(TABLES_MAX_TOTAL_CHARS + cellLen);
    expect(r.tables[0].truncated).toBeUndefined();
    expect(r.tables[2].truncated).toBe(true);
    expect(r.tables[2].rows.length).toBeLessThan(rowsPerTable);
  });

  it("選んだ順に作り、ノートから消えた表・読めない表は黙って渡さず数える", () => {
    const sources = [
      { id: "a", name: "A", data: { headers: ["h"], rows: [["1"]] } },
      { id: "c", name: "C", data: null },
    ];
    const r = buildGraphiumTables(["a", "gone", "c"], sources);
    expect(r.tables.map((t) => t.name)).toEqual(["A"]);
    expect(r.missing).toBe(2);
  });
});

describe("withGraphiumTables / stripGraphiumTables", () => {
  it("表を予約キーで足す。表が無い（選んでいない）ときは入力のまま", () => {
    const t = [{ name: "A", columns: ["h"], rows: [["1"]] }];
    const r = withGraphiumTables({ a: 1 }, t);
    expect(r.args).toEqual({ a: 1, [GRAPHIUM_TABLES_KEY]: t });
    expect(r.conflict).toBe(false);
    expect(withGraphiumTables({ a: 1 }, undefined)).toEqual({ args: { a: 1 }, conflict: false });
  });

  it("作者が同じ名前の入力を使っていたら上書きしない", () => {
    const input = { graphiumTables: "mine" };
    const r = withGraphiumTables(input, []);
    expect(r.conflict).toBe(true);
    expect(r.args).toEqual({ graphiumTables: "mine" });
  });

  it("保存する input から予約キーを落とす", () => {
    expect(stripGraphiumTables({ a: 1, graphiumTables: [{ name: "x" }] })).toEqual({ a: 1 });
    const same = { a: 1 };
    expect(stripGraphiumTables(same)).toBe(same);
  });
});

describe("decideOpenLink", () => {
  it("表を渡していないと、今までどおり http/https だけ通す", () => {
    expect(decideOpenLink("https://example.com/a", false)).toEqual({ ok: true, url: "https://example.com/a" });
    expect(decideOpenLink("javascript:alert(1)", false)).toEqual({ ok: false, reason: "invalid" });
    expect(decideOpenLink("not a url", false)).toEqual({ ok: false, reason: "invalid" });
  });

  it("表を渡していると、正しいリンクでも断る", () => {
    expect(decideOpenLink("https://example.com/?q=secret", true)).toEqual({ ok: false, reason: "tables" });
  });
});
