// @vitest-environment jsdom
// 印刷ルートの組み立てのテスト
//
// 画面 DOM から紙面用のツリーを作る部分だけを対象にする（レイアウト実測を伴う
// fitContentToPage と、印刷ダイアログを開く printNote 全体は jsdom では意味を
// 持たないので、実ブラウザでの確認に任せる）。
import { describe, it, expect, vi, afterEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { t } from "../../i18n";
import { DATA_TABLE_PRINT_ROW_LIMIT, registerDataTablePrint, type DataTablePrintData } from "../../blocks/data-table/print";
import { cloneEditorContent, buildHeader, printAndWait, printJobName, printNote, shrinkCalcBlocksToFit } from "./print-note";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function makeEditor(html: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "bn-editor";
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("cloneEditorContent", () => {
  it("エディタの操作 UI を落とす", () => {
    const editor = makeEditor(`
      <div class="bn-block"><p>本文</p></div>
      <div data-side-menu="true">side</div>
      <div class="bnDragHandle">handle</div>
      <div data-chart-ui="true">chart settings</div>
      <div data-test="python-block"><p>結果</p><span data-python-ui="true"><button>コードを開く</button></span></div>
      <div data-test="diagram-block"><img alt="図"><button data-diagram-ui="true">編集</button></div>
    `);
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector("[data-side-menu]")).toBeNull();
    expect(clone.querySelector('[class*="DragHandle"]')).toBeNull();
    expect(clone.querySelector("[data-chart-ui]")).toBeNull();
    expect(clone.querySelector("[data-python-ui]")).toBeNull();
    expect(clone.querySelector("[data-diagram-ui]")).toBeNull();
    expect(clone.querySelector('[data-test="diagram-block"] img')).not.toBeNull();
    expect(clone.textContent).toContain("結果");
    // 本文は残る
    expect(clone.textContent).toContain("本文");
  });

  it("本文の末尾のクリック用の空き（.bn-trailing-block）を落とす（溢れて白紙のページができる）", () => {
    const editor = makeEditor(`
      <div class="bn-block-group"><div class="bn-block"><p>本文</p></div><div class="bn-trailing-block" contenteditable="false"></div></div>
    `);
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector(".bn-trailing-block")).toBeNull();
    expect(clone.textContent).toContain("本文");
  });

  it("埋め込んだ PDF のページ（canvas）は画像にして刷る。ページ送りは落とし、1 ページ全部を見せる", () => {
    const editor = makeEditor(`
      <div data-content-type="pdf">
        <span>論文.pdf</span><div data-pdf-ui=""><button>›</button></div>
        <div data-pdf-page="" style="max-height: 500px; overflow: auto"><canvas class="page" style="width: 560px"></canvas></div>
      </div>
      <canvas data-tainted=""></canvas>
    `);
    const [page, tainted] = editor.querySelectorAll("canvas");
    page.toDataURL = () => "data:image/png;base64,AAAA";
    tainted.toDataURL = () => {
      throw new DOMException("tainted", "SecurityError");
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const clone = cloneEditorContent(editor);
    const img = clone.querySelector<HTMLImageElement>("[data-pdf-page] img");
    expect(img?.src).toBe("data:image/png;base64,AAAA");
    expect(img?.style.width).toBe("560px");
    expect(clone.querySelector("[data-pdf-ui]")).toBeNull();
    expect(clone.querySelector<HTMLElement>("[data-pdf-page]")?.style.maxHeight).toBe("none");
    expect(clone.textContent).toContain("論文.pdf");
    // 絵を取り出せない canvas があっても、印刷そのものは止めない
    expect(clone.querySelector("canvas[data-tainted]")).not.toBeNull();
    // 画面の方は変えない
    expect(editor.querySelectorAll("canvas")).toHaveLength(2);
  });

  it("声で書くの目印（チャットに送りました）を落とす", () => {
    const editor = makeEditor(`<div class="bn-block-group"><div class="gm-voice-ask-mark">チャットに送りました</div><p>本文</p></div>`);
    expect(cloneEditorContent(editor).textContent?.trim()).toBe("本文");
  });

  it("draggable な画像ブロックの本体は残す（ProseMirror が中身の無いブロックに付ける）", () => {
    const editor = makeEditor(`
      <div class="bn-block-content" data-content-type="image" draggable="true">
        <div class="bn-file-block-content-wrapper">
          <img class="bn-visual-media" src="blob:http://localhost/x" draggable="false">
        </div>
      </div>
      <div draggable="true">handle</div>
    `);
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector('[data-content-type="image"] img')).not.toBeNull();
    // ブロック外のドラッグハンドルは従来どおり落とす
    expect(clone.textContent).not.toContain("handle");
  });

  it("計算ブロックの textarea を行ごとの div に置き換え、入力値を保つ", () => {
    // cloneNode は textarea の value を引き継がないので、元の DOM から拾えているかを見る
    const editor = makeEditor(`
      <div data-test="calc-block">
        <textarea data-calc-source></textarea>
        <div data-calc-results><div>5 g</div></div>
      </div>
    `);
    const area = editor.querySelector("textarea")!;
    area.value = "m = 5 g\nh = 1 cm";

    const clone = cloneEditorContent(editor);
    expect(clone.querySelector("textarea")).toBeNull();
    const source = clone.querySelector("[data-calc-source]")!;
    expect(source.tagName).toBe("DIV");
    expect([...source.children].map((c) => c.textContent)).toEqual(["m = 5 g", "h = 1 cm"]);
    // 結果列は元のまま残る（行の対応が崩れない）
    expect(clone.querySelector("[data-calc-results]")?.textContent).toBe("5 g");
  });

  it("計算ブロックに印刷用の式の一覧があれば、それを刷り、式の欄は刷らない", () => {
    const editor = makeEditor(`
      <div data-test="calc-block">
        <div data-calc-formulas style="display: flex"><textarea data-calc-source></textarea></div>
        <div data-calc-print style="display: none"><div data-calc-math>ZT = 0.64</div></div>
      </div>
    `);
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector<HTMLElement>("[data-calc-print]")!.style.display).toBe("");
    expect(clone.querySelector<HTMLElement>("[data-calc-formulas]")!.style.display).toBe("none");
  });

  it("印刷用の式の一覧が無い計算ブロックは、式の文字と結果の両方を刷り、ボタンは落とす", () => {
    const editor = makeEditor(`
      <div data-test="calc-block">
        <button data-calc-ui>編集</button>
        <div data-calc-formulas style="display: none"><textarea data-calc-source></textarea></div>
        <div data-calc-table-scroll style="max-height: 360px"><table data-calc-table><tr><td>0.64</td></tr></table></div>
      </div>
    `);
    editor.querySelector("textarea")!.value = "ZT = 0.64";
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector<HTMLElement>("[data-calc-formulas]")!.style.display).toBe("flex");
    expect(clone.textContent).toContain("ZT = 0.64");
    expect(clone.textContent).not.toContain("編集");
    expect(clone.querySelector<HTMLElement>("[data-calc-table-scroll]")!.style.maxHeight).toBe("none");
  });

  it("計算ブロックが複数あってもそれぞれの入力値が対応する", () => {
    const editor = makeEditor(`
      <div data-test="calc-block"><textarea></textarea></div>
      <div data-test="calc-block"><textarea></textarea></div>
    `);
    const areas = editor.querySelectorAll("textarea");
    areas[0].value = "first";
    areas[1].value = "second";

    const sources = cloneEditorContent(editor).querySelectorAll("[data-calc-source]");
    expect(sources[0].textContent).toBe("first");
    expect(sources[1].textContent).toBe("second");
  });

  it("空行も 1 行として保つ（結果列と行がずれない）", () => {
    const editor = makeEditor(`<div data-test="calc-block"><textarea></textarea></div>`);
    editor.querySelector("textarea")!.value = "a = 1\n\nb = 2";
    const source = cloneEditorContent(editor).querySelector("[data-calc-source]")!;
    expect(source.children.length).toBe(3);
  });

  it("畳んだ表は見えている行だけを刷り、省いた行数を表の下に書き添える", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `<tr><td>r${i}</td></tr>`).join("");
    const editor = makeEditor(`
      <style>.folded tr:nth-child(n+9){display:none;}</style>
      <div class="folded"><div data-content-type="table"><div class="tableWrapper"><table><tbody>${rows}</tbody></table></div></div></div>
      <div data-content-type="table"><table><tbody>${rows}</tbody></table></div>
    `);
    const tables = cloneEditorContent(editor).querySelectorAll('[data-content-type="table"]');
    // 畳んだ表: 8 行だけ残り、4 行を省いた注記が付く
    expect(tables[0].querySelectorAll("tr").length).toBe(8);
    expect(tables[0].querySelector(".graphium-print-folded-rows")?.textContent).toContain("4");
    // 開いている表はそのまま
    expect(tables[1].querySelectorAll("tr").length).toBe(12);
    expect(tables[1].querySelector(".graphium-print-folded-rows")).toBeNull();
  });

  it("画面の層が出している表の名前を、複製の表の上に置き、数値の列を右に寄せる", () => {
    const table = "<table><tbody><tr><td>材料</td><td>量</td></tr><tr><td>粉</td><td>500 g</td></tr><tr><td>水</td><td>350 g</td></tr></tbody></table>";
    const block = (id: string) =>
      `<div data-node-type="blockOuter" data-id="${id}"><div class="bn-block-content" data-content-type="table"><div class="tableWrapper">${table}</div></div></div>`;
    const scope = document.createElement("div");
    scope.setAttribute("data-table-fold-scope", "s");
    scope.innerHTML = `<div class="ed">${block("a")}${block("b")}</div><div data-table-caption-row="a" data-table-caption-name="生地の配合">層</div>`;
    const clone = cloneEditorContent(scope.querySelector<HTMLElement>(".ed")!);
    const contents = clone.querySelectorAll<HTMLElement>('[data-content-type="table"]');
    expect(contents[0].firstElementChild?.className).toBe("graphium-print-table-caption");
    expect(contents[0].firstElementChild?.textContent).toBe("生地の配合");
    expect(contents[1].querySelector(".graphium-print-table-caption")).toBeNull();
    expect([...contents[0].querySelectorAll("td")].map((c) => c.style.textAlign)).toEqual(["", "right", "", "right", "", "right"]);
    // 画面の側は書き換えない
    expect(scope.querySelector<HTMLElement>(".ed td:nth-child(2)")!.style.textAlign).toBe("");
  });
});

