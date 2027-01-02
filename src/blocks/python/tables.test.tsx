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
  parsePythonResultTableWrites,
  stringifyPythonOutput,
  PYTHON_MAX_WRITE_ROWS,
  PYTHON_RESULT_TYPE,
  type PythonOutput,
} from "../../features/python-block/python";
import {
  buildPythonTablesPayload,
  planPythonTableWrites,
  planPythonWrites,
  pythonInputsDigest,
  pythonOutputColumnWrites,
  pythonWriteChips,
  tableWriteAsColumnWrites,
  pythonRowsSignature,
  pythonRowsCurrent,
  pythonWriteKey,
  pythonWritebackRequests,
  remapPythonOutputWrites,
  pythonOutputWriteTableIds,
  usesTables,
} from "./tables";
import { sortTableBlock } from "../../features/table-meta/sort-table";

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

async function mount(code: string, output = "", table: any = DOUGH) {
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
                initialContent={[table, { id: "py1", type: "python", props: { code, output } }] as any}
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
  // 結果が残っているブロックは、コードを閉じた形で始まる（result-first.test.tsx）。ここではコードの側を見るので開く
  await waitFor(() => expect(utils.container.querySelector('[data-test="python-run"], [data-test="python-open-code"]')).toBeTruthy());
  const openCode = utils.container.querySelector('[data-test="python-open-code"]');
  if (openCode) fireEvent.click(openCode);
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

// ── 表ごとの書き込み ──

const RESULT_TABLE = { table: "集計", headers: ["材料", "合計"], rows: [["強力粉", "250"], ["水", "175"], ["塩", "5"]] };

describe("表ごとの書き込み（枠の申告の検証）", () => {
  it("形・上限を確かめる: 見出しの重複・空・行の幅違い・文字列でない値・行なしは捨てる。制御文字は空白に", () => {
    const bad = [
      { table: "A", headers: ["x", "x"], rows: [["1", "2"]] },
      { table: "A", headers: ["x", " "], rows: [["1", "2"]] },
      { table: "A", headers: ["x", "y"], rows: [["1"]] },
      { table: "A", headers: ["x"], rows: [[1]] },
      { table: "A", headers: ["x"], rows: [] },
      { table: "A", headers: [], rows: [[]] },
      { table: "", headers: ["x"], rows: [["1"]] },
      { table: "A", headers: Array.from({ length: 201 }, (_, i) => `c${i}`), rows: [Array.from({ length: 201 }, () => "")] },
      { table: "A", headers: ["x"], rows: Array.from({ length: PYTHON_MAX_WRITE_ROWS + 1 }, () => [""]) },
      "bad",
    ];
    expect(parsePythonResultTableWrites(bad)).toEqual([]);
    const sparse = new Array(1);
    expect(parsePythonResultTableWrites([{ table: "A", headers: ["x"], rows: [sparse] }])).toEqual([]);
    expect(parsePythonResultTableWrites([{ table: "A", headers: [" x "], rows: [["7\n0"]] }])).toEqual([{ table: "A", headers: ["x"], rows: [["7 0"]] }]);
    // 同じ表は後のものが勝つ。200 列までは通る
    expect(parsePythonResultTableWrites([{ ...RESULT_TABLE }, { ...RESULT_TABLE, rows: [["a", "1"]] }])).toEqual([{ ...RESULT_TABLE, rows: [["a", "1"]] }]);
    const wide = Array.from({ length: 200 }, (_, i) => `c${i}`);
    expect(parsePythonResultTableWrites([{ table: "W", headers: wide, rows: [wide.map(() => "1")] }])).toHaveLength(1);
  });

  it("合計の文字数は、列ごとの書き込みと合わせて上限に収める（結果の取り込み口）", () => {
    const heavyRow = Array.from({ length: 2 }, () => '"'.repeat(1500));
    const rows = Array.from({ length: 80 }, () => heavyRow);
    expect(parsePythonResultTableWrites([{ table: "A", headers: ["x", "y"], rows }])).toEqual([]);
    const parsed = parsePythonResult(
      { type: PYTHON_RESULT_TYPE, token: "tok", tableWrites: [RESULT_TABLE, { table: "壊れ", headers: ["x"], rows: [[1]] }] },
      "tok",
    )!;
    expect(parsed.tableWrites).toEqual([RESULT_TABLE]);
  });

  it("保存形（output.tableWrites）は任意。形が違えば output ごと読まない", () => {
    const ok = { ...OUTPUT, tableWrites: [{ tableBlockId: "tb1", headers: ["材料", "合計"], rows: [["水", "1"]] }] };
    expect(parsePythonOutput(JSON.stringify(ok))?.tableWrites).toEqual(ok.tableWrites);
    expect(parsePythonOutput(JSON.stringify(OUTPUT))).not.toHaveProperty("tableWrites");
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, tableWrites: [{ tableBlockId: "tb1", headers: ["a", "a"], rows: [["1", "2"]] }] }))).toBeNull();
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, tableWrites: [{ tableBlockId: "tb1", headers: ["a"], rows: [["1", "2"]] }] }))).toBeNull();
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, tableWrites: [{ tableBlockId: "a b", headers: ["a"], rows: [["1"]] }] }))).toBeNull();
    const dup = { tableBlockId: "tb1", headers: ["a"], rows: [["1"]] };
    expect(parsePythonOutput(JSON.stringify({ ...OUTPUT, tableWrites: [dup, dup] }))).toBeNull();
  });
});

