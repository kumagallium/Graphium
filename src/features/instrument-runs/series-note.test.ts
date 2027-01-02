// シリーズのノートの組み立て・追記と、取り込みの流れ（台帳・二重取り込み・開いているノート・来歴）

import { describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import {
  IMPORT_MAX_TABLE_CELLS,
  RESULT_TABLE_MAX_CELLS,
  appendRunsToSeriesNote,
  buildSeriesNote,
  groupRuns,
  resultFileName,
  safeCell,
  safeCsv,
  INSTRUMENT_FOLDER,
  instrumentFolderOf,
  RESULT_TABLE_MAX_COLUMNS,
  RESULT_TABLE_MAX_ROWS,
  SUMMARY_MAX_PARAM_COLUMNS,
  type SeriesLabels,
} from "./series-note";
import { adoptRunGroup, emptyRegistry, parseRegistry, type AdoptDeps, type SeriesRegistry } from "./adopt";
import type { InstrumentRun } from "./types";

const labels: SeriesLabels = {
  run: "Run",
  status: "Status",
  startedAt: "Started",
  endedAt: "Ended",
  note: "Note",
  intro: "Runs sent by {device}.",
  statuses: { queued: "Queued", running: "Running", succeeded: "OK", failed: "Failed", aborted: "Aborted", unknown: "—" },
  untitledRun: "Run {n}",
  tooManyRows: "{rows} rows. See the file below.",
};

const run = (over: Partial<InstrumentRun> = {}): InstrumentRun => ({
  id: over.id ?? "a".repeat(32),
  deviceId: "d".repeat(32),
  deviceName: "Furnace A",
  series: "Sintering",
  title: "650C",
  status: "succeeded",
  parameters: { T: 650 },
  receivedAt: "2026-12-20T00:00:00.000Z",
  ...over,
});

type Cell = { text: string }[];
const tableRows = (doc: GraphiumDocument, id: string) => {
  const b = (doc.pages[0].blocks as unknown as Array<{ id: string; content: { rows: { cells: Cell[] }[] } }>).find((x) => x.id === id)!;
  return b.content.rows.map((r) => r.cells.map((c) => c.map((x) => x.text).join("")));
};

describe("safeCell", () => {
  it("式になる頭だけ無害化し、負の数・指数表記は変えない", () => {
    expect(safeCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(safeCell("@SUM")).toBe("'@SUM");
    expect(safeCell("+cmd")).toBe("'+cmd");
    expect(safeCell("-1.5")).toBe("-1.5");
    expect(safeCell("+3e-4")).toBe("+3e-4");
    expect(safeCell("-.5")).toBe("-.5");
    expect(safeCell("650")).toBe("650");
  });

  it("数字で始まっても、全体が数値でなければ無害化する。何度かけても同じ", () => {
    expect(safeCell("-2+3+cmd|' /C calc'!A0")).toBe("'-2+3+cmd|' /C calc'!A0");
    expect(safeCell("+1+1")).toBe("'+1+1");
    expect(safeCell("\t=1")).toBe("'\t=1");
    expect(safeCell(safeCell("=1"))).toBe("'=1");
  });
});

describe("safeCsv（素材として残す CSV）", () => {
  it("式に見えるセルの頭に ' を差し込むだけ。数値・ほかのセルは変えない", () => {
    expect(safeCsv('a,b\n=HYPERLINK("x"),-1.5\n"x,y",+1+1\n')).toBe('a,b\n\'=HYPERLINK("x"),-1.5\n"x,y",\'+1+1\n');
    // 引用符で囲んだセルは、開きの引用符の直後に差し込む
    expect(safeCsv('"=1+1",2')).toBe('"\'=1+1",2');
    // タブ・セミコロンの区切りでも、セルの頭を見つける
    expect(safeCsv("x\t=1;@a")).toBe("x\t'=1;'@a");
  });

  it("元の形を壊さない: 見出しの前後の行・引用符の中の改行・空白・連続した区切りを残す", () => {
    const raw = '# instrument: XRD\n# date: 2026\nx , y\n1,  2\n"line1\nline2",2\n\n,,\n# end\nsummary,done';
    expect(safeCsv(raw)).toBe(raw);
    expect(safeCsv("a\r\nb\r\n")).toBe("a\r\nb\r\n");
    expect(safeCsv("")).toBe("");
  });

  it("先頭に BOM があっても、1 つ目のセルを無害化する（BOM は残す）", () => {
    expect(safeCsv("\ufeff=cmd,b\n1,2")).toBe("\ufeff'=cmd,b\n1,2");
    expect(safeCsv('\ufeff"=1+1",b')).toBe('\ufeff"\'=1+1",b');
  });
});

describe("buildSeriesNote", () => {
  it("一覧の表（1 実行 1 行）と、結果の表・素材を組み立てる。フォルダは固定", () => {
    const r1 = run({ id: "1".repeat(32), title: "", parameters: { T: 650, gas: "Ar" }, table: "x,y\n1,2\n3,4\n", note: "a\nb" });
    const r2 = run({ id: "2".repeat(32), title: "700C", status: "failed", parameters: { T: 700, time: 2 } });
    const { doc, tableBlockId } = buildSeriesNote({
      group: { deviceName: "Furnace A", series: "Sintering" },
      runs: [r1, r2],
      labels,
      assets: { [r1.id]: { fileId: "f1", fileName: "r1.csv", url: "media://f1" } },
      now: "2026-12-20T00:00:00.000Z",
    });
    expect(doc.title).toBe("Sintering");
    expect(doc.noteContexts).toEqual([`${INSTRUMENT_FOLDER}/Furnace A`]);
    // 装置名の "/" はフォルダの区切りにしない。空の名前は親のフォルダへ
    expect(instrumentFolderOf(" Lab/Furnace  B ")).toBe(`${INSTRUMENT_FOLDER}/Lab-Furnace B`);
    expect(instrumentFolderOf(" / ")).toBe(`${INSTRUMENT_FOLDER}/-`);
    expect(instrumentFolderOf("  ")).toBe(INSTRUMENT_FOLDER);
    expect(tableRows(doc, tableBlockId)).toEqual([
      ["Run", "Status", "Started", "Ended", "T", "gas", "time", "Note"],
      ["Run 1", "OK", "", "", "650", "Ar", "", "a b"],
      ["700C", "Failed", "", "", "700", "", "2", ""],
    ]);
    const types = (doc.pages[0].blocks as unknown as Array<{ type: string }>).map((b) => b.type);
    expect(types).toEqual(["paragraph", "table", "heading", "table", "file"]);
    const resultTable = (doc.pages[0].blocks as unknown as Array<{ id: string; type: string }>)[3];
    expect(doc.pages[0].tableMeta?.[resultTable.id]?.source).toMatchObject({ kind: "delimited-file", fileName: "r1.csv", fileId: "f1" });
  });

  it("行が多い結果は表にせず、行数の説明と素材のファイルにする", () => {
    const big = "x\n" + Array.from({ length: RESULT_TABLE_MAX_ROWS + 1 }, (_, i) => String(i)).join("\n");
    const r = run({ table: big });
    const { doc } = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [r], labels, assets: { [r.id]: { fileId: "f", fileName: "b.csv", url: "u" } } });
    const types = (doc.pages[0].blocks as unknown as Array<{ type: string }>).map((b) => b.type);
    expect(types).toEqual(["paragraph", "table", "heading", "paragraph", "file"]);
  });
});

