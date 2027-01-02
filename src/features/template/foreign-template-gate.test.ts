// 他人が作ったテンプレートの関所: テンプレートの外の表・ブロック・ノートを指す書き込み先と控えだけが外れ、
// 一緒に運ばれる表への書き込みは残ること。差し込みの変換（id の振り直し）のあとも、外の id が残らないこと
import { describe, expect, it } from "vitest";
import { dropOutsideReferences, gateForeignTemplateBlocks, MEETING_REFERENCE_PROPS } from "./foreign-template-gate";
import { normalizeSharedTemplate } from "./page-template-shape";
import { pageTemplateToBuildResult } from "./from-page-template";
import { parsePythonOutput } from "../python-block/python";
import { parseCalcTargets } from "../../blocks/calc/writeback";
import { LOCAL_ONLY_PROPS } from "../sharing/proposal-block-text";

type Block = { id?: unknown; type?: unknown; props?: any; content?: unknown; children?: any };

const cell = (text: string) => ({ type: "tableCell", content: [{ type: "text", text, styles: {} }], props: {} });
const table = (id: string): Block => ({
  id,
  type: "table",
  props: {},
  content: {
    type: "tableContent",
    columnWidths: [null, null],
    headerRows: 1,
    rows: [{ cells: [cell("sample"), cell("value")] }, { cells: [cell("a"), cell("1")] }, { cells: [cell("b"), cell("2")] }],
  },
  children: [],
});
/** CSV などを読み込んだデータ表。計算列はふつうの表と同じく足せる */
const dataTable = (id: string): Block => ({
  id,
  type: "dataTable",
  props: { source: JSON.stringify({ fileId: "asset-oven-log", fileName: "oven.csv", options: {} }), caption: "Oven log" },
  children: [],
});
const pythonOutput = (writes: unknown[], tableWrites?: unknown[]) =>
  JSON.stringify({
    v: 1,
    ranAt: "2026-12-24T00:00:00.000Z",
    codeSha256: "a".repeat(64),
    runtime: "pyodide 314.0.8",
    packages: [],
    stdout: "ok",
    stderr: "",
    repr: "",
    error: "",
    images: [],
    writes,
    ...(tableWrites ? { tableWrites } : {}),
  });
const columnWrite = (id: string) => ({ tableBlockId: id, column: "value", texts: ["X", "Y"], rows: "2:c4a4e748" });
const tableWrite = (id: string) => ({ tableBlockId: id, headers: ["sample", "value"], rows: [["a", "X"], ["b", "Y"]] });
const calc = (id: string, targets: Record<string, { tableBlockId: string; column: string }>): Block => ({
  id,
  type: "calc",
  props: { source: "x = 1", targets: JSON.stringify(targets), results: "" },
  children: [],
});

/** テンプレートの中の表は inside1。victim… は、テンプレートの外（差し込み先のノート）にある */
const foreignBlocks = (): Block[] => [
  table("inside1"),
  {
    id: "p1",
    type: "python",
    props: { code: "print(1)", output: pythonOutput([columnWrite("victimtbl1"), columnWrite("inside1")], [tableWrite("victimtbl2"), tableWrite("inside1")]) },
    children: [],
  },
  calc("c1", { x: { tableBlockId: "victimtbl1", column: "value" }, y: { tableBlockId: "inside1", column: "value" } }),
  calc("c2", { z: { tableBlockId: "victimtbl1", column: "value" } }),
  calc("c3", { k: { tableBlockId: "inside1", column: "value" } }),
  {
    id: "m1",
    type: "meetingTranscript",
    props: {
      summaryBlockIds: JSON.stringify(["victimblock"]),
      summaryHash: "abc",
      summaryShape: "def",
      writtenBlockIds: '["v2"]',
      expandedBlockIds: "",
      memoNoteIds: JSON.stringify(["victim-note"]),
      minutesNoteId: "victim-note-2",
      maskSensitive: true,
      expanded: true,
    },
    children: [],
  },
  {
    id: "q1",
    type: "quote",
    props: {},
    content: [],
    children: [
      { id: "p2", type: "python", props: { code: "print(2)", output: pythonOutput([columnWrite("victimtbl1")]) }, children: [] },
      { id: "paraT", type: "paragraph", props: {}, content: [], children: [] },
    ],
  },
  // 段落の id を表の id に見せかけても「中の表」にはならない
  { id: "victimtbl9", type: "paragraph", props: {}, content: [], children: [] },
  calc("c4", { q: { tableBlockId: "victimtbl9", column: "value" } }),
];

