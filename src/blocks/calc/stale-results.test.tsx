// @vitest-environment jsdom
// 評価に失敗したとき、前の入力の答えと書き戻しの宣言を残さない。外から届いた答えは消さない

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider, useTableMetaStore } from "../../features/table-meta/store";
import { DiagramAutoLoadContext } from "../diagram/auto-load";
import { calcBlock } from "./index";
import { publishTableColumns } from "./table-scope";
import { __resetCalcEvalForTest } from "./eval-client";
import { toWireView, type CalcEvalRequest } from "./eval-wire";
import { loadMathJs } from "./mathjs-loader";
import { buildCalcView } from "./table-view";
import { calcInputsChanged, noteCalcInputs, readCalcInputs, unseenCalcInputs } from "./stale-results";

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 15_000 });

// 本物の Worker は、mathjs の読み込みが終わってから式を受け取る（読み込みは計算の時間に数えない）。
// 代役でも、先に読み込んでおく
beforeAll(() => loadMathJs(), 60_000);

class FakeWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  constructor() {
    setTimeout(() => this.send({ type: "ready" }), 0);
  }
  send(data: unknown) {
    if (!this.terminated) this.onmessage?.({ data: structuredClone(data) });
  }
  postMessage(request: CalcEvalRequest) {
    const req = structuredClone(request);
    void buildCalcView(req.source, req.tables, req.rowNames, req.options).then((v) => this.send({ type: "result", id: req.id, view: toWireView(v) }));
  }
  terminate() {
    this.terminated = true;
  }
}

/** ここから先の評価をすべて失敗させる */
function breakWorker() {
  __resetCalcEvalForTest();
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        throw new Error("offline");
      }
    },
  );
}

afterEach(() => {
  cleanup();
  __resetCalcEvalForTest();
  vi.unstubAllGlobals();
});

let editor: any;
let store: ReturnType<typeof useTableMetaStore>;
function Host({ blocks }: { blocks: any[] }) {
  const s = useTableMetaStore();
  store = s;
  useEffect(() => {
    publishTableColumns(editor, s);
    return editor?.onEditorContentChange?.(() => publishTableColumns(editor, s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <SandboxEditor blocks={[calcBlock]} initialContent={blocks} onEditorReady={(e: any) => (editor = e)} />;
}
const mount = (blocks: any[]) =>
  render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <TableMetaStoreProvider>
              <DiagramAutoLoadContext.Provider value={true}>
                <Host blocks={blocks} />
              </DiagramAutoLoadContext.Provider>
            </TableMetaStoreProvider>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );

const calc = (id: string, source: string, props: Record<string, string> = {}) => ({ id, type: "calc", props: { source, scope: "note", ...props } });
const results = (id: string): string => editor.getBlock(id).props.results;
const tableBlock = (a: string) => ({
  id: "t",
  type: "table",
  content: { type: "tableContent", headerRows: 1, rows: [{ cells: ["a", "b"] }, { cells: [a, ""] }] },
});
const settle = () => act(() => new Promise((r) => setTimeout(r, 600)));
/** 配られた表の名前（表示の言語で変わる） */
const tableName = async () => {
  await waitFor(() => expect(Object.keys(store.tableBlockIds ?? {})).toHaveLength(1));
  return Object.keys(store.tableBlockIds!)[0];
};

it("表の値を直して結果が変わったあと、⌘Z 1 回で直す前の値へ戻り、結果も追従する", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  mount([tableBlock("3"), calc("c", "")]);
  const source = `x = col("${await tableName()}", "a")`;
  act(() => void editor.updateBlock("c", { props: { source } }));
  await waitFor(() => expect(results("c")).toContain("3"));
  await settle();
  const cell = (): string => editor.getBlock("t").content.rows[1].cells[0].content.map((c: any) => c.text).join("");
  act(() => {
    const view = editor._tiptapEditor.view;
    view.state.doc.descendants((node: any, pos: number) => {
      if (node.isText && node.text === "3") view.dispatch(view.state.tr.insertText("7", pos + 1));
    });
  });
  await waitFor(() => expect(results("c")).toContain("37"));
  await settle();
  act(() => void editor.undo());
  expect(cell()).toBe("3");
  await waitFor(() => expect(results("c")).not.toContain("37"));
  expect(results("c")).toContain("3");
});

describe("評価に失敗したとき", () => {
  it("上の計算を直したあとは、下の前の答えを残さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([calc("a", "D = 2"), calc("b", "y = D * 3")]);
    await waitFor(() => expect(results("b")).toContain('"6"'));
    breakWorker();
    act(() => void editor.updateBlock("a", { props: { source: "D = 5" } }));
    await waitFor(() => expect(results("b")).toBe("[]"));
  });

  it("読んでいる表が変わったあとは、前の答えも書き戻しの宣言も残さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([tableBlock("2"), calc("c", "")]);
    const name = await tableName();
    act(() =>
      void editor.updateBlock("c", {
        props: { source: `x = col("${name}","a") * 10`, targets: JSON.stringify({ x: { tableBlockId: "t", column: "b" } }) },
      }),
    );
    await waitFor(() => expect(results("c")).toContain("20"));
    await waitFor(() => expect(store.calcWritebacks.c).toBeTruthy());
    breakWorker();
    act(() => void editor.updateBlock("t", { content: tableBlock("7").content }));
    await waitFor(() => expect(results("c")).toBe("[]"));
    await waitFor(() => expect(store.calcWritebacks.c).toBeUndefined());
  });

  it("読んでいない表が変わっただけなら、答えは残る", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([tableBlock("2"), calc("c", "1 + 1")]);
    await tableName();
    await waitFor(() => expect(results("c")).toContain('"2"'));
    const before = results("c");
    breakWorker();
    act(() => void editor.updateBlock("t", { content: tableBlock("7").content }));
    await settle();
    expect(results("c")).toBe(before);
  });

  it("式と答えが外から一緒に届いたときは、届いた答えを消さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([calc("a", "1 + 1")]);
    await waitFor(() => expect(results("a")).toContain('"2"'));
    breakWorker();
    const incoming = JSON.stringify([{ kind: "value", text: "5" }]);
    act(() => void editor.updateBlock("a", { props: { source: "2 + 3", results: incoming } }));
    await settle();
    expect(results("a")).toBe(incoming);
  });

  it("式だけが外から変わったときは、前の答えを残さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([calc("a", "1 + 1")]);
    await waitFor(() => expect(results("a")).toContain('"2"'));
    breakWorker();
    act(() => void editor.updateBlock("a", { props: { source: "2 + 3" } }));
    await waitFor(() => expect(results("a")).toBe("[]"));
  });
});

