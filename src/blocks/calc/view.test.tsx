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
import { __setCalcShelfProviderForTest } from "./shelf-store";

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
  }, []);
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
    // 借りた名前は、ブロックの下の「この計算の流れ」に出る（見出しの「上から」はやめた）
    await waitFor(() => expect(block(container, 1).querySelector("[data-calc-lineage]")?.textContent).toContain("D"));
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
  it("ふだんは数式の見た目で、編集を押すと式の欄に替わる", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(el().querySelector("[data-calc-math]")?.textContent).toContain("重さ"));
    expect(formulasShown(el())).toBe(false);
    fireEvent.click(el().querySelector('[data-test="calc-edit-btn"]')!);
    expect(formulasShown(el())).toBe(true);
    expect(el().querySelector("[data-calc-math]")).toBeNull();
  });

  it("1 つの値は式の右に出し、下の表には重ねて出さない", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ\nE = D * 3 # 三倍")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(el().querySelector("[data-calc-math]")?.textContent).toContain("= 6 g"));
    // 数だけの行（D = 2 g）は、答えを並べない
    expect(el().querySelector("[data-calc-math]")!.textContent).not.toContain("= 2 g");
    // 下の表（定数の並び）には出さない。表に出すものが無ければ、空の案内も出さない
    const below = () => [...el().children].filter((c) => !c.matches("[data-calc-formulas], [data-calc-math]")).map((c) => c.textContent).join("");
    expect(below()).not.toContain("三倍");
    expect(el().querySelector("[data-calc-table]")).toBeNull();
    // 式の欄を開くと、今までどおり下に値が並ぶ
    fireEvent.click(el().querySelector('[data-test="calc-edit-btn"]')!);
    await waitFor(() => expect(below()).toContain("三倍"));
  });

  it("数式の行を押すと、式の欄が開く", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ\nE = D * 3")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(el().querySelectorAll("[data-calc-line]").length).toBe(2));
    fireEvent.click(el().querySelectorAll("[data-calc-line]")[1]);
    expect(formulasShown(el())).toBe(true);
  });

  it("読むだけの画面では、数式の行は押せない", async () => {
    const saved = { results: JSON.stringify([{ kind: "value", text: "2 g" }]) };
    const { container } = mount([calc("a", "D = 2 g # 重さ", saved)], { editable: false });
    const el = () => block(container, 0);
    await waitFor(() => expect(el().querySelector("[data-calc-math]")).toBeTruthy());
    expect(el().querySelector("[data-calc-line]")).toBeNull();
  });

  it("配列の行は、表から読んだだけの列でも、表に出る", async () => {
    const table = { id: "t", type: "table", content: { type: "tableContent", headerRows: 1, rows: [{ cells: ["T (K)", "a"] }, { cells: ["298", "1.3"] }, { cells: ["373", "1.1"] }] } };
    const { container } = mount([table, calc("a", 'T = col("Table 1","T (K)") * 1 K\na = col("Table 1","a")')]);
    const columns = () => block(container, 0).querySelectorAll("[data-calc-table] thead th").length;
    await waitFor(() => expect(columns()).toBe(2));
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
    // 数式の見た目も作らない（式を読み解くのは、評価してよいノートだけ）
    expect(block(container, 0).querySelector("[data-calc-math]")).toBeNull();
  });
});

