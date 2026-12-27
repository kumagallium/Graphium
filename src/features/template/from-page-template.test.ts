// PageTemplate → 挿入用 / 新規ノート用の変換テスト。
// id の振り直しと blockId→path 変換を外すと、ラベルや表のふるまいが
// 別のブロックに付く（ユーザーのノートが静かに壊れる）ので単体で押さえる。

import { describe, it, expect } from "vitest";
import {
  pageTemplateToBuildResult,
  buildDocumentFromTemplate,
  remapTemplateBlocks,
} from "./from-page-template";
import type { PageTemplate } from "./types";

function makeTemplate(overrides: Partial<PageTemplate> = {}): PageTemplate {
  return {
    name: "焼結テンプレ",
    savedAt: "2026-09-01T00:00:00Z",
    pageTitle: "焼結の手順",
    blocks: [
      { id: "h1", type: "heading", props: { level: 1 }, content: [], children: [] },
      {
        id: "s1",
        type: "step",
        content: [],
        children: [
          { id: "p1", type: "paragraph", content: [], children: [] },
          {
            id: "t1",
            type: "table",
            content: {
              rows: [
                { cells: [[{ type: "text", text: "試料" }], [{ type: "text", text: "温度" }]] },
              ],
            },
            children: [],
          },
        ],
      },
    ],
    labels: [["s1", "procedure"]],
    attributes: [["s1", { checked: false, executor: "human", status: "planned" }]],
    ...overrides,
  };
}

