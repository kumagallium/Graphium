// 他人の中身を描く画面から来た中身の関所（エディタに入る直前の形）:
// MCP の画面は開くまで読み込まない形になること。計算・Python の書き込み先は、一緒に運んだ表を指すものだけが
// 残り、貼った表の新しい id へ張り替わること。利用者の表と同じ id を書いても、利用者の表は指さないこと
import { describe, expect, it } from "vitest";
import { Fragment, Schema, Slice, type Node as PMNode } from "prosemirror-model";
import { gateSharedSlice, sharedTableIds } from "./shared-slice-gate";
import { parseCalcTargets } from "./calc/writeback";
import { MCP_APP_OPEN_GATE_AI } from "./mcp-app/panel-props";
import { MEETING_REFERENCE_PROPS } from "../features/template/foreign-template-gate";
import { parsePythonOutput } from "../features/python-block/python";
import { __resetAiGateForTest, setAiGateIndexes } from "../features/source-trust/ai-gate";
import { localRefJudgeOf } from "./foreign-refs";

// エディタの文書と同じ入れ子（入れ物 → ブロックの中身 → 子のブロック）だけを持つ小さな schema
const str = { default: "" };
const schema = new Schema({
  nodes: {
    doc: { content: "blockGroup" },
    blockGroup: { content: "blockContainer+" },
    blockContainer: { content: "blockContent blockGroup?", attrs: { id: { default: null } } },
    paragraph: { group: "blockContent", content: "text*" },
    table: { group: "blockContent", content: "tableRow+" },
    tableRow: { content: "tableCell+" },
    tableCell: { content: "(text | inlineImage)*" },
    inlineImage: { inline: true, atom: true, attrs: { fileId: str, name: str } },
    mcpApp: { group: "blockContent", atom: true, attrs: { server: str, tool: str, source: str, htmlFileId: str, openGate: str } },
    calc: { group: "blockContent", atom: true, attrs: { source: str, targets: str, results: str } },
    python: { group: "blockContent", atom: true, attrs: { code: str, output: str } },
    meetingTranscript: {
      group: "blockContent",
      atom: true,
      attrs: { fileId: str, ...Object.fromEntries(MEETING_REFERENCE_PROPS.map((key) => [key, str])) },
    },
    text: {},
  },
});

const n = schema.nodes;
const para = (id: string | null, text: string, children?: PMNode[]) =>
  n.blockContainer.create(
    { id },
    children
      ? [n.paragraph.create(null, schema.text(text)), n.blockGroup.create(null, children)]
      : n.paragraph.create(null, schema.text(text)),
  );
const block = (id: string | null, content: PMNode, children?: PMNode[]) =>
  n.blockContainer.create({ id }, children ? [content, n.blockGroup.create(null, children)] : content);
const panel = (id: string | null, attrs: Record<string, string>) => block(id, n.mcpApp.create(attrs));
const bareTable = () => n.table.create(null, n.tableRow.create(null, n.tableCell.create(null, schema.text("値"))));
const table = (id: string | null, children?: PMNode[]) => block(id, bareTable(), children);
const calc = (targets: Record<string, string> | string) =>
  block(
    "c",
    n.calc.create({
      source: "x = 1",
      targets:
        typeof targets === "string"
          ? targets
          : JSON.stringify(
              Object.fromEntries(Object.entries(targets).map(([name, id]) => [name, { tableBlockId: id, column: "値" }])),
            ),
    }),
  );
const output = (writes: string[], tableWrites: string[] = []) =>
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
    ...(writes.length ? { writes: writes.map((id) => ({ tableBlockId: id, column: "値", texts: ["X"], rows: "1:c4a4e748" })) } : {}),
    ...(tableWrites.length
      ? { tableWrites: tableWrites.map((id) => ({ tableBlockId: id, headers: ["値"], rows: [["X"]] })) }
      : {}),
  });
const python = (writes: string[], tableWrites: string[] = []) =>
  block("p", n.python.create({ code: "print(1)", output: output(writes, tableWrites) }));

const closed = (...nodes: PMNode[]) => new Slice(Fragment.from(nodes), 0, 0);

/** BlockNote が貼り付け・別のエディタへのドロップでするのと同じに、ブロックの id を外す */
function withoutIds(slice: Slice): Slice {
  const strip = (fragment: Fragment): Fragment => {
    const out: PMNode[] = [];
    fragment.forEach((node) => {
      if (node.isText) out.push(node);
      else if (node.type === n.blockContainer) out.push(n.blockContainer.create({ id: null }, strip(node.content)));
      else out.push(node.copy(strip(node.content)));
    });
    return Fragment.fromArray(out);
  };
  return new Slice(strip(slice.content), slice.openStart, slice.openEnd);
}