describe("appendRunsToSeriesNote", () => {
  it("一覧の表に行を足し、新しいパラメーターはメモの列の手前に足す。通し番号は続ける", () => {
    const first = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run({ title: "", parameters: { T: 1 } })], labels });
    const next = appendRunsToSeriesNote(first.doc, first.tableBlockId, {
      group: { series: "C" },
      runs: [run({ id: "b".repeat(32), title: "", parameters: { T: 2, P: 5 } })],
      labels,
    })!;
    expect(next.tableBlockId).toBe(first.tableBlockId);
    expect(tableRows(next.doc, next.tableBlockId)).toEqual([
      ["Run", "Status", "Started", "Ended", "T", "P", "Note"],
      ["Run 1", "OK", "", "", "1", "", ""],
      ["Run 2", "OK", "", "", "2", "5", ""],
    ]);
  });

  it("エディタを通って保存された表（tableCell の形・列の幅つき）にも、同じ形で足せる", () => {
    const first = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run({ title: "", parameters: { T: 1 } })], labels });
    // 保存後の形に変える: セルは { type: "tableCell", content, props }、列の幅は列の数だけ
    const saved = structuredClone(first.doc);
    const props = { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left" };
    const table = (saved.pages[0].blocks as unknown as Array<{ id: string; content: { columnWidths?: unknown[]; rows: { cells: unknown[] }[] } }>).find(
      (x) => x.id === first.tableBlockId,
    )!;
    table.content.rows = table.content.rows.map((r) => ({ cells: r.cells.map((c) => ({ type: "tableCell", content: c, props })) }));
    table.content.columnWidths = Array.from({ length: 6 }, () => null);
    const next = appendRunsToSeriesNote(saved, first.tableBlockId, {
      group: { series: "C" },
      runs: [run({ id: "b".repeat(32), title: "", parameters: { T: 2, P: 5 } })],
      labels,
    })!;
    const out = (next.doc.pages[0].blocks as unknown as Array<{ id: string; content: { columnWidths: unknown[]; rows: { cells: { type: string; content: { text: string }[] }[] }[] } }>).find(
      (x) => x.id === first.tableBlockId,
    )!;
    expect(out.content.rows.map((r) => r.cells.map((c) => c.content.map((x) => x.text).join("")))).toEqual([
      ["Run", "Status", "Started", "Ended", "T", "P", "Note"],
      ["Run 1", "OK", "", "", "1", "", ""],
      ["Run 2", "OK", "", "", "2", "5", ""],
    ]);
    expect(out.content.rows.flatMap((r) => r.cells).every((c) => c.type === "tableCell")).toBe(true);
    expect(out.content.columnWidths).toHaveLength(7);
  });

  it("一覧の表が消されていれば、末尾に新しく作る。元の文書は変えない", () => {
    const first = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run()], labels });
    const before = JSON.stringify(first.doc);
    const next = appendRunsToSeriesNote(first.doc, "missing", { group: { series: "C" }, runs: [run({ id: "b".repeat(32) })], labels })!;
    expect(next.tableBlockId).not.toBe("missing");
    expect(tableRows(next.doc, next.tableBlockId)).toHaveLength(2);
    expect(JSON.stringify(first.doc)).toBe(before);
  });
});

