// @vitest-environment jsdom
// テンプレートの差し込みを実物の BlockNote で確かめる。本文の印の ID・取り消し・表の名前の参照。
import { act, cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { mount, setupClipDom, flat } from "../block-lifecycle/editor-clip.test-helpers";
import { parseAttributeBinding } from "../inline-label/attribute-binding";
import { tableDisplayNamesOf } from "../table-meta/auto-name";
import { collectTableColumns } from "../../blocks/calc/table-scope";
import { insertPageTemplate, type TemplateTargetStores } from "./insert";
import type { PageTemplate } from "./types";

beforeAll(() => {
  setupClipDom();
  (globalThis as any).CSS ??= { escape: (v: string) => v };
});
afterEach(cleanup);

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const template: PageTemplate = {
  name: "t",
  savedAt: "",
  pageTitle: "t",
  blocks: [
    {
      id: "p",
      type: "paragraph",
      content: [
        t("粉末", { inlineMaterial: "ent_material_a" }),
        t("900 ℃", { inlineAttribute: "ent_attribute_a@ent_material_a" }),
      ],
      children: [],
    },
    {
      id: "tb",
      type: "table",
      content: {
        type: "tableContent",
        rows: [{ cells: [[t("試料")], [t("質量")]] }, { cells: [[t("A")], [t("2")]] }],
      },
      children: [],
    },
  ],
  labels: [],
  attributes: [],
  tableMeta: { tb: { caption: "配合表" } },
};

const noop: TemplateTargetStores = {
  setLabel: () => {},
  setAttributes: () => {},
  addLink: () => {},
  addColumnType: () => {},
  setColumnChoices: () => {},
  setCaption: () => {},
  setSource: () => {},
  setMediaLabel: () => {},
};

describe("差し込みと本文の印", () => {
  it("2 回挿しても印の ID は重ならず、値は挿した側の物を指す。表の名前で読める。取り消し 1 回で戻る", async () => {
    const editor = await mount(true, [{ id: "a", type: "paragraph", content: [t("本文")] }]);
    const captions: Record<string, { caption: string }> = {};
    const stores = { ...noop, setCaption: (id: string, caption: string) => void (captions[id] = { caption }) };
    const insert = async () => {
      await act(async () => {
        const blocks = editor.document;
        insertPageTemplate(editor, blocks[blocks.length - 1], template, stores);
        await new Promise((r) => setTimeout(r, 0));
      });
    };
    await insert();
    await new Promise((r) => setTimeout(r, 600));
    const before = JSON.stringify(editor.document);
    await insert();
    const marks = (key: string): string[] =>
      flat(editor.document).flatMap((b) =>
        Array.isArray(b.content) ? b.content.flatMap((c: any) => (c.styles?.[key] ? [c.styles[key]] : [])) : [],
      );
    const materials = marks("inlineMaterial");
    const values = marks("inlineAttribute").map(parseAttributeBinding);
    expect(materials).toHaveLength(2);
    expect(new Set(materials).size).toBe(2);
    expect(values.map((v) => v.parentEntityId)).toEqual(materials);

    // 同じ名前の表が 2 つになるのは複製と同じ扱い（式は文書順で先の表を読む）
    const names = tableDisplayNamesOf(editor.document, captions as any);
    expect([...names.values()]).toEqual(["配合表", "配合表"]);
    const read = collectTableColumns(editor.document, names);
    expect(read.get("配合表")?.has("質量")).toBe(true);

    await act(async () => {
      editor.undo();
    });
    expect(JSON.stringify(editor.document)).toBe(before);
  });
});
