// @vitest-environment jsdom
// SandboxEditor: 長い入力・変わった形の入力を貼っても、固まらず、貼った文字が入ること。
// patches/@blocknote__core の直しの回帰ガード。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { LocaleProvider } from "../i18n";
import { AiAssistantProvider } from "../features/ai-assistant/store";
import { LabelStoreProvider } from "../features/context-label/store";
import { LinkStoreProvider } from "../features/block-link/store";
import { McpAppAutoLoadContext } from "../blocks/mcp-app/auto-load";
import { customBlockEntries } from "../blocks/registry";
import { parseMarkdownToBlocksWithMath } from "../features/math/markdown-math";
import { SandboxEditor } from "./editor";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));

beforeAll(() => {
  // jsdom に ClipboardEvent が無い（prosemirror の pasteHTML が作る）
  (globalThis as any).ClipboardEvent ??= class extends Event {
    clipboardData = null;
  };
});

afterEach(cleanup);

// 時間の上限
const LIMIT_MS = 8_000;
const TEST_TIMEOUT = 300_000;

async function mount() {
  let editor: any = null;
  await act(async () => {
    render(
      <LocaleProvider>
        <AiAssistantProvider>
          <LabelStoreProvider>
            <LinkStoreProvider>
              <McpAppAutoLoadContext.Provider value={true}>
                <SandboxEditor
                  blocks={customBlockEntries}
                  editable
                  initialContent={[{ id: "a", type: "paragraph", props: {}, children: [], content: [] }] as any[]}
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

function store(data: Record<string, string>) {
  return {
    get types() {
      return Object.keys(data);
    },
    getData: (t: string) => data[t] ?? "",
    setData: () => {},
    clearData: () => {},
    items: [],
    files: [],
  };
}

/** 貼り付けを起こして、かかった時間（ms）を返す */
async function paste(editor: any, data: Record<string, string>): Promise<number> {
  let took = 0;
  await act(async () => {
    editor.setTextCursorPosition(editor.document[0], "end");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: store(data) });
    const start = performance.now();
    editor.prosemirrorView.dom.dispatchEvent(event);
    took = performance.now() - start;
    await new Promise((r) => setTimeout(r, 5));
  });
  return took;
}

const flat = (blocks: any[]): any[] => blocks.flatMap((b) => [b, ...flat(b.children ?? [])]);
/** 文書の文字（リンクの中の文字も含む） */
const textOf = (blocks: any[]): string =>
  flat(blocks)
    .flatMap((b) => (Array.isArray(b.content) ? b.content : []))
    .map((c: any) => (c.type === "link" ? c.content.map((x: any) => x.text).join("") : (c.text ?? "")))
    .join("");
const linksOf = (blocks: any[]): string[] =>
  flat(blocks)
    .flatMap((b) => (Array.isArray(b.content) ? b.content : []))
    .filter((c: any) => c.type === "link")
    .map((c: any) => c.href);

/** パイプが多く、最後がパイプで終わらない行（表の行に見えて、表の行ではない） */
const openRow = (pipes: number) => `|${" a |".repeat(pipes - 1)} tail`;

describe("長い入力の貼り付け", () => {
  it(
    "切れ目のない長い並びを貼っても固まらず、文字が入る",
    async () => {
      const editor = await mount();
      const run = "a".repeat(150_000);
      const took = await paste(editor, { "text/plain": run });
      expect(took).toBeLessThan(LIMIT_MS);
      expect(textOf(editor.document)).toBe(run);
    },
    TEST_TIMEOUT,
  );

  it(
    "ドットや閉じ括弧が長く続く並びを貼っても固まらない",
    async () => {
      const editor = await mount();
      const text = `${"a.".repeat(40_000)} https://example.com/${")".repeat(60_000)}`;
      const took = await paste(editor, { "text/plain": text });
      expect(took).toBeLessThan(LIMIT_MS);
      expect(linksOf(editor.document)).toEqual(["https://example.com/"]);
    },
    TEST_TIMEOUT,
  );

  it(
    "空行が大量に続く文字を貼っても固まらない",
    async () => {
      const editor = await mount();
      const took = await paste(editor, { "text/plain": `first${"\n".repeat(60_000)}last` });
      expect(took).toBeLessThan(LIMIT_MS);
      expect(textOf(editor.document)).toBe("firstlast");
    },
    TEST_TIMEOUT,
  );
});

describe("表の行に見える行", () => {
  it(
    "最後がパイプで終わらない行を貼っても固まらず、文字が入る",
    async () => {
      const editor = await mount();
      const row = openRow(30);
      const took = await paste(editor, { "text/plain": `text\n${row}` });
      expect(took).toBeLessThan(LIMIT_MS);
      expect(textOf(editor.document)).toContain(row.trim());
    },
    TEST_TIMEOUT,
  );

  it(
    "HTML と一緒に貼っても固まらない",
    async () => {
      const editor = await mount();
      const row = openRow(30);
      const took = await paste(editor, { "text/html": `<p>hello</p>`, "text/plain": `hello\n${row}` });
      expect(took).toBeLessThan(LIMIT_MS);
      expect(textOf(editor.document)).toContain("hello");
    },
    TEST_TIMEOUT,
  );

  it(
    "Markdown の読み込みでも固まらず、段落のまま読める",
    async () => {
      const editor = await mount();
      const row = openRow(30);
      const start = performance.now();
      const blocks = parseMarkdownToBlocksWithMath(editor, `text\n${row}\n\n> quote\n> ${row}`);
      expect(performance.now() - start).toBeLessThan(LIMIT_MS);
      expect(blocks.map((b) => b.type)).toEqual(["paragraph", "quote"]);
      expect(textOf(blocks)).toContain(row.trim());
    },
    TEST_TIMEOUT,
  );

  it("本物の表の行は今までどおり表になる", async () => {
    const editor = await mount();
    const blocks = parseMarkdownToBlocksWithMath(editor, "text\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nafter\n| x | y |");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "table", "paragraph", "paragraph"]);
  });
});

describe("リンクにならない形のホスト名", () => {
  // 読めない候補はリンクにせず、文字として入る
  it.each([
    ["範囲外のポート", "see 1.example.com:99999 now"],
    ["不正な punycode", "see xn--a.example.com now"],
  ])("%s: 文字として入る", async (_name, text) => {
    const editor = await mount();
    await paste(editor, { "text/plain": text });
    expect(textOf(editor.document)).toBe(text);
    expect(linksOf(editor.document)).toEqual([]);
  });

  it("HTML で貼っても文字が入る", async () => {
    const editor = await mount();
    await paste(editor, { "text/html": "<p>see 1.example.com:99999 now</p>" });
    expect(textOf(editor.document)).toBe("see 1.example.com:99999 now");
  });

  it("ふつうの URL・ドメイン・メールアドレスは今までどおりリンクになる", async () => {
    const editor = await mount();
    await paste(editor, {
      "text/plain": "a https://example.com/x?y=1 b example.org c 1.example.com:8080 d (see www.example.net/a).",
    });
    expect(linksOf(editor.document)).toEqual([
      "https://example.com/x?y=1",
      "https://example.org",
      "https://1.example.com:8080",
      "https://www.example.net/a",
    ]);
  });
});
