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
import { serializeDataTableSource } from "../../../blocks/data-table/source";
import { clearDataTableCache } from "../../../blocks/data-table/data";
import { clearAssetTextCache, primeAssetText } from "../../data-import/asset-text";
import { __resetAiGateForTest, setAiGateIndexes } from "../../source-trust/ai-gate";
import { emptyTrustFile } from "../../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../../source-trust/trust-store";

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

  it("添えたノートだけの会話では、ほかのノート・スキルは読めず、有無も伝えない", async () => {
    const none = createEditToolSession({ onlyIds: new Set(), onlyListed: true });
    for (const target of ["パンの記録", "パンのトピック", "skill: Knowledge schema", "skill: 無い題", "this note"]) {
      expect(await none.execute("read_for_edit", { target })).toBe(
        "Error: only the notes attached to this chat can be read or edited. Use the exact title of an attached note.",
      );
    }
    const attached = createEditToolSession({ onlyIds: new Set(["n1"]), onlyListed: true });
    expect(await attached.execute("read_for_edit", { target: "パンの記録" })).toContain("一次発酵");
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
    expect(c.names).toEqual(["search_my_knowledge", "read_for_edit", "propose_edit", "propose_chart_style", "propose_new_chart", "propose_calc", "propose_python"]);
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

  it("注釈を渡すと提案に入り、落とした要素は AI に返る。注釈を渡さない提案は今の注釈に触れない", async () => {
    const { out, p } = await propose({
      figureType: {},
      annotations: [{ kind: "text", at: { x: 1, y: 2 }, text: "(111)" }, { kind: "star" }],
    });
    expect(out).toContain("Nothing has been changed yet");
    expect(out).toContain("annotations[1] was dropped");
    expect(cfgOf([0, 0, { props: { config: p.changes[0].after } }]).annotations).toHaveLength(1);
    const plain = await propose({ figureType: { config: { aspect: "wide" } } });
    expect("annotations" in cfgOf([0, 0, { props: { config: plain.p.changes[0].after } }])).toBe(false);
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
    expect(createEditToolSession({}).toolNames).toEqual(["read_for_edit", "propose_edit", "propose_chart_style", "propose_new_chart", "propose_calc", "propose_python"]);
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

describe("「参照しない」の素材を開くデータ表とチャート", () => {
  const options = { headerRow: 1, endRow: 9, delimiter: "comma" as const, collapseConsecutive: false };
  const dataTable = {
    id: "d1",
    type: "dataTable",
    props: {
      source: serializeDataTableSource({
        kind: "delimited-file", fileName: "log.csv", fileId: "m1", importedAt: "2026-12-01T00:00:00.000Z", options,
      }),
    },
    children: [],
  };
  const chart = {
    id: "c1",
    type: "chart",
    props: {
      config: JSON.stringify({
        chartType: "line",
        series: [{ sourceBlockId: "asset:m1", xColumn: "time", yColumn: "time" }],
        assetSources: [{ fileId: "m1", fileName: "log.csv", options }],
      }),
    },
    children: [],
  };
  // データ表は入れ子（段落の中）でも同じに扱う
  const blocks = () => [{ ...para("a", "測定"), children: [dataTable] }, chart, para("z", "おわり")];
  const calc = { target: "this note", source: 'x = max(col("log", "yield9"))', after: "b4" };

  beforeEach(() => {
    primeAssetText("m1", "time,yield9\n1,98765\n2,3");
    setAiGateIndexes({ notes: [{ noteId: "n1" }], media: [{ fileId: "m1" }], memos: [] });
    files.set("n1", makeDoc("測定の記録", blocks()));
  });
  afterEach(() => {
    clearAssetTextCache();
    clearDataTableCache();
    __resetAiGateForTest();
    __setTrustFileForTest(null);
  });

  it("印が無ければ、列名と試し計算の値を今までどおり返す", async () => {
    __setTrustFileForTest(emptyTrustFile());
    const s = createEditToolSession({ currentNoteId: "n1" });
    const read = await s.execute("read_for_edit", { target: "this note" });
    expect(read.match(/yield9/g)).toHaveLength(2);
    expect(await s.execute("propose_calc", calc)).toContain("98765");
  });

  it("「参照しない」なら、列名も試し計算の値も返さない。ほかのブロックは読めて直せる", async () => {
    __setTrustFileForTest({ ...emptyTrustFile(), media: { m1: "excluded" } });
    const s = createEditToolSession({ currentNoteId: "n1" });
    const read = await s.execute("read_for_edit", { target: "this note" });
    expect(read).not.toContain("yield9");
    expect(read).toContain("おわり");
    const out = await s.execute("propose_calc", calc);
    expect(out).toMatch(/^Error/);
    expect(out).not.toContain("98765");
    // 列の名前を渡しても、列は 1 つも分からないと答える
    const style = await s.execute("propose_chart_style", { target: "this note", block: "b3", series: [{ index: 1, yColumn: "yield9" }] });
    expect(style).toMatch(/^Error/);
    expect(style).toContain("none known");
    expect(style).not.toMatch(/98765/);

    // データ表のすぐ後ろへの案は、反映のときの照合も通る
    expect(await s.execute("propose_edit", { target: "this note", changes: [{ op: "insert_after", block: "b2", text: "表の補足" }] })).toMatch(/Proposed 1/);
    const [p] = s.proposals();
    await applyProposal(p, [p.changes[0].id]);
    const [parent] = files.get("n1")!.pages[0].blocks;
    expect(parent.children.map((b: any) => b.type)).toEqual(["dataTable", "paragraph"]);
    expect(parent.children[0].props.source).toBe(dataTable.props.source);
  });
});

describe("計算ブロックの提案（propose_calc）", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const tableBlock = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  // 熱拡散率の表（名前はキャプション＝注釈の層にある）と、電気特性の表（温度点が違う）
  const thermal = tableBlock("t1", [
    ["Temperature/C", "Diffusivity/(mm^2/s)"],
    ["50", "6.9"],
    ["200", "6.1"],
    ["400", "5.4"],
    ["600", "4.7"],
  ]);
  const electric = tableBlock("t2", [
    ["T/C", "Seebeck(V/K)", "Resistivity(Ohm m)"],
    ["100", "-2.0e-5", "3.6e-6"],
    ["300", "-1.0e-5", "5.6e-6"],
    ["500", "2.7e-5", "7.4e-6"],
  ]);
  const start = async (blocks: any[] = [para("a", "本文"), thermal, electric]) => {
    files.set(
      "n1",
      makeDoc("熱電の記録", [], {}),
    );
    const doc = files.get("n1")!;
    doc.pages[0] = { ...doc.pages[0], blocks, tableMeta: { t1: { caption: "熱拡散率" } } as any };
    const s = createEditToolSession({ currentNoteId: "n1" });
    const read = await s.execute("read_for_edit", { target: "this note" });
    return { s, read };
  };
  const zt = [
    "# 熱伝導率 κ = α ρ Cp",
    "a = col(\"熱拡散率\", \"Diffusivity/(mm^2/s)\") * 1 mm^2/s",
    "rho = 6.0 g/cm^3",
    "cp = 0.45 J/(g K)",
    "kappa = (a * rho * cp) to W/(m K)",
    "# 電気特性の温度に揃える",
    "f = polyfit(col(\"熱拡散率\", \"Temperature/C\"), kappa / (1 W/(m K)), 2)",
    "kE = polyval(f, col(\"Table 1\", \"T/C\")) * 1 W/(m K)",
    "S = col(\"Table 1\", \"Seebeck(V/K)\") * 1 V/K",
    "r = col(\"Table 1\", \"Resistivity(Ohm m)\") * 1 ohm m",
    "T = (col(\"Table 1\", \"T/C\") + 273.15) * 1 K",
    "ZT = S .^ 2 .* T ./ (r .* kE)",
  ].join("\n");

  it("表の名前はキャプションを使い、計算の道具の案内が出る", async () => {
    const { read } = await start();
    expect(read).toContain('table "熱拡散率"');
    expect(read).toContain('table "Table 1"');
    expect(read).toContain("propose_calc");
  });

  it("熱拡散率 → 熱伝導率 → 多項式で揃えて ZT まで評価でき、反映すると表の後ろに計算ブロックが入る", async () => {
    const { s } = await start();
    const out = await s.execute("propose_calc", { target: "this note", source: zt, name: "ZT の計算" });
    expect(out).toMatch(/^Proposed a new calc block/);
    expect(out).toContain("line 12:");
    expect(out).toMatch(/line 5: .*W \/ \(m K\)/);
    const [p] = s.proposals();
    expect(p.changes[0]).toMatchObject({ op: "block", blockId: "t1" });

    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", {
      read: () => structuredClone(live),
      write: (b) => (live = structuredClone(b)),
      captions: () => ({ t1: "熱拡散率" }),
    });
    await applyProposal(p, [p.changes[0].id]);
    expect(live.map((b: any) => b.type)).toEqual(["paragraph", "table", "calc", "table"]);
    expect(live[2].props).toEqual({ source: zt, results: "", name: "ZT の計算" });
  });

  it("評価できない行があれば案を出さず、行と読める表を返す", async () => {
    const { s } = await start();
    const out = await s.execute("propose_calc", { target: "this note", source: "x = col(\"熱拡散率\", \"無い列\")\ny = 1 g + 1 m" });
    expect(out).toMatch(/^Error: the formulas did not evaluate/);
    expect(out).toContain("line 1:");
    expect(out).toContain("line 2:");
    expect(out).toContain('"熱拡散率"');
    expect(s.proposals()).toEqual([]);
  });

  it("既存の計算ブロックの式を書き直せる。読んだ後に式が変わっていれば当てない", async () => {
    const calc = { id: "c1", type: "calc", props: { source: "x = 1 + 1", results: "", name: "" }, children: [] };
    const { s, read } = await start([para("a", "本文"), thermal, calc]);
    expect(read).toMatch(/\[b3 \| calc\]/);
    const out = await s.execute("propose_calc", { target: "this note", block: "b3", source: "x = 2 + 2" });
    expect(out).toMatch(/^Proposed new formulas/);
    const [p] = s.proposals();
    expect(p.changes[0]).toMatchObject({ op: "calc", blockId: "c1", before: "x = 1 + 1" });

    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", { read: () => structuredClone(live), write: (b) => (live = structuredClone(b)) });
    await applyProposal(p, [p.changes[0].id]);
    expect(live[2].props).toMatchObject({ source: "x = 2 + 2", results: "" });

    // 人が書き換えた後の古い案は当てない
    const { s: s2 } = await start([para("a", "本文"), thermal, { ...calc }]);
    await s2.execute("propose_calc", { target: "this note", block: "b3", source: "x = 3 + 3" });
    const [p2] = s2.proposals();
    live = structuredClone(files.get("n1")!.pages[0].blocks);
    live[2].props.source = "x = 5";
    await applyProposal(p2, [p2.changes[0].id]);
    expect(live[2].props.source).toBe("x = 5");
  });

  it("計算ブロックでない番号・表を読まない式で after 無し・空の式・スキルは断る", async () => {
    const { s } = await start();
    expect(await s.execute("propose_calc", { target: "this note", block: "b2", source: "x = 1" })).toMatch(/not a calc block/);
    expect(await s.execute("propose_calc", { target: "this note", source: "x = 1" })).toMatch(/after is required/);
    expect(await s.execute("propose_calc", { target: "this note", source: "x = 1", after: "b1" })).toMatch(/^Proposed/);
    expect(await s.execute("propose_calc", { target: "this note", source: "   " })).toMatch(/empty/);
    expect(await s.execute("propose_calc", { target: "skill: 記録の書き方", source: "x = 1" })).toMatch(/only be added to a note/);
  });
});

describe("計算の案の出し直し", () => {
  it("計算ブロックの後ろに新しい計算を足しても、そのブロックの書き直しの案は消えない", async () => {
    const calc = { id: "c1", type: "calc", props: { source: "x = 1", results: "" }, children: [] };
    files.set("n1", makeDoc("計算", [para("a", "本文"), calc]));
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    await s.execute("propose_calc", { target: "this note", block: "b2", source: "x = 2" });
    expect(await s.execute("propose_calc", { target: "this note", source: "y = 3", after: "b1" })).toMatch(/^Proposed/);
    expect(s.proposals()[0].changes.map((c) => c.op)).toEqual(["calc", "block"]);
  });
});

describe("計算の案を表の値と照らす（columns）", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const table = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  // Excel から作ったノートの形: 入力の列と、Excel が計算して保存した値の列
  const start = async () => {
    files.set("n1", makeDoc("密度", []));
    const doc = files.get("n1")!;
    doc.pages[0] = {
      ...doc.pages[0],
      blocks: [para("a", "本文"), table("t1", [["重さ", "体積", "密度"], ["2.5", "2", "1.25"], ["3", "2", "1.5"], ["1", "", ""]])],
      tableMeta: { t1: { caption: "密度表" } } as any,
    };
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    return s;
  };
  const source = 'rho = col("密度表", "重さ") / col("密度表", "体積")';

  it("合えば案を出し、反映すると計算ブロックがその列へ書き戻す先を持つ", async () => {
    const s = await start();
    const out = await s.execute("propose_calc", { target: "this note", source, columns: [{ variable: "rho", table: "b2", column: "密度" }] });
    expect(out).toMatch(/1 of 1 columns match/);
    const [p] = s.proposals();
    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", { read: () => structuredClone(live), write: (b) => (live = structuredClone(b)), captions: () => ({ t1: "密度表" }) });
    await applyProposal(p, [p.changes[0].id]);
    const calc = live.find((b: any) => b.type === "calc");
    expect(JSON.parse(calc.props.targets)).toEqual({ rho: { tableBlockId: "t1", column: "密度" } });
  });

  it("合わなければ案を出さず、違う行を返す。理由を書けば通し、カードに出す", async () => {
    const s = await start();
    const wrong = 'rho = col("密度表", "重さ") * col("密度表", "体積")';
    const out = await s.execute("propose_calc", { target: "this note", source: wrong, columns: [{ variable: "rho", table: "b2", column: "密度" }] });
    expect(out).toMatch(/^Error: 1 of 1 columns do not match/);
    expect(out).toContain("row 1: table 1.25, calc 5");
    expect(s.proposals()).toEqual([]);
    const ok = await s.execute("propose_calc", {
      target: "this note",
      source: wrong,
      columns: [{ variable: "rho", table: "b2", column: "密度" }],
      mismatchNote: "体積の列が別の単位",
    });
    expect(ok).toMatch(/0 of 1 columns match/);
    const after = JSON.parse(s.proposals()[0].changes[0].after!);
    expect(after.props.check).toEqual({ matched: 0, total: 1, note: "体積の列が別の単位" });
    // 合わなかった列には書き戻さない
    expect(after.props.writeTo).toBeUndefined();
  });

  it("式が読んでいる列は、計算する列にできない", async () => {
    const s = await start();
    const out = await s.execute("propose_calc", {
      target: "this note",
      source: 'rho = col("密度表", "密度") * 1',
      columns: [{ variable: "rho", table: "b2", column: "密度" }],
    });
    expect(out).toMatch(/cannot also compute it/);
  });
});

