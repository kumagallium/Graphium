// @vitest-environment jsdom
// Python ブロックと表のやりとり: 押した時点の表を写して枠に渡す（コードが表を使うときだけ）・読んだ表が変わると注意・
// 書き込みは利用者が許した列だけ表に入る・同じ列へ 2 つのブロックが書かない・複製で書き込み先を付け替える

import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider, useTableMetaStore } from "../../features/table-meta/store";
import { computeTableDisplayNames } from "../../features/table-meta/auto-name";
import { readCellText } from "../../features/table-meta/table-cells";
import { applyCalcWritebacks, type CalcWritebackRequest } from "../calc/writeback";
import { collectTableTexts, publishTableColumns, type TableText } from "../calc/table-scope";
import { remapCalcTargetsInBlocks } from "../calc/remap-targets";
import { pythonBlock } from "./index";
import {
  parsePythonOutput,
  parsePythonResult,
  parsePythonResultWrites,
  stringifyPythonOutput,
  PYTHON_MAX_WRITE_ROWS,
  PYTHON_RESULT_TYPE,
  type PythonOutput,
} from "../../features/python-block/python";
import {
  buildPythonTablesPayload,
  planPythonWrites,
  pythonInputsDigest,
  pythonRowsSignature,
  pythonWriteKey,
  pythonWritebackRequests,
  remapPythonOutputWrites,
  usesTables,
} from "./tables";

// 見本の表（強力粉・水の 2 行）の行の構成の印
const ROWS2 = pythonRowsSignature({ headers: ["材料", "質量", "比率"], rows: [["強力粉"], ["水"]] }, "比率");

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ installed: true, installing: false, progress: null, error: null, version: "314.0.8" }))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tableBlock = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  // セルは文字要素の配列（エディタにも、表を読む関数にもそのまま渡せる形）
  content: {
    type: "tableContent",
    rows: rows.map((cells) => ({ cells: cells.map((text) => (text === "" ? [] : [{ type: "text", text, styles: {} }])) })),
  },
});

const textsOf = (blocks: any[]): TableText[] => collectTableTexts(blocks, computeTableDisplayNames(blocks, () => ""));

const DOUGH = tableBlock("tb1", [
  ["材料", "質量", "比率"],
  ["強力粉", "250 g", ""],
  ["水", "175 g", ""],
]);

describe("枠に渡す表", () => {
  it("コードに tables の語があるときだけ表を使う", () => {
    expect(usesTables('x = tables["Table 1"]["質量"]')).toBe(true);
    expect(usesTables("print(1)")).toBe(false);
    expect(usesTables("vegetables = 1")).toBe(false);
  });

  it("数として読める列は数値（単位つき）、読めない列は文字のまま。text は常にセルの文字", () => {
    const payload = buildPythonTablesPayload(textsOf([DOUGH]), "");
    expect(payload.omitted).toEqual([]);
    expect(payload.tables).toHaveLength(1);
    const t = payload.tables[0];
    expect(t.name).toBe("Table 1");
    expect(t.rows).toEqual(["強力粉", "水"]);
    expect(t.columns.map((c) => c.name)).toEqual(["材料", "質量", "比率"]);
    expect(t.columns[0]).toMatchObject({ text: ["強力粉", "水"], values: null });
    expect(t.columns[1]).toMatchObject({ text: ["250 g", "175 g"], values: [250, 175], unit: "g" });
    expect(t.columns[2]).toMatchObject({ text: ["", ""], values: null });
  });

  it("上限を超える表は渡さず、名前を omitted に入れる（コードに名前が出る表を先に入れる）", () => {
    const big = (id: string, n: number) => tableBlock(id, [["a", "b"], ...Array.from({ length: n }, (_, i) => [String(i), "x"])]);
    const texts = textsOf([big("t1", 300_000), big("t2", 300_000)]);
    const payload = buildPythonTablesPayload(texts, 'tables["Table 2"]');
    expect(payload.tables.map((t) => t.name)).toEqual(["Table 2"]);
    expect(payload.omitted).toEqual(["Table 1"]);
  });
});