describe("remapTemplateBlocks", () => {
  it("すべてのブロックに新しい id を振り、元のテンプレートは変更しない", () => {
    const tpl = makeTemplate();
    const { blocks, idMap } = remapTemplateBlocks(tpl);
    expect(tpl.blocks[0].id).toBe("h1"); // 元は無傷
    expect(blocks[0].id).not.toBe("h1");
    expect(idMap.get("s1")).toBe(blocks[1].id);
    expect(idMap.get("p1")).toBe(blocks[1].children[0].id);
    // 全部ユニーク
    const ids = [blocks[0].id, blocks[1].id, ...blocks[1].children.map((c: any) => c.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("blockId → path（ルートからのインデックス配列）を作る", () => {
    const { pathMap } = remapTemplateBlocks(makeTemplate());
    expect(pathMap.get("h1")).toEqual([0]);
    expect(pathMap.get("s1")).toEqual([1]);
    expect(pathMap.get("p1")).toEqual([1, 0]);
    expect(pathMap.get("t1")).toEqual([1, 1]);
  });

  it("計算ブロックの書き戻し先を、振り直した表の id に貼り替える", () => {
    const tpl = makeTemplate();
    tpl.blocks[1].children.push({
      id: "c1",
      type: "calc",
      props: { source: "mol = 1", results: "", targets: JSON.stringify({ mol: { tableBlockId: "t1", column: "mol" } }) },
      content: undefined,
      children: [],
    });
    const { blocks, idMap } = remapTemplateBlocks(tpl);
    const calc = blocks[1].children[2];
    expect(JSON.parse(calc.props.targets).mol.tableBlockId).toBe(idMap.get("t1"));
    // 元のテンプレートは無傷（保存済みのテンプレートを何度でも差し込めるように）
    expect(JSON.parse(tpl.blocks[1].children[2].props.targets).mol.tableBlockId).toBe("t1");
  });
});

describe("pageTemplateToBuildResult", () => {
  it("labels と attributes が path に変換される", () => {
    const r = pageTemplateToBuildResult(makeTemplate());
    expect(r.labels).toEqual([{ path: [1], label: "procedure" }]);
    expect(r.attributes).toEqual([
      { path: [1], attributes: { checked: false, executor: "human", status: "planned" } },
    ]);
  });

  it("本文に無い blockId のラベル・属性は捨てる", () => {
    const r = pageTemplateToBuildResult(
      makeTemplate({
        labels: [["missing", "procedure"]],
        attributes: [["missing", { checked: true, executor: "ai", status: "done" }]],
      }),
    );
    expect(r.labels).toEqual([]);
    expect(r.attributes).toBeUndefined();
  });

  it("tableMeta の先頭列のふるまいが columnTypes になる", () => {
    const r = pageTemplateToBuildResult(
      makeTemplate({
        tableMeta: { t1: { caption: "試料表", columns: { 試料: ["note-link"] } } },
      }),
    );
    expect(r.columnTypes).toEqual([{ path: [1, 1], type: "note-link" }]);
  });

  it("先頭列以外に付いたふるまいは columnName を載せて復元する", () => {
    const r = pageTemplateToBuildResult(
      makeTemplate({ tableMeta: { t1: { columns: { 温度: ["datetime-auto"] } } } }),
    );
    expect(r.columnTypes).toEqual([{ path: [1, 1], type: "datetime-auto", columnName: "温度" }]);
  });

  it("保護（protected）は先頭列でもそれ以外でも運ばれる", () => {
    const r = pageTemplateToBuildResult(
      makeTemplate({ tableMeta: { t1: { columns: { 試料: ["protected"], 温度: ["protected", "datetime-auto"] } } } }),
    );
    expect(r.columnTypes).toEqual([
      { path: [1, 1], type: "protected" },
      { path: [1, 1], type: "protected", columnName: "温度" },
      { path: [1, 1], type: "datetime-auto", columnName: "温度" },
    ]);
  });

  it("新規ノートにも protected がその列名のまま記録される", () => {
    const doc = buildDocumentFromTemplate(
      makeTemplate({ tableMeta: { t1: { columns: { 温度: ["protected"] } } } }),
      { title: "N", templateFrom: { sharedId: "sid-1", name: "T", version: 1 } as any },
    );
    const tableId = doc.pages[0].blocks[1].children[1].id;
    expect(doc.pages[0].tableMeta![tableId].columns).toEqual({ 温度: ["protected"] });
  });

  it("選択肢の列は、一覧ごと運ばれる", () => {
    const template = makeTemplate({ tableMeta: { t1: { columns: { 温度: ["select"] }, choices: { 温度: ["高", "低"] } } } });
    expect(pageTemplateToBuildResult(template).columnTypes).toEqual([
      { path: [1, 1], type: "select", columnName: "温度", choices: ["高", "低"] },
    ]);
    const doc = buildDocumentFromTemplate(template, {
      title: "N",
      templateFrom: { sharedId: "sid-1", name: "T", version: 1 } as any,
    });
    const tableId = doc.pages[0].blocks[1].children[1].id;
    expect(doc.pages[0].tableMeta![tableId]).toMatchObject({ columns: { 温度: ["select"] }, choices: { 温度: ["高", "低"] } });
  });

  it("見出しに実在しない列名のふるまいは落とす", () => {
    const r = pageTemplateToBuildResult(
      makeTemplate({ tableMeta: { t1: { columns: { 消えた列: ["datetime-auto"] } } } }),
    );
    expect(r.columnTypes).toBeUndefined();
  });

  it("provLinks は付けない", () => {
    expect(pageTemplateToBuildResult(makeTemplate()).provLinks).toBeUndefined();
  });
});

describe("buildDocumentFromTemplate", () => {
  const templateFrom = {
    sharedId: "sid-1",
    hash: "sha256:abc",
    title: "焼結テンプレ",
    usedAt: "2026-09-04T00:00:00Z",
  };

  it("1 ページのノートを組み立て、templateFrom を載せる", () => {
    const doc = buildDocumentFromTemplate(makeTemplate(), {
      title: "9/4 の焼結",
      templateFrom,
    });
    expect(doc.title).toBe("9/4 の焼結");
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0].id).toBe("main");
    expect(doc.pages[0].title).toBe("9/4 の焼結");
    expect(doc.templateFrom).toEqual(templateFrom);
    expect(doc.sharedRef).toBeUndefined();
    expect(doc.forkedFrom).toBeUndefined();
    expect(doc.documentProvenance).toBeUndefined();
  });

  it("page.labels は新しい blockId をキーに復元される", () => {
    const doc = buildDocumentFromTemplate(makeTemplate(), {
      title: "N",
      templateFrom,
    });
    const stepId = doc.pages[0].blocks[1].id;
    expect(stepId).not.toBe("s1");
    expect(doc.pages[0].labels).toEqual({ [stepId]: "procedure" });
  });

  it("tableMeta / mediaInlineLabels も新しい blockId に貼り替わる", () => {
    const doc = buildDocumentFromTemplate(
      makeTemplate({
        tableMeta: { t1: { caption: "試料表", columns: { 試料: ["note-link"] } } },
        mediaInlineLabels: { p1: { label: "material", entityId: "e1" } },
      }),
      { title: "N", templateFrom },
    );
    const tableId = doc.pages[0].blocks[1].children[1].id;
    const paraId = doc.pages[0].blocks[1].children[0].id;
    expect(Object.keys(doc.pages[0].tableMeta ?? {})).toEqual([tableId]);
    expect(doc.pages[0].tableMeta![tableId].caption).toBe("試料表");
    expect(doc.pages[0].mediaInlineLabels).toEqual({
      [paraId]: { label: "material", entityId: "e1" },
    });
  });

  it("先頭列以外のふるまいは、新規ノートでもその列名のまま記録される", () => {
    const doc = buildDocumentFromTemplate(
      makeTemplate({
        tableMeta: { t1: { columns: { 試料: ["note-link"], 温度: ["datetime-auto"] } } },
      }),
      { title: "N", templateFrom },
    );
    const tableId = doc.pages[0].blocks[1].children[1].id;
    expect(doc.pages[0].tableMeta![tableId].columns).toEqual({
      試料: ["note-link"],
      温度: ["datetime-auto"],
    });
  });

  it("tableMeta.noteLinks（共有元のノート id）は引き継がない", () => {
    const doc = buildDocumentFromTemplate(
      makeTemplate({
        tableMeta: { t1: { caption: "表", noteLinks: { 行1: "note-of-someone-else" } } },
      }),
      { title: "N", templateFrom },
    );
    const tableId = doc.pages[0].blocks[1].children[1].id;
    expect(doc.pages[0].tableMeta![tableId].noteLinks).toBeUndefined();
    expect(doc.pages[0].tableMeta![tableId].caption).toBe("表");
  });

  it("注釈が無ければ tableMeta / mediaInlineLabels のフィールド自体を付けない", () => {
    const doc = buildDocumentFromTemplate(makeTemplate(), { title: "N", templateFrom });
    expect(doc.pages[0].tableMeta).toBeUndefined();
    expect(doc.pages[0].mediaInlineLabels).toBeUndefined();
  });

  it("同じテンプレートから 2 回作っても blockId は衝突しない", () => {
    const tpl = makeTemplate();
    const a = buildDocumentFromTemplate(tpl, { title: "A", templateFrom });
    const b = buildDocumentFromTemplate(tpl, { title: "B", templateFrom });
    expect(a.pages[0].blocks[1].id).not.toBe(b.pages[0].blocks[1].id);
  });
});

describe("cells が配列でない表", () => {
  it("差し込み用の変換が投げない", () => {
    const template = {
      name: "t",
      pageTitle: "",
      blocks: [{ id: "b1", type: "table", content: { type: "tableContent", rows: [{ cells: 5 }] } }],
      labels: [],
      tableMeta: { b1: { columns: { a: ["datetime"] } } },
    };
    expect(() => pageTemplateToBuildResult(template as any)).not.toThrow();
  });
});