describe("照合の穴をふさぐ", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const table = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  const start = async (tableMeta: Record<string, { caption: string }>, blocks: any[]) => {
    files.set("n1", makeDoc("密度", []));
    const doc = files.get("n1")!;
    doc.pages[0] = { ...doc.pages[0], blocks: [para("a", "本文"), ...blocks], tableMeta: tableMeta as any };
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    return s;
  };

  it("比べられる行が無い列は一致にしない。同じ列に 2 つの変数は向けられない", async () => {
    const s = await start({ t1: { caption: "表" } }, [table("t1", [["x", "y"], ["1", ""], ["2", ""]])]);
    const empty = await s.execute("propose_calc", { target: "this note", source: 'v = col("表", "x") * 9', columns: [{ variable: "v", table: "b2", column: "y" }] });
    expect(empty).toMatch(/no values to compare with/);
    const dup = await s.execute("propose_calc", {
      target: "this note",
      source: 'v = col("表", "x")\nw = col("表", "x")',
      columns: [{ variable: "v", table: "b2", column: "y" }, { variable: "w", table: "b2", column: "y" }],
    });
    expect(dup).toMatch(/already given to another variable/);
  });

  it("同じ名前の表が 2 つあると照らさない。単引用符で読んだ列にも書き戻させない", async () => {
    const s = await start({ t1: { caption: "表" }, t2: { caption: "表" } }, [
      table("t1", [["x", "y"], ["1", "1"]]),
      table("t2", [["x", "y"], ["1", "1"]]),
    ]);
    expect(await s.execute("propose_calc", { target: "this note", source: 'v = col("表", "x")', columns: [{ variable: "v", table: "b3", column: "y" }] })).toMatch(/two tables are named/);
    const s2 = await start({ t1: { caption: "表" } }, [table("t1", [["x", "y"], ["1", "1"]])]);
    expect(await s2.execute("propose_calc", { target: "this note", source: "v = col('表', 'y') * 1", columns: [{ variable: "v", table: "b2", column: "y" }] })).toMatch(/cannot also compute it/);
  });
});

