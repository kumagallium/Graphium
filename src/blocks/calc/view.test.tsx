// @vitest-environment jsdom
// 計算ブロックの見せ方と、ブロックの間の変数の受け渡し（実際のエディタで）

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, render, waitFor } from "@testing-library/react";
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
import { applyCalcWritebacks } from "./writeback";

// エディタと mathjs の読み込みに時間がかかる。負荷の高いときに落ちないよう長めに待つ
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 15_000 });

afterEach(cleanup);

let editor: any;
/** 実際のホスト（note-app）と同じく、本文の変更のたびに配る */
function Host({ blocks, editable }: { blocks: any[]; editable: boolean }) {
  const store = useTableMetaStore();
  useEffect(() => {
    publishTableColumns(editor, store);
    return editor?.onEditorContentChange?.(() => publishTableColumns(editor, store));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.metas]);
  useEffect(() => {
    applyCalcWritebacks(editor, store.calcWritebacks as any);
  }, [store.calcWritebacks]);
  return <SandboxEditor blocks={[calcBlock]} editable={editable} initialContent={blocks} onEditorReady={(e: any) => (editor = e)} />;
}

function mount(blocks: any[], { editable = true, autoLoad = true } = {}) {
  return render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <TableMetaStoreProvider>
              <DiagramAutoLoadContext.Provider value={autoLoad}>
                <Host blocks={blocks} editable={editable} />
              </DiagramAutoLoadContext.Provider>
            </TableMetaStoreProvider>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
}

const calc = (id: string, source: string, props: Record<string, string> = {}) => ({ id, type: "calc", props: { source, scope: "note", ...props } });
const resultsOf = (id: string): (string | undefined)[] => JSON.parse(editor.getBlock(id).props.results || "[]").map((l: any) => l.text);
const block = (c: HTMLElement, i: number) => c.querySelectorAll<HTMLElement>('[data-test="calc-block"]')[i];
const formulasShown = (el: HTMLElement) => el.querySelector<HTMLElement>("[data-calc-formulas]")!.style.display !== "none";

describe("計算ブロックの間の変数", () => {
  it("上の変数を使い、上を直すと下の結果も変わる。借りた名前を見せる", async () => {
    const { container } = mount([calc("a", "D = 2 g"), calc("b", "y = D * 3")]);
    await waitFor(() => expect(resultsOf("b")).toEqual(["6 g"]));
    expect(block(container, 1).querySelector('[data-test="calc-borrowed"]')?.textContent).toContain("D");
    editor.updateBlock("a", { props: { source: "D = 5 g" } });
    await waitFor(() => expect(resultsOf("b")).toEqual(["15 g"]));
  });

  it("並べ替えて下に回った変数は使えなくなる", async () => {
    mount([calc("a", "D = 2 g"), calc("b", "y = D * 3")]);
    await waitFor(() => expect(resultsOf("b")).toEqual(["6 g"]));
    const a = editor.getBlock("a");
    editor.removeBlocks(["a"]);
    editor.insertBlocks([a], "b", "after");
    await waitFor(() => expect(resultsOf("b")[0]).toMatch(/Undefined symbol D/));
  });

  it("scope の無い前からのブロックは、上の変数を見ず、単位の読み方も変わらない", async () => {
    mount([calc("a", "m = 5\nD = 2"), calc("old", "m = 7\nx = 3 m\ny = D", { scope: "" }), calc("c", "m2 = m")]);
    await waitFor(() => expect(resultsOf("old").slice(0, 2)).toEqual(["7", "21"]));
    expect(resultsOf("old")[2]).toMatch(/Undefined symbol D/);
    // 閉じたブロックの m = 7 は、下にも渡らない
    await waitFor(() => expect(resultsOf("c")).toEqual(["5"]));
  });
});

