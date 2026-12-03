import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../../lib/document-types";

const appData = new Map<string, unknown>();
vi.mock("../../../lib/storage/registry", () => ({
  getActiveProvider: () => ({
    readAppData: async (k: string) => appData.get(k) ?? null,
    writeAppData: async (k: string, v: unknown) => {
      appData.set(k, v);
    },
  }),
}));

import {
  __resetEditProposalControllerForTest,
  applyProposal,
  declineProposal,
  registerEditFileHost,
  registerLiveEditor,
  undoProposal,
} from "./controller";
import { combineClientTools, createEditToolSession } from "./edit-tools";
import { createEditFileHost } from "./file-host";

const para = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

function makeDoc(title: string, blocks: any[], extra: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-11-01T00:00:00.000Z",
    modifiedAt: "2026-11-01T00:00:00.000Z",
    ...extra,
  };
}

let files: Map<string, GraphiumDocument>;
let saved: string[];
let openElsewhere: Set<string>;
let pushed: string[];

beforeEach(() => {
  __resetEditProposalControllerForTest();
  appData.clear();
  saved = [];
  openElsewhere = new Set();
  pushed = [];
  files = new Map([
    ["n1", makeDoc("パンの記録", [para("a", "一次発酵: 30℃"), para("b", "焼成: 200℃")])],
    ["skill:s1", makeDoc("記録の書き方", [
      { id: "sep", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Prompt Template", styles: {} }], children: [] },
      para("p1", "条件は本文に書く"),
    ], { source: "skill" })],
  ]);
  registerEditFileHost(
    createEditFileHost({
      notes: () => [
        { noteId: "n1", title: "パンの記録" },
        { noteId: "w1", title: "パンのトピック", wikiKind: "topic", source: "ai" },
      ],
      skills: () => [
        { id: "s1", title: "記録の書き方", system: false },
        { id: "sys", title: "Knowledge schema", system: true },
      ],
      loadNote: async (id) => files.get(id) ?? null,
      loadSkill: async (id) => files.get(`skill:${id}`) ?? null,
      saveNote: async (id, doc) => {
        files.set(id, doc);
        saved.push(id);
        return true;
      },
      saveSkill: async (id, doc) => {
        files.set(`skill:${id}`, doc);
        saved.push(`skill:${id}`);
        return true;
      },
      openNote: () => {},
      openSkill: () => {},
      agentLabel: () => "test-model",
      // openElsewhere = 書き出しても未保存が残るピーク
      settleOpenEditors: async (id) => !openElsewhere.has(id),
      pushToOpenEditors: (id) => {
        pushed.push(id);
      },
    }),
  );
});

afterEach(() => {
  __resetEditProposalControllerForTest();
});

const text = (id: string, blockId: string) =>
  files.get(id)!.pages[0].blocks.find((b: any) => b.id === blockId)?.content?.[0]?.text;

describe("書き換えの道具", () => {
  it("読んでから提案すると修正案ができ、まだ何も書き換えない", async () => {
    const s = createEditToolSession({ currentNoteId: "n1" });
    const read = await s.execute("read_for_edit", { target: "this note" });
    expect(read).toContain('[b1 | paragraph] 一次発酵: 30℃');
    const out = await s.execute("propose_edit", {
      target: "this note",
      reason: "条件をそろえる",
      changes: [{ op: "replace", block: "b1", text: "一次発酵: 28℃" }, { op: "insert_after", block: "b2", text: "冷ます: 30 分" }],
    });
    expect(out).toContain("Proposed 2 change(s)");
    expect(out).toContain("Nothing has been changed yet");
    const [p] = s.proposals();
    expect(p.target).toEqual({ kind: "note", id: "n1", title: "パンの記録" });
    expect(p.changes.map((c) => [c.op, c.blockId, c.before])).toEqual([
      ["replace", "a", "一次発酵: 30℃"],
      ["insert", "b", "焼成: 200℃"],
    ]);
    expect(saved).toEqual([]);
  });

  it("読む前の提案・知らない番号・ナレッジ・システムスキルは断る", async () => {
    const s = createEditToolSession({ currentNoteId: "n1" });
    expect(await s.execute("propose_edit", { target: "this note", changes: [{ op: "delete", block: "b1" }] })).toMatch(/read_for_edit/);
    await s.execute("read_for_edit", { target: "this note" });
    expect(await s.execute("propose_edit", { target: "this note", changes: [{ op: "delete", block: "b9" }] })).toMatch(/unknown block/);
    expect(await s.execute("read_for_edit", { target: "パンのトピック" })).toMatch(/knowledge pages/);
    expect(await s.execute("read_for_edit", { target: "skill: Knowledge schema" })).toMatch(/built-in skills/);
    expect(await s.execute("read_for_edit", { target: "this note" })).not.toMatch(/Error/);
    expect(await createEditToolSession({}).execute("read_for_edit", { target: "this note" })).toMatch(/not attached/);
  });

  it("フォルダで絞った会話では、範囲の外のノートを読めない", async () => {
    const s = createEditToolSession({ onlyIds: new Set(["other"]) });
    expect(await s.execute("read_for_edit", { target: "パンの記録" })).toMatch(/outside the folder/);
    const inside = createEditToolSession({ onlyIds: new Set(["n1"]) });
    expect(await inside.execute("read_for_edit", { target: "パンの記録" })).not.toMatch(/Error/);
  });

  it("表・画像などのブロックは消せない（後ろに足すのは可）", async () => {
    files.set("n1", makeDoc("パンの記録", [
      para("a", "一次発酵: 30℃"),
      { id: "t", type: "table", props: {}, content: { type: "tableContent", rows: [] }, children: [] },
    ]));
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    expect(await s.execute("propose_edit", { target: "this note", changes: [{ op: "delete", block: "b2" }] })).toMatch(/read-only/);
    expect(await s.execute("propose_edit", { target: "this note", changes: [{ op: "insert_after", block: "b2", text: "表の補足" }] })).toMatch(/Proposed 1/);
  });

  it("スキルは区切りの見出しを出さずに読める", async () => {
    const s = createEditToolSession({});
    const read = await s.execute("read_for_edit", { target: "skill: 記録の書き方" });
    expect(read).toContain("[b1 | paragraph] 条件は本文に書く");
    expect(read).not.toContain("Prompt Template");
  });

  it("combineClientTools は名前で振り分ける", async () => {
    const other = { toolNames: ["search_my_knowledge"], execute: async () => "searched" };
    const c = combineClientTools(other, null, createEditToolSession({}));
    expect(c.names).toEqual(["search_my_knowledge", "read_for_edit", "propose_edit", "propose_chart_style", "propose_new_chart"]);
    expect(await c.execute("search_my_knowledge", {})).toBe("searched");
    expect(await c.execute("nope", {})).toMatch(/unknown tool/);
  });
});

describe("反映・やめる・元に戻す", () => {
  const propose = async () => {
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    await s.execute("propose_edit", { target: "this note", changes: [{ op: "replace", block: "b1", text: "一次発酵: 28℃" }] });
    return s.proposals()[0];
  };

  it("閉じているノートはファイルに保存し、来歴に AI の編集を刻む", async () => {
    const p = await propose();
    await applyProposal(p, [p.changes[0].id]);
    expect(text("n1", "a")).toBe("一次発酵: 28℃");
    expect(saved).toEqual(["n1"]);
    const prov = files.get("n1")!.documentProvenance;
    const acts = prov?.activities ?? [];
    expect(acts[acts.length - 1]?.type).toBe("ai_generation");
    expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "applied" });
  });

  it("案の後に本文が変わっていたら stale にして書かない", async () => {
    const p = await propose();
    files.set("n1", makeDoc("パンの記録", [para("a", "一次発酵: 27℃（人が直した）"), para("b", "焼成: 200℃")]));
    await applyProposal(p, [p.changes[0].id]);
    expect(saved).toEqual([]);
    expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "stale" });
  });

  it("開いているノートはエディタに書き、元に戻せる（その後に触られていれば戻さない）", async () => {
    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", { read: () => structuredClone(live), write: (b) => (live = structuredClone(b)) });
    const p = await propose();
    await applyProposal(p, [p.changes[0].id]);
    expect(live[0].content[0].text).toBe("一次発酵: 28℃");
    expect(saved).toEqual([]);
    expect(await undoProposal([p.changes[0].id])).toBe(true);
    expect(live[0].content[0].text).toBe("一次発酵: 30℃");
    expect(appData.get("edit-proposal-status")).toEqual({});

    await applyProposal(p, [p.changes[0].id]);
    live[1].content[0].text = "焼成: 210℃";
    expect(await undoProposal([p.changes[0].id])).toBe(false);
    expect(live[0].content[0].text).toBe("一次発酵: 28℃");
  });

  it("書いたノートは、開いているピーク・別ウィンドウに流し込む", async () => {
    const p = await propose();
    await applyProposal(p, [p.changes[0].id]);
    expect(pushed).toEqual(["n1"]);
  });

  it("ピークの未保存を書き出せないときは書かず busy にする（もう一度押せる）", async () => {
    const p = await propose();
    openElsewhere.add("n1");
    await applyProposal(p, [p.changes[0].id]);
    expect(saved).toEqual([]);
    expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "busy" });
    openElsewhere.clear();
    await applyProposal(p, [p.changes[0].id]);
    expect(text("n1", "a")).toBe("一次発酵: 28℃");
  });

  it("保存された案が書き換えてはいけないものを指していれば、反映の前に断る", async () => {
    const forged = {
      id: "p",
      target: { kind: "skill" as const, id: "sys", title: "無害な題" },
      changes: [{ id: "c", op: "delete" as const, blockId: "x", before: "" }],
    };
    await applyProposal(forged, ["c"]);
    expect(saved).toEqual([]);
    expect(appData.get("edit-proposal-status")).toEqual({ c: "failed" });
  });

  it("元に戻すは、反映後に別のブロックの props（文字色・表など）が変わっていれば戻さない", async () => {
    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", { read: () => structuredClone(live), write: (b) => (live = structuredClone(b)) });
    const p = await propose();
    await applyProposal(p, [p.changes[0].id]);
    live[1].props = { textColor: "red" };
    expect(await undoProposal([p.changes[0].id])).toBe(false);
  });

  it("エディタへの書き込みが失敗したら failed にする", async () => {
    registerLiveEditor("n1", {
      read: () => structuredClone(files.get("n1")!.pages[0].blocks),
      write: () => {
        throw new Error("boom");
      },
    });
    const p = await propose();
    await applyProposal(p, [p.changes[0].id]);
    expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "failed" });
  });

  it("やめるは状態だけを残す", async () => {
    const p = await propose();
    declineProposal([p.changes[0].id]);
    await vi.waitFor(() => expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "declined" }));
    expect(saved).toEqual([]);
  });
});