describe("shrinkCalcBlocksToFit", () => {
  // jsdom は寸法を計算しないので、縮めない幅 natural の表を、幅 600 の枠に入れた形をまねる
  const box = (natural: number) => {
    const root = document.createElement("div");
    root.innerHTML = '<div data-calc-table-scroll><table style="width: max-content"></table></div>';
    const el = root.firstElementChild as HTMLElement;
    const table = el.querySelector("table")!;
    Object.defineProperty(el, "clientWidth", { value: 600 });
    Object.defineProperty(el, "scrollWidth", { get: () => Math.max(600, natural * Number(table.style.zoom || 1)) });
    return { root, table };
  };

  it("横に長い結果の表は、全部の列が入るまで縮める", () => {
    const { root, table } = box(1000);
    shrinkCalcBlocksToFit(root);
    expect(table.style.zoom).toBe("0.6");
  });

  it("収まっている表には触らない", () => {
    const { root, table } = box(400);
    shrinkCalcBlocksToFit(root);
    expect(table.style.zoom).toBe("");
    expect(table.style.width).toBe("max-content");
  });
});

describe("buildHeader", () => {
  it("タイトルと、渡されたノートの日付を出す（書き出した時刻は出さない）", () => {
    const host = document.createElement("div");
    host.appendChild(buildHeader("実験ノート", undefined, "作成 2026-12-16"));
    expect(host.querySelector(".graphium-print-title")?.textContent).toBe("実験ノート");
    expect(host.querySelector(".graphium-print-date")?.textContent).toBe("作成 2026-12-16");
  });

  it("日付が無ければ行を出さない", () => {
    const host = document.createElement("div");
    host.appendChild(buildHeader("実験ノート"));
    expect(host.querySelector(".graphium-print-date")).toBeNull();
  });

  it("ラベルは重複を除いて並べる", () => {
    const host = document.createElement("div");
    const labels = new Map([
      ["b1", "焼成"],
      ["b2", "秤量"],
      ["b3", "焼成"],
    ]);
    host.appendChild(buildHeader("t", labels));
    const badges = [...host.querySelectorAll(".graphium-print-labels span")].map((s) => s.textContent);
    expect(badges).toEqual(["焼成", "秤量"].sort());
  });

  it("ラベルが無いときはラベル欄を作らない", () => {
    const host = document.createElement("div");
    host.appendChild(buildHeader("t", new Map()));
    expect(host.querySelector(".graphium-print-labels")).toBeNull();
  });
});