describe("読んだ表のハッシュ", () => {
  it("読んだ表の中身が変われば変わり、読んでいない表・skip の列が変わっても変わらない", async () => {
    const other = tableBlock("tb2", [["x"], ["1"]]);
    const base = await pythonInputsDigest(textsOf([DOUGH, other]), ["Table 1"], [["Table 1", "比率"]]);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    const otherChanged = tableBlock("tb2", [["x"], ["2"]]);
    expect(await pythonInputsDigest(textsOf([DOUGH, otherChanged]), ["Table 1"], [["Table 1", "比率"]])).toBe(base);
    const ratioWritten = tableBlock("tb1", [["材料", "質量", "比率"], ["強力粉", "250 g", "100"], ["水", "175 g", "70"]]);
    expect(await pythonInputsDigest(textsOf([ratioWritten, other]), ["Table 1"], [["Table 1", "比率"]])).toBe(base);
    const massChanged = tableBlock("tb1", [["材料", "質量", "比率"], ["強力粉", "300 g", ""], ["水", "175 g", ""]]);
    expect(await pythonInputsDigest(textsOf([massChanged, other]), ["Table 1"], [["Table 1", "比率"]])).not.toBe(base);
  });

  it("読んだ表が無くなったら null", async () => {
    expect(await pythonInputsDigest(textsOf([DOUGH]), ["Table 9"], [])).toBeNull();
  });
});

