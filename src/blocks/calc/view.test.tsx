// @vitest-environment jsdom
// 計算ブロックの見せ方と、ブロックの間の変数の受け渡し（実際のエディタで）

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, waitFor } from "@testing-library/react";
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
/** 式の欄の中で、数式で見せている行 */
const mathLines = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("[data-calc-formulas] [data-calc-math-line]")];
/** 式の欄の中で、式の文字のまま見せている行 */
const textLines = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>("[data-calc-formulas] .cm-line")].filter((l) => !l.querySelector("[data-calc-math-line], .cm-calc-note-line"));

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
  it("式の欄はいつも出ていて、カーソルの無い行は数式で見せる。編集のボタンは無い", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(mathLines(el())[0]?.textContent).toContain("重さ"));
    expect(textLines(el())).toEqual([]);
    expect(el().querySelector('[data-test="calc-edit-btn"]')).toBeNull();
  });

  it("1 つの値は式の右に出し、下の表には重ねて出さない", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ\nE = D * 3 # 三倍")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(el().querySelector('[data-calc-answer="1"]')?.textContent).toContain("= 6 g"));
    // 数だけの行（D = 2 g）は、答えを並べない
    await waitFor(() => expect(el().querySelector('[data-calc-answer="0"]')).toBeNull());
    // 下の表（定数の並び）には出さない。表に出すものが無ければ、空の案内も出さない
    const below = [...el().children].filter((c) => !c.matches("[data-calc-formulas], [data-calc-print]")).map((c) => c.textContent).join("");
    expect(below).not.toContain("三倍");
    expect(el().querySelector("[data-calc-table]")).toBeNull();
  });

  it("数式の行を押すと、その行だけが式の文字になる", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ\nE = D * 3")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(mathLines(el()).length).toBe(2));
    fireEvent.mouseDown(mathLines(el())[1]);
    await waitFor(() => expect(mathLines(el()).length).toBe(1));
    expect(textLines(el()).map((l) => l.textContent)).toEqual([expect.stringContaining("E = D * 3")]);
    expect(mathLines(el())[0].textContent).toContain("重さ");
  });

  it("数式としてコピーを押すと、式が数式ブロックの形でクリップボードに入る。書いている間も押せる", async () => {
    const { container } = mount([calc("a", "# 材料\nD = 2 g # 重さ\nE = D / 4")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(el().querySelector('[data-test="calc-copy-math-btn"]')).toBeTruthy());
    const set = vi.fn();
    (document as any).execCommand = vi.fn(() => {
      const e = new Event("copy", { bubbles: true, cancelable: true }) as any;
      e.clipboardData = { setData: set };
      document.body.dispatchEvent(e);
      return true;
    });
    fireEvent.click(el().querySelector('[data-test="calc-copy-math-btn"]')!);
    await waitFor(() => expect(set).toHaveBeenCalled());
    const sent = Object.fromEntries(set.mock.calls) as Record<string, string>;
    expect(sent["text/plain"].split("\n\n")).toHaveLength(2);
    expect(sent["text/plain"]).toContain("\\frac");
    // このテストのエディタは数式ブロックを持たないので、ブロックの形（blocknote/html）は置かれない
    expect(sent["text/html"].match(/data-content-type="math"/g)).toHaveLength(2);
    // 計算ブロックそのものは変わらない（写すだけ）
    expect(mathLines(el())).toHaveLength(2);
    // 書いている間も出ている
    fireEvent.mouseDown(mathLines(el())[1]);
    await waitFor(() => expect(textLines(el())).toHaveLength(1));
    expect(el().querySelector('[data-test="calc-copy-math-btn"]')).toBeTruthy();
  });

  it("「式を書き足す」は、フォーカスを受けても消えず、押すと新しい行で書ける", async () => {
    const { container } = mount([calc("a", "D = 2 g")]);
    const el = () => block(container, 0);
    const add = () => el().querySelector('[data-test="calc-add-line"]');
    await waitFor(() => expect(add()).toBeTruthy());
    fireEvent.focus(add()!);
    expect(add()).toBeTruthy();
    fireEvent.click(add()!);
    await waitFor(() => expect(editor.getBlock("a").props.source).toBe("D = 2 g\n"));
  });

  it("余白を押して道具が消えたあと、フォーカスが残ったままの式の欄へ戻ると、また出る", async () => {
    const { container } = mount([calc("a", "D = 2 g\nE = D * 3")]);
    const el = () => block(container, 0);
    const help = () => el().querySelector('[data-test="calc-help-btn"]');
    await waitFor(() => expect(mathLines(el()).length).toBe(2));
    const content = el().querySelector<HTMLElement>(".cm-content")!;
    act(() => content.focus());
    await waitFor(() => expect(help()).toBeTruthy());
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(help()).toBeNull());
    expect(document.activeElement).toBe(content);
    fireEvent.mouseUp(content);
    await waitFor(() => expect(help()).toBeTruthy());
  });

  it("「?」を押している間にフォーカスがノートへ移っても、ボタンは消えない。離したあとは消える", async () => {
    const { container } = mount([calc("a", "D = 2 g\nE = D * 3")]);
    const el = () => block(container, 0);
    await waitFor(() => expect(mathLines(el()).length).toBe(2));
    const content = () => el().querySelector(".cm-content")!;
    const help = () => el().querySelector('[data-test="calc-help-btn"]');
    const note = container.querySelector(".ProseMirror")!;
    fireEvent.focus(content());
    await waitFor(() => expect(help()).toBeTruthy());
    // 本物のマウスの順番: 押下 → 離す → ノートのエディタがフォーカスを取る → クリックが届く
    fireEvent.pointerDown(help()!);
    fireEvent.pointerUp(help()!);
    fireEvent.blur(content(), { relatedTarget: note });
    expect(help()).toBeTruthy();
    fireEvent.click(help()!);
    await waitFor(() => expect(document.querySelector('[data-test="calc-help"]')).toBeTruthy());
    fireEvent.click(help()!);
    await waitFor(() => expect(document.querySelector('[data-test="calc-help"]')).toBeNull());
    // 押していないときにフォーカスが外へ出たら、書き終えたものとして消す
    fireEvent.blur(content(), { relatedTarget: note });
    await waitFor(() => expect(help()).toBeNull());
  });

  it("読むだけの画面では、数式で見せるだけで、書き足す入口は出さない", async () => {
    const saved = { results: JSON.stringify([{ kind: "value", text: "2 g" }]) };
    const { container } = mount([calc("a", "D = 2 g # 重さ", saved)], { editable: false });
    const el = () => block(container, 0);
    await waitFor(() => expect(mathLines(el()).length).toBe(1));
    expect(el().querySelector('[data-test="calc-add-line"]')).toBeNull();
    expect(el().querySelector('[data-test="calc-share"]')).toBeNull();
  });

  it("印刷用に、式の全部の行を数式で持つ（画面には出さない）", async () => {
    const { container } = mount([calc("a", "D = 2 g # 重さ\nE = D * 3 # 三倍")]);
    const print = () => block(container, 0).querySelector<HTMLElement>("[data-calc-print]");
    await waitFor(() => expect(print()?.textContent).toContain("三倍"));
    expect(print()!.style.display).toBe("none");
    expect(print()!.textContent).toContain("= 6 g");
  });

  it("配列の行は、表から読んだだけの列でも、表に出る", async () => {
    const table = { id: "t", type: "table", content: { type: "tableContent", headerRows: 1, rows: [{ cells: ["T (K)", "a"] }, { cells: ["298", "1.3"] }, { cells: ["373", "1.1"] }] } };
    const { container } = mount([table, calc("a", 'T = col("Table 1","T (K)") * 1 K\na = col("Table 1","a")')]);
    const columns = () => block(container, 0).querySelectorAll("[data-calc-table] thead th").length;
    await waitFor(() => expect(columns()).toBe(2));
  });

  it("空のブロックは式の欄から始まる", async () => {
    const { container } = mount([calc("a", "")]);
    await waitFor(() => expect(block(container, 0).querySelector("[data-calc-formulas] .cm-content")).toBeTruthy());
    expect(mathLines(block(container, 0))).toEqual([]);
  });

  it("読むだけの画面: 保存された値と同じなら数式、違えば式の文字と記録した値のまま見せる", async () => {
    const saved = (text: string) => ({ results: JSON.stringify([{ kind: "value", text }]) });
    const { container } = mount([calc("a", "D = 2 g # 重さ", saved("2 g")), calc("b", "E = 4 g # 別", saved("99 g"))], { editable: false });
    await waitFor(() => expect(mathLines(block(container, 0)).length).toBe(1));
    await waitFor(() => expect(block(container, 1).textContent).toContain("99 g"));
    expect(mathLines(block(container, 1))).toEqual([]);
    expect(block(container, 1).querySelector("[data-calc-print]")).toBeNull();
  });

  it("他人のノートは、開いただけでは評価せず、式と保存された値を見せる", async () => {
    const { container } = mount([calc("a", "D = 2 g", { results: JSON.stringify([{ kind: "value", text: "2 g" }]) })], { editable: false, autoLoad: false });
    await waitFor(() => expect(block(container, 0)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 400));
    expect(block(container, 0).querySelector("[data-calc-formulas] .cm-content")?.textContent).toContain("D = 2 g");
    // 数式の見た目も作らない（式を読み解くのは、評価してよいノートだけ）
    expect(mathLines(block(container, 0))).toEqual([]);
    expect(block(container, 0).querySelector("[data-calc-print]")).toBeNull();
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
    // 棚のボタンは、書いている間に出る（空のブロックでは、はじめから出ている）
    fireEvent.focus(el().querySelector(".cm-content")!);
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
    expect(Object.keys(editor.getBlock("a").props).sort()).toEqual(["name", "results", "scope", "source", "targets", "units"]);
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
    // 空のブロックでは「?」がはじめから出ている（棚のボタンも、使えるなら同じ条件で出る）
    await waitFor(() => expect(block(container, 0).querySelector('[data-test="calc-help-btn"]')).toBeTruthy());
    expect(block(container, 0).querySelector('[data-test="calc-shelf-btn"]')).toBeNull();
  });
});

