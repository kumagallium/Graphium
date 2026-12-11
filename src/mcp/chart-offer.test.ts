import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import { parseChartOffer } from "../features/chart-offer/offer-file";
import { proposalFromChartOffer } from "../features/chart-offer/use-chart-offers";
import { buildChartConfig, findNoteTable, normalizeOfferedConfig, noteTables, submitChartOffer } from "./chart-offer";
import { resetSearchIndex } from "./search";

const cell = (t: string) => ({ type: "tableCell", props: {}, content: [{ type: "text", text: t, styles: {} }] });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
const BAKE = table("tbl-bake", [["time_min", "height_mm", "flour"], ["0", "42", "A"], ["10", "71", "B"]]);
const STEAM = table("tbl-steam", [["time_min", "steam_ml"], ["2", "20"]]);
const blocks = [
  { id: "p1", type: "paragraph", props: {}, content: [], children: [] },
  BAKE,
  { id: "s1", type: "step", props: {}, content: [], children: [STEAM] },
];

describe("ノートの表", () => {
  it("文書の順（子の中も）に番号を振り、番号・名前・ID で引ける", () => {
    const tables = noteTables(blocks);
    expect(tables.map((t) => [t.number, t.blockId])).toEqual([[1, "tbl-bake"], [2, "tbl-steam"]]);
    expect(findNoteTable(tables, 2)?.blockId).toBe("tbl-steam");
    expect(findNoteTable(tables, "表 1")?.blockId).toBe("tbl-bake");
    expect(findNoteTable(tables, "Table 2")?.blockId).toBe("tbl-steam");
    expect(findNoteTable(tables, "tbl-bake")?.number).toBe(1);
    expect(findNoteTable(tables, 3)).toBeNull();
  });
});

