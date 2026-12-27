// @vitest-environment jsdom
// 自作ブロックの「ほかのアプリへ貼る形」（コピーの text/html・text/plain）。
//
// ステップ・計算・Python・HTML プレビュー・図は、画面の部品（ボタン・欄の名前・入力欄）を出さず、
// Markdown の書き出しと同じ形（見出し・コード）で出す。部品ごと出すと、Word やメールに貼ったときに
// ボタンの名前が本文に混ざる。別の端末・別のブラウザから貼り直したとき（出どころの印が無い）も、
// この形から読むので、同じ文字が本文に入る。

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { CLIP_MARK_MIME } from "../lib/clipboard-trust";
import {
  copyOf,
  flat,
  mount,
  paste,
  setupClipDom,
  text,
  types,
} from "../features/block-lifecycle/editor-clip.test-helpers";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../lib/pdfjs-config", () => ({}));

beforeAll(setupClipDom);
afterEach(cleanup);

const t = (value: string) => [{ type: "text", text: value, styles: {} }];

// 要素として読まれたら困る中身（文字として出ること）
const HTML_SOURCE = '<img src="x" onerror="alert(1)"><b>x</b>';
const PY_OUTPUT = JSON.stringify({
  v: 1,
  ranAt: "2026-12-01T00:00:00.000Z",
  codeSha256: "0".repeat(64),
  runtime: "pyodide 314.0.8",
  packages: [],
  stdout: "2\n",
  stderr: "",
  repr: "",
  error: "",
  images: [],
});

const STEP = { id: "s1", type: "step", props: {}, content: t("こねる"), children: [text("s1c", "15 分こねる")] };
const CALC = {
  id: "k1",
  type: "calc",
  props: { source: "water = 250 * 0.72", results: '[{"kind":"value","text":"180"}]', scope: "note", name: "" },
  children: [],
};
const PYTHON = { id: "py1", type: "python", props: { code: "print(1 + 1)", output: PY_OUTPUT }, children: [] };
const DIAGRAM = { id: "d1", type: "diagram", props: { kind: "mermaid", source: "graph TD; A-->B" }, children: [] };
const PREVIEW = { id: "h1", type: "htmlPreview", props: { source: HTML_SOURCE }, children: [] };
// 外向けの形が改行で終わらないブロック（画面の入れ物をそのまま出す）。直後の囲みが行頭から始まることを見る
const CALLOUT = { id: "c1", type: "callout", props: { variant: "note" }, content: t("発酵は 28 度で"), children: [] };

const OWN = [STEP, CALC, PYTHON, DIAGRAM, PREVIEW];
const NOTE = [text("p1", "はじめ"), STEP, CALLOUT, CALC, CALLOUT_2(), PYTHON, DIAGRAM, PREVIEW, text("p2", "おわり")];

function CALLOUT_2() {
  return { ...CALLOUT, id: "c2", content: t("室温に戻す") };
}

/** コピーで置かれる中身（全選択） */
async function copied(content: any[]) {
  const editor = await mount(true, content);
  const data = { ...(await copyOf(editor)).data };
  cleanup();
  return data;
}

const linesOf = (plain: string) => plain.split("\n").filter((line) => line.trim() !== "");
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");

const textOf = (block: any): string =>
  Array.isArray(block.content) ? block.content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("") : "";
const codeOf = (editor: any) =>
  flat(editor.document)
    .filter((b) => b.type === "codeBlock")
    .map((b) => [b.props.language, textOf(b)]);

const CUSTOM = ["step", "calc", "python", "htmlPreview", "callout"];