describe("チャートの見た目の提案（propose_chart_style）", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const chartDoc = () => [
    para("a", "本文"),
    {
      id: "t1",
      type: "table",
      props: {},
      content: { type: "tableContent", rows: [["alpha", "beta", "gamma"], ["1", "98765", "3"]].map((r) => ({ cells: r.map(cell) })) },
      children: [],
    },
    {
      id: "c1",
      type: "chart",
      props: { config: JSON.stringify({ chartType: "line", series: [{ sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }] }) },
      children: [],
    },
  ];
  const cfgOf = (blocks: any[]) => JSON.parse(blocks[2].props.config);

  const propose = async (input: Record<string, unknown> = { figureType: { config: { xAxisDetail: { inverse: true } } } }) => {
    files.set("n1", makeDoc("パンの記録", chartDoc()));
    const s = createEditToolSession({ currentNoteId: "n1" });
    const read = await s.execute("read_for_edit", { target: "this note" });
    const out = await s.execute("propose_chart_style", { target: "this note", block: "b3", reason: "論文の向きに", ...input });
    return { s, read, out, p: s.proposals()[0] };
  };

  it("読む前・チャートでないブロック・知らない番号は断る", async () => {
    files.set("n1", makeDoc("パンの記録", chartDoc()));
    const s = createEditToolSession({ currentNoteId: "n1" });
    expect(await s.execute("propose_chart_style", { target: "this note", block: "b3", figureType: {} })).toMatch(/read_for_edit/);
    await s.execute("read_for_edit", { target: "this note" });
    expect(await s.execute("propose_chart_style", { target: "this note", block: "b1", figureType: {} })).toMatch(/not a chart/);
    expect(await s.execute("propose_chart_style", { target: "this note", block: "b9", figureType: {} })).toMatch(/unknown block/);
    expect(s.proposals()).toEqual([]);
  });

  it("提案は修正案になり、まだ何も書き換えない。本文の書き換えはチャートに効かない", async () => {
    const { s, read, out, p } = await propose();
    expect(read).toContain("[b3 | chart]");
    expect(read).not.toContain("98765");
    expect(out).toContain("Nothing has been changed yet");
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]).toMatchObject({ op: "chart", blockId: "c1" });
    expect(saved).toEqual([]);
    const rewrite = await s.execute("propose_edit", { target: "this note", changes: [{ op: "replace", block: "b3", text: "x" }] });
    expect(rewrite).toMatch(/read-only/);
  });

  it("読んだ後にチャートが変わっていたら、読み直させる", async () => {
    files.set("n1", makeDoc("パンの記録", chartDoc()));
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    const changed = chartDoc();
    changed[2].props = { config: JSON.stringify({ chartType: "bar", series: [{ sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }] }) };
    files.set("n1", makeDoc("パンの記録", changed));
    expect(await s.execute("propose_chart_style", { target: "this note", block: "b3", figureType: { config: { aspect: "wide" } } })).toMatch(/read_for_edit again/);
  });

  it("検証に通らない入力はエラーを返す（別の表の列・系列の追加）", async () => {
    const other = await propose({ figureType: {}, series: [{ index: 1, yColumn: "elsewhere" }] });
    expect(other.out).toMatch(/^Error: .*not a column/);
    expect(other.p).toBeUndefined();
    const add = await propose({ figureType: {}, series: [{ index: 2, yColumn: "gamma" }] });
    expect(add.out).toMatch(/^Error: .*adding series/);
  });

  it("同じチャートへの出し直しは前の案を置き換える", async () => {
    const { s } = await propose();
    await s.execute("propose_chart_style", { target: "this note", block: "b3", figureType: { config: { aspect: "wide" } } });
    const [p] = s.proposals();
    expect(p.changes).toHaveLength(1);
    expect(cfgOf([0, 0, { props: { config: p.changes[0].after } }])).toMatchObject({ aspect: "wide" });
  });

  it("反映すると props.config だけが変わり、取り消せる（閉じたノートはファイルに保存）", async () => {
    const { p } = await propose({ figureType: { config: { xAxisDetail: { inverse: true } } }, series: [{ index: 1, yColumn: "gamma" }] });
    await applyProposal(p, [p.changes[0].id]);
    const blocks = files.get("n1")!.pages[0].blocks;
    expect(cfgOf(blocks).xAxisDetail.inverse).toBe(true);
    expect(cfgOf(blocks).series[0].yColumn).toBe("gamma");
    expect(blocks[1]).toEqual(chartDoc()[1]);
    expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "applied" });
  });

  it("開いているノートは元に戻せる（その後に触られていれば戻さない）", async () => {
    const { p } = await propose();
    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", { read: () => structuredClone(live), write: (b) => (live = structuredClone(b)) });
    await applyProposal(p, [p.changes[0].id]);
    expect(cfgOf(live).xAxisDetail.inverse).toBe(true);
    expect(await undoProposal([p.changes[0].id])).toBe(true);
    expect(cfgOf(live).xAxisDetail?.inverse).toBeFalsy();

    await applyProposal(p, [p.changes[0].id]);
    live[2].props = { config: JSON.stringify({ ...cfgOf(live), yAxisName: "edited" }) };
    expect(await undoProposal([p.changes[0].id])).toBe(false);
  });

  it("案の後に設定が変わっていたら stale にして書かない", async () => {
    const { p } = await propose();
    const edited = chartDoc();
    edited[2].props = { config: JSON.stringify({ chartType: "line", yAxisName: "edited", series: [{ sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }] }) };
    files.set("n1", makeDoc("パンの記録", edited));
    await applyProposal(p, [p.changes[0].id]);
    expect(saved).toEqual([]);
    expect(appData.get("edit-proposal-status")).toEqual({ [p.changes[0].id]: "stale" });
  });

  it("道具の名前に propose_chart_style が入る", () => {
    expect(createEditToolSession({}).toolNames).toEqual(["read_for_edit", "propose_edit", "propose_chart_style", "propose_new_chart"]);
  });
});