describe("列の上限（ノートが開けなくなるのを防ぐ）", () => {
  it("一覧の表のパラメーターの列は上限まで。入りきらない分は、その実行のメモの欄に残す", () => {
    const params = Object.fromEntries(Array.from({ length: SUMMARY_MAX_PARAM_COLUMNS + 3 }, (_, i) => [`p${i}`, i]));
    const { doc, tableBlockId } = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run({ parameters: params })], labels });
    const [header, row] = tableRows(doc, tableBlockId);
    expect(header).toHaveLength(4 + SUMMARY_MAX_PARAM_COLUMNS + 1);
    expect(row[row.length - 1]).toContain(`p${SUMMARY_MAX_PARAM_COLUMNS}=${SUMMARY_MAX_PARAM_COLUMNS}`);
  });

  it("列の多い結果は表にせず、行数と列数の説明と素材のファイルにする", () => {
    const wide = Array.from({ length: RESULT_TABLE_MAX_COLUMNS + 1 }, (_, i) => `c${i}`).join(",") + "\n";
    const { doc } = buildSeriesNote({
      group: { deviceName: "A", series: "C" },
      runs: [run({ table: wide + wide })],
      labels,
      assets: { [run().id]: { fileId: "f", fileName: "r.csv", url: "media://r.csv" } },
    });
    const types = (doc.pages[0].blocks as unknown as Array<{ type: string }>).map((b) => b.type);
    expect(types.filter((t) => t === "table")).toHaveLength(1); // 一覧の表だけ
    expect(types).toContain("file");
  });

  it("1 表のセル数と、1 回の取り込みのセル数の合計を超えた結果は、表にせず素材だけ残す", () => {
    const cols = 10;
    const rowsPerTable = Math.floor(RESULT_TABLE_MAX_CELLS / cols) - 1; // 見出しを入れてちょうど上限まで
    const csv = (r: number) => Array.from({ length: cols }, (_, c) => `c${c}`).join(",") + "\n" +
      Array.from({ length: r }, () => Array.from({ length: cols }, () => "1").join(",")).join("\n") + "\n";
    const tooMany = buildSeriesNote({
      group: { deviceName: "A", series: "C" },
      runs: [run({ table: csv(rowsPerTable + 1) })],
      labels,
    });
    expect((tooMany.doc.pages[0].blocks as unknown as Array<{ type: string }>).filter((b) => b.type === "table")).toHaveLength(1);
    const count = IMPORT_MAX_TABLE_CELLS / RESULT_TABLE_MAX_CELLS + 2;
    const runs = Array.from({ length: count }, (_, i) => run({ id: i.toString(16).padStart(32, "0"), table: csv(rowsPerTable) }));
    const many = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs, labels });
    const tables = (many.doc.pages[0].blocks as unknown as Array<{ type: string }>).filter((b) => b.type === "table");
    // 一覧の表 1 つ ＋ 予算に収まる結果の表だけ
    expect(tables).toHaveLength(1 + IMPORT_MAX_TABLE_CELLS / RESULT_TABLE_MAX_CELLS);
  });

  it("名前が式の形のパラメーターを、追記のたびに別の列として増やさない。プロトタイプの名前も拾わない", () => {
    const first = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run({ title: "", parameters: { "=a": 1 } })], labels });
    const next = appendRunsToSeriesNote(first.doc, first.tableBlockId, {
      group: { series: "C" },
      runs: [run({ id: "b".repeat(32), title: "", parameters: { "=a": 2, toString: 3 } })],
      labels,
    })!;
    const third = appendRunsToSeriesNote(next.doc, next.tableBlockId, {
      group: { series: "C" },
      runs: [run({ id: "c".repeat(32), title: "", parameters: { "=a": 4 } })],
      labels,
    })!;
    expect(tableRows(third.doc, third.tableBlockId)).toEqual([
      ["Run", "Status", "Started", "Ended", "'=a", "toString", "Note"],
      ["Run 1", "OK", "", "", "1", "", ""],
      ["Run 2", "OK", "", "", "2", "3", ""],
      ["Run 3", "OK", "", "", "4", "", ""],
    ]);
  });
});