describe("dropOutsideReferences", () => {
  it("外の表への書き込み先だけを外し、中の表への書き込みは残す", () => {
    const blocks = foreignBlocks();
    const frozen = JSON.stringify(blocks);
    const gated = dropOutsideReferences(blocks);
    expect(JSON.stringify(blocks)).toBe(frozen);

    const python = parsePythonOutput(gated[1].props.output)!;
    expect(python.writes?.map((w) => w.tableBlockId)).toEqual(["inside1"]);
    expect(python.tableWrites?.map((w) => w.tableBlockId)).toEqual(["inside1"]);
    expect(python.stdout).toBe("ok");

    expect(parseCalcTargets(gated[2].props.targets)).toEqual({ y: { tableBlockId: "inside1", column: "value" } });
    // 全部外れたら空の文字（保存形の既定）
    expect(gated[3].props.targets).toBe("");
    expect(gated[8].props.targets).toBe("");
    // 入れ子の中も外れる
    expect(parsePythonOutput(gated[6].children[0].props.output)?.writes).toBeUndefined();
  });

  it("変えないブロックは同じ参照のまま返す", () => {
    const blocks = foreignBlocks();
    const gated = dropOutsideReferences(blocks);
    expect(gated[0]).toBe(blocks[0]);
    expect(gated[4]).toBe(blocks[4]);
    expect(gated[6].children[1]).toBe(blocks[6].children[1]);
    // 2 回目は何も変えない
    expect(dropOutsideReferences(gated)).toBe(gated);
  });

  it("外すものが無ければ、同じ配列を返す", () => {
    const clean: Block[] = [
      table("t1"),
      calc("c", { a: { tableBlockId: "t1", column: "value" } }),
      { id: "m", type: "meetingTranscript", props: { maskSensitive: false }, children: [] },
    ];
    expect(dropOutsideReferences(clean)).toBe(clean);
    expect(gateForeignTemplateBlocks(clean)).toBe(clean);
  });

  it("会議の文字起こしブロックは、ほかのブロック・ノートの id の控えを空にする", () => {
    const meeting = dropOutsideReferences(foreignBlocks())[5];
    for (const key of MEETING_REFERENCE_PROPS) expect(meeting.props[key], key).toBe("");
    expect(meeting.props.maskSensitive).toBe(true);
    expect(meeting.props.expanded).toBe(true);
  });

  // 改訂案の取り込みは、同じ欄を手元の値のまま保つ。欄が増えたら、ここで空にするか残すかを決める
  it("改訂案が受け取らない会議の欄は、空にする一覧か残す一覧のどちらかに入っている", () => {
    const kept = new Set(["expanded", "maskSensitive"]);
    for (const key of LOCAL_ONLY_PROPS.get("meetingTranscript") ?? []) {
      expect((MEETING_REFERENCE_PROPS as readonly string[]).includes(key) || kept.has(key), key).toBe(true);
    }
  });

  it("型の違う値でも投げず、原型も書き換えない", () => {
    const weird: unknown[] = [
      null,
      1,
      "s",
      { type: "calc" },
      { type: "calc", props: null },
      { type: "calc", props: { targets: { toString: 1 } } },
      { type: "python", props: { output: 5 } },
      { type: "python", props: { output: "{" } },
      { type: "meetingTranscript", props: { summaryBlockIds: { toString: 1 } } },
      { type: "table", id: 5, children: "x" },
      { type: "calc", props: { targets: '{"__proto__":{"tableBlockId":"victim","column":"c"}}' } },
    ];
    const gated = dropOutsideReferences(weird) as Block[];
    expect(gated[8].props.summaryBlockIds).toBe("");
    expect(gated[10].props.targets).toBe("");
    expect(({} as Record<string, unknown>).tableBlockId).toBeUndefined();
  });
});

describe("共有テンプレートの差し込み", () => {
  const build = (blocks: Block[]) =>
    pageTemplateToBuildResult(normalizeSharedTemplate({ id: "t", name: "T", pageTitle: "T", blocks, labels: [], attributes: [] } as never));

  it("関所を通すと、差し込みの変換のあとに外の表・ブロック・ノートの id が残らない", () => {
    const built = build(gateForeignTemplateBlocks(foreignBlocks())).blocks as Block[];
    // 段落に見せかけた id は振り直される。書き込み先・控えのどこにも外の id が無い
    expect(JSON.stringify(built)).not.toContain("victim");
    // 一緒に運ばれる表への書き込みは、振り直した表の id を指す
    const newTable = built.find((b) => b.type === "table")!.id;
    const python = parsePythonOutput(built[1].props.output)!;
    expect(python.writes![0].tableBlockId).toBe(newTable);
    expect(python.tableWrites![0].tableBlockId).toBe(newTable);
    expect(parseCalcTargets(built[2].props.targets).y.tableBlockId).toBe(newTable);
  });

  it("一緒に運ばれるデータ表への計算列と Python の書き込みは残り、外のデータ表を指すものは外れる", () => {
    const blocks = [
      dataTable("oven1"),
      calc("c1", { temp_f: { tableBlockId: "oven1", column: "temp_f" }, x: { tableBlockId: "victimdata1", column: "temp_f" } }),
      { id: "p1", type: "python", props: { code: "print(1)", output: pythonOutput([columnWrite("oven1"), columnWrite("victimdata1")]) }, children: [] },
    ];
    const built = build(gateForeignTemplateBlocks(blocks)).blocks as Block[];
    const id = built[0].id;
    expect(built[0].type).toBe("dataTable");
    expect(parseCalcTargets(built[1].props.targets)).toEqual({ temp_f: { tableBlockId: id, column: "temp_f" } });
    expect(parsePythonOutput(built[2].props.output)!.writes!.map((w) => w.tableBlockId)).toEqual([id]);
    expect(JSON.stringify(built)).not.toContain("victim");
  });

  it("対照: 関所を通さないと、外の表の id が残る", () => {
    expect(JSON.stringify(build(foreignBlocks()).blocks)).toContain("victimtbl1");
  });
});
