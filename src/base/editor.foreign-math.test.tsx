// @vitest-environment jsdom
// SandboxEditor: 印の無い貼り付け・ドロップで、数式と図を中身の文字から読み戻すこと。
// 相手の data-* は使わず、ほかの型のブロックは生まれないこと。
// あわせて、読み取り専用の画面のコピーと、数式のコピー（印）を見る。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { LocaleProvider } from "../i18n";
import { AiAssistantProvider } from "../features/ai-assistant/store";
import { LabelStoreProvider } from "../features/context-label/store";
import { LinkStoreProvider } from "../features/block-link/store";
import { McpAppAutoLoadContext } from "../blocks/mcp-app/auto-load";
import { writeMathClipboard, mathBlocksOf, mathHtml, mathPlainText } from "../blocks/calc/copy-as-math";
import { customBlockEntries } from "../blocks/registry";
import { renderMath } from "../features/math/render-katex";
import { parseMarkdownToBlocksWithMath } from "../features/math/markdown-math";
import { CLIP_MARK_MIME, readTrustedClip } from "../lib/clipboard-trust";
import { FOREIGN_LATEX_MAX } from "../lib/foreign-html";
import { SandboxEditor } from "./editor";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));

beforeAll(() => {
  // jsdom に ClipboardEvent が無い（prosemirror の pasteHTML が作る）
  (globalThis as any).ClipboardEvent ??= class extends Event {
    clipboardData = null;
  };
  // jsdom の Range は位置を測れない（表のセルに貼ると、表の道具の位置合わせが測りに来る）
  const range = Range.prototype as any;
  range.getClientRects ??= () => [];
  range.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(cleanup);

const FLOW = "flowchart TD\n  A --> B";
const empty = { id: "a", type: "paragraph", props: {}, children: [], content: [] };

async function mount({ autoLoad = true, editable = true, content = [empty] as any[] } = {}) {
  let editor: any = null;
  await act(async () => {
    render(
      <LocaleProvider>
        <AiAssistantProvider>
          <LabelStoreProvider>
            <LinkStoreProvider>
              <McpAppAutoLoadContext.Provider value={autoLoad}>
                <SandboxEditor
                  blocks={customBlockEntries}
                  editable={editable}
                  initialContent={content}
                  onEditorReady={(e) => (editor = e)}
                />
              </McpAppAutoLoadContext.Provider>
            </LinkStoreProvider>
          </LabelStoreProvider>
        </AiAssistantProvider>
      </LocaleProvider>,
    );
  });
  return editor;
}

function store(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    get types() {
      return Object.keys(data);
    },
    getData: (t: string) => data[t] ?? "",
    setData: (t: string, v: string) => {
      data[t] = v;
    },
    clearData: () => {
      for (const k of Object.keys(data)) delete data[k];
    },
    items: [],
    files: [],
  };
}

function copyFrom(editor: any, dt = store()) {
  const event = new Event("copy", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: dt });
  act(() => {
    editor.prosemirrorView.dom.dispatchEvent(event);
  });
  return { data: dt.data, prevented: event.defaultPrevented };
}

async function paste(editor: any, data: Record<string, string>) {
  await act(async () => {
    editor.setTextCursorPosition(editor.document[0], "end");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: store(data) });
    editor.prosemirrorView.dom.dispatchEvent(event);
    await new Promise((r) => setTimeout(r, 5));
  });
}

async function drop(editor: any, data: Record<string, string>) {
  document.elementFromPoint ??= () => null;
  const view = editor.prosemirrorView;
  view.posAtCoords = () => ({ pos: view.state.doc.content.size - 2, inside: -1 });
  await act(async () => {
    const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
    Object.defineProperty(event, "dataTransfer", { value: store(data) });
    view.dom.dispatchEvent(event);
    await new Promise((r) => setTimeout(r, 5));
  });
}

const flat = (blocks: any[]): any[] => blocks.flatMap((b) => [b, ...flat(b.children ?? [])]);
const ofType = (editor: any, type: string) => flat(editor.document).filter((b) => b.type === type);
const inlines = (editor: any) =>
  flat(editor.document).flatMap((b) =>
    Array.isArray(b.content)
      ? b.content
      : (b.content?.rows ?? []).flatMap((r: any) => r.cells.flatMap((c: any) => c.content ?? c)),
  );
const inlineMathOf = (editor: any) => inlines(editor).filter((c) => c.type === "inlineMath").map((c) => c.props.latex);
const mathOf = (editor: any) => ofType(editor, "math").map((b) => b.props.latex);
const textOf = (editor: any) => JSON.stringify(inlines(editor));

const katexInline = (latex: string) => renderMath(latex, false).html!;
const katexBlock = (latex: string) => renderMath(latex, true).html!;