describe("書き込みの検証と振り分け", () => {
  it("枠の申告は形と上限を確かめる（制御文字は空白に・文字列でない値や多すぎる行は捨てる）", () => {
    const parsed = parsePythonResult(
      {
        type: PYTHON_RESULT_TYPE,
        token: "tok",
        reads: ["Table 1", 3, "Table 1", "a\nb"],
        writes: [
          { table: "Table 1", column: " 比率 ", texts: ["100", "7\n0"] },
          { table: "Table 1", column: "x", texts: [1, 2] },
          { table: "", column: "x", texts: [] },
          { table: "Table 1", column: "y", texts: Array.from({ length: PYTHON_MAX_WRITE_ROWS + 1 }, () => "") },
          "bad",
        ],
      },
      "tok",
    )!;
    expect(parsed.reads).toEqual(["Table 1"]);
    expect(parsed.writes).toEqual([{ table: "Table 1", column: "比率", texts: ["100", "7 0"] }]);
  });

  it("許した列は値を差し替え、まだの列は聞く。無い表・無い列・データ表の素材の列は書けない", () => {
    const tables = textsOf([DOUGH]);
    const dataTable: TableText = { name: "測定", blockId: "dt1", kind: "dataTable", headers: ["t", "v"], rows: [["0", "1"]], columns: new Map(), sourceHeaders: ["t", "v"] };
    const plan = planPythonWrites({
      writes: [
        { table: "Table 1", column: "比率", texts: ["100", "70"] },
        { table: "Table 1", column: "質量", texts: ["1", "2"] },
        { table: "Table 1", column: "無い列", texts: ["1"] },
        { table: "Table 9", column: "x", texts: ["1"] },
        { table: "測定", column: "v", texts: ["9"] },
        { table: "測定", column: "v2", texts: ["9"] },
      ],
      tables: [...tables, dataTable],
      approved: [{ tableBlockId: "tb1", column: "比率", texts: ["old"], rows: "9:00000000" }],
    });
    // 値と一緒に、行の構成の印も今回の表のものに差し替わる
    expect(plan.approved).toEqual([{ tableBlockId: "tb1", column: "比率", texts: ["100", "70"], rows: pythonRowsSignature(tables[0], "比率") }]);
    expect(plan.pending).toEqual([
      { tableBlockId: "tb1", column: "質量", texts: ["1", "2"], rows: pythonRowsSignature(tables[0], "質量"), table: "Table 1" },
      { tableBlockId: "dt1", column: "v2", texts: ["9"], rows: pythonRowsSignature(dataTable, "v2"), table: "測定" },
    ]);
    expect(plan.problems).toEqual([
      { table: "Table 1", column: "無い列", reason: "noColumn" },
      { table: "Table 9", column: "x", reason: "noTable" },
      { table: "測定", column: "v", reason: "sourceColumn" },
    ]);
  });

  it("同じ列へほかのブロックが書いていれば譲る（計算には常に・Python どうしは id の小さい方が書く）", () => {
    const w = [{ tableBlockId: "tb1", column: "比率", texts: ["1"], rows: "1:aa" }];
    expect(pythonWritebackRequests("b", w, {}).requests).toEqual([{ tableBlockId: "tb1", column: "比率", texts: ["1"], calcName: "Python", source: "python" }]);
    // 行の構成が実行したときと違う・表が見つからないなら宣言しない（値を行の位置で当て続けない）
    expect(pythonWritebackRequests("b", w, {}, new Map([[pythonWriteKey(w[0]), "1:aa"]])).requests).toHaveLength(1);
    expect(pythonWritebackRequests("b", w, {}, new Map([[pythonWriteKey(w[0]), "2:bb"]]))).toMatchObject({ requests: [], paused: w });
    expect(pythonWritebackRequests("b", w, {}, new Map())).toMatchObject({ requests: [], paused: w });
    // 計算ブロックが同じ列へ書いている
    expect(pythonWritebackRequests("b", w, { z: [{ tableBlockId: "tb1", column: "比率", texts: [] }] }).requests).toEqual([]);
    // Python どうし: a と b は、どちらから見ても a が書く
    const fromA = { a: [{ tableBlockId: "tb1", column: "比率", texts: [], source: "python" }] };
    const fromB = { b: [{ tableBlockId: "tb1", column: "比率", texts: [], source: "python" }] };
    expect(pythonWritebackRequests("b", w, fromA).yielded).toEqual(w);
    expect(pythonWritebackRequests("a", w, fromB).requests).toHaveLength(1);
    // 別の列・自分の宣言は妨げない
    expect(pythonWritebackRequests("b", w, { b: fromB.b, z: [{ tableBlockId: "tb1", column: "質量", texts: [] }] }).requests).toHaveLength(1);
  });
});

const OUTPUT: PythonOutput = {
  v: 1,
  ranAt: "2026-12-15T00:00:00.000Z",
  codeSha256: "a".repeat(64),
  runtime: "pyodide 314.0.8",
  packages: [],
  stdout: "",
  stderr: "",
  repr: "",
  error: "",
  images: [],
};

describe("残した結果の形", () => {
  it("inputs・writes は任意。形が違えば output ごと読まない", () => {
    const ok = { ...OUTPUT, inputs: { sha256: "b".repeat(64), tables: ["Table 1"], skip: [["Table 1", "比率"]] }, writes: [{ tableBlockId: "tb1", column: "比率", texts: ["1"], rows: "1:0a0b0c0d" }] };
    expect(parsePythonOutput(JSON.stringify(ok))).toMatchObject({ inputs: ok.inputs, writes: ok.writes });
    expect(parsePythonOutput(JSON.stringify(OUTPUT))).not.toHaveProperty("writes");
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "比率", texts: [1] }] }))).toBeNull();
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, writes: [{ tableBlockId: "a b", column: "比率", texts: [] }] }))).toBeNull();
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, inputs: { sha256: "x", tables: [], skip: [] } }))).toBeNull();
  });

  it("複製・テンプレートでは、一緒に運んだ表へ書き込み先を付け替える（運んでいなければそのまま）", () => {
    const raw = stringifyPythonOutput({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "比率", texts: ["1"], rows: "1:" }] });
    expect(remapPythonOutputWrites(raw, new Map([["other", "x"]]))).toBeNull();
    const next = remapPythonOutputWrites(raw, new Map([["tb1", "tb1-copy"]]));
    expect(parsePythonOutput(next)?.writes).toEqual([{ tableBlockId: "tb1-copy", column: "比率", texts: ["1"], rows: "1:" }]);
    const blocks = [{ id: "p", type: "python", props: { code: "", output: raw }, children: [] }];
    remapCalcTargetsInBlocks(blocks, new Map([["tb1", "tb1-copy"]]));
    expect(parsePythonOutput(blocks[0].props.output)?.writes?.[0].tableBlockId).toBe("tb1-copy");
  });
});