describe("表の見出しの単位", () => {
  const table = {
    id: "t",
    type: "table",
    content: { type: "tableContent", rows: [{ cells: ["試料", "rho (mΩ cm)"] }, { cells: ["a", "2"] }] },
  };

  it("設定の無いブロックは値が変わらず、入れると単位付きになる。外せば戻る", async () => {
    const { container } = mount([table, calc("a", 'col("Table 1","rho (mΩ cm)")[1] * 3')]);
    await waitFor(() => expect(resultsOf("a")).toEqual(["6"]));
    const content = await waitFor(() => {
      const found = block(container, 0).querySelector(".cm-content");
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.focus(content);
    const box = await waitFor(() => {
      const found = container.querySelector<HTMLInputElement>('[data-test="calc-header-units"]');
      expect(found).toBeTruthy();
      return found!;
    });
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => expect(resultsOf("a")).toEqual(["6 mohm cm"]));
    expect(editor.getBlock("a").props.units).toBe("header");
    fireEvent.click(container.querySelector('[data-test="calc-header-units"]')!);
    await waitFor(() => expect(resultsOf("a")).toEqual(["6"]));
  });

  it("上のブロックから借りた行は、上のブロックの読み方のまま", async () => {
    mount([table, calc("a", 'r = col("Table 1","rho (mΩ cm)")[1]'), calc("b", "r * 2", { units: "header" })]);
    await waitFor(() => expect(resultsOf("b")).toEqual(["4"]));
  });
});

describe("この計算の流れから移る", () => {
  it("相手が欄に出して隠した所なら、先に見せる合図を出す（jumpTo は表も計算も同じ道）", async () => {
    const { container } = mount([calc("a", "D = 2 g"), calc("b", "y = D * 3")]);
    const chip = await waitFor(() => {
      const found = block(container, 1).querySelector<HTMLElement>("[data-calc-lineage] button");
      expect(found).toBeTruthy();
      return found!;
    });
    vi.stubGlobal("CSS", { escape: (s: string) => s }); // jsdom には CSS.escape が無い
    HTMLElement.prototype.scrollIntoView = () => {};
    container.querySelector<HTMLElement>('[data-id="a"]')!.classList.add("gph-step-field-hidden");
    const seen: unknown[] = [];
    const listen = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("graphium:reveal-step-table", listen);
    fireEvent.click(chip);
    window.removeEventListener("graphium:reveal-step-table", listen);
    vi.unstubAllGlobals();
    expect(seen).toHaveLength(1);
  });
});