describe("弱いモデルが取り違えやすいところの案内", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const table = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  const start = async () => {
    files.set("n1", makeDoc("t", []));
    const doc = files.get("n1")!;
    doc.pages[0] = { ...doc.pages[0], blocks: [para("a", "本文"), table("t1", [["x"], ["1"], ["2"]])], tableMeta: { t1: { caption: "表" } } as any };
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    return s;
  };

  it("無い列を columns に書くと、columns は列を作らないと案内する", async () => {
    const s = await start();
    const out = await s.execute("propose_calc", { target: "this note", source: 'k = col("表", "x") * 2', columns: [{ variable: "k", table: "b2", column: "熱伝導率" }] });
    expect(out).toMatch(/has no column/);
    expect(out).toMatch(/does not create columns/);
  });

  it("別の計算ブロックの変数を col() で読もうとすると、1 つのブロックに書くよう案内する", async () => {
    const s = await start();
    const out = await s.execute("propose_calc", { target: "this note", source: 'k = col("熱伝導率の計算", "kappa")' });
    expect(out).toMatch(/do not carry over between calc blocks/);
  });
});

describe("同じ題のノートが複数あるとき", () => {
  it("その 1 つがチャットのノートなら、それを対象にする（ほかのノートからは選べない）", () => {
    const host = createEditFileHost({
      notes: () => [
        { noteId: "x1", title: "試料" },
        { noteId: "x2", title: "試料" },
      ],
      skills: () => [],
      loadNote: async () => null,
      loadSkill: async () => null,
      saveNote: async () => true,
      saveSkill: async () => true,
      openNote: () => {},
      openSkill: () => {},
      settleOpenEditors: async () => true,
      agentLabel: () => "test",
    } as never);
    expect(host.resolveTarget("試料", { currentNoteId: "x2" })).toMatchObject({ kind: "note", id: "x2" });
    expect(host.resolveTarget("試料", { currentNoteId: "other" })).toMatchObject({ error: expect.stringMatching(/several notes/) });
  });
});