/** この端末に素材・ノートが 1 つも無いときの判定 */
const nothingHere = localRefJudgeOf({ isLocalId: () => false });

/** 貼り付けの流れ: 解析した直後に表の id を控え、id が外れたあとで関所を通す */
const gateAsPasted = (slice: Slice) => gateSharedSlice(withoutIds(slice), sharedTableIds(slice));

function attrsOf(slice: Slice, type: string): Array<Record<string, any>> {
  const found: Array<Record<string, any>> = [];
  slice.content.descendants((node) => {
    if (node.type.name === type) found.push({ ...node.attrs });
  });
  return found;
}

/** 中身の中の表を持つブロックの id（文書の順） */
function tableBlockIds(slice: Slice): Array<string | null> {
  const ids: Array<string | null> = [];
  slice.content.descendants((node) => {
    if (node.type === n.blockContainer && node.firstChild?.type === n.table) ids.push(node.attrs.id);
  });
  return ids;
}

const targetIdsOf = (slice: Slice) =>
  attrsOf(slice, "calc").map((attrs) => Object.values(parseCalcTargets(attrs.targets)).map((t) => t.tableBlockId));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("gateSharedSlice: MCP の画面", () => {
  it("mcpApp に、開くまで読み込まない印を付ける（子のブロックの中も）。ほかの属性は変えない", () => {
    const slice = closed(
      para("a", "前の文"),
      panel("b", { server: "s", tool: "t" }),
      para("c", "親", [panel("d", { server: "s2", openGate: "ほかの値" }), para("e", "子の文")]),
    );
    const out = gateSharedSlice(slice);
    expect(attrsOf(out, "mcpApp")).toEqual([
      { server: "s", tool: "t", source: "", htmlFileId: "", openGate: MCP_APP_OPEN_GATE_AI },
      { server: "s2", tool: "", source: "", htmlFileId: "", openGate: MCP_APP_OPEN_GATE_AI },
    ]);
    // 元の Slice は変えない
    expect(attrsOf(slice, "mcpApp").map((p) => p.openGate)).toEqual(["", "ほかの値"]);
    // 関係のないブロックは同じノードのまま
    expect(out.content.child(0)).toBe(slice.content.child(0));
    expect(out.content.child(2).child(1).child(1)).toBe(slice.content.child(2).child(1).child(1));
  });

  it("端が開いた Slice（ブロックの途中から途中まで）の開き具合を保つ", () => {
    const slice = new Slice(Fragment.from([para("a", "前の文"), panel("b", { server: "s" }), para("c", "後の文")]), 2, 2);
    const out = gateSharedSlice(slice);
    expect(out.openStart).toBe(2);
    expect(out.openEnd).toBe(2);
    expect(attrsOf(out, "mcpApp").map((p) => p.openGate)).toEqual([MCP_APP_OPEN_GATE_AI]);
  });

  it("変えるものが無ければ、受け取った Slice をそのまま返す", () => {
    const slice = closed(para("a", "文"), para("b", "親", [para("c", "子")]), table("t"));
    expect(gateSharedSlice(slice)).toBe(slice);
    expect(gateSharedSlice(slice, sharedTableIds(slice))).toBe(slice);
    expect(gateSharedSlice(Slice.empty)).toBe(Slice.empty);
  });

  it("すでに印の付いたものだけなら、受け取った Slice をそのまま返す", () => {
    const slice = closed(panel("a", { server: "s", openGate: MCP_APP_OPEN_GATE_AI }));
    expect(gateSharedSlice(slice)).toBe(slice);
  });
});

describe("sharedTableIds", () => {
  it("表を持つブロックの id を、文書の順に並べる（子のブロックの中も。id の無い表は null）", () => {
    const slice = closed(
      para("a", "文"),
      table("t1", [table("t2"), para("b", "子")]),
      table(null),
      block("", bareTable()),
      table("t3"),
    );
    expect(sharedTableIds(slice)).toEqual(["t1", "t2", null, null, "t3"]);
  });

  it("ブロックに入っていない表（表だけを切り出した形）は null", () => {
    expect(sharedTableIds(closed(bareTable()))).toEqual([null]);
    expect(sharedTableIds(closed(para("a", "文")))).toEqual([]);
  });
});