describe("printNote の紙の種類", () => {
  // 印刷ルートに付く data-paper で app.css が本文の幅（A4 は 170mm・標準は 180mm）を決める。
  // 印刷を呼ぶ（print はスタブ）間だけルートが DOM にあるので、onReady で属性を読む
  async function runPrintNote(paperSize: "a4" | undefined): Promise<string | undefined> {
    const editor = makeEditor("<div data-id='b1'><p>x</p></div>");
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
    vi.stubGlobal("print", () => {
      setTimeout(() => window.dispatchEvent(new Event("afterprint")), 0);
    });
    let paper: string | undefined;
    await printNote({
      title: "t",
      editorElement: editor,
      provDoc: null,
      paperSize,
      onReady: () => {
        paper = document.getElementById("graphium-print-root")?.dataset.paper;
      },
    });
    vi.unstubAllGlobals();
    return paper;
  }

  it("paperSize が a4 のとき印刷ルートに data-paper=a4 が付く", async () => {
    expect(await runPrintNote("a4")).toBe("a4");
  });

  it("標準のノートには付かない（180mm のまま）", async () => {
    expect(await runPrintNote(undefined)).toBeUndefined();
  });
});

describe("printAndWait", () => {
  it("印刷ダイアログが閉じたら解決する", async () => {
    const print = vi.fn(() => {
      // ダイアログが閉じられた体で afterprint を流す
      setTimeout(() => window.dispatchEvent(new Event("afterprint")), 0);
    });
    vi.stubGlobal("print", print);
    await printAndWait();
    expect(print).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("afterprint が来ない環境でも取り残されない", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("print", vi.fn());
    const pending = printAndWait();
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(pending).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });

  // macOS の WKWebView は window.print() を握り潰すので、デスクトップでは
  // Rust 側にパネルを開かせる。パネルを閉じた合図は返ってこないため、
  // ここで待たずに解決すること（待つと「準備中」が保険のタイマーまで残る）。
  it("デスクトップでは Rust 側の印刷パネルを開き、待たずに解決する", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    (window as unknown as Record<string, unknown>).__TAURI__ = {};
    try {
      await expect(printAndWait()).resolves.toBeUndefined();
      expect(invoke).toHaveBeenCalledWith("print_webview", { jobName: null });
      expect(print).not.toHaveBeenCalled();
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI__;
      vi.unstubAllGlobals();
      vi.mocked(invoke).mockClear();
    }
  });

  // 「PDF として保存」のファイル名の初期値は、ブラウザではページの題から決まる。
  // 印刷の間だけノートの題に差し替え、閉じたら元に戻す
  it("印刷の間だけページの題をノートの題にし、閉じたら戻す", async () => {
    document.title = "Graphium";
    let titleAtPrint = "";
    vi.stubGlobal("print", () => {
      titleAtPrint = document.title;
      setTimeout(() => window.dispatchEvent(new Event("afterprint")), 0);
    });
    await printAndWait("パン作りの記録");
    expect(titleAtPrint).toBe("パン作りの記録");
    expect(document.title).toBe("Graphium");
    vi.unstubAllGlobals();
  });

  it("名前が無いときはページの題に触らない", async () => {
    document.title = "Graphium";
    let titleAtPrint = "";
    vi.stubGlobal("print", () => {
      titleAtPrint = document.title;
      setTimeout(() => window.dispatchEvent(new Event("afterprint")), 0);
    });
    await printAndWait(null);
    expect(titleAtPrint).toBe("Graphium");
    vi.unstubAllGlobals();
  });

  it("デスクトップの macOS では名前を Rust に渡し、ページの題は変えない", async () => {
    document.title = "Graphium";
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15" });
    (window as unknown as Record<string, unknown>).__TAURI__ = {};
    try {
      await printAndWait("Bread log");
      expect(invoke).toHaveBeenCalledWith("print_webview", { jobName: "Bread log" });
      expect(document.title).toBe("Graphium");
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI__;
      vi.unstubAllGlobals();
      vi.mocked(invoke).mockClear();
    }
  });

  // Windows（WebView2）は window.print() なので、ブラウザと同じくページの題で決まる。
  // 閉じた合図が来ないまま続けて印刷しても、元の題を見失わないこと
  it("デスクトップの Windows ではページの題を差し替え、続けて印刷しても元の題に戻る", async () => {
    document.title = "Graphium";
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0" });
    (window as unknown as Record<string, unknown>).__TAURI__ = {};
    try {
      await printAndWait("Bread log");
      expect(document.title).toBe("Bread log");
      await printAndWait("Second note");
      expect(document.title).toBe("Second note");
      window.dispatchEvent(new Event("afterprint"));
      expect(document.title).toBe("Graphium");
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI__;
      vi.unstubAllGlobals();
      vi.mocked(invoke).mockClear();
    }
  });
});