describe("計算ブロックの見せ方", () => {
  it("ふだんは結果だけで、編集を押すと式が出る", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(el().textContent).toContain("重さ"));
    expect(formulasShown(el())).toBe(false);
    fireEvent.click(el().querySelector('[data-test="calc-edit-btn"]')!);
    expect(formulasShown(el())).toBe(true);
  });

  it("配列の行は、表から読んだだけの列でも、はじめから表に出る。畳むのは押したときだけ", async () => {
    const table = { id: "t", type: "table", content: { type: "tableContent", headerRows: 1, rows: [{ cells: ["T (K)", "a"] }, { cells: ["298", "1.3"] }, { cells: ["373", "1.1"] }] } };
    const { container } = mount([table, calc("a", 'T = col("Table 1","T (K)") * 1 K\na = col("Table 1","a")')]);
    const columns = () => block(container, 0).querySelectorAll("[data-calc-table] thead th").length;
    await waitFor(() => expect(columns()).toBe(2));
    const fold = () => block(container, 0).querySelector<HTMLElement>("button[data-calc-ui][aria-expanded]:not([data-test])")!;
    fireEvent.click(fold());
    expect(columns()).toBe(0);
    fireEvent.click(fold());
    expect(columns()).toBe(2);
  });

  it("空のブロックは式の欄から始まる", async () => {
    const { container } = mount([calc("a", "")]);
    await waitFor(() => expect(block(container, 0)).toBeTruthy());
    expect(formulasShown(block(container, 0))).toBe(true);
  });

  it("読むだけの画面: 保存された値と同じなら表、違えば記録した値のまま見せる", async () => {
    const saved = (text: string) => ({ results: JSON.stringify([{ kind: "value", text }]) });
    const { container } = mount([calc("a", "D = 2 g # 重さ", saved("2 g")), calc("b", "E = 4 g # 別", saved("99 g"))], { editable: false });
    await waitFor(() => expect(formulasShown(block(container, 0))).toBe(false));
    await waitFor(() => expect(formulasShown(block(container, 1))).toBe(true));
    expect(block(container, 1).textContent).toContain("99 g");
  });

  it("他人のノートは、開いただけでは評価せず、式と保存された値を見せる", async () => {
    const { container } = mount([calc("a", "D = 2 g", { results: JSON.stringify([{ kind: "value", text: "2 g" }]) })], { editable: false, autoLoad: false });
    await waitFor(() => expect(block(container, 0)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 400));
    expect(formulasShown(block(container, 0))).toBe(true);
    expect(block(container, 0).querySelector('[data-test="calc-edit-btn"]')).toBeNull();
  });
});

describe("表ブロックにする", () => {
  const source = (rows: string[][]) => ({ id: "t", type: "table", content: { type: "tableContent", headerRows: 1, rows: rows.map((cells) => ({ cells })) } });
  const cellsOf = (b: any) => b.content.rows.map((r: any) => r.cells.map((c: any) => (Array.isArray(c) ? c : c.content).map((x: any) => x.text).join("")));
  const extracted = () => editor.document.find((b: any) => b.type === "table" && b.id !== "t");
  const button = (c: HTMLElement) => block(c, 0).querySelector<HTMLElement>('[data-test="calc-to-table"]');

  it("見出しに単位を書いた表ができ、値・行の増減・単位の変更に追う。2 回目は移るだけ", async () => {
    const { container } = mount([
      source([["sample", "m"], ["A", "1"], ["B", "2"]]),
      calc("a", 'w = col("Table 1","m") * 1 g  # mass\nw * 2', { name: "Weigh" }),
    ]);
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    expect(cellsOf(extracted())).toEqual([["sample", "mass (g)", "v1 (g)"], ["A", "1", "2"], ["B", "2", "4"]]);
    // 名前の無かった行には、⇥ と同じように変数名が付く
    expect(editor.getBlock("a").props.source).toContain("v1 = w * 2");

    editor.updateBlock("t", { content: source([["sample", "m"], ["A", "1"], ["B", "5"], ["C", "7"]]).content });
    await waitFor(() => expect(cellsOf(extracted())).toEqual([["sample", "mass (g)", "v1 (g)"], ["A", "1", "2"], ["B", "5", "10"], ["C", "7", "14"]]));

    // 式の単位を変えても、見出しの単位の数のまま
    editor.updateBlock("a", { props: { source: 'w = col("Table 1","m") * 1 kg  # mass\nv1 = w * 2' } });
    await waitFor(() => expect(cellsOf(extracted())[1]).toEqual(["A", "1000", "2000"]));
    // 次元が変わったら、違う量を書かずに空にする
    editor.updateBlock("a", { props: { source: 'w = col("Table 1","m") * 1 K  # mass\nv1 = w * 2' } });
    await waitFor(() => expect(cellsOf(extracted())[1]).toEqual(["A", "", ""]));

    await waitFor(() => expect(button(container)!.textContent).toBe("Go to the table block"));
    fireEvent.click(button(container)!);
    expect(editor.document.filter((b: any) => b.type === "table")).toHaveLength(2);
    editor.removeBlocks([extracted().id]);
    await waitFor(() => expect(button(container)!.textContent).toBe("Make a table block"));
  });

  it("⇥ の書き戻し先は、そのまま残る", async () => {
    const targets = JSON.stringify({ w: { tableBlockId: "t", column: "out" } });
    const { container } = mount([source([["m", "out"], ["1", ""], ["2", ""]]), calc("a", 'w = col("Table 1","m") * 3', { targets })]);
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    expect(JSON.parse(editor.getBlock("a").props.targets).w).toEqual({ tableBlockId: "t", column: "out" });
    editor.updateBlock("a", { props: { source: 'w = col("Table 1","m") * 4' } });
    await waitFor(() => expect(cellsOf(extracted())).toEqual([["m", "w"], ["1", "4"], ["2", "8"]]));
    expect(cellsOf(editor.getBlock("t"))).toEqual([["m", "out"], ["1", "4"], ["2", "8"]]);
  });
});
