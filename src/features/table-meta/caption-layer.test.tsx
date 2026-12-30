// @vitest-environment jsdom
// TableCaptionLayer（表のキャプション・折りたたみ）のテスト。
//
// 対象の不変条件:
// - 長い取り込み表の折りたたみ CSS は、表が画面外にあっても当たり続ける。
//   スクロールで CSS が付いたり外れたりすると表の高さが変わり、スクロール位置が
//   跳んで開閉がフレームごとに往復する（表が画面外に出た瞬間に伸びる →
//   スクロールアンカーで位置が跳ぶ → 裾が画面に戻って縮む → また画面外…）。
// - キャプションと裾（「あと N 行」）は画面に掛かっている表にだけ描く。
//
// getBoundingClientRect と innerHeight を差し替えて「画面内 / 画面外」を作る。

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, act, cleanup, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { TableMetaStoreProvider, useTableMetaStore } from "./store";
import { TableCaptionLayer } from "./caption-layer";
import type { TableMeta } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BLOCK_ID = "t1";
/** ヘッダを除いたデータ行数。閾値（20）を超えて折りたたみ対象になる長さ */
const DATA_ROWS = 47;
const FOLD_RULE = `[data-id="${BLOCK_ID}"] .tableWrapper tbody tr:nth-child(n+9){display:none;}`;

type Rect = { top: number; bottom: number };