describe("printJobName", () => {
  it("ノートの題をそのまま使う", () => {
    expect(printJobName("パン作りの記録")).toBe("パン作りの記録");
  });

  it("ファイル名に使えない文字は置き換える（Word・Markdown の書き出しと同じ）", () => {
    expect(printJobName("A/B: test?")).toBe("A_B_ test_");
  });

  it("題が空なら null（既定の名前のまま）", () => {
    expect(printJobName("")).toBeNull();
    expect(printJobName("   ")).toBeNull();
  });
});

describe("欄に出して隠した表に空のセルがあるステップは、紙では元の表で出す", () => {
  const step = (id: string, cells: string) => `
    <div data-node-type="blockOuter" data-id="${id}"><div class="bn-block">
      <div class="react-renderer node-step"><div data-test="step-fields">欄</div></div>
      <div class="bn-block-group">
        <div data-node-type="blockOuter" data-id="${id}-t" class="gph-step-field-hidden"><div class="bn-block">
          <div class="bn-block-content" data-content-type="table"><table><tbody>
            <tr><td>名前</td><td></td></tr><tr>${cells}</tr>
          </tbody></table></div>
        </div></div>
      </div>
    </div></div>`;

  it("空のセルがあるステップだけ、欄を外して表を見せる（見出しの行の空は数えない）", () => {
    const editor = document.createElement("div");
    editor.innerHTML = step("blank", "<td>A</td><td> </td>") + step("full", "<td>B</td><td>1 g</td>");
    const clone = cloneEditorContent(editor);
    const state = (id: string) => [
      !!clone.querySelector(`[data-id="${id}"] [data-test="step-fields"]`),
      clone.querySelector(`[data-id="${id}-t"]`)!.classList.contains("gph-step-field-hidden"),
    ];
    expect(state("blank")).toEqual([false, false]);
    expect(state("full")).toEqual([true, true]);
    expect(editor.querySelectorAll("[data-test=step-fields]")).toHaveLength(2);
  });
});