describe("表ごとの書き込みの守り", () => {
  it("総セル数の上限: 共有した巨大な配列を何度並べても、走査の前に弾く", () => {
    const headers = Array.from({ length: 200 }, (_, i) => `c${i}`);
    const row = headers.map(() => "");
    const rows = new Array(50_000).fill(row);
    const t0 = Date.now();
    const out = parsePythonResultTableWrites(Array.from({ length: 80 }, (_, i) => ({ table: `T${i}`, headers, rows })));
    expect(out).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("表名は trim して扱う。組み込みの名前は新しい表にしない", () => {
    expect(parsePythonResultTableWrites([{ table: " 集計 ", headers: ["x"], rows: [["1"]] }])[0].table).toBe("集計");
    const plan = planPythonTableWrites({
      tableWrites: ["__proto__", "constructor", "prototype"].map((table) => ({ table, headers: ["x"], rows: [["1"]] })),
      tables: [],
      approved: [],
    });
    expect(plan.pending).toEqual([]);
    expect(plan.problems.map((p) => p.reason)).toEqual(["reservedName", "reservedName", "reservedName"]);
  });
});

describe("表ごとの書き込みの振り分け", () => {
  const dataTable: TableText = { name: "測定", blockId: "dt1", kind: "dataTable", headers: ["t"], rows: [["0"]], columns: new Map(), sourceHeaders: ["t"] };

  it("表がある → 許していなければ聞く／許した表は差し替え。表が無ければ「新しい表」として聞く。データ表は書けない", () => {
    const tables = [...textsOf([DOUGH]), dataTable];
    const plan = planPythonTableWrites({
      tableWrites: [
        { table: "Table 1", headers: ["a"], rows: [["1"]] },
        { table: "新しい表", headers: ["b"], rows: [["2"]] },
        { table: "測定", headers: ["c"], rows: [["3"]] },
      ],
      tables,
      approved: [],
    });
    expect(plan.pending).toEqual([
      { table: "Table 1", headers: ["a"], rows: [["1"]], tableBlockId: "tb1" },
      { table: "新しい表", headers: ["b"], rows: [["2"]], tableBlockId: null },
    ]);
    expect(plan.problems).toEqual([{ table: "測定", reason: "dataTable" }]);
    expect(plan.approved).toEqual([]);

    const again = planPythonTableWrites({
      tableWrites: [{ table: "Table 1", headers: ["a"], rows: [["9"]] }],
      tables,
      approved: [{ tableBlockId: "tb1", headers: ["old"], rows: [["x"]] }],
    });
    expect(again.pending).toEqual([]);
    expect(again.approved).toEqual([{ tableBlockId: "tb1", headers: ["a"], rows: [["9"]] }]);
    expect(again.replaced).toEqual(again.approved);
  });

  it("全列を列ごとの書き込みに開く（行の構成の印は置き換えたあとの表のもの）。1 列目も同じ印（並べ替えで止まる）", () => {
    const w = { tableBlockId: "tb1", headers: ["材料", "合計"], rows: [["強力粉", "250"], ["水", "175"]] };
    const cols = tableWriteAsColumnWrites(w);
    expect(cols.map((c) => c.column)).toEqual(["材料", "合計"]);
    expect(cols[1]).toEqual({ tableBlockId: "tb1", column: "合計", texts: ["250", "175"], rows: pythonRowsSignature({ headers: w.headers, rows: w.rows }, null) });
    expect(cols[0].rows).toBe(cols[1].rows);
    expect(pythonOutputColumnWrites({ writes: [{ tableBlockId: "tb2", column: "z", texts: [], rows: "0:" }], tableWrites: [w] })).toHaveLength(3);
    // 表の行が結果と合わなくなったら止める
    const now = new Map(cols.map((c) => [pythonWriteKey(c), c.rows]));
    expect(pythonWritebackRequests("b", cols, {}, now).requests).toHaveLength(2);
    now.set(pythonWriteKey(cols[1]), "3:aaaaaaaa");
    expect(pythonWritebackRequests("b", cols, {}, now).paused.map((p) => p.column)).toEqual(["合計"]);
  });

  it("書き込み先のチップ: 表ごとは 1 個、同じ表の列が 3 列以上なら 1 個にまとめ、2 列以下は 1 列 1 個", () => {
    const col = (tableBlockId: string, column: string) => ({ tableBlockId, column, texts: [], rows: "0:" });
    const chips = pythonWriteChips(
      [col("t1", "a"), col("t1", "b"), col("t2", "x"), col("t1", "c"), col("t2", "y")],
      [{ tableBlockId: "t3", headers: ["p", "q"], rows: [["1", "2"]] }],
    );
    expect(chips.map((c) => [c.kind, c.tableBlockId, c.columns])).toEqual([
      ["columns", "t1", ["a", "b", "c"]],
      ["column", "t2", ["x"]],
      ["column", "t2", ["y"]],
      ["table", "t3", ["p", "q"]],
    ]);
  });

  it("複製・テンプレートでは、表ごとの書き込み先も付け替える", () => {
    const raw = stringifyPythonOutput({ ...OUTPUT, tableWrites: [{ tableBlockId: "tb1", headers: ["a"], rows: [["1"]] }] });
    expect(pythonOutputWriteTableIds(raw)).toEqual(["tb1"]);
    expect(remapPythonOutputWrites(raw, new Map([["other", "x"]]))).toBeNull();
    const next = remapPythonOutputWrites(raw, new Map([["tb1", "tb1-copy"]]));
    expect(parsePythonOutput(next)?.tableWrites).toEqual([{ tableBlockId: "tb1-copy", headers: ["a"], rows: [["1"]] }]);
    const blocks = [{ id: "p", type: "python", props: { code: "", output: raw }, children: [] }];
    remapCalcTargetsInBlocks(blocks, new Map([["tb1", "tb1-copy"]]));
    expect(parsePythonOutput(blocks[0].props.output)?.tableWrites?.[0].tableBlockId).toBe("tb1-copy");
  });
});

const gridOf = (editor: any, id: string): string[][] =>
  editor.getBlock(id).content.rows.map((r: any) => r.cells.map((c: any) => readCellText(c)));

const T1_RESULT = { ...RESULT_TABLE, table: "Table 1" };

describe("python ブロックと表ごとの書き込み", () => {
  it("既存の表: 聞いてから置き換える。次の実行からは聞かずに差し替え、行数が変わっても入る。チップは 1 個", async () => {
    const { container, editor } = await mount('tables["Table 1"] = df');
    await runAndSend(container, { tableWrites: [T1_RESULT] });
    await waitFor(() => expect(q(container, "python-table-write-ask")).toBeTruthy());
    expect(q(container, "python-table-write-ask")!.textContent).toContain("3");
    // 押すまでは表も保存形も変わらない
    expect(gridOf(editor, "tb1")[0]).toEqual(["材料", "質量", "比率"]);
    expect(outputOf(editor)?.tableWrites).toBeUndefined();
    fireEvent.click(q(container, "python-write-allow")!);
    await waitFor(() => expect(gridOf(editor, "tb1")).toEqual([["材料", "合計"], ["強力粉", "250"], ["水", "175"], ["塩", "5"]]));
    expect(outputOf(editor)?.tableWrites).toEqual([{ tableBlockId: "tb1", headers: ["材料", "合計"], rows: RESULT_TABLE.rows }]);
    expect(container.querySelectorAll('[data-test="python-write-target"]')).toHaveLength(1);
    expect(q(container, "python-write-target")?.textContent).toContain("whole table");
    await new Promise((r) => setTimeout(r, 500));
    expect(gridOf(editor, "tb1")).toHaveLength(4);

    // もう一度実行: 聞かずに、行数の違う結果で置き換わる
    await runAndSend(container, { tableWrites: [{ ...T1_RESULT, rows: [["水", "1"], ["塩", "2"]] }] });
    await waitFor(() => expect(gridOf(editor, "tb1")).toEqual([["材料", "合計"], ["水", "1"], ["塩", "2"]]));
    expect(q(container, "python-table-write-ask")).toBeNull();

    // やめる: 表の中身は残る
    fireEvent.click(q(container, "python-write-stop")!);
    await waitFor(() => expect(outputOf(editor)?.tableWrites).toBeUndefined());
    expect(gridOf(editor, "tb1")).toHaveLength(3);
  });

  it("「書き込まない」なら表は変わらない。例外で終わった実行・データ表宛ては書かない", async () => {
    const { container, editor } = await mount('tables["Table 1"] = df');
    await runAndSend(container, { tableWrites: [T1_RESULT] });
    await waitFor(() => expect(q(container, "python-table-write-ask")).toBeTruthy());
    fireEvent.click(q(container, "python-write-deny")!);
    expect(q(container, "python-table-write-ask")).toBeNull();
    expect(gridOf(editor, "tb1")[0]).toEqual(["材料", "質量", "比率"]);
    await runAndSend(container, { error: "ValueError", tableWrites: [T1_RESULT] });
    await waitFor(() => expect(outputOf(editor)?.error).toBe("ValueError"));
    expect(q(container, "python-table-write-ask")).toBeNull();
  });

  it("表が無い名前: 「新しい表として下に置く」を聞き、許すとブロックの直後に表ができて名前が付く。次の実行からはその表を差し替える", async () => {
    const { container, editor } = await mount('tables["集計"] = df');
    await runAndSend(container, { tableWrites: [RESULT_TABLE] });
    await waitFor(() => expect(q(container, "python-table-write-ask")).toBeTruthy());
    expect(q(container, "python-table-write-ask")!.textContent).toContain("new table");
    fireEvent.click(q(container, "python-write-allow")!);
    await waitFor(() => expect(outputOf(editor)?.tableWrites).toHaveLength(1));
    const written = outputOf(editor)!.tableWrites![0];
    const ids = editor.document.map((b: any) => b.id);
    expect(ids.indexOf(written.tableBlockId)).toBe(ids.indexOf("py1") + 1);
    expect(gridOf(editor, written.tableBlockId)).toEqual([["材料", "合計"], ...RESULT_TABLE.rows]);
    // 元の表には触らない
    expect(gridOf(editor, "tb1")[0]).toEqual(["材料", "質量", "比率"]);
    await waitFor(() => expect(q(container, "python-write-target")?.textContent).toContain("集計"));

    await runAndSend(container, { tableWrites: [{ ...RESULT_TABLE, rows: [["水", "9"]] }] });
    await waitFor(() => expect(gridOf(editor, written.tableBlockId)).toEqual([["材料", "合計"], ["水", "9"]]));
    expect(q(container, "python-table-write-ask")).toBeNull();
  });

  it("手で行を足すなど、表が結果と合わなくなったら止めて知らせる。実行し直すと再開する", async () => {
    // 保存された結果は 3 行・いまの表は 2 行（合わない）: 開いても中身は置き換えず、止まる
    const output = stringifyPythonOutput({ ...OUTPUT, tableWrites: [{ tableBlockId: "tb1", headers: ["材料", "合計"], rows: RESULT_TABLE.rows }] });
    const { container, editor } = await mount('tables["Table 1"] = df', output);
    await waitFor(() => expect(q(container, "python-write-target")?.textContent).toContain("Not writing to"));
    expect(gridOf(editor, "tb1")[0]).toEqual(["材料", "質量", "比率"]);
    await runAndSend(container, { tableWrites: [T1_RESULT] });
    await waitFor(() => expect(gridOf(editor, "tb1")).toEqual([["材料", "合計"], ...RESULT_TABLE.rows]));
    await waitFor(() => expect(q(container, "python-write-target")?.textContent).toContain("Writes to"));
    // 行を足す
    const cell = (text: string) => ({ type: "tableCell", content: text ? [{ type: "text", text, styles: {} }] : [], props: {} });
    const block = editor.getBlock("tb1");
    act(() => {
      editor.updateBlock("tb1", { content: { ...block.content, rows: [...block.content.rows, { cells: [cell("砂糖"), cell("9")] }] } });
    });
    await waitFor(() => expect(q(container, "python-write-target")?.textContent).toContain("Not writing to"));
    await new Promise((r) => setTimeout(r, 500));
    expect(gridOf(editor, "tb1")[4]).toEqual(["砂糖", "9"]);
  });

  it("同じ表の列ごとの書き込みが 3 列以上ならチップは 1 個にまとまり、× で全部止まる", async () => {
    const sig = (column: string) => pythonRowsSignature({ headers: ["材料", "質量", "比率"], rows: [["強力粉"], ["水"]] }, column);
    const write = (column: string) => ({ tableBlockId: "tb1", column, texts: column === "材料" ? ["強力粉", "水"] : ["1", "2"], rows: sig(column) });
    const output = stringifyPythonOutput({ ...OUTPUT, writes: [write("材料"), write("質量"), write("比率")] });
    const { container, editor } = await mount("x = 1", output);
    await waitFor(() => expect(container.querySelectorAll('[data-test="python-write-target"]')).toHaveLength(1));
    expect(q(container, "python-write-target")?.textContent).toContain("3 columns");
    fireEvent.click(q(container, "python-write-stop")!);
    await waitFor(() => expect(outputOf(editor)?.writes).toBeUndefined());
  });

  it("新しい表を置く直前に同じ名前の表（自動名も）があれば、置かずに知らせる", async () => {
    const { container, editor } = await mount('tables["Table 2"] = df');
    await runAndSend(container, { tableWrites: [{ ...RESULT_TABLE, table: "Table 2" }] });
    await waitFor(() => expect(q(container, "python-table-write-ask")).toBeTruthy());
    // 聞いている間に別の表ができ、その自動名が「Table 2」になった
    const block = editor.getBlock("tb1");
    act(() => {
      editor.insertBlocks([{ type: "table", content: block.content }], "tb1", "after");
    });
    const before = editor.document.length;
    fireEvent.click(q(container, "python-write-allow")!);
    await waitFor(() => expect(q(container, "python-write-problem")).toBeTruthy());
    expect(editor.document).toHaveLength(before);
    expect(outputOf(editor)?.tableWrites).toBeUndefined();
  });

  it("新しい表を 2 つ順に許すと、コードで頼んだ順（予実 → 提出用）にブロックの下へ並ぶ", async () => {
    const { container, editor } = await mount('tables["予実"] = df1\ntables["提出用"] = df2');
    await runAndSend(container, { tableWrites: [{ ...RESULT_TABLE, table: "予実" }, { ...RESULT_TABLE, table: "提出用" }] });
    await waitFor(() => expect(container.querySelectorAll('[data-test="python-table-write-ask"]')).toHaveLength(2));
    const allowFirst = () => (container.querySelector('[data-test="python-table-write-ask"] [data-test="python-write-allow"]') as HTMLElement);
    fireEvent.click(allowFirst());
    await waitFor(() => expect(outputOf(editor)?.tableWrites).toHaveLength(1));
    fireEvent.click(allowFirst());
    await waitFor(() => expect(outputOf(editor)?.tableWrites).toHaveLength(2));
    const written = outputOf(editor)!.tableWrites!.map((w) => w.tableBlockId);
    const ids = editor.document.map((b: any) => b.id);
    expect(ids.slice(ids.indexOf("py1") + 1, ids.indexOf("py1") + 3)).toEqual(written);
  });
});

// 1 列目に同じ値が続く表。行を区別するには 2 列目以降も要る
const REPEATED = tableBlock("tb1", [
  ["試料", "T", "比率"],
  ["A", "300", ""],
  ["A", "400", ""],
  ["B", "300", ""],
]);

describe("行の構成の印（1 列目だけでは区別できない表）", () => {
  const table = (rows: string[][], headers = ["試料", "T", "k"]) => ({ headers, rows });
  const rows = [["A", "300", "1"], ["A", "400", "2"], ["B", "300", "3"]];
  const swapped = [rows[1], rows[0], rows[2]];

  it("1 列目で区別できる表は、今と同じ形の印", () => {
    expect(pythonRowsSignature(table([["A", "1", "x"], ["B", "1", "y"]]), "k")).toMatch(/^2:[0-9a-f]{8}$/);
    // 空・1 行
    expect(pythonRowsSignature(table([]), "k")).toMatch(/^0:[0-9a-f]{8}$/);
    expect(pythonRowsSignature(table([["Ａ　全角", "1", ""]]), "k")).toMatch(/^1:[0-9a-f]{8}$/);
  });

  it("区別できないときは、書き込み先でない列を足して、並べ替えで印が変わる", () => {
    const sig = pythonRowsSignature(table(rows), "k");
    expect(sig).toMatch(/^3:[0-9a-f]{8}:\["試料","T"\]$/);
    expect(pythonRowsSignature(table(swapped), "k")).not.toBe(sig);
    // 書き込み先の値は印に入らない
    expect(pythonRowsSignature(table(rows.map((r) => [r[0], r[1], "9"])), "k")).toBe(sig);
    expect(pythonRowsCurrent(table(rows), "k", sig)).toBe(sig);
    expect(pythonRowsCurrent(table(swapped), "k", sig)).not.toBe(sig);
    // 名前の列が無くなっていれば不一致
    expect(pythonRowsCurrent(table(rows, ["試料", "温度", "k"]), "k", sig)).not.toBe(sig);
    // 残した結果の形として読める
    const output = { ...OUTPUT, writes: [{ tableBlockId: "tb1", column: "k", texts: ["1"], rows: sig }] };
    expect(parsePythonOutput(stringifyPythonOutput(output))?.writes?.[0].rows).toBe(sig);
  });

  it("1 列目そのものへ書くときも、ほかの列で並べ替えが分かる。古い形の印は今までどおり", () => {
    const sig = pythonRowsSignature(table(rows), "試料");
    expect(pythonRowsCurrent(table(rows), "試料", sig)).toBe(sig);
    expect(pythonRowsCurrent(table(swapped), "試料", sig)).not.toBe(sig);
    expect(pythonRowsCurrent(table(swapped), "試料", "3:")).toBe("3:");
    // 古い版の印（1 列目のハッシュ）は、区別できない表でも同じ照合
    const old = pythonRowsSignature(table([["A"], ["B"]], ["試料"]), "k");
    expect(pythonRowsCurrent(table([["A", "1", "2"], ["B", "3", "4"]]), "k", old)).toBe(old);
  });

  it("同じ実行が書くほかの列・計算ブロックが書く列は使わない", () => {
    const tables = textsOf([REPEATED]);
    const plan = planPythonWrites({
      writes: [
        { table: "Table 1", column: "比率", texts: ["1", "2", "3"] },
        { table: "Table 1", column: "T", texts: ["1", "2", "3"] },
      ],
      tables,
      approved: [],
    });
    expect(plan.pending.map((p) => p.rows.includes('"T"'))).toEqual([false, false]);
    const calc = planPythonWrites({
      writes: [{ table: "Table 1", column: "比率", texts: ["1", "2", "3"] }],
      tables,
      approved: [],
      declarations: { c1: [{ tableBlockId: "tb1", column: "T" }] },
    });
    expect(calc.pending[0].rows).not.toContain('"T"');
  });

  it("中身がすべて同じ行は、区別できないことでは止めない", () => {
    const same = table([["A", "1", ""], ["A", "1", ""]]);
    const sig = pythonRowsSignature(same, "k");
    expect(pythonRowsCurrent(same, "k", sig)).toBe(sig);
  });

  it("表ごとの書き込みは、書いた直後は止まらず、並べ替えると 1 列目も含めて止まる", () => {
    for (const data of [rows, [["A", "1", "2"], ["B", "3", "4"], ["C", "5", "6"]]]) {
      const writes = tableWriteAsColumnWrites({ tableBlockId: "tb1", headers: ["試料", "T", "k"], rows: data });
      const current = (r: string[][]) => new Map(writes.map((x) => [pythonWriteKey(x), pythonRowsCurrent(table(r), x.column, x.rows)!]));
      expect(pythonWritebackRequests("py1", writes, null, current(data)).paused).toEqual([]);
      expect(pythonWritebackRequests("py1", writes, null, current([data[1], data[0], data[2]])).paused).toHaveLength(3);
    }
  });

  it("実際の並べ替えのあと、書き込みは止まり、値は元の行に付いたまま", async () => {
    const { container, editor } = await mount('tables["Table 1"]["比率"] = [1, 2, 3]', "", REPEATED);
    await runAndSend(container, { writes: [{ table: "Table 1", column: "比率", texts: ["1", "2", "3"] }] });
    await waitFor(() => expect(q(container, "python-write-ask")).toBeTruthy());
    fireEvent.click(q(container, "python-write-allow")!);
    await waitFor(() => expect(cellTexts(editor, 2)).toEqual(["1", "2", "3"]));
    const live = q(container, "python-write-target")!.textContent;
    act(() => sortTableBlock(editor, "tb1", 1, "desc"));
    await waitFor(() => expect(q(container, "python-write-target")!.textContent).not.toBe(live));
    expect([cellTexts(editor, 0), cellTexts(editor, 1), cellTexts(editor, 2)]).toEqual([
      ["A", "A", "B"],
      ["400", "300", "300"],
      ["2", "1", "3"],
    ]);
  });
});