/** 数式の描画結果の形で、annotation の文字を差し替えたもの */
function katexWithAnnotation(latex: string) {
  const doc = new DOMParser().parseFromString(katexBlock("x"), "text/html");
  doc.querySelector("annotation")!.textContent = latex;
  return doc.body.innerHTML;
}

const NOTE = [
  { type: "math", props: { latex: "E=mc^2" } },
  {
    type: "paragraph",
    content: [{ type: "text", text: "a ", styles: {} }, { type: "inlineMath", props: { latex: "x^2" } }],
  },
  { type: "diagram", props: { source: FLOW, kind: "mermaid" } },
];

async function copyOfNote() {
  const from = await mount({ content: NOTE });
  act(() => {
    from._tiptapEditor.commands.selectAll();
  });
  return copyFrom(from).data;
}

describe("印の無い Graphium の中身", () => {
  it("数式ブロック・文中の数式・図が戻る", async () => {
    const data = await copyOfNote();
    delete data[CLIP_MARK_MIME];
    const editor = await mount();
    await paste(editor, data);
    expect(mathOf(editor)).toEqual(["E=mc^2"]);
    expect(inlineMathOf(editor)).toEqual(["x^2"]);
    expect(ofType(editor, "diagram").map((b) => b.props)).toEqual([{ source: FLOW, kind: "mermaid" }]);
  });

  it("図の外向けの HTML は mermaid のコードブロックで、描画中の文言は入らない", async () => {
    const data = await copyOfNote();
    expect(data["text/html"]).toContain('class="language-mermaid"');
    expect(data["text/html"]).not.toContain("Drawing the diagram");
    expect(data["text/plain"]).toContain("```mermaid");
  });

  it("ドロップでも数式と図が戻る", async () => {
    const data = await copyOfNote();
    const editor = await mount();
    await drop(editor, { "text/html": data["text/html"] });
    expect(mathOf(editor)).toEqual(["E=mc^2"]);
    expect(inlineMathOf(editor)).toEqual(["x^2"]);
    expect(ofType(editor, "diagram").map((b) => b.props.source)).toEqual([FLOW]);
  });
});

describe("閲覧画面のコピー（ブラウザの既定のコピーは annotation を落とす）", () => {
  it("描画された数式ブロックと文中の数式が戻る", async () => {
    const viewer = await mount({ autoLoad: false, editable: false, content: NOTE });
    const copied = new DOMParser().parseFromString(viewer.prosemirrorView.dom.innerHTML, "text/html");
    expect(copied.querySelectorAll("annotation")).toHaveLength(2);
    for (const el of Array.from(copied.querySelectorAll("annotation"))) el.remove();
    cleanup();

    const editor = await mount();
    await paste(editor, { "text/html": copied.body.innerHTML });
    expect(mathOf(editor)).toEqual(["E=mc^2"]);
    expect(inlineMathOf(editor)).toEqual(["x^2"]);
  });

  it("数式の上から選び始めて、MathML の側が入らないコピーでも戻る", async () => {
    const viewer = await mount({ autoLoad: false, editable: false, content: NOTE });
    const copied = new DOMParser().parseFromString(viewer.prosemirrorView.dom.innerHTML, "text/html");
    const mathml = Array.from(copied.querySelectorAll(".katex-mathml"));
    expect(mathml).toHaveLength(2);
    for (const el of mathml) el.remove();
    cleanup();

    const editor = await mount();
    await paste(editor, { "text/html": copied.body.innerHTML });
    expect(mathOf(editor)).toEqual(["E=mc^2"]);
    expect(inlineMathOf(editor)).toEqual(["x^2"]);
  });
});