describe("隠した表を元の表で出すときの表の名前", () => {
  it("画面に名前の行が無くても、目印から読んで表の上に置く", () => {
    const editor = makeEditor(
      `<div data-node-type="blockOuter" data-id="t"><div class="bn-block-content" data-content-type="table"><table></table></div></div>`,
    );
    const root = document.createElement("div");
    root.setAttribute("data-table-fold-scope", "x");
    root.innerHTML = `<span hidden data-hidden-table-id="t" data-hidden-table-name="表 1"></span>`;
    root.appendChild(editor);
    document.body.appendChild(root);
    expect(cloneEditorContent(editor).querySelector(".graphium-print-table-caption")?.textContent).toBe("表 1");
    root.remove();
  });
});

describe("cloneEditorContent（末尾の空の段落）", () => {
  const block = (type: string, inner = "") =>
    `<div data-node-type="blockOuter"><div data-node-type="blockContainer"><div class="bn-block-content" data-content-type="${type}">${inner}</div></div></div>`;
  const paragraph = (text = "") => block("paragraph", `<p class="bn-inline-content">${text}</p>`);
  const countBlocks = (html: string) => {
    const editor = makeEditor(`<div data-node-type="blockGroup">${html}</div>`);
    return cloneEditorContent(editor).querySelectorAll('[data-node-type="blockOuter"]').length;
  };

  it("最後の空の段落を 1 つだけ落とす（白紙のページを作らない）", () => {
    expect(countBlocks(block("table") + paragraph())).toBe(1);
    expect(countBlocks(block("table") + paragraph() + paragraph())).toBe(2);
  });

  it("中身のある段落・唯一の段落・改ページの直後の段落は残す", () => {
    expect(countBlocks(block("table") + paragraph("本文"))).toBe(2);
    expect(countBlocks(paragraph())).toBe(1);
    expect(countBlocks(block("pageBreak") + paragraph())).toBe(2);
  });
});