// ── 画面を通す ──

/** 実エディタを持つ側の役（ノート画面がしていること）: 表の名前と id を配り、宣言された書き込みを表へ入れる */
function Host({ editor }: { editor: any }) {
  const store = useTableMetaStore();
  useEffect(() => {
    if (!editor) return;
    publishTableColumns(editor, store);
    applyCalcWritebacks(editor, store.calcWritebacks as Record<string, CalcWritebackRequest[]>);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, store.calcWritebacks]);
  return null;
}

async function mount(code: string, output = "") {
  let editor: any = null;
  const tree = () => (
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <TableMetaStoreProvider>
              <Host editor={editor} />
              <SandboxEditor
                blocks={[pythonBlock]}
                initialContent={[DOUGH, { id: "py1", type: "python", props: { code, output } }] as any}
                onEditorReady={(e) => (editor = e)}
              />
            </TableMetaStoreProvider>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>
  );
  const utils = render(tree());
  await waitFor(() => expect(editor).not.toBeNull());
  utils.rerender(tree());
  await waitFor(() => expect(utils.container.querySelector('[data-test="python-run"]')).toBeTruthy());
  return { ...utils, editor };
}
const q = (c: HTMLElement, name: string) => c.querySelector(`[data-test="${name}"]`) as HTMLElement | null;
const cellTexts = (editor: any, col: number): string[] =>
  editor.getBlock("tb1").content.rows.slice(1).map((r: any) => readCellText(r.cells[col]));
const outputOf = (editor: any) => parsePythonOutput(editor.getBlock("py1").props.output);

async function runAndSend(container: HTMLElement, data: Record<string, unknown>) {
  await waitFor(() => expect((q(container, "python-run") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(q(container, "python-run")!);
  const iframe = container.querySelector("iframe") as HTMLIFrameElement;
  const posted: any[] = [];
  vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((m: any) => void posted.push(m));
  const send = (d: unknown) =>
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data: d }));
    });
  send({ type: "graphium:mcp-sandbox-ready", token: "tok" });
  send({ type: PYTHON_RESULT_TYPE, token: "tok", stdout: "", stderr: "", images: [], ...data });
  return { posted };
}

describe("枠が返す書き込みの検証", () => {
  it("穴あき配列・文字列でない値は捨てる（穴は保存で null になり、読み直すと結果ごと読めなくなる）", () => {
    const sparse = new Array(3);
    sparse[0] = "1";
    expect(parsePythonResultWrites([{ table: "T", column: "c", texts: sparse }])).toEqual([]);
    expect(parsePythonResultWrites([{ table: "T", column: "c", texts: new Array(5) }])).toEqual([]);
    expect(parsePythonResultWrites([{ table: "T", column: "c", texts: ["1", 2] }])).toEqual([]);
    expect(parsePythonResultWrites([{ table: "T", column: "c", texts: ["1", "2"] }])).toHaveLength(1);
    // 行の印が無い・形が違う保存形は読まない
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "c", texts: ["1"] }] }))).toBeNull();
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "c", texts: ["1"], rows: "x" }] }))).toBeNull();
  });
  it("引用符や \\ の多い値は、JSON にした長さで数えて上限に収める", () => {
    const heavy = Array.from({ length: 2000 }, () => '"'.repeat(100));
    // 素の長さは 20 万文字だが、JSON では約 2 倍になるので受けない
    expect(parsePythonResultWrites([{ table: "T", column: "c", texts: heavy }])).toEqual([]);
  });
});