describe("groupRuns・ファイル名", () => {
  it("装置 × シリーズで束ねる（ほかの装置の同じ名前とは混ぜない）", () => {
    const groups = groupRuns([run(), run({ id: "b".repeat(32), deviceId: "e".repeat(32) }), run({ id: "c".repeat(32) })]);
    expect(groups.map((g) => g.runs.length)).toEqual([2, 1]);
  });
  it("素材のファイル名からパスの区切りを落とす", () => {
    expect(resultFileName({ series: "../a/b", title: "x:y", id: "1".repeat(32) })).toBe("_a_b-x_y.csv");
  });
});

describe("adoptRunGroup", () => {
  function setup(over: Partial<AdoptDeps> = {}) {
    let registry: SeriesRegistry = emptyRegistry();
    const notes = new Map<string, GraphiumDocument>();
    const removed: string[] = [];
    const calls: { create: unknown[]; save: unknown[] } = { create: [], save: [] };
    const deps: AdoptDeps = {
      readRegistry: async () => parseRegistry(JSON.parse(JSON.stringify(registry))),
      writeRegistry: async (r) => {
        registry = r;
      },
      noteExists: (id) => notes.has(id),
      isNoteOpen: () => false,
      uploadResult: async (fileName) => ({ fileId: `f-${fileName}`, fileName, url: `media://${fileName}` }),
      createNote: async (doc, prov) => {
        calls.create.push(prov);
        notes.set("n1", doc);
        return "n1";
      },
      loadNote: async (id) => notes.get(id)!,
      saveNote: async (id, doc, _prev, prov) => {
        calls.save.push(prov);
        notes.set(id, doc);
      },
      removeRun: async (id) => {
        removed.push(id);
      },
      labels,
      ...over,
    };
    return { deps, removed, calls, notes, getRegistry: () => registry };
  }

  it("1 回目はノートを作り、2 回目は同じノートに足す。来歴は装置名と instrument-run:<id>", async () => {
    const s = setup();
    const g1 = groupRuns([run({ id: "1".repeat(32) })])[0];
    const r1 = await adoptRunGroup(g1, s.deps);
    expect(r1).toMatchObject({ status: "adopted", noteId: "n1", createdNote: true, count: 1 });
    expect(s.calls.create[0]).toEqual({ agentLabel: "Furnace A", sources: [`instrument-run:${"1".repeat(32)}`] });
    const g2 = groupRuns([run({ id: "2".repeat(32) })])[0];
    const r2 = await adoptRunGroup(g2, s.deps);
    expect(r2).toMatchObject({ status: "adopted", noteId: "n1", createdNote: false });
    expect(s.calls.save).toHaveLength(1);
    expect(s.removed).toEqual(["1".repeat(32), "2".repeat(32)]);
    expect(s.getRegistry().series[g1.key].adoptedRunIds).toEqual(["1".repeat(32), "2".repeat(32)]);
  });

  it("取り込み済みの実行が送り直されても、二重に入れず受け取り待ちから消すだけ", async () => {
    const s = setup();
    const g = groupRuns([run()])[0];
    await adoptRunGroup(g, s.deps);
    const again = await adoptRunGroup(g, s.deps);
    expect(again).toEqual({ status: "alreadyAdopted", count: 1 });
    expect(s.calls.create).toHaveLength(1);
    expect(s.calls.save).toHaveLength(0);
  });

  it("まとめ先のノートが開いていれば書かず、受け取り待ちにも残す", async () => {
    const s = setup();
    await adoptRunGroup(groupRuns([run()])[0], s.deps);
    s.deps.isNoteOpen = () => true;
    const r = await adoptRunGroup(groupRuns([run({ id: "2".repeat(32) })])[0], s.deps);
    expect(r).toEqual({ status: "noteOpen", noteId: "n1" });
    expect(s.removed).toEqual(["a".repeat(32)]);
  });

  it("まとめ先のノートが消されていれば、新しく作る", async () => {
    const s = setup();
    await adoptRunGroup(groupRuns([run()])[0], s.deps);
    s.notes.clear();
    const r = await adoptRunGroup(groupRuns([run({ id: "2".repeat(32) })])[0], s.deps);
    expect(r).toMatchObject({ status: "adopted", createdNote: true });
  });

  it("ノートを書く途中で失敗したら、台帳も受け取り待ちも変えない", async () => {
    const s = setup({ createNote: vi.fn(async () => { throw new Error("disk full"); }) });
    await expect(adoptRunGroup(groupRuns([run()])[0], s.deps)).rejects.toThrow("disk full");
    expect(s.removed).toEqual([]);
    expect(s.getRegistry().series).toEqual({});
  });
});