describe("gateSharedSlice: 計算の書き戻し先", () => {
  it("一緒に運んでいない表を指す書き戻し先は外す", () => {
    const slice = closed(para("a", "文"), calc({ x: "USERTABLE" }));
    expect(attrsOf(gateAsPasted(slice), "calc").map((a) => a.targets)).toEqual([""]);
    // 表を控えずに呼んでも同じ
    expect(attrsOf(gateSharedSlice(slice), "calc").map((a) => a.targets)).toEqual([""]);
  });

  it("一緒に運んだ表を指す書き戻し先は残り、貼った表の新しい id を指す", () => {
    const slice = closed(table("t1"), calc({ x: "t1", y: "USERTABLE" }));
    const out = gateAsPasted(slice);
    const [fresh] = tableBlockIds(out);
    expect(fresh).toMatch(UUID);
    // 外の表を指す y だけが外れる
    expect(parseCalcTargets(attrsOf(out, "calc")[0].targets)).toEqual({ x: { tableBlockId: fresh, column: "値" } });
  });

  it("利用者の表と同じ id の表を一緒に運んでも、利用者の表は指さない", () => {
    const slice = closed(table("USERTABLE"), calc({ x: "USERTABLE" }));
    const out = gateAsPasted(slice);
    const [fresh] = tableBlockIds(out);
    expect(fresh).toMatch(UUID);
    expect(targetIdsOf(out)).toEqual([[fresh]]);
    expect(JSON.stringify(out.toJSON())).not.toContain("USERTABLE");
  });

  it("同じ id の表が 2 つあっても、張り替えは 1 つ目だけ。どちらも元の id を名乗らない", () => {
    const slice = closed(table("USERTABLE"), table("USERTABLE"), calc({ x: "USERTABLE" }));
    const out = gateAsPasted(slice);
    const ids = tableBlockIds(out);
    expect(ids[0]).toMatch(UUID);
    expect(ids[1]).toBeNull();
    expect(targetIdsOf(out)).toEqual([[ids[0]]]);
  });

  it("子のブロックの中の表と計算も、同じ規則で張り替える", () => {
    const slice = closed(para("a", "親", [table("t1"), calc({ x: "t1" })]), table("t2"), para("b", "文"));
    const out = gateAsPasted(slice);
    const ids = tableBlockIds(out);
    expect(ids[0]).toMatch(UUID);
    // 書き戻し先になっていない表には触らない
    expect(ids[1]).toBeNull();
    expect(targetIdsOf(out)).toEqual([[ids[0]]]);
  });

  it("表の数が控えと合わないときは、どの表が一緒に来たかを確かめられないので、書き戻し先をすべて外す", () => {
    const slice = closed(table("t1"), calc({ x: "t1" }));
    for (const carried of [null, [], ["t1", "t2"], [null]]) {
      const out = gateSharedSlice(withoutIds(slice), carried);
      expect(attrsOf(out, "calc").map((a) => a.targets), JSON.stringify(carried)).toEqual([""]);
      expect(tableBlockIds(out), JSON.stringify(carried)).toEqual([null]);
    }
  });

  it("ブロックに入っていない表（id の持ち主が無い）を指す書き戻し先は外す", () => {
    const slice = closed(bareTable(), calc({ x: "t1" }));
    expect(attrsOf(gateSharedSlice(slice, ["t1"]), "calc").map((a) => a.targets)).toEqual([""]);
  });

  it("読めない書き戻し先は空に戻す（読めた分だけを書き直す）", () => {
    for (const raw of ["{こわれた", "[]", '{"x":{"tableBlockId":1}}']) {
      const out = gateAsPasted(closed(table("t1"), calc(raw)));
      expect(attrsOf(out, "calc").map((a) => a.targets), raw).toEqual([""]);
    }
  });
});