describe("python ブロックと表", () => {
  it("表を使わないコードには、表を渡さない", async () => {
    const { container } = await mount("print(1)");
    const { posted } = await runAndSend(container, { stdout: "1" });
    expect(posted).toHaveLength(1);
    expect(posted[0]).not.toHaveProperty("tables");
  });

  it("表を使うコードには押した時点の表を渡し、読んだ表を結果に残す。表が変わると注意が出る", async () => {
    const { container, editor } = await mount('print(sum(tables["Table 1"]["質量"]))');
    const { posted } = await runAndSend(container, { stdout: "425.0", reads: ["Table 1"] });
    expect(posted[0].tables.tables[0]).toMatchObject({ name: "Table 1", rows: ["強力粉", "水"] });
    await waitFor(() => expect(outputOf(editor)?.inputs?.tables).toEqual(["Table 1"]));
    await waitFor(() => expect(q(container, "python-saved-output")).toBeTruthy());
    expect(q(container, "python-tables-stale")).toBeNull();
    // 読んだ表を書き換える
    const block = editor.getBlock("tb1");
    const rows = block.content.rows.map((r: any, i: number) =>
      i === 1 ? { ...r, cells: r.cells.map((c: any, j: number) => (j === 1 ? { ...c, content: [{ type: "text", text: "300 g", styles: {} }] } : c)) } : r,
    );
    act(() => {
      editor.updateBlock("tb1", { content: { ...block.content, rows } });
    });
    await waitFor(() => expect(q(container, "python-tables-stale")).toBeTruthy(), { timeout: 3000 });
  });

  it("書き込みは聞いてから。「書き込む」で表に入り、次の実行からは聞かずに差し替える。「やめる」で宣言が外れ、値は残る", async () => {
    const { container, editor } = await mount('tables["Table 1"]["比率"] = [100, 70]');
    await runAndSend(container, { reads: ["Table 1"], writes: [{ table: "Table 1", column: "比率", texts: ["100", "70"] }] });
    await waitFor(() => expect(q(container, "python-write-ask")).toBeTruthy());
    // 押すまでは表に入らない・残してもいない
    expect(cellTexts(editor, 2)).toEqual(["", ""]);
    expect(outputOf(editor)?.writes).toBeUndefined();
    fireEvent.click(q(container, "python-write-allow")!);
    await waitFor(() => expect(cellTexts(editor, 2)).toEqual(["100", "70"]));
    expect(outputOf(editor)?.writes).toEqual([{ tableBlockId: "tb1", column: "比率", texts: ["100", "70"], rows: ROWS2 }]);
    expect(q(container, "python-write-ask")).toBeNull();
    expect(q(container, "python-write-target")?.textContent).toContain("Table 1.比率");
    // 自分が書いた列が変わっても「表が変わっています」にはならない
    await new Promise((r) => setTimeout(r, 600));
    expect(q(container, "python-tables-stale")).toBeNull();

    // もう一度実行: 許した列は聞かずに差し替わる
    await runAndSend(container, { reads: ["Table 1"], writes: [{ table: "Table 1", column: "比率", texts: ["100", "72"] }] });
    await waitFor(() => expect(cellTexts(editor, 2)).toEqual(["100", "72"]));
    expect(q(container, "python-write-ask")).toBeNull();

    // やめる: 宣言が外れ、表の値は残る
    fireEvent.click(q(container, "python-write-stop")!);
    await waitFor(() => expect(outputOf(editor)?.writes).toBeUndefined());
    expect(q(container, "python-write-target")).toBeNull();
    expect(cellTexts(editor, 2)).toEqual(["100", "72"]);
  });

  it("「書き込まない」なら表は変わらない。例外で終わった実行の書き込みは使わない。無い列は知らせる", async () => {
    const { container, editor } = await mount('tables["Table 1"]["比率"] = [1, 2]');
    await runAndSend(container, { writes: [{ table: "Table 1", column: "比率", texts: ["1", "2"] }] });
    await waitFor(() => expect(q(container, "python-write-ask")).toBeTruthy());
    fireEvent.click(q(container, "python-write-deny")!);
    expect(q(container, "python-write-ask")).toBeNull();
    expect(cellTexts(editor, 2)).toEqual(["", ""]);

    await runAndSend(container, { error: "ValueError", writes: [{ table: "Table 1", column: "比率", texts: ["1", "2"] }] });
    await waitFor(() => expect(outputOf(editor)?.error).toBe("ValueError"));
    expect(q(container, "python-write-ask")).toBeNull();

    await runAndSend(container, { writes: [{ table: "Table 1", column: "無い列", texts: ["1"] }] });
    await waitFor(() => expect(q(container, "python-write-problem")).toBeTruthy());
    expect(q(container, "python-write-ask")).toBeNull();
  });

  it("残した書き込み（許した列）は、開き直しても宣言される（列の印と保護のため）。読むだけの表示では宣言しない", async () => {
    const output = stringifyPythonOutput({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "比率", texts: ["9", "8"], rows: ROWS2 }] });
    const { editor } = await mount("x = 1", output);
    await waitFor(() => expect(cellTexts(editor, 2)).toEqual(["9", "8"]));
  });

  it("表の行が増えたら書き込みを止める（古い値を行の位置で当て続けない・新しい行に入れた値を消さない）。実行し直すと再開する", async () => {
    const output = stringifyPythonOutput({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "比率", texts: ["9", "8"], rows: ROWS2 }] });
    const { container, editor } = await mount('tables["Table 1"]["比率"] = [1, 2, 3]', output);
    await waitFor(() => expect(cellTexts(editor, 2)).toEqual(["9", "8"]));
    // 先頭に行を足し、その行の「比率」に手で値を入れる
    const cell = (text: string) => ({ type: "tableCell", content: text ? [{ type: "text", text, styles: {} }] : [], props: {} });
    const block = editor.getBlock("tb1");
    const [header, ...body] = block.content.rows;
    act(() => {
      editor.updateBlock("tb1", { content: { ...block.content, rows: [header, { cells: [cell("塩"), cell("5 g"), cell("手入力")] }, ...body] } });
    });
    await waitFor(() => expect(q(container, "python-write-target")?.textContent).toContain("Not writing to"));
    // ホストが次に配り直しても、値はずれない・手で入れた値は残る
    await new Promise((r) => setTimeout(r, 500));
    expect(cellTexts(editor, 2)).toEqual(["手入力", "9", "8"]);
    // 実行し直すと、いまの行に合わせた値で再開する（許した列なので聞かない）
    await runAndSend(container, { writes: [{ table: "Table 1", column: "比率", texts: ["2", "100", "70"] }] });
    await waitFor(() => expect(cellTexts(editor, 2)).toEqual(["2", "100", "70"]));
    expect(q(container, "python-write-target")?.textContent).toContain("Writes to");
  });

  it("行の印が合わない書き込み（他人のノートの古い・偽の値）は、開いても表に入らない", async () => {
    const output = stringifyPythonOutput({ ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "比率", texts: ["9", "8"], rows: "2:deadbeef" }] });
    const { container, editor } = await mount("x = 1", output);
    await waitFor(() => expect(q(container, "python-write-target")?.textContent).toContain("Not writing to"));
    await new Promise((r) => setTimeout(r, 400));
    expect(cellTexts(editor, 2)).toEqual(["", ""]);
  });
});