describe("人が列を変えた一覧の表への追記（見出しの名前で対応づける）", () => {
  const base = () => buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run({ parameters: { T: 1 } })], labels });
  /** 先頭行から順に、列の並びを書き換える */
  const edit = (first: ReturnType<typeof base>, change: (cells: unknown[], row: number) => unknown[]) => {
    const doc = structuredClone(first.doc);
    const table = (doc.pages[0].blocks as unknown as Array<{ id: string; content: { rows: { cells: unknown[] }[] } }>).find(
      (x) => x.id === first.tableBlockId,
    )!;
    table.content.rows = table.content.rows.map((r, i) => ({ cells: change(r.cells, i) }));
    return doc;
  };
  const text = (t: string) => [{ type: "text", text: t, styles: {} }];
  const append = (doc: GraphiumDocument, id: string, parameters: Record<string, number>, use: SeriesLabels = labels) =>
    appendRunsToSeriesNote(doc, id, {
      group: { series: "C" },
      runs: [run({ id: "b".repeat(32), title: "next", parameters, note: "memo" })],
      labels: use,
    })!;

  it("足した列は空のまま、入れ替えた列は名前どおりに入る", () => {
    const first = base();
    // Run, Status, Started, Ended, T, Note → 担当, T, Run, Status, Started, Ended, Note
    const doc = edit(first, (c, i) => [text(i === 0 ? "担当" : ""), c[4], c[0], c[1], c[2], c[3], c[5]]);
    const next = append(doc, first.tableBlockId, { T: 2, P: 3 });
    expect(next.tableBlockId).toBe(first.tableBlockId);
    const rows = tableRows(next.doc, first.tableBlockId);
    expect(rows[0]).toEqual(["担当", "T", "Run", "Status", "Started", "Ended", "P", "Note"]);
    expect(rows[2]).toEqual(["", "2", "next", "OK", "", "", "3", "memo"]);
  });

  it("消した固定の列には書かない。メモの列は無ければ末尾に作る", () => {
    const first = base();
    const doc = edit(first, (c) => [c[0], c[4]]);
    const rows = tableRows(append(doc, first.tableBlockId, { T: 2, P: 3 }).doc, first.tableBlockId);
    expect(rows).toEqual([
      ["Run", "T", "P", "Note"],
      ["650C", "1", "", ""],
      ["next", "2", "3", "memo"],
    ]);
  });

  it("表示言語を切り替えても、ほかの言語の既定の見出しを引き当てる", () => {
    const first = base();
    const other: SeriesLabels = { ...labels, run: "実行", status: "状態", startedAt: "開始", endedAt: "終了", note: "メモ" };
    const next = append(first.doc, first.tableBlockId, { T: 2 }, other);
    expect(tableRows(next.doc, first.tableBlockId)[0]).toEqual(["Run", "Status", "Started", "Ended", "T", "Note"]);
    expect(tableRows(next.doc, first.tableBlockId)[2]).toEqual(["next", "OK", "", "", "2", "memo"]);
  });

  it("固定の見出しと同じ名前のパラメーターがあっても、列を取り違えない", () => {
    const first = buildSeriesNote({ group: { deviceName: "A", series: "C" }, runs: [run({ parameters: { Note: 1, Status: 2 } })], labels });
    const next = append(first.doc, first.tableBlockId, { Note: 3, Status: 4 });
    expect(tableRows(next.doc, first.tableBlockId)[2]).toEqual(["next", "OK", "", "", "3", "4", "memo"]);
  });

  it("見出しが 1 つも読めなければ、既存の表は触らず新しく作る", () => {
    const first = base();
    const doc = edit(first, (c, i) => (i === 0 ? c.map((_, j) => text(`x${j}`)) : c));
    const before = tableRows(doc, first.tableBlockId);
    const next = append(doc, first.tableBlockId, { P: 2 });
    expect(next.tableBlockId).not.toBe(first.tableBlockId);
    expect(tableRows(next.doc, first.tableBlockId)).toEqual(before);
    expect(tableRows(next.doc, next.tableBlockId)).toHaveLength(2);
  });
});