describe("チャートの設定を作る", () => {
  const tables = noteTables(blocks);

  it("表・列・図の型から設定を作り、置き場所は最初の系列の表", () => {
    const r = buildChartConfig(tables, {
      chartType: "scatter",
      series: [{ table: 1, xColumn: "time_min", yColumn: "height_mm" }, { table: 2, xColumn: "time_min", yColumn: "steam_ml" }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tableBlockId).toBe("tbl-bake");
    const c = JSON.parse(r.config);
    expect(c.chartType).toBe("scatter");
    expect(c.series.map((s: { sourceBlockId: string; yColumn: string }) => [s.sourceBlockId, s.yColumn])).toEqual([
      ["tbl-bake", "height_mm"],
      ["tbl-steam", "steam_ml"],
    ]);
  });

  it("表や列が違えば、ノートの表と列の一覧を返す", () => {
    const r = buildChartConfig(tables, { series: [{ table: 1, xColumn: "time", yColumn: "height_mm" }] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('"time_min"');
    const r2 = buildChartConfig(tables, { series: [{ table: 9, xColumn: "time_min", yColumn: "height_mm" }] });
    expect(!r2.ok && r2.error).toContain("table 2");
  });

  it("箱ひげ図はグループの列を持て、X が無ければ表の最初の列を入れる", () => {
    const r = buildChartConfig(tables, { chartType: "box", series: [{ table: 1, yColumn: "height_mm", groupColumn: "flour" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = JSON.parse(r.config).series[0];
    expect([s.xColumn, s.groupColumn]).toEqual(["time_min", "flour"]);
    expect(buildChartConfig(tables, { chartType: "line", series: [{ table: 1, xColumn: "time_min", yColumn: "height_mm", groupColumn: "flour" }] }).ok).toBe(false);
  });

  it("知らない図の型・系列の数の上限は断る", () => {
    expect(buildChartConfig(tables, { chartType: "pie", series: [{ table: 1, xColumn: "time_min", yColumn: "height_mm" }] }).ok).toBe(false);
    const many = Array.from({ length: 9 }, () => ({ table: 1, xColumn: "time_min", yColumn: "height_mm" }));
    expect(buildChartConfig(tables, { series: many }).ok).toBe(false);
  });

  it("画面から届いた設定は、系列の参照・列・図の型だけに作り直す（ほかの項目は受け取らない）", () => {
    const raw = JSON.stringify({
      chartType: "bar",
      caption: "外から書かせたい文",
      series: [{ sourceBlockId: "tbl-bake", xColumn: "time_min", yColumn: "height_mm", color: "#ff0000", label: "x" }],
    });
    const r = normalizeOfferedConfig(tables, raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config).not.toContain("外から書かせたい文");
    expect(r.config).not.toContain("#ff0000");
    expect(JSON.parse(r.config).chartType).toBe("bar");
  });
  it("画面から届いた設定の組み直しでも、消毒済みの注釈は落ちない", () => {
    const raw = JSON.stringify({
      chartType: "line",
      series: [{ sourceBlockId: "tbl-bake", xColumn: "time_min", yColumn: "height_mm" }],
      annotations: [{ id: "a1", kind: "arrow", color: "blue", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }],
    });
    const r = normalizeOfferedConfig(tables, raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.config).annotations).toEqual([{ id: "a1", kind: "arrow", color: "blue", from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }]);
  });
});

describe("チャートの案の注釈（annotations）", () => {
  const tables = noteTables(blocks);
  const series = [{ table: 1, xColumn: "time_min", yColumn: "height_mm" }];
  const peak = [
    { kind: "text", at: { x: 10, y: 75 }, text: "peak" },
    { kind: "arrow", from: { x: 9, y: 74 }, to: { x: 10, y: 71 } },
  ];

  it("注釈を消毒して、系列を組み直したあとの設定に入れる", () => {
    const r = buildChartConfig(tables, { series, annotations: peak });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = JSON.parse(r.config);
    expect(c.series).toHaveLength(1);
    expect(c.annotations.map((a: { kind: string }) => a.kind)).toEqual(["text", "arrow"]);
    expect(r.notes).toBeUndefined();
    // 画面の往復（chart_preview・chart_offer_submit が通す組み直し）でも残る
    const again = normalizeOfferedConfig(tables, r.config);
    expect(again.ok && JSON.parse(again.config).annotations).toHaveLength(2);
  });

  it("読めない要素・未知の項目は落として notes で返す。配列でなければ断る。注釈なしは従来どおり", () => {
    const r = buildChartConfig(tables, { series, annotations: [...peak, { kind: "star" }, { kind: "text", at: { x: 1, y: 1 }, text: "t", glow: 1 }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.config).annotations).toHaveLength(3);
    expect(r.notes!.join(" ")).toContain("annotations[2] was dropped");
    expect(r.notes!.join(" ")).toContain("glow");
    expect(buildChartConfig(tables, { series, annotations: "oops" }).ok).toBe(false);
    const none = buildChartConfig(tables, { series });
    expect(none.ok && "annotations" in JSON.parse(none.config)).toBe(false);
    expect(none.ok && none.notes).toBeUndefined();
  });

  it("上限（50 件）を超える案は断る", () => {
    const many = Array.from({ length: 51 }, () => peak[0]);
    const r = buildChartConfig(tables, { series, annotations: many });
    expect(r.ok).toBe(false);
  });

  it("受け取り待ちの大きさの上限を超える設定は送れる前に断る", () => {
    const longText = "あ".repeat(500);
    const many = Array.from({ length: 50 }, () => ({ kind: "text", at: { x: { cat: "c".repeat(200), off: 0 }, y: 1 }, text: longText }));
    const r = buildChartConfig(tables, { series, annotations: many });
    expect(r.ok).toBe(false);
  });
});

describe("受け取り待ちに送る", () => {
  let root: string;
  const p = (...s: string[]) => join(root, ...s);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "chart-offer-"));
    for (const d of ["notes", "appdata"]) mkdirSync(p(d), { recursive: true });
    writeFileSync(p("appdata", "note-index.json"), JSON.stringify({ version: INDEX_SCHEMA_VERSION, updatedAt: "2026-12-08T00:00:00.000Z", notes: [] }));
    writeFileSync(
      p("notes", "n1.json"),
      JSON.stringify({ version: 2, title: "Bake log", pages: [{ id: "main", title: "Bake log", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }),
    );
    resetSearchIndex();
  });
  afterEach(() => {
    resetSearchIndex();
    rmSync(root, { recursive: true, force: true });
  });
  const config = JSON.stringify({ chartType: "line", series: [{ sourceBlockId: "tbl-bake", xColumn: "time_min", yColumn: "height_mm" }] });
  const offerFiles = () => readdirSync(p("appdata")).filter((f) => f.startsWith("chart-offer-"));

  it("案を 1 件置き、ノートは書き換えない。同じ案を送り直すと同じものを返す", async () => {
    const before = readFileSync(p("notes", "n1.json"), "utf8");
    const r = await submitChartOffer({ noteId: "n1", config }, { clientName: "claude-ai", root });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.duplicate).toBe(false);
    expect(offerFiles()).toHaveLength(1);
    const saved = parseChartOffer(JSON.parse(readFileSync(p("appdata", offerFiles()[0]), "utf8")));
    expect(saved).toMatchObject({ noteId: "n1", noteTitle: "Bake log", tableBlockId: "tbl-bake", client: "Claude" });
    expect(readFileSync(p("notes", "n1.json"), "utf8")).toBe(before);
    const again = await submitChartOffer({ noteId: "n1", config }, { root });
    expect(again.ok && again.duplicate).toBe(true);
    expect(offerFiles()).toHaveLength(1);
  });

  it("一度にたくさん送られても、同じ案は 1 件・上限は 30 件", async () => {
    const same = await Promise.all(Array.from({ length: 20 }, () => submitChartOffer({ noteId: "n1", config }, { root })));
    expect(same.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(offerFiles()).toHaveLength(1);
    const variants = Array.from({ length: 40 }, (_, i) =>
      JSON.stringify({ chartType: i % 2 ? "scatter" : "line", series: Array.from({ length: (i % 8) + 1 }, () => ({ sourceBlockId: "tbl-bake", xColumn: "time_min", yColumn: i % 3 ? "height_mm" : "flour" })) }),
    );
    await Promise.all(variants.map((c) => submitChartOffer({ noteId: "n1", config: c }, { root })));
    expect(offerFiles().length).toBeLessThanOrEqual(30);
  });

  it("無いノート・表に無い列は断り、何も置かない", async () => {
    expect((await submitChartOffer({ noteId: "nope", config }, { root })).ok).toBe(false);
    const bad = JSON.stringify({ chartType: "line", series: [{ sourceBlockId: "tbl-bake", xColumn: "time_min", yColumn: "nope" }] });
    expect((await submitChartOffer({ noteId: "n1", config: bad }, { root })).ok).toBe(false);
    expect(offerFiles()).toHaveLength(0);
  });

  it("届いた案は、チャットの新しいチャートの案と同じ形になる（変更 ID は案の ID）", async () => {
    const r = await submitChartOffer({ noteId: "n1", config }, { root });
    if (!r.ok) throw new Error(r.error);
    const proposal = proposalFromChartOffer(r.offer, "from Claude");
    expect(proposal.target).toEqual({ kind: "note", id: "n1", title: "Bake log" });
    expect(proposal.changes[0]).toMatchObject({ id: r.offer.id, op: "block", blockId: "tbl-bake", before: "" });
    expect(JSON.parse(proposal.changes[0].after!)).toEqual({ type: "chart", props: { config: r.offer.config } });
  });
});