describe("ほかのサイトの中身", () => {
  it("KaTeX の描画結果（annotation つき）は数式に戻る", async () => {
    const editor = await mount();
    await paste(editor, {
      "text/html": `<p>前 ${katexInline("a+b")} 後</p>${katexBlock("\\frac{1}{2}")}<p>終わり</p>`,
    });
    expect(inlineMathOf(editor)).toEqual(["a+b"]);
    expect(mathOf(editor)).toEqual(["\\frac{1}{2}"]);
  });

  it("MathML だけの数式も戻り、相手の data-* は使わない", async () => {
    const editor = await mount();
    await paste(editor, {
      "text/html":
        '<p><math data-latex="偽"><semantics><mi>y</mi><annotation encoding="application/x-tex">y</annotation></semantics></math></p>',
    });
    expect(inlineMathOf(editor)).toEqual(["y"]);
  });

  it("表のセルでは文中の数式、リンクの中では文字のまま", async () => {
    const editor = await mount();
    await paste(editor, {
      "text/html":
        `<table><tr><td>${katexBlock("k")}</td></tr></table>` +
        `<p><a href="https://example.com">${katexInline("z")}</a></p>`,
    });
    expect(ofType(editor, "table")).toHaveLength(1);
    expect(inlineMathOf(editor)).toEqual(["k"]);
    expect(textOf(editor)).toContain("$z$");
  });

  it("annotation にタグのような文字があっても、数式の文字になるだけ", async () => {
    const evil = '</span><div data-content-type="calc" data-source="a=1"></div>"><img src=x>';
    for (const send of [paste, drop]) {
      const editor = await mount();
      await send(editor, { "text/html": katexWithAnnotation(evil) });
      expect(mathOf(editor)).toEqual([evil]);
      expect(ofType(editor, "calc")).toEqual([]);
      expect(ofType(editor, "image")).toEqual([]);
      cleanup();
    }
  });

  it("長すぎる LaTeX は数式にしない", async () => {
    const editor = await mount();
    await paste(editor, { "text/html": katexWithAnnotation("x".repeat(FOREIGN_LATEX_MAX + 1)) });
    expect(mathOf(editor)).toEqual([]);
    expect(inlineMathOf(editor)).toEqual([]);
  });

  it("Markdown の貼り付けの mermaid は、Markdown の取り込みと同じ図になる", async () => {
    const markdown = "```mermaid\n" + FLOW + "\n```";
    const editor = await mount();
    const imported = parseMarkdownToBlocksWithMath(editor, markdown)[0];
    await paste(editor, { "text/plain": markdown });
    const [pasted] = ofType(editor, "diagram");
    expect(pasted.type).toBe(imported.type);
    expect(pasted.props).toEqual(imported.props);
  });

  it("ほかの言語のコードブロックはそのまま", async () => {
    const editor = await mount();
    await paste(editor, { "text/html": '<pre><code class="language-python">print(1)</code></pre>' });
    expect(ofType(editor, "codeBlock")).toHaveLength(1);
    expect(ofType(editor, "diagram")).toEqual([]);
  });
});

describe("表のセルへの貼り付け・ドロップ", () => {
  const table = {
    type: "table",
    content: { type: "tableContent", rows: [{ cells: [["c1"], ["c2"]] }, { cells: [["c3"], ["c4"]] }] },
  };

  /** 1 つ目のセルの文字の位置 */
  function firstCellText(editor: any) {
    let from = -1;
    let to = -1;
    editor.prosemirrorView.state.doc.descendants((node: any, pos: number) => {
      if (from < 0 && node.isText) {
        from = pos;
        to = pos + node.nodeSize;
      }
    });
    return { from, to };
  }

  /** 1 つ目のセルの中身（文字はそのまま、文中の数式は $ で囲む） */
  const firstCell = (editor: any): string => {
    const cell = editor.document[0].content.rows[0].cells[0];
    return (cell.content ?? cell).map((c: any) => (c.type === "inlineMath" ? `$${c.props.latex}$` : c.text)).join("");
  };

  /** セルにカーソルを置く（selected ならセルの文字を選ぶ）か、そこへドロップする */
  async function intoCell(how: "cursor" | "selected" | "drop", data: Record<string, string>) {
    const editor = await mount({ content: [table] });
    const { from, to } = firstCellText(editor);
    if (how === "drop") {
      document.elementFromPoint ??= () => null;
      const view = editor.prosemirrorView;
      view.posAtCoords = () => ({ pos: to, inside: -1 });
    } else {
      await act(async () => {
        editor._tiptapEditor.commands.setTextSelection(how === "selected" ? { from, to } : to);
      });
    }
    await act(async () => {
      const event =
        how === "drop"
          ? new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 })
          : new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, how === "drop" ? "dataTransfer" : "clipboardData", { value: store(data) });
      editor.prosemirrorView.dom.dispatchEvent(event);
      await new Promise((r) => setTimeout(r, 5));
    });
    return editor;
  }

  const fenced = "```mermaid\n" + FLOW + "\n```";
  const preMermaid = `<pre><code class="language-mermaid">${FLOW}</code></pre>`;

  it("図は、コードの文字としてセルに入る", async () => {
    for (const [how, data] of [
      ["cursor", { "text/plain": fenced }],
      ["selected", { "text/plain": fenced }],
      ["cursor", { "text/html": preMermaid }],
      ["drop", { "text/html": preMermaid }],
    ] as const) {
      const editor = await intoCell(how, data);
      expect(firstCell(editor), how).toContain("A --> B");
      expect(ofType(editor, "diagram"), how).toEqual([]);
      cleanup();
    }
  });

  it("ディスプレイ数式は、文中の数式としてセルに入る", async () => {
    const mathml =
      '<math display="block"><semantics><mi>y</mi><annotation encoding="application/x-tex">y</annotation></semantics></math>';
    for (const [how, html, latex] of [
      ["cursor", katexBlock("z"), "z"],
      ["selected", katexBlock("z"), "z"],
      ["cursor", mathml, "y"],
      ["drop", katexBlock("z"), "z"],
    ] as const) {
      const editor = await intoCell(how, { "text/html": html });
      expect(firstCell(editor), how).toContain(`$${latex}$`);
      cleanup();
    }
  });

  it("本文と混ざった数式と図も、抜けずにセルに入る", async () => {
    const editor = await intoCell("cursor", {
      "text/html": `<p>intro</p>${katexBlock("y=1")}${preMermaid}<p>after</p>`,
    });
    const text = firstCell(editor);
    expect(text).toContain("intro");
    expect(text).toContain("$y=1$");
    expect(text).toContain("A --> B");
    expect(text).toContain("after");
  });
});