/** BlockNote が描く表の DOM を最小限に再現し、rect を差し替えられるようにする */
function mountTableDom(rect: Rect) {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-label-wrapper", "");
  const outer = document.createElement("div");
  outer.setAttribute("data-id", BLOCK_ID);
  outer.setAttribute("data-node-type", "blockOuter");
  const tableWrapper = document.createElement("div");
  tableWrapper.className = "tableWrapper";
  const table = document.createElement("table");
  const tbody = document.createElement("tbody");
  for (let i = 0; i < DATA_ROWS + 1; i++) {
    const tr = document.createElement("tr");
    tr.appendChild(document.createElement("td"));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrapper.appendChild(table);
  outer.appendChild(tableWrapper);
  wrapper.appendChild(outer);
  document.body.appendChild(wrapper);

  const current = { ...rect };
  table.getBoundingClientRect = () =>
    ({
      top: current.top,
      bottom: current.bottom,
      left: 0,
      right: 400,
      width: 400,
      height: current.bottom - current.top,
      x: 0,
      y: current.top,
      toJSON: () => ({}),
    }) as DOMRect;
  return {
    wrapper,
    setRect: (next: Rect) => {
      current.top = next.top;
      current.bottom = next.bottom;
    },
  };
}

function makeEditorRef(): { current: any } {
  const block = {
    id: BLOCK_ID,
    type: "table",
    content: {
      type: "tableContent",
      rows: Array.from({ length: DATA_ROWS + 1 }, () => ({ cells: [] })),
    },
    children: [],
  };
  return {
    current: {
      document: [block],
      getBlock: (id: string) => (id === BLOCK_ID ? block : undefined),
    },
  };
}

const META: Record<string, TableMeta> = {
  [BLOCK_ID]: {
    caption: "xrd_sample",
    source: {
      kind: "delimited-file",
      fileName: "xrd_sample.txt",
      importedAt: "2026-08-17T00:00:00.000Z",
      options: { headerRow: 1, endRow: 48, delimiter: "tab", collapseConsecutive: true },
    },
  },
};

/** ストアに取り込み表の注釈を入れる（ノートを開いたときの restore 相当） */
function Seed() {
  const store = useTableMetaStore();
  useEffect(() => {
    store.restore(META);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function foldStyleText(): string {
  return [...document.body.querySelectorAll("style")].map((s) => s.textContent ?? "").join("");
}

/** 裾の「あと N 行を表示」ボタン（言語に依らず隠れる行数 40 で引く） */
function hiddenRowsButton(): HTMLButtonElement | null {
  return (
    [...document.body.querySelectorAll("button")].find((b) => /\b40\b/.test(b.textContent ?? "")) ??
    null
  );
}

function scrollTo(setRect: (r: Rect) => void, rect: Rect) {
  act(() => {
    setRect(rect);
    // 層は window の scroll を capture で拾う
    window.dispatchEvent(new Event("scroll"));
  });
}

describe("TableCaptionLayer の折りたたみ", () => {
  let dom: ReturnType<typeof mountTableDom> | null = null;
  const originalInnerHeight = window.innerHeight;

  afterEach(() => {
    cleanup();
    dom?.wrapper.remove();
    dom = null;
    Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true });
  });

  function setup(rect: Rect) {
    Object.defineProperty(window, "innerHeight", { value: 720, configurable: true });
    dom = mountTableDom(rect);
    const editorRef = makeEditorRef();
    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={editorRef} />
      </TableMetaStoreProvider>
    );
    return dom;
  }

  it("画面内の長い取り込み表は折りたたまれ、裾に「あと N 行」が出る", async () => {
    setup({ top: 100, bottom: 400 });
    await waitFor(() => {
      expect(foldStyleText()).toContain(FOLD_RULE);
      expect(hiddenRowsButton()).not.toBeNull();
    });
  });

  // #716 の回帰。折りたたみ CSS がスクロールで付いたり外れたりすると、表の高さが
  // 変わるたびにスクロールアンカーが位置を保とうとして scrollTop が跳ね、表が
  // 開いたり閉じたりチカチカする。画面のどこにあっても当たり続けることを守る。
  it("表が画面の上に抜けても折りたたみ CSS は外れない", async () => {
    const { setRect } = setup({ top: 100, bottom: 400 });
    await waitFor(() => expect(hiddenRowsButton()).not.toBeNull());

    // 表の裾が画面上端より上へ（rect.bottom < 0）
    scrollTo(setRect, { top: -900, bottom: -600 });

    await waitFor(() => expect(foldStyleText()).toContain(FOLD_RULE));
  });

  it("表が画面の下にあるうちも折りたたみ CSS が当たっている", async () => {
    setup({ top: 2000, bottom: 2300 });
    await waitFor(() => expect(foldStyleText()).toContain(FOLD_RULE));
  });

  it("画面外から戻ってきた表は畳んだまま", async () => {
    const { setRect } = setup({ top: -900, bottom: -600 });
    await waitFor(() => expect(foldStyleText()).toContain(FOLD_RULE));

    scrollTo(setRect, { top: 100, bottom: 400 });

    await waitFor(() => expect(hiddenRowsButton()).not.toBeNull());
    expect(foldStyleText()).toContain(FOLD_RULE);
  });

  // キャプションと裾はラッパーの中に絶対配置されるので、画面外のぶんは overflow が
  // 隠す。描く側で「見えているものだけ」に間引くと、同じ一覧から引いている
  // 折りたたみ CSS まで巻き込む恐れがあるので、間引きは入れない。
  it("画面外の表でも裾は描かれ続ける（間引きを CSS に漏らさない）", async () => {
    const { setRect } = setup({ top: 100, bottom: 400 });
    await waitFor(() => expect(hiddenRowsButton()).not.toBeNull());

    scrollTo(setRect, { top: -900, bottom: -600 });

    await waitFor(() => expect(foldStyleText()).toContain(FOLD_RULE));
    expect(hiddenRowsButton()).not.toBeNull();
  });
});

// 来歴ラベルのチップ（ProvIndicatorLayer）が、狭い表で名前の行と重ならないよう
// 名前の行の実幅を測り、上余白 <style> の書き換えを見張る。そのための目印は
// 名前の行と <style> に付けたままにする（context-label/caption-watch.ts が読む）
describe("TableCaptionLayer の目印", () => {
  let dom: ReturnType<typeof mountTableDom> | null = null;

  afterEach(() => {
    cleanup();
    dom?.wrapper.remove();
    dom = null;
  });

  it("名前の行に blockId つきの目印、<style> に目印が付く", async () => {
    dom = mountTableDom({ top: 100, bottom: 400 });
    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    await waitFor(() => {
      expect(dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`)).not.toBeNull();
      expect(dom!.wrapper.querySelector("style[data-table-caption-css]")).not.toBeNull();
    });
  });

  it("上余白は transition なしで即時に効く（BlockNote の margin 遷移の途中で測られない）", async () => {
    dom = mountTableDom({ top: 100, bottom: 400 });
    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    const css = await waitFor(() => {
      const el = dom!.wrapper.querySelector("style[data-table-caption-css]");
      expect(el?.textContent).toContain("margin-top:26px");
      return el!.textContent ?? "";
    });
    expect(css).toMatch(/margin-top:26px;transition:none;/);
  });

  it("名前を編集中の入力欄にも目印が付く（チップが入力欄と重ならない）", async () => {
    dom = mountTableDom({ top: 100, bottom: 400 });
    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    const row = await waitFor(() => {
      const el = dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`);
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    const nameButton = row.querySelector("button") as HTMLButtonElement;
    act(() => nameButton.click());
    await waitFor(() => {
      expect(dom!.wrapper.querySelector(`input[data-table-caption-row="${BLOCK_ID}"]`)).not.toBeNull();
    });
  });
});

// 用紙（A4）は枠の中で中央寄せなので、右パネルの幅をドラッグすると用紙ごと左右に動く。
// スクロール・window の resize・DOM の変化は起きないので、位置を測る基準の箱（エディタの外枠）の
// 寸法変化（ResizeObserver）で測り直す。rAF で 1 回にまとめる。
describe("TableCaptionLayer の外枠の寸法変化", () => {
  let dom: ReturnType<typeof mountTableDom> | null = null;

  afterEach(() => {
    cleanup();
    dom?.wrapper.remove();
    dom = null;
    vi.unstubAllGlobals();
  });

  it("外枠を ResizeObserver で見て、用紙が動いたら表の名前が付いてくる（外すと観測をやめる）", async () => {
    const observed: Element[] = [];
    let fire: () => void = () => {};
    let disconnected = 0;
    class FakeRO {
      constructor(cb: () => void) {
        fire = cb;
      }
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {
        disconnected++;
      }
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", FakeRO);

    dom = mountTableDom({ top: 100, bottom: 400 });
    const table = dom.wrapper.querySelector("table") as HTMLElement;
    let left = 0;
    let measured = 0;
    table.getBoundingClientRect = () => {
      measured++;
      return { top: 100, bottom: 400, left, right: left + 400, width: 400, height: 300, x: left, y: 100, toJSON: () => ({}) } as DOMRect;
    };
    const view = render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    await waitFor(() => {
      expect(dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`)).not.toBeNull();
    });
    expect(observed).toContain(dom.wrapper);

    // 用紙が 30px 右へ動いた。DOM の変化・スクロール・resize は無い
    left = 30;
    const before = measured;
    act(() => {
      fire();
      fire();
      fire();
    });
    await waitFor(() => expect(measured).toBeGreaterThan(before));
    await waitFor(() => {
      const row = dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`) as HTMLElement;
      expect(row.parentElement?.style.left || row.style.left).toContain("30");
    });

    // 外したら観測をやめる（ペインを見続けない）
    const disconnectedBefore = disconnected;
    view.unmount();
    expect(disconnected).toBeGreaterThan(disconnectedBefore);
  });
});

// 外枠はスクロールする箱なので、本文のブロックが伸び縮みしても外枠の大きさは変わらない。
// DOM を書き換えずに高さだけ変わるブロック（MCP アプリの枠が高さを申告して style だけ変わる）の下の表は、
// 本文の要素（.ProseMirror）の寸法変化で測り直す。エディタが作り直されたら見る先も替える。
describe("TableCaptionLayer の本文の高さの変化", () => {
  let dom: ReturnType<typeof mountTableDom> | null = null;

  afterEach(() => {
    cleanup();
    dom?.wrapper.remove();
    dom = null;
    vi.unstubAllGlobals();
  });

  it("上のブロックが伸びて表が下がったら、表の名前も付いてくる", async () => {
    const observed: Element[] = [];
    const unobserved: Element[] = [];
    let fire: () => void = () => {};
    class FakeRO {
      constructor(cb: () => void) {
        fire = cb;
      }
      observe(el: Element) {
        observed.push(el);
      }
      unobserve(el: Element) {
        unobserved.push(el);
      }
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeRO);

    dom = mountTableDom({ top: 100, bottom: 400 });
    // BlockNote の本文の要素で表を包む
    const content = document.createElement("div");
    content.className = "ProseMirror";
    const outer = dom.wrapper.querySelector(`[data-id="${BLOCK_ID}"]`)!;
    content.appendChild(outer);
    dom.wrapper.appendChild(content);
    const table = dom.wrapper.querySelector("table") as HTMLElement;
    let top = 100;
    table.getBoundingClientRect = () =>
      ({ top, bottom: top + 300, left: 0, right: 400, width: 400, height: 300, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    await waitFor(() => {
      expect(dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`)).not.toBeNull();
    });
    expect(observed).toContain(content);
    const captionTop = () => {
      const row = dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`) as HTMLElement;
      return row.parentElement?.style.top || row.style.top;
    };
    const topBefore = captionTop();

    // 上のブロック（枠）が 300px 伸びた。外枠の大きさ・DOM・スクロールは変わらない
    top = 400;
    act(() => fire());
    await waitFor(() => expect(captionTop()).not.toBe(topBefore));

    // エディタが作り直されて本文の要素が替わったら、新しい方を見る
    const next = document.createElement("div");
    next.className = "ProseMirror";
    act(() => {
      content.replaceWith(next);
    });
    await waitFor(() => expect(observed).toContain(next));
    expect(unobserved).toContain(content);
  });
});

describe("TableCaptionLayer の書き戻しバッジ", () => {
  afterEach(() => {
    cleanup();
    document.querySelectorAll("[data-label-wrapper]").forEach((n) => n.remove());
  });

  const cell = (text: string) => [{ type: "text", text, styles: {} }];

  function Writers({ columns }: { columns: string[] }) {
    const store = useTableMetaStore();
    useEffect(() => {
      store.restore({ [BLOCK_ID]: { caption: "結果" } });
      store.setCalcWriteback(
        "py1",
        columns.map((column) => ({ tableBlockId: BLOCK_ID, column, texts: [], calcName: "Python", source: "python" })),
      );
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  }

  function mountThreeColumnTable(written: string[]) {
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-label-wrapper", "");
    const outer = document.createElement("div");
    outer.setAttribute("data-id", BLOCK_ID);
    outer.setAttribute("data-node-type", "blockOuter");
    outer.innerHTML = '<div class="tableWrapper"><table><tbody><tr><td></td></tr></tbody></table></div>';
    wrapper.appendChild(outer);
    document.body.appendChild(wrapper);
    const block = {
      id: BLOCK_ID,
      type: "table",
      content: {
        type: "tableContent",
        rows: [{ cells: ["組成", "x", "y"].map(cell) }, { cells: ["A", "1", "2"].map(cell) }],
      },
      children: [],
    };
    const editorRef = { current: { document: [block], getBlock: (id: string) => (id === BLOCK_ID ? block : undefined) } };
    render(
      <TableMetaStoreProvider>
        <Writers columns={written} />
        <TableCaptionLayer editorRef={editorRef} />
      </TableMetaStoreProvider>
    );
  }

  const badges = () => [...document.body.querySelectorAll("button")].filter((b) => /Python/.test(b.textContent ?? ""));

  it("同じ書き手が表の全列を書いているときは「← Python」1 個にまとめる", async () => {
    mountThreeColumnTable(["組成", "x", "y"]);
    await waitFor(() => expect(badges()).toHaveLength(1));
    expect(badges()[0].textContent?.trim()).toBe("← Python");
  });

  it("一部の列だけのときは、これまで通り列ごと", async () => {
    mountThreeColumnTable(["x", "y"]);
    await waitFor(() => expect(badges()).toHaveLength(2));
    expect(badges().map((b) => b.textContent?.trim())).toEqual(["x ← Python", "y ← Python"]);
  });
});

// 横スクロールした表では、表の左端が枠（.tableWrapper）の外へ出る。キャプションは
// 表といっしょに左へ流れず、枠の左端＋左の余白に留まる（右も余白を引いた可視幅）。
describe("TableCaptionLayer の横スクロール", () => {
  let dom: ReturnType<typeof mountTableDom> | null = null;

  afterEach(() => {
    cleanup();
    dom?.wrapper.remove();
    dom = null;
  });

  function rectOf(left: number, right: number): DOMRect {
    return { top: 100, bottom: 400, left, right, width: right - left, height: 300, x: left, y: 100, toJSON: () => ({}) } as DOMRect;
  }

  async function mountAndGetBox(wrapperRect: [number, number], tableRect: [number, number]) {
    dom = mountTableDom({ top: 100, bottom: 400 });
    const table = dom.wrapper.querySelector("table") as HTMLElement;
    const tw = dom.wrapper.querySelector(".tableWrapper") as HTMLElement;
    tw.style.paddingLeft = "8px";
    tw.style.paddingRight = "8px";
    tw.getBoundingClientRect = () => rectOf(...wrapperRect);
    table.getBoundingClientRect = () => rectOf(...tableRect);
    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    return waitFor(() => {
      const row = dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`) as HTMLElement;
      expect(row).not.toBeNull();
      return row.style;
    });
  }

  it("横スクロールで表の左端が枠の外へ出ても、キャプションは枠の左端＋余白に留まり、幅は可視幅", async () => {
    const style = await mountAndGetBox([100, 500], [-200, 900]);
    // rootRect は jsdom では 0。左は 100+8、右は 500-8 なので幅は 392-108=384
    expect(parseFloat(style.left)).toBe(108);
    expect(parseFloat(style.maxWidth)).toBe(384);
  });

  it("スクロールしていない（表が枠の中）ときは表の左端をそのまま使う", async () => {
    const style = await mountAndGetBox([100, 500], [120, 480]);
    expect(parseFloat(style.left)).toBe(120);
    // 幅は表（360）でなく、本文の右端（500-8）までの空きを使う
    expect(parseFloat(style.maxWidth)).toBe(372);
  });
});

// 表が狭いと、名前の行の右の札が画面の外へ出て押せなかった（スマホの 2 列の表）。
describe("TableCaptionLayer の狭い表", () => {
  let dom: ReturnType<typeof mountTableDom> | null = null;

  afterEach(() => {
    cleanup();
    dom?.wrapper.remove();
    dom = null;
  });

  it("本文の右端まで使い、収まらない分は行の中で横へ送れる", async () => {
    dom = mountTableDom({ top: 100, bottom: 400 });
    const rectOf = (left: number, right: number) =>
      ({ top: 100, bottom: 400, left, right, width: right - left, height: 300, x: left, y: 100, toJSON: () => ({}) }) as DOMRect;
    (dom.wrapper.querySelector("table") as HTMLElement).getBoundingClientRect = () => rectOf(20, 120);
    (dom.wrapper.querySelector(".tableWrapper") as HTMLElement).getBoundingClientRect = () => rectOf(20, 380);
    render(
      <TableMetaStoreProvider>
        <Seed />
        <TableCaptionLayer editorRef={makeEditorRef()} />
      </TableMetaStoreProvider>
    );
    const row = await waitFor(() => {
      const el = dom!.wrapper.querySelector(`[data-table-caption-row="${BLOCK_ID}"]`) as HTMLElement;
      expect(el).not.toBeNull();
      return el;
    });
    expect(parseFloat(row.style.maxWidth)).toBe(360);
    expect(row.style.overflowX).toBe("auto");
  });
});

describe("class の変化と測り直し", () => {
  it("欄が表を隠す class の付け外しでだけ測り直す（ほかの class の変化では測らない）", async () => {
    const dom = mountTableDom({ top: 100, bottom: 400 });
    const editorRef = makeEditorRef();
    const getBlock = vi.fn(editorRef.current.getBlock);
    editorRef.current.getBlock = getBlock;
    render(
      <TableMetaStoreProvider>
        <TableCaptionLayer editorRef={editorRef} />
      </TableMetaStoreProvider>,
    );
    await waitFor(() => expect(getBlock).toHaveBeenCalled());
    await act(() => new Promise((r) => setTimeout(r, 100)));
    const outer = dom.wrapper.querySelector(`[data-id="${BLOCK_ID}"]`)!;
    const calls = getBlock.mock.calls.length;
    await act(async () => outer.classList.add("hovered"));
    expect(getBlock.mock.calls.length).toBe(calls);
    await act(async () => outer.classList.add("gph-step-field-hidden"));
    expect(getBlock.mock.calls.length).toBeGreaterThan(calls);
    dom.wrapper.remove();
  });
});