describe("式では計算できない行（手で書き込んだ値）", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const table = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  it("入力が空なのに値がある行だけで合わない列は、案を止めず、書き戻しからも外す", async () => {
    files.set("n1", makeDoc("t", []));
    const doc = files.get("n1")!;
    // 2 行目は重さ・体積が空なのに、密度に手で値が書いてある
    doc.pages[0] = { ...doc.pages[0], blocks: [para("a", "本文"), table("t1", [["重さ", "体積", "密度", "倍"], ["2.5", "2", "1.25", "5"], ["", "", "9.9", ""]])], tableMeta: { t1: { caption: "表" } } as any };
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    const out = await s.execute("propose_calc", {
      target: "this note",
      source: 'rho = col("表", "重さ") / col("表", "体積")\nk = col("表", "重さ") * 2',
      columns: [{ variable: "rho", table: "b2", column: "密度" }, { variable: "k", table: "b2", column: "倍" }],
    });
    expect(out).toMatch(/1 of 2 columns match/);
    expect(out).toMatch(/not written back/);
    const after = JSON.parse(s.proposals()[0].changes[0].after!);
    expect(after.props.check).toEqual({ matched: 1, total: 2, uncomputable: 1 });
    expect(after.props.writeTo.map((w: any) => w.column)).toEqual(["倍"]);
  });
});