describe("定義の棚", () => {
  /** メモリの上の保存先。data は保存されたファイルの中身 */
  const memory = (definitions: { kind: string; name: string; source: string; addedAt: string }[]) => {
    const state = { data: { version: 1, definitions } as unknown };
    __setCalcShelfProviderForTest({
      readAppData: async () => state.data,
      writeAppData: async (_key, data) => {
        state.data = data;
      },
      listAppDataKeys: async () => ["calc-definitions"],
    });
    return state;
  };
  afterEach(() => __setCalcShelfProviderForTest(null));
  const openShelf = async (el: () => HTMLElement) => {
    await waitFor(() => expect(el().querySelector('[data-test="calc-edit-btn"]')).toBeTruthy());
    if (!formulasShown(el())) fireEvent.click(el().querySelector('[data-test="calc-edit-btn"]')!);
    await waitFor(() => expect(el().querySelector('[data-test="calc-shelf-btn"]')).toBeTruthy());
    fireEvent.click(el().querySelector('[data-test="calc-shelf-btn"]')!);
    await waitFor(() => expect(document.querySelector('[data-test="calc-shelf"]')).toBeTruthy());
  };

  it("この計算の式を、1 行ずつ棚に置ける", async () => {
    const state = memory([]);
    const { container } = mount([calc("a", "R = 8.314 J/(mol K) # 気体定数\n3 * R")]);
    await openShelf(() => block(container, 0));
    const place = () => document.querySelectorAll('[data-test="calc-shelf-place"]');
    await waitFor(() => expect(place().length).toBe(1));
    fireEvent.click(place()[0]);
    await waitFor(() => expect((state.data as any).definitions).toHaveLength(1));
    expect((state.data as any).definitions[0]).toMatchObject({ name: "R", kind: "line", source: "R = 8.314 J/(mol K) # 気体定数" });
    // 置いたあとは、置くボタンが消えて一覧に並ぶ
    await waitFor(() => expect(place().length).toBe(0));
    expect(document.querySelectorAll('[data-test="calc-shelf-copy"]').length).toBe(1);
  });

  it("棚の定義を押すと、式の欄に写る。棚とのつながりは残さない", async () => {
    memory([{ name: "R", kind: "line", source: "R = 8.314 J/(mol K) # 気体定数", addedAt: "2026-12-22T00:00:00.000Z" }]);
    const { container } = mount([calc("a", "n = 2 mol")]);
    await openShelf(() => block(container, 0));
    await waitFor(() => expect(document.querySelector('[data-test="calc-shelf-copy"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-test="calc-shelf-copy"]')!);
    await waitFor(() => expect(editor.getBlock("a").props.source.split("\n").sort()).toEqual(["R = 8.314 J/(mol K) # 気体定数", "n = 2 mol"]));
    expect(document.querySelector('[data-test="calc-shelf"]')).toBeNull();
    // ブロックに足すのは式の文字だけ
    expect(Object.keys(editor.getBlock("a").props).sort()).toEqual(["name", "results", "scope", "source", "targets"]);
  });

  it("名前のある計算は、まるごと置ける。写すと全部の行が入る", async () => {
    const state = memory([]);
    const { container } = mount([calc("a", "flour = 500 g\nwater = flour * 0.68", { name: "配合" }), calc("b", "")]);
    await openShelf(() => block(container, 0));
    await waitFor(() => expect(document.querySelector('[data-test="calc-shelf-place-block"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-test="calc-shelf-place-block"]')!);
    await waitFor(() => expect((state.data as any).definitions[0]).toMatchObject({ kind: "block", name: "配合", source: "flour = 500 g\nwater = flour * 0.68" }));
    fireEvent.click(block(container, 0).querySelector('[data-test="calc-shelf-btn"]')!);
    // 別の（空の）計算へ写す
    await openShelf(() => block(container, 1));
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-test="calc-shelf-copy"]')];
    await waitFor(() => expect(rows().some((r) => r.textContent?.includes("配合"))).toBe(true));
    fireEvent.click(rows().find((r) => r.textContent?.includes("配合"))!);
    await waitFor(() => expect(editor.getBlock("b").props.source).toBe("flour = 500 g\nwater = flour * 0.68"));
  });

  it("名前の無い計算は、名前を付ければまるごと置けると案内する", async () => {
    memory([]);
    const { container } = mount([calc("a", "flour = 500 g\nwater = flour * 0.68")]);
    await openShelf(() => block(container, 0));
    await waitFor(() => expect(document.querySelectorAll('[data-test="calc-shelf-place"]').length).toBe(2));
    expect(document.querySelector('[data-test="calc-shelf-place-block"]')).toBeNull();
    expect(document.querySelector('[data-test="calc-shelf"]')!.textContent).toContain("Give the calculation a name");
  });

  it("保存先が棚を持てないときは、入口を出さない", async () => {
    __setCalcShelfProviderForTest({});
    const { container } = mount([calc("a", "")]);
    await waitFor(() => expect(block(container, 0)).toBeTruthy());
    expect(formulasShown(block(container, 0))).toBe(true);
    expect(block(container, 0).querySelector('[data-test="calc-shelf-btn"]')).toBeNull();
  });
});
