// @vitest-environment jsdom
// 本文に重ねる印を、本物の BlockNote のエディタで描いて確かめる（文書は変わらない・位置が合う）

import { readFileSync } from "node:fs";
import { BlockNoteEditor } from "@blocknote/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatEditChange } from "../../../../lib/document-types";
import { buildReviewModel } from "./review-model";
import { editReviewExtension, setEditReview } from "./review-plugin";

const text = (s: string, styles = {}) => ({ type: "text" as const, text: s, styles });
const editorMarkdown = (s: string) => `# ${s}`;
let editor: any;

function show(blocks: any[], ...changes: ChatEditChange[]) {
  editor = BlockNoteEditor.create({ initialContent: blocks, extensions: [editReviewExtension] } as any);
  const root = document.createElement("div");
  document.body.appendChild(root);
  editor.mount(root);
  const before = JSON.stringify(editor.document);
  const model = buildReviewModel(editor.document, { id: "p", target: { kind: "note", id: "n", title: "" }, changes }, () => true);
  const handlers = { accept: vi.fn(), decline: vi.fn() };
  const draw = () => setEditReview(editor._tiptapEditor.view, { rows: model.rows, activeId: null, forcible: new Set(model.rows.map((r) => r.id)), handlers });
  draw();
  const marks = (kind: "del" | "add") => [...root.querySelectorAll(`.gph-edit-${kind}`)].map((e) => e.textContent);
  return { root, before, handlers, marks, model };
}

afterEach(() => {
  editor?._tiptapEditor?.destroy();
  document.body.innerHTML = "";
});

describe("本文に重ねる印", () => {
  it("太字をまたぐ文でも、変わった数だけに印が付く。文書は変わらない", () => {
    const s = show(
      [{ id: "a", type: "paragraph", content: [text("絵文字🍞と"), text("太字", { bold: true }), text(" 30 ℃ で焼く")] }],
      { id: "r", op: "replace", blockId: "a", before: "絵文字🍞と**太字** 30 ℃ で焼く", after: "絵文字🍞と**太字** 28 ℃ で焼く" },
    );
    expect(s.marks("del").join("")).toBe("30");
    expect(s.marks("add")).toEqual(["28"]);
    expect(JSON.stringify(editor.document)).toBe(s.before);
  });

  it("改行を含む段落は、反映すると行ごとの段落に分かれる。その姿のまま見せる", () => {
    const s = show(
      [{ id: "a", type: "paragraph", content: "1 行目\n温度は 30 ℃" }],
      { id: "r", op: "replace", blockId: "a", before: "1 行目\n温度は 30 ℃", after: "1 行目\n温度は 28 ℃" },
    );
    expect(s.marks("del").join("")).toBe("温度は 30 ℃");
    expect(s.marks("add")).toEqual(["温度は 28 ℃"]);
    expect(JSON.stringify(editor.document)).toBe(s.before);
  });

  it("子を持つ段落の後ろに足す案は、子のあと（反映したときに入る所）に出る", () => {
    const s = show(
      [{ id: "a", type: "paragraph", content: "親", children: [{ id: "b", type: "paragraph", content: "子" }] }, { id: "c", type: "paragraph", content: "次" }],
      { id: "i", op: "insert", blockId: "a", before: "親", after: "足す文" },
    );
    const all = s.root.textContent ?? "";
    expect(all.indexOf("子")).toBeLessThan(all.indexOf("足す文"));
    expect(all.indexOf("足す文")).toBeLessThan(all.indexOf("次"));
  });

  it("AI の文字は、HTML としてではなく文字として出る", () => {
    const s = show(
      [{ id: "a", type: "paragraph", content: "元" }],
      { id: "i", op: "insert", blockId: "a", before: "元", after: "<img src=x onerror=alert(1)>" },
    );
    expect(s.root.querySelector(".gph-edit-added img")).toBeNull();
  });

  it("✓ と × は、その変更の ID を渡す", () => {
    const s = show([{ id: "a", type: "paragraph", content: "消す文" }], { id: "d", op: "delete", blockId: "a", before: "消す文" });
    s.root.querySelector<HTMLElement>('[data-test="edit-review-accept"]')!.click();
    s.root.querySelector<HTMLElement>('[data-test="edit-review-decline"]')!.click();
    expect(s.handlers.accept).toHaveBeenCalledWith("d");
    expect(s.handlers.decline).toHaveBeenCalledWith("d");
  });

  it("印刷では印だけを外し、直しの相手の本文は残す", () => {
    const css = readFileSync("src/app.css", "utf8");
    const print = css.slice(css.indexOf("/* 印刷・PDF は、いまの本文だけを出す"));
    const hidden = print.slice(print.indexOf("{") + 1, print.indexOf("{", print.indexOf("{") + 1)).trim();
    const s = show(
      [{ id: "a", type: "paragraph", content: "温度は 30 ℃" }, { id: "b", type: "heading", content: "消す見出し" }, { id: "c", type: "paragraph", content: "自分の文" }],
      { id: "r", op: "replace", blockId: "a", before: "温度は 30 ℃", after: "温度は 28 ℃" },
      { id: "d", op: "delete", blockId: "b", before: editorMarkdown("消す見出し") },
      { id: "i", op: "insert", blockId: "a", before: "", after: "足す文" },
      { id: "x", op: "replace", blockId: "c", before: "前の文", after: "AI の文" },
    );
    s.root.classList.add("bn-editor");
    for (const e of s.root.querySelectorAll(hidden)) e.remove();
    const left = [...s.root.querySelectorAll(".bn-block-content")].map((e) => e.textContent);
    expect(left.slice(0, 3)).toEqual(["温度は 30 ℃", "消す見出し", "自分の文"]);
    expect(s.root.textContent).not.toMatch(/28|足す文|AI の文/);
  });
});