describe("閉じたトグル", () => {
  it("空のトグルの「ブロックを追加」と、データ表のボタンは紙に出さない", () => {
    const editor = document.createElement("div");
    editor.innerHTML = `<div class="bn-toggle-frame"><button class="bn-toggle-button" aria-expanded="true"></button>
      <button class="bn-toggle-add-block-button">追加</button></div><button data-data-table-ui>拡大</button>`;
    const clone = cloneEditorContent(editor);
    expect(clone.querySelectorAll(".bn-toggle-add-block-button, [data-data-table-ui]")).toHaveLength(0);
  });

  it("紙では開いて中身を出す（画面は閉じたまま）", () => {
    const editor = makeEditor(`
      <div class="bn-toggle-frame"><button class="bn-toggle-button" aria-expanded="false"></button>
        <div class="bn-toggle-slot"><div class="bn-block-content">見出し</div><div class="bn-block-group">中身</div></div></div>
    `);
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector(".bn-toggle-button")!.getAttribute("aria-expanded")).toBe("true");
    expect(editor.querySelector(".bn-toggle-button")!.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("データ表の印刷", () => {
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => [String(i), `試料 ${i}`]);

  /** 画面のデータ表（見えている行だけを持つ）に見立てた DOM */
  function makeTableEditor(getData: () => DataTablePrintData | null) {
    const editor = makeEditor(`<div data-data-table-block><div data-data-grid role="table"><div role="row">見えている行</div></div></div>`);
    registerDataTablePrint(editor.querySelector("[data-data-grid]")!, getData);
    return editor;
  }
  const data = (n: number, order = rowsOf(n).map((_, i) => i)) => () => ({
    headers: ["id", "name"],
    rows: rowsOf(n),
    order,
    numeric: [true, false],
  });

  it("素のデータから静的な表を組む（行番号つき）", () => {
    const editor = makeTableEditor(data(2));
    const clone = cloneEditorContent(editor);
    expect(clone.querySelector("[data-data-grid]")).toBeNull();
    const trs = [...clone.querySelectorAll("[data-data-table-print] tr")].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(trs).toEqual([[t("dataTable.rowNumber"), "id", "name"], ["1", "0", "試料 0"], ["2", "1", "試料 1"]]);
    expect(clone.querySelector(".graphium-print-folded-rows")).toBeNull();
    // 画面は変えない
    expect(editor.querySelector("[data-data-grid]")!.textContent).toBe("見えている行");
  });

  it("画面の並び順に従う", () => {
    const clone = cloneEditorContent(makeTableEditor(data(3, [2, 0, 1])));
    const firsts = [...clone.querySelectorAll("[data-data-table-print] tr")].slice(1).map((tr) => tr.firstElementChild!.textContent);
    expect(firsts).toEqual(["3", "1", "2"]);
  });

  it("上限を超える行は省き、省いた行数を下に書く", () => {
    const clone = cloneEditorContent(makeTableEditor(data(DATA_TABLE_PRINT_ROW_LIMIT + 3000)));
    expect(clone.querySelectorAll("[data-data-table-print] tr")).toHaveLength(DATA_TABLE_PRINT_ROW_LIMIT + 1);
    expect(clone.querySelector(".graphium-print-folded-rows")!.textContent).toBe(t("print.foldedRows", { count: "3000" }));
  });

  it("行が 0 件なら見出しだけ", () => {
    const clone = cloneEditorContent(makeTableEditor(data(0)));
    expect(clone.querySelectorAll("[data-data-table-print] tr")).toHaveLength(1);
  });

  it("データが取れないときは今のまま", () => {
    const clone = cloneEditorContent(makeTableEditor(() => null));
    expect(clone.querySelector("[data-data-grid]")!.textContent).toBe("見えている行");
  });
});