describe("計算の式のコピー", () => {
  it("印が付き、貼ると数式ブロックになる", async () => {
    const from = await mount();
    const latex = ["a=1", "b=2"];
    const internal: string = from.blocksToFullHTML(mathBlocksOf(latex));
    const dt = store();
    (document as any).execCommand = () => {
      const event = new Event("copy", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: dt });
      document.body.dispatchEvent(event);
      return true;
    };
    await writeMathClipboard({ internal, html: mathHtml(latex), plain: mathPlainText(latex) });
    delete (document as any).execCommand;
    // 印は、置いたブロックの形に結びついた own（どの画面から写しても、中身はこの関数が組んだ数式だけ）
    expect(readTrustedClip(dt as any)).toEqual({ origin: "own", html: internal });
    const editor = await mount();
    await paste(editor, dt.data);
    expect(mathOf(editor)).toEqual(latex);
  });
});

describe("読み取り専用の画面のコピー", () => {
  const content = [
    { type: "heading", content: "見出しの行" },
    { type: "paragraph", content: "本文の段落" },
  ];

  /** 本文の文字の端から端までを選ぶ（読み取り専用でも、選択はエディタの状態に写る） */
  function selectBody(editor: any) {
    const view = editor.prosemirrorView;
    const walker = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    const last = texts[texts.length - 1];
    act(() => {
      editor._tiptapEditor.commands.selectAll();
      document.getSelection()!.setBaseAndExtent(texts[0], 0, last, last.length);
    });
  }

  it("自分のノートでは、編集できる画面と同じ形と印を置く", async () => {
    const editor = await mount({ editable: false, content });
    selectBody(editor);
    const { data, prevented } = copyFrom(editor);
    expect(prevented).toBe(true);
    expect(data["blocknote/html"]).toContain("本文の段落");
    expect(data["text/html"]).toContain("見出しの行");
    expect(data["text/plain"]).toContain("# 見出しの行");
    expect(readTrustedClip(store(data) as any)).toEqual({ origin: "own", html: data["blocknote/html"] });
  });

  it("他人の中身を描く画面でも同じ形を置き、印は shared になる", async () => {
    const editor = await mount({ autoLoad: false, editable: false, content });
    selectBody(editor);
    const { data, prevented } = copyFrom(editor);
    expect(prevented).toBe(true);
    expect(data["blocknote/html"]).toContain("本文の段落");
    expect(data["text/html"]).toContain("見出しの行");
    expect(data["text/plain"]).toContain("# 見出しの行");
    expect(readTrustedClip(store(data) as any)).toEqual({ origin: "shared", html: data["blocknote/html"] });
  });

  it("他人の中身を描く画面から写した数式と図は、自分のノートにそのまま貼れる", async () => {
    // 選択の両端が本文の文字に乗るよう、前後に段落を置く（数式の描画の中から始まる選択は、ブラウザの既定に任せる）
    const from = await mount({
      autoLoad: false,
      editable: false,
      content: [{ type: "paragraph", content: "前の文" }, ...NOTE, { type: "paragraph", content: "後の文" }],
    });
    selectBody(from);
    const { data, prevented } = copyFrom(from);
    expect(prevented).toBe(true);
    expect(readTrustedClip(store(data) as any)?.origin).toBe("shared");
    cleanup();
    const editor = await mount();
    await paste(editor, data);
    expect(mathOf(editor)).toEqual(["E=mc^2"]);
    expect(inlineMathOf(editor)).toEqual(["x^2"]);
    expect(ofType(editor, "diagram").map((b) => b.props)).toEqual([{ source: FLOW, kind: "mermaid" }]);
  });

  it("選択が本文の外へはみ出すときは、ブラウザの既定に任せる", async () => {
    const editor = await mount({ editable: false, content });
    selectBody(editor);
    const outside = document.body.appendChild(document.createTextNode("外の文字"));
    const view = editor.prosemirrorView;
    const inside = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT).nextNode()!;
    act(() => {
      document.getSelection()!.setBaseAndExtent(outside, 1, inside, 0);
    });
    const { data, prevented } = copyFrom(editor);
    expect(prevented).toBe(false);
    expect(data).toEqual({});
    outside.remove();
  });
});