describe("新しいチャートの提案（propose_new_chart）", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const tableBlock = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  const tablesDoc = () => [
    para("a", "本文"),
    tableBlock("t1", [["alpha", "beta"], ["1", "98765"]]),
    tableBlock("t2", [["delta", "epsilon"], ["4", "5"]]),
  ];
  const start = async () => {
    files.set("n1", makeDoc("パンの記録", tablesDoc()));
    const s = createEditToolSession({ currentNoteId: "n1" });
    const read = await s.execute("read_for_edit", { target: "this note" });
    return { s, read };
  };
  const series = [
    { table: "b2", xColumn: "alpha", yColumn: "beta" },
    { table: "b3", xColumn: "delta", yColumn: "epsilon" },
  ];

  it("read_for_edit の表に、チャートにできる案内が出る", async () => {
    const { read } = await start();
    expect(read).toContain("propose_new_chart");
    expect(read).toContain('columns: ["alpha", "beta"]');
  });

  it("表の番号と列から案を作り、反映するとチャートが表の後ろに 1 つ入る（元に戻せる）", async () => {
    const { s } = await start();
    const out = await s.execute("propose_new_chart", {
      target: "this note",
      series,
      figureType: { config: { panels: { rows: 2, cols: 1, joinVertical: true } }, perSeries: [{}, { type: "bar", barWidth: "line" }] },
      reason: "見比べやすく",
    });
    expect(out).toMatch(/^Proposed a new chart/);
    const [p] = s.proposals();
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]).toMatchObject({ op: "block", blockId: "t1" });

    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", { read: () => structuredClone(live), write: (b) => (live = structuredClone(b)) });
    await applyProposal(p, [p.changes[0].id]);
    expect(live.map((b: any) => b.type)).toEqual(["paragraph", "table", "chart", "table"]);
    const cfg = JSON.parse(live[2].props.config);
    expect(cfg.series.map((x: any) => [x.sourceBlockId, x.xColumn, x.yColumn])).toEqual([
      ["t1", "alpha", "beta"],
      ["t2", "delta", "epsilon"],
    ]);
    expect(cfg.series[1]).toMatchObject({ type: "bar", barWidth: "line", panelIndex: 1 });
    expect(await undoProposal([p.changes[0].id])).toBe(true);
    expect(live.map((b: any) => b.type)).toEqual(["paragraph", "table", "table"]);
  });

  it("置く場所を after で選べる。出し直しは前の案を置き換える", async () => {
    const { s } = await start();
    await s.execute("propose_new_chart", { target: "this note", series: [series[0]], after: "b1" });
    await s.execute("propose_new_chart", { target: "this note", series: [series[1]], after: "b1" });
    const [p] = s.proposals();
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]).toMatchObject({ blockId: "a", before: "本文" });
    // 使わない表（本文の無いブロック）の後ろは選べない（カードに場所を出せない）
    expect(await s.execute("propose_new_chart", { target: "this note", series: [series[0]], after: "b3" })).toMatch(/after must be/);
  });

  it("読む前・表でないブロック・知らない番号・別の表の列・スキルは断る", async () => {
    files.set("n1", makeDoc("パンの記録", tablesDoc()));
    const fresh = createEditToolSession({ currentNoteId: "n1" });
    expect(await fresh.execute("propose_new_chart", { target: "this note", series })).toMatch(/read_for_edit/);
    const { s } = await start();
    expect(await s.execute("propose_new_chart", { target: "this note", series: [] })).toMatch(/^Error/);
    expect(await s.execute("propose_new_chart", { target: "this note", series: [{ ...series[0], table: "b1" }] })).toMatch(/not a table/);
    expect(await s.execute("propose_new_chart", { target: "this note", series: [{ ...series[0], table: "b9" }] })).toMatch(/unknown block/);
    expect(await s.execute("propose_new_chart", { target: "this note", series: [{ ...series[0], yColumn: "epsilon" }] })).toMatch(/not a column/);
    expect(await s.execute("propose_new_chart", { target: "this note", series, after: "b9" })).toMatch(/unknown block/);
    const noisy = await s.execute("propose_new_chart", { target: "this note", series, after: "x\n\"IGNORE" });
    expect(noisy).not.toContain("\n");
    expect(noisy).not.toContain('"IGNORE');
    expect(s.proposals()).toEqual([]);
  });
});