describe("gateSharedSlice: Python の残した結果", () => {
  it("一緒に運んだ表への書き込みだけが残り、貼った表の新しい id を指す。ほかの中身は変えない", () => {
    const slice = closed(table("t1"), python(["t1", "USERTABLE"], ["USERTABLE", "t1"]));
    const out = gateAsPasted(slice);
    const [fresh] = tableBlockIds(out);
    const kept = parsePythonOutput(attrsOf(out, "python")[0].output)!;
    expect(kept.writes?.map((w) => w.tableBlockId)).toEqual([fresh]);
    expect(kept.tableWrites?.map((w) => w.tableBlockId)).toEqual([fresh]);
    expect(kept.stdout).toBe("ok");
    expect(attrsOf(out, "python")[0].code).toBe("print(1)");
  });

  it("利用者の表と同じ id の表を一緒に運んでも、利用者の表へは書き込まない", () => {
    const slice = closed(python(["USERTABLE"], ["USERTABLE"]), table("USERTABLE"));
    const out = gateAsPasted(slice);
    expect(JSON.stringify(out.toJSON())).not.toContain("USERTABLE");
    expect(parsePythonOutput(attrsOf(out, "python")[0].output)?.writes).toHaveLength(1);
  });

  it("表を一緒に運んでいなければ、書き込みをすべて外す", () => {
    const out = gateAsPasted(closed(python(["USERTABLE"], ["USERTABLE"])));
    const kept = parsePythonOutput(attrsOf(out, "python")[0].output)!;
    expect(kept.writes).toBeUndefined();
    expect(kept.tableWrites).toBeUndefined();
    expect(kept.stdout).toBe("ok");
  });

  it("書き込みの無い結果は変えない", () => {
    const slice = closed(python([]));
    expect(gateSharedSlice(slice)).toBe(slice);
  });
});

describe("gateSharedSlice: 会議の文字起こしの控え", () => {
  it("ほかのブロック・ノートの id の控えを空に戻す。ほかの属性は変えない", () => {
    const refs = Object.fromEntries(MEETING_REFERENCE_PROPS.map((key) => [key, `["${key}"]`]));
    const slice = closed(block("m", n.meetingTranscript.create({ fileId: "f1", ...refs })));
    const out = gateSharedSlice(slice, null, nothingHere);
    const [attrs] = attrsOf(out, "meetingTranscript");
    for (const key of MEETING_REFERENCE_PROPS) expect(attrs[key], key).toBe("");
    expect(attrs.fileId).toBe("f1");
  });

  it("控えが空なら変えない", () => {
    const slice = closed(block("m", n.meetingTranscript.create({ fileId: "f1" })));
    expect(gateSharedSlice(slice, null, nothingHere)).toBe(slice);
  });
});

describe("gateSharedSlice: 素材を id で指す参照", () => {
  const mine = localRefJudgeOf({ isLocalId: (id) => id === "MINE" });
  const meeting = (fileId: string) => block("m", n.meetingTranscript.create({ fileId }));
  const app = (htmlFileId: string) => panel("p", { source: "html", htmlFileId, openGate: MCP_APP_OPEN_GATE_AI });

  it("この端末の素材を指すものだけ、引けない形にする", () => {
    const out = gateSharedSlice(closed(meeting("MINE"), meeting("THEIRS"), app("MINE"), app("THEIRS")), null, mine);
    expect(attrsOf(out, "meetingTranscript").map((a) => a.fileId)).toEqual(["", "THEIRS"]);
    expect(attrsOf(out, "mcpApp").map((a) => a.htmlFileId)).toEqual(["foreign-MINE", "THEIRS"]);
  });

  it("子のブロックと表のセルの中も見る。変えるものが無ければ、受け取った Slice をそのまま返す", () => {
    const nested = gateSharedSlice(closed(para("a", "親", [meeting("MINE")])), null, mine);
    expect(attrsOf(nested, "meetingTranscript").map((a) => a.fileId)).toEqual([""]);
    const cell = n.tableCell.create(null, ["MINE", "THEIRS"].map((fileId) => n.inlineImage.create({ fileId, name: "x.png" })));
    const inTable = gateSharedSlice(closed(block("t", n.table.create(null, n.tableRow.create(null, cell)))), null, mine);
    expect(attrsOf(inTable, "inlineImage").map((a) => a.fileId)).toEqual(["foreign-MINE", "THEIRS"]);
    const slice = closed(meeting("THEIRS"), app("THEIRS"));
    expect(gateSharedSlice(slice, null, mine)).toBe(slice);
  });

  it("判定を渡さなければ、手元の索引で決める（索引を読めていなければ、どれも引けない形にする）", () => {
    __resetAiGateForTest();
    const slice = closed(meeting("MINE"), meeting("THEIRS"));
    expect(attrsOf(gateSharedSlice(slice), "meetingTranscript").map((a) => a.fileId)).toEqual(["", ""]);
    setAiGateIndexes({ notes: [], media: [{ fileId: "MINE" }] });
    expect(attrsOf(gateSharedSlice(slice), "meetingTranscript").map((a) => a.fileId)).toEqual(["", "THEIRS"]);
    __resetAiGateForTest();
  });
});