describe("ほかのアプリへ貼る形（text/html）", () => {
  it("画面の部品（ボタン・入力欄・アイコン）を出さない", async () => {
    const doc = parse((await copied(OWN))["text/html"]);
    expect(doc.querySelectorAll("button, input, textarea, select, svg, [contenteditable]")).toHaveLength(0);
  });

  it("ステップは題の見出しで、中のブロックがその後ろに並ぶ", async () => {
    const doc = parse((await copied([STEP]))["text/html"]);
    expect(Array.from(doc.querySelectorAll("h2")).map((el) => el.textContent)).toEqual(["こねる"]);
    expect(doc.body.textContent?.replace(/\s+/g, "")).toBe("こねる15分こねる");
  });

  it("計算は式と結果、Python はコードと残した結果、図と HTML プレビューは元の文字を、コードとして出す", async () => {
    const doc = parse((await copied(OWN))["text/html"]);
    const codes = Array.from(doc.querySelectorAll("pre > code")).map((el) => [el.className, el.textContent]);
    expect(codes).toEqual([
      ["language-text", "water = 250 * 0.72  // 180"],
      ["language-python", "print(1 + 1)"],
      ["language-text", "2"],
      ["language-mermaid", "graph TD; A-->B"],
      ["language-html", HTML_SOURCE],
    ]);
  });

  it("HTML プレビューの中身は文字として出る（要素にならない）", async () => {
    const doc = parse((await copied([PREVIEW]))["text/html"]);
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.querySelector("b")).toBeNull();
    expect(doc.querySelector("[onerror]")).toBeNull();
  });
});

describe("ほかのアプリへ貼る形（text/plain）", () => {
  it("Markdown の書き出しと同じ形で、見出しと囲みが行頭から始まる", async () => {
    expect(linesOf((await copied(NOTE))["text/plain"])).toEqual([
      "はじめ",
      "## こねる",
      "15 分こねる",
      "発酵は 28 度で",
      "```text",
      "water = 250 * 0.72  // 180",
      "```",
      "室温に戻す",
      "```python",
      "print(1 + 1)",
      "```",
      "```text",
      "2",
      "```",
      "```mermaid",
      "graph TD; A-->B",
      "```",
      "```html",
      HTML_SOURCE,
      "```",
      "おわり",
    ]);
  });
});

describe("印の無い貼り付け（別の端末・別のブラウザから来た形）", () => {
  const expectStandard = (editor: any) => {
    const all = flat(editor.document);
    for (const type of CUSTOM) expect(types(editor)).not.toContain(type);
    expect(all.filter((b) => b.type === "heading").map((b) => [b.props.level, textOf(b)])).toEqual([[2, "こねる"]]);
    expect(codeOf(editor)).toEqual([
      ["text", "water = 250 * 0.72  // 180"],
      ["python", "print(1 + 1)"],
      ["text", "2"],
      ["html", HTML_SOURCE],
    ]);
    expect(all.filter((b) => b.type === "diagram").map((b) => b.props.source)).toEqual(["graph TD; A-->B"]);
    // 囲みが壊れると、後ろの文がコードに巻き込まれる
    expect(textOf(all[all.length - 1])).toBe("おわり");
    expect(all[all.length - 1].type).toBe("paragraph");
    // 中身の HTML が要素になっていない
    expect(editor.prosemirrorView.dom.querySelector("img, b")).toBeNull();
  };

  it("ブロックの形が届いても、ほかのアプリ向けの形から読み、標準のブロックになる", async () => {
    const data = await copied(NOTE);
    delete data[CLIP_MARK_MIME];
    expect(Object.keys(data)).toContain("blocknote/html");
    const editor = await mount();
    await paste(editor, data);
    expectStandard(editor);
  });

  it("ブロックの形が届かない（text/html と text/plain だけ）ときも同じ", async () => {
    const data = await copied(NOTE);
    const editor = await mount();
    await paste(editor, { "text/html": data["text/html"], "text/plain": data["text/plain"] });
    expectStandard(editor);
  });

  it("文字だけ（text/plain）のときも同じ", async () => {
    const data = await copied(NOTE);
    const editor = await mount();
    await paste(editor, { "text/plain": data["text/plain"] });
    expectStandard(editor);
  });
});

describe("印のある貼り付け（同じ端末のコピー）", () => {
  it("自作ブロックのまま入る", async () => {
    const data = await copied(NOTE);
    expect(Object.keys(data)).toContain(CLIP_MARK_MIME);
    const editor = await mount();
    await paste(editor, data);
    for (const type of ["step", "calc", "python", "htmlPreview", "callout", "diagram"]) {
      expect(types(editor)).toContain(type);
    }
  });
});