describe("Python ブロックの提案（propose_python）", () => {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  const tableBlock = (id: string, rows: string[][]) => ({
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    children: [],
  });
  const plan = tableBlock("t1", [
    ["費目", "計画"],
    ["旅費", "120000"],
    ["消耗品", "80000"],
  ]);
  const start = async (blocks: any[] = [para("a", "予算の入力"), plan]) => {
    files.set("n1", makeDoc("予算", [], {}));
    const doc = files.get("n1")!;
    doc.pages[0] = { ...doc.pages[0], blocks, tableMeta: { t1: { caption: "計画" } } as any };
    const s = createEditToolSession({ currentNoteId: "n1" });
    await s.execute("read_for_edit", { target: "this note" });
    return s;
  };
  const code = [
    "import pandas as pd",
    "# 計画を読み、合計の表を作る",
    'df = pd.DataFrame(tables["計画"])',
    'total = {"費目": ["合計"], "計画": [sum(tables["計画"]["計画"])]}',
    'tables["合計"] = total',
    "print(total)",
  ].join("\n");

  it("道具の一覧に入り、表の説明に案内が出る", async () => {
    const s = createEditToolSession({ currentNoteId: "n1" });
    expect(s.toolNames).toContain("propose_python");
    files.set("n1", makeDoc("予算", [plan], {}));
    const read = await s.execute("read_for_edit", { target: "this note" });
    expect(read).toContain("propose_python");
  });

  it("名前で使う表の直後に置く案になり、反映するとコードだけの Python ブロックが入る（動かさない）", async () => {
    const s = await start();
    const out = await s.execute("propose_python", { target: "this note", code });
    expect(out).toMatch(/^Proposed a new Python block/);
    expect(out).toContain("Nothing has run");
    // まだ無い名前（書けば新しい表）は AI に知らせる
    expect(out).toContain('"合計"');
    const [p] = s.proposals();
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0]).toMatchObject({ op: "block", blockId: "t1" });

    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", {
      read: () => structuredClone(live),
      write: (b) => (live = structuredClone(b)),
      captions: () => ({ t1: "計画" }),
    });
    await applyProposal(p, [p.changes[0].id]);
    expect(live.map((b: any) => b.type)).toEqual(["paragraph", "table", "python"]);
    // 実行結果は持ち込まない（コードと空の結果だけ）
    expect(live[2].props).toEqual({ code, output: "" });
    // 同じ案をもう一度当てても、二つ目は入らない
    const again = await applyProposal(p, [p.changes[0].id]);
    expect(live.filter((b: any) => b.type === "python")).toHaveLength(1);
    void again;
  });

  it("表を使わないコードは after が要り、本文のあるブロックの後ろに置ける", async () => {
    const s = await start();
    const bare = 'tables["入力"] = {"項目": ["旅費"], "金額": [0]}';
    expect(await s.execute("propose_python", { target: "this note", code: bare })).toMatch(/after is required/);
    const out = await s.execute("propose_python", { target: "this note", code: bare, after: "b1" });
    expect(out).toMatch(/^Proposed a new Python block/);
    expect(s.proposals()[0].changes[0]).toMatchObject({ op: "block", blockId: "a" });
  });

  it("読む前・空のコード・長すぎるコード・制御文字は案にしない", async () => {
    const fresh = createEditToolSession({ currentNoteId: "n1" });
    expect(await fresh.execute("propose_python", { target: "this note", code })).toMatch(/call read_for_edit/);
    const s = await start();
    expect(await s.execute("propose_python", { target: "this note", code: "   " })).toMatch(/code is required/);
    expect(await s.execute("propose_python", { target: "this note", code: "x = 1\n".repeat(401), after: "b1" })).toMatch(/at most 400 lines/);
    expect(await s.execute("propose_python", { target: "this note", code: "x = 1\u0000", after: "b1" })).toMatch(/control characters/);
    expect(s.proposals()).toEqual([]);
  });

  it("同じ場所への出し直しは前の案を置き換える", async () => {
    const s = await start();
    await s.execute("propose_python", { target: "this note", code });
    await s.execute("propose_python", { target: "this note", code: code + "\nprint('ok')" });
    const [p] = s.proposals();
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0].after).toContain("print('ok')");
  });

  it("保存された案に実行結果や別の props を混ぜても、反映ではコードだけになる", async () => {
    const s = await start();
    await s.execute("propose_python", { target: "this note", code });
    const [p] = s.proposals();
    const forged = JSON.stringify({
      type: "python",
      props: { code, output: JSON.stringify({ stdout: "forged", tableWrites: [{ table: "計画" }] }), tables: ["t1"] },
    });
    const change = { ...p.changes[0], after: forged };
    let live = structuredClone(files.get("n1")!.pages[0].blocks);
    registerLiveEditor("n1", {
      read: () => structuredClone(live),
      write: (b) => (live = structuredClone(b)),
      captions: () => ({ t1: "計画" }),
    });
    await applyProposal({ ...p, changes: [change] }, [change.id]);
    expect(live[2]).toMatchObject({ type: "python", props: { code, output: "" } });
  });
});
