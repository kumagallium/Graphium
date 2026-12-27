import { describe, expect, it } from "vitest";

import type { GraphiumDocument, GraphiumPage, TableMeta } from "../../lib/document-types";
import { normalizeOperationName } from "../network-graph/plan-flow";
import { liveBlocksOf } from "./live-blocks";
import { keepLiveBlocks, keepLiveTableMeta, withoutOrphanAnnotations } from "./orphan-annotations";

const text = (t: string) => ({ type: "text", text: t, styles: {} });
const cell = (...content: any[]) => ({ type: "tableCell", props: {}, content });
const table = (id: string, rows: string[][], more: object = {}) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((t) => cell(text(t))) })) },
  children: [],
  ...more,
});
const block = (id: string, type = "paragraph", children: any[] = []) => ({ id, type, props: {}, content: [], children });

/** 渡したものが書き換えられたら投げるように、中まで凍らせる */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

function docWith(page: Partial<GraphiumPage> & { blocks: any[] }): GraphiumDocument {
  return frozen({
    version: 6,
    title: "ノート",
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
    pages: [{ id: "p1", title: "ノート", labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
  } as GraphiumDocument);
}
const pageOf = (doc: GraphiumDocument) => withoutOrphanAnnotations(doc).pages[0];

describe("withoutOrphanAnnotations: 本文に無いブロックの分", () => {
  // 欄の名前 → その欄を持てるブロックの種類
  const fields = {
    labels: "paragraph",
    mediaInlineLabels: "video",
    blockAlignments: "table",
    indexTables: "table",
    logTables: "table",
    tableMeta: "table",
    mediaOcr: "image",
    imageAnnotations: "image",
    memoQuotes: "quote",
  } as const;

  for (const [field, type] of Object.entries(fields)) {
    it(`${field}: 消したブロックの分だけを落とす`, () => {
      const value = { caption: "値" };
      const page = pageOf(docWith({ blocks: [block("live", type)], [field]: { live: value, gone: { caption: "消した" } } }));
      expect((page as any)[field]).toEqual({ live: value });
    });

    it(`${field}: 全部落ちたら欄ごと無くす（ラベルだけは空で残す）`, () => {
      const page = pageOf(docWith({ blocks: [block("live", type)], [field]: { gone: { caption: "消した" } } }));
      expect((page as any)[field]).toEqual(field === "labels" ? {} : undefined);
      expect(field in page).toBe(field === "labels");
    });
  }

  it("highlights: 消したブロックの分だけを落とす", () => {
    const mark = (id: string, blockId: string) => ({ id, blockId, text: id, label: "material", entityId: id, from: 0, to: 1 });
    const highlights = [mark("h1", "live"), mark("h2", "gone")] as any;
    expect(pageOf(docWith({ blocks: [block("live")], highlights })).highlights).toEqual([highlights[0]]);
    expect("highlights" in pageOf(docWith({ blocks: [block("live")], highlights: [highlights[1]] }))).toBe(false);
  });

  it("入れ子の中のブロックの分は残す", () => {
    const blocks = [block("a", "step", [block("b", "toggleListItem", [block("img", "image")])])];
    const mediaOcr = { img: { text: "読み取った文字" }, gone: { text: "消した画像" } } as any;
    expect(pageOf(docWith({ blocks, mediaOcr })).mediaOcr).toEqual({ img: mediaOcr.img });
  });

  it("別の種類に変わったブロックに残った、画像の文字・注釈とメモの引用も落とす", () => {
    const page = pageOf(
      docWith({
        blocks: [block("x", "paragraph")],
        mediaOcr: { x: { text: "前の画像の文字" } } as any,
        imageAnnotations: { x: [{ text: "前の注釈" }] } as any,
        memoQuotes: { x: { quotedText: "前の引用" } } as any,
        blockAlignments: { x: "center" } as any,
      }),
    );
    expect(page).toEqual(expect.objectContaining({ blockAlignments: { x: "center" } }));
    expect(Object.keys(page)).not.toEqual(expect.arrayContaining(["mediaOcr"]));
    expect("imageAnnotations" in page || "memoQuotes" in page).toBe(false);
  });

  it("2 ページ目以降も、そのページの本文で見る", () => {
    const doc = docWith({ blocks: [block("a")], labels: { a: "x", b: "y" } });
    const two = frozen({ ...doc, pages: [doc.pages[0], { ...doc.pages[0], id: "p2", blocks: [block("b")] }] });
    expect(withoutOrphanAnnotations(two).pages.map((p) => p.labels)).toEqual([{ a: "x" }, { b: "y" }]);
  });

  it("リンクと、ブロックごとに持たない欄には触らない", () => {
    const links = { provLinks: [{ id: "l", sourceBlockId: "gone", targetBlockId: "" }], knowledgeLinks: [], links: [] } as any;
    const page = pageOf(docWith({ blocks: [block("a")], labels: { gone: "x" }, derivedFromBlockId: "gone", ...links }));
    expect(page).toEqual(expect.objectContaining({ ...links, derivedFromBlockId: "gone", title: "ノート" }));
  });
});

describe("withoutOrphanAnnotations: 落とすものが無いとき", () => {
  it("同じ参照を返す（空の欄・並び順も変えない）", () => {
    const doc = docWith({
      blocks: [table("t", [["名前"], ["行1"]]), block("img", "image")],
      tableMeta: { t: { caption: "表", choices: {}, columns: { 名前: ["note-link"] }, noteLinks: { 行1: "n1" } } },
      mediaOcr: { img: { text: "文字" } } as any,
      highlights: [],
      logTables: {},
    });
    expect(withoutOrphanAnnotations(doc)).toBe(doc);
  });

  it("ラベルの欄を持たないノートに、欄を足さない", () => {
    const doc = docWith({ blocks: [block("a")], labels: undefined as any });
    expect(withoutOrphanAnnotations(doc)).toBe(doc);
  });
});

describe("withoutOrphanAnnotations: 形の崩れたノート（他人のファイルなど）でも投げない", () => {
  const broken: [string, any][] = [
    ["ページが無い", { version: 6 }],
    ["ページが null", { pages: [null] }],
    ["本文が配列でない", { pages: [{ blocks: "x", labels: { a: "b" } }] }],
    ["子ブロックが配列でない", { pages: [{ blocks: [{ id: "a", type: "table", children: 3 }, null, "x"], labels: { a: "b" } }] }],
    ["欄が配列・文字・null", { pages: [{ blocks: [], tableMeta: [], mediaOcr: "x", logTables: null, highlights: {} }] }],
    ["ハイライトが null", { pages: [{ blocks: [], highlights: [null, "x"] }] }],
    ["表の注釈が null・文字", { pages: [{ blocks: [{ id: "t", type: "table" }], tableMeta: { t: null, u: "x" } }] }],
    [
      "表の注釈の中身が崩れている",
      {
        pages: [
          {
            blocks: [{ id: "t", type: "table", content: { rows: [{ cells: "x" }, null] } }],
            tableMeta: { t: { choices: "x", columns: [], noteLinks: null, edgeLabels: { a: "b", c: null } } },
          },
        ],
      },
    ],
  ];
  for (const [name, doc] of broken) {
    it(name, () => expect(() => withoutOrphanAnnotations(frozen(doc))).not.toThrow());
  }

  it("Object の持つ名前と同じ ID を、本文にあるものと取り違えない", () => {
    const tableMeta = JSON.parse('{"__proto__":{"caption":"a"},"constructor":{"caption":"b"},"t":{"caption":"c"}}');
    const page = pageOf(docWith({ blocks: [table("t", [["名前"]])], tableMeta }));
    expect(Object.keys(page.tableMeta!)).toEqual(["t"]);
    const kept = pageOf(docWith({ blocks: [table("__proto__", [["名前"]])], tableMeta })).tableMeta!;
    expect(Object.keys(kept)).toEqual(["__proto__"]);
    expect(({} as any).caption).toBeUndefined();
  });
});

describe("残っている表の、消した行・列の名前", () => {
  const metaOf = (meta: TableMeta, blocks: any[] = [table("t", [["名前", "状態"], ["行A", "済"], ["@行B", ""]])]) =>
    pageOf(docWith({ blocks, tableMeta: { t: meta } })).tableMeta?.t;

  it("選択肢は、見出しに無い列の分を落とす", () => {
    expect(metaOf({ choices: { 状態: ["済"], 消した列: ["ひみつ"] } })).toEqual({ choices: { 状態: ["済"] } });
    expect(metaOf({ caption: "表", choices: { 消した列: ["ひみつ"] } })).toEqual({ caption: "表" });
    expect(metaOf({ choices: { 消した列: ["ひみつ"] } })).toBeUndefined();
  });

  it("列のふるまいは、見出しに無くても効くものだけ残す", () => {
    expect(
      metaOf({
        columns: {
          状態: ["select"],
          消した選択: ["select"],
          消した保護: ["protected"],
          前の名前: ["note-link"],
          前の日時: ["datetime-auto", "protected"],
          前の入力元: ["planned-input"],
        },
      }),
    ).toEqual({
      columns: { 状態: ["select"], 前の名前: ["note-link"], 前の日時: ["datetime-auto", "protected"], 前の入力元: ["planned-input"] },
    });
  });

  it("行の紐付けは、表のどのセルにも無い名前の分を落とす（@ の有無は問わない）", () => {
    expect(metaOf({ noteLinks: { 行A: "n1", "@行A": "n1", 行B: "n2", "@行B": "n2", 消した行: "n3" } })).toEqual({
      noteLinks: { 行A: "n1", "@行A": "n1", 行B: "n2", "@行B": "n2" },
    });
  });

  describe("工程図の線の名前", () => {
    const columns = { 名前: ["note-link" as const], 入力元: ["planned-input" as const] };
    const plan = (id: string, ...rows: [string, string][]) => table(id, [["名前", "入力元"], ...rows]);
    const labelsOf = (edgeLabels: any, blocks: any[], tableMeta: Record<string, TableMeta> = {}) =>
      pageOf(docWith({ blocks, tableMeta: { u: { columns }, ...tableMeta, t: { columns, ...tableMeta.t, edgeLabels } } })).tableMeta?.t.edgeLabels;

    it("受け取る側か渡す側の行が無くなった分と、予定の線を消した分を落とす", () => {
      const blocks = [plan("t", ["行A", "行B、行C"], ["@行B", ""], ["行C", ""], ["行D", "行C"])];
      const edgeLabels = {
        行a: { 行b: "残る", 行c: "残る 2", 行d: "ひみつ 1", 消した行: "ひみつ 2" },
        消した行: { 行a: "ひみつ 3" },
        行b: { 行a: "ひみつ 4" },
      };
      expect(labelsOf(edgeLabels, blocks)).toEqual({ 行a: { 行b: "残る", 行c: "残る 2" } });
      expect(labelsOf({ 行b: edgeLabels.行b }, blocks)).toBeUndefined();
    });

    it("どちらの行にもノートがあれば、実績の線がありうるので残す", () => {
      const blocks = [plan("t", ["@行A", ""], ["@行B", ""], ["行C", ""])];
      const noteLinks = { "@行A": "n1", 行B: "n2" };
      expect(labelsOf({ 行a: { 行b: "残る", 行c: "ひみつ" }, 行c: { 行a: "ひみつ" } }, blocks, { t: { noteLinks } })).toEqual({ 行a: { 行b: "残る" } });
      // ひな形では紐付けを先に外すので、予定の線の分だけになる
      expect(labelsOf({ 行a: { 行b: "ひみつ" } }, blocks)).toBeUndefined();
    });

    it("同じノートに紐付く行は 1 つの箱になる。箱の最初の行の名前と、「入力元」のある行の名前で持つ分を残す", () => {
      const noteLinks = { 行A: "n1", 行B: "n1", 行C: "n1" };
      const labelsIn = (edgeLabels: any, b: string, d: string, links: Record<string, string> = noteLinks) =>
        labelsOf(edgeLabels, [plan("t", ["行A", ""], ["行B", b], ["行C", ""], ["行D", d])], { t: { noteLinks: links } });
      const received = { 行a: { 行d: "残る" }, 行b: { 行d: "残る 2" } };
      expect(labelsIn({ ...received, 行c: { 行d: "ひみつ" } }, "行D", "")).toEqual(received);
      expect(labelsIn(received, "", "")).toBeUndefined();
      const sent = { 行a: "残る", 行b: "残る 2" };
      expect(labelsIn({ 行d: { ...sent, 行c: "ひみつ" } }, "", "行B")).toEqual({ 行d: sent });
      // 実績の線。1 つの箱の中には出ない
      const done = { 行d: { 行a: "残る" } };
      const within = { 行a: { 行a: "ひみつ" }, 行b: { 行a: "ひみつ" } };
      expect(labelsIn({ 行d: { ...done.行d, 行b: "ひみつ" }, ...within }, "", "", { ...noteLinks, 行D: "n2" })).toEqual(done);
    });

    it("「入力元」の名前の行がいくつかあれば、先の行の箱から線が出る", () => {
      const edgeLabels = { 行c: { 行z: "残る" } };
      const rows: [string, string][] = [["行Z", ""], ["行A", ""], ["行A", ""], ["行C", "行A"]];
      expect(labelsOf(edgeLabels, [plan("t", ...rows)], { t: { noteLinks: { 行Z: "n1", 行A: "n1" } } })).toEqual(edgeLabels);
    });

    it("行の名前が「@@」や「@ 」で始まっていても残す", () => {
      const edgeLabels = { [normalizeOperationName("@@焼く")]: { [normalizeOperationName("@ こねる")]: "線" } };
      const blocks = [plan("t", ["@@焼く", ""], ["@ こねる", ""])];
      expect(labelsOf(edgeLabels, blocks, { t: { noteLinks: { "@@焼く": "n1", "@ こねる": "n2" } } })).toEqual(edgeLabels);
    });

    it("渡す側の行は、ノートの別の表にあっても残す。工程図に出ない表の行は数えない", () => {
      const blocks = [plan("t", ["行A", "別の表の行"]), block("s", "step", [plan("u", ["別の表の行", ""])])];
      const edgeLabels = { 行a: { 別の表の行: "残る" } };
      expect(labelsOf(edgeLabels, blocks)).toEqual(edgeLabels);
      expect(labelsOf(edgeLabels, blocks, { u: { columns: {} } })).toBeUndefined();
    });

    it("同じ名前の行がほかの表にもあるときは、その名前を持つ表の行だけで決める", () => {
      const both = (t: string, u: string) => [plan("t", ["行A", t], ["行B", ""]), plan("u", ["行A", u])];
      const edgeLabels = { 行a: { 行b: "線" } };
      expect(labelsOf(edgeLabels, both("行B", ""))).toEqual(edgeLabels);
      expect(labelsOf(edgeLabels, both("", "行B"))).toBeUndefined();
    });

    it("行が 1 万あっても、時間が伸びすぎない", () => {
      const names = Array.from({ length: 10_000 }, (_, i) => `工程${i}`);
      const blocks = [plan("t", ...names.map((name, i): [string, string] => [name, names[i - 1] ?? ""]))];
      const edgeLabels = Object.fromEntries(names.slice(1).map((name, i) => [name, { [names[i]]: "渡す", [names[0]]: "消した" }]));
      const started = performance.now();
      expect(labelsOf(edgeLabels, blocks)!["工程9999"]).toEqual({ 工程9998: "渡す" });
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  });

  it("古い形のセルと、リンクの中の文字も読む", () => {
    const link = { type: "link", href: "https://example.com", content: [text("リンクの行")] };
    const rows = [{ cells: [[text("名前")]] }, { cells: [[text("古い行")]] }, { cells: [cell(link)] }];
    const blocks = [{ id: "t", type: "table", content: { rows } }];
    const meta = { choices: { 名前: ["a"] }, noteLinks: { 古い行: "n1", リンクの行: "n2" } };
    expect(metaOf(meta, blocks)).toEqual(meta);
  });

  it("読めない形のセルがある表では、名前では落とさない", () => {
    const odd = { id: "t", type: "table", content: { rows: [{ cells: [{ type: "futureCell" }] }] } };
    const meta = { choices: { 列: ["a"] }, columns: { 列: ["select" as const] }, noteLinks: { 行: "n" }, edgeLabels: { 行: { 元: "線" } } };
    expect(metaOf(meta, [odd])).toEqual(meta);
    // 渡す側だけが読めない表にあるかもしれないとき
    const blocks = [table("t", [["名前"], ["行"]]), { ...odd, id: "u" }];
    expect(metaOf({ edgeLabels: { 行: { 元: "線" }, 消した行: { 行: "ひみつ" } } }, blocks)).toEqual({ edgeLabels: { 行: { 元: "線" } } });
  });

  it("取り込み元の記録は、表が残っているあいだ残す", () => {
    const source = { kind: "delimited-file", fileName: "a.csv" } as any;
    expect(metaOf({ source, choices: { 消した列: ["x"] } })).toEqual({ source });
  });

  it("絞り込みの記録は、見出しに無い列の名前を空にし、書きかけの条件を落とす", () => {
    const active = { column: "名前", op: "contains", value: "行" };
    const derivation = {
      kind: "filter",
      fromFileName: "元.csv",
      fromOptions: {},
      columns: ["名前", " 状態 ", "ひみつの列"],
      conditions: [active, { column: "ひみつの列", op: "gt", value: "" }],
      sourceRows: 9,
      resultRows: 2,
    };
    const source = { kind: "delimited-file", fileName: "写し.csv", derivation } as any;
    expect(metaOf({ source })).toEqual({
      source: { ...source, derivation: { ...derivation, columns: ["名前", " 状態 ", ""], conditions: [active] } },
    });
    // 見出しを読めない表では、列を消したと言い切れない
    expect(metaOf({ source }, [{ ...table("t", []), content: undefined }])).toEqual({ source });
  });
});

describe("ひな形で使う形", () => {
  it("落とすものが無ければ同じ参照、全部落ちたら undefined", () => {
    const blocks = [table("t", [["名前"]])];
    const live = liveBlocksOf(blocks);
    const tableMeta = frozen({ t: { caption: "表" } });
    expect(keepLiveTableMeta(tableMeta, blocks)).toBe(tableMeta);
    expect(keepLiveTableMeta(frozen({ gone: { caption: "表" } }), blocks)).toBeUndefined();
    const labels = frozen({ t: "x" });
    expect(keepLiveBlocks(labels, live)).toBe(labels);
    expect(keepLiveBlocks(frozen({ gone: "x" }), live)).toBeUndefined();
  });
});