/** 画面に出ている計算ブロックの文字（式の右の「= 答え」を含む） */
const shown = () => document.querySelector('[data-test="calc-block"]')?.textContent ?? "";
/** 取り消しの履歴が 1 手にまとまらないだけの間を空ける */
const pause = () => act(() => new Promise((r) => setTimeout(r, 700)));

/** 表を読む計算を置き、表を 2 から 7 へ直して答えが 70 になったところ */
async function mountAfterTableEdit() {
  vi.stubGlobal("Worker", FakeWorker);
  mount([tableBlock("2"), calc("c", "")]);
  const name = await tableName();
  act(() => void editor.updateBlock("c", { props: { source: `x = sum(col("${name}","a")) * 10` } }));
  await waitFor(() => expect(results("c")).toContain('"20"'));
  await pause();
  act(() => void editor.updateBlock("t", { content: tableBlock("7").content }));
  await waitFor(() => expect(results("c")).toContain('"70"'));
  await settle();
}

describe("結果の保存と取り消し・同期", () => {
  it("表を直したあとの取り消し 1 回で、表が戻り、画面の答えもそろう", async () => {
    await mountAfterTableEdit();
    act(() => void editor.undo());
    await waitFor(() => expect(shown()).toContain("= 20"));
    expect(shown()).not.toContain("= 70");
  });

  it("答えだけが外から届いても、画面の答えは表と合ったまま", async () => {
    await mountAfterTableEdit();
    act(() => void editor.updateBlock("c", { props: { results: results("c").replace('"70"', '"20"') } }));
    await settle();
    expect(shown()).toContain("= 70");
    expect(shown()).not.toContain("= 20");
  });

  it("式を直したあとの取り消し 1 回で、式が戻り、画面の答えもそろう", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([calc("a", "1 + 1")]);
    await waitFor(() => expect(results("a")).toContain('"2"'));
    await pause();
    act(() => void editor.updateBlock("a", { props: { source: "2 + 3" } }));
    await waitFor(() => expect(results("a")).toContain('"5"'));
    await settle();
    act(() => void editor.undo());
    await settle();
    expect(editor.getBlock("a").props.source).toBe("1 + 1");
    expect(shown()).toContain("= 2");
  });

  it("そのあと表が変わって評価に失敗したら、前の答えを残さない", async () => {
    await mountAfterTableEdit();
    act(() => void editor.undo());
    await settle();
    breakWorker();
    act(() => void editor.updateBlock("t", { content: tableBlock("9").content }));
    await waitFor(() => expect(results("c")).toBe("[]"));
  });
});

describe("入力の変化の判定", () => {
  const tables = { 表1: { a: { values: [1] } } };
  const read = (value: number, source = 'col("表1","a")') => readCalcInputs("d", "[]", source, { 表1: { a: { values: [value] } } }, null);

  it("開いたあとに表が現れただけでは、変化にしない", () => {
    const base = unseenCalcInputs("d");
    noteCalcInputs(base, readCalcInputs("d", "[]", 'col("表1","a")', null, null));
    const now = readCalcInputs("d", "[]", 'col("表1","a")', tables, null);
    expect(calcInputsChanged(base, now)).toBe(false);
    noteCalcInputs(base, now);
    expect(calcInputsChanged(base, read(2))).toBe(true);
  });

  it("式が名前を書いていない表は数えない", () => {
    const base = unseenCalcInputs("d");
    noteCalcInputs(base, read(1, "1 + 1"));
    expect(calcInputsChanged(base, read(2, "1 + 1"))).toBe(false);
  });
});
