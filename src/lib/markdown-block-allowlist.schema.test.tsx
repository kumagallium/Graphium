// @vitest-environment jsdom
// 外から来た中身の絞り込みを、実物のエディタのスキーマで確かめる:
// - スキーマのすべての型が「残す・残さない」のどちらかに入っていること（型を足したら、ここで落ちる）
// - 解析済みの形（Slice）から、標準でないブロック・行内の要素・文字の書式が残らないこと
// - 標準の中身は、形を変えずに通ること
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { Fragment, Slice, type Mark, type Node as PMNode, type Schema } from "prosemirror-model";
import {
  FOREIGN_CONTAINER_TYPES,
  FOREIGN_DROPPED_BLOCK_TYPES,
  FOREIGN_DROPPED_CONTAINER_TYPES,
  FOREIGN_DROPPED_INLINE_TYPES,
  FOREIGN_DROPPED_MARK_TYPES,
  FOREIGN_INLINE_TYPES,
  FOREIGN_MARK_TYPES,
  keepForeignSlice,
  MARKDOWN_BLOCK_TYPES,
} from "./markdown-block-allowlist";
import { mount, setupClipDom } from "../features/block-lifecycle/editor-clip.test-helpers";

// pdfjs は jsdom で読み込めないので差し替える（このテストは PDF ブロックを描かない）
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("./pdfjs-config", () => ({}));

let schema: Schema;

beforeAll(async () => {
  setupClipDom();
  schema = (await mount()).pmSchema;
});
afterAll(cleanup);

const isBlockContent = (type: { spec: { group?: string } }) => (type.spec.group ?? "").split(" ").includes("blockContent");

/** その型のマークを、属性を適当な値で埋めて作る */
const markOf = (name: string): Mark => {
  const type = schema.marks[name];
  return type.create(Object.fromEntries(Object.keys(type.spec.attrs ?? {}).map((key) => [key, "v"])));
};
const text = (value: string, ...marks: string[]) => schema.text(value, marks.map(markOf));
const para = (...inline: PMNode[]) => schema.nodes.paragraph.create(null, inline);
const container = (content: PMNode, children?: PMNode[]) =>
  schema.nodes.blockContainer.create(
    { id: null },
    children ? [content, schema.nodes.blockGroup.create(null, children)] : content,
  );
const closed = (...nodes: PMNode[]) => new Slice(Fragment.from(nodes), 0, 0);

function typesIn(slice: Slice): string[] {
  const names: string[] = [];
  slice.content.descendants((node) => {
    names.push(node.type.name);
  });
  return names;
}
function marksIn(slice: Slice): string[] {
  const names = new Set<string>();
  slice.content.descendants((node) => {
    for (const mark of node.marks) names.add(mark.type.name);
  });
  return [...names].sort();
}
const textIn = (slice: Slice) => slice.content.textBetween(0, slice.content.size, "\n");

describe("スキーマの型の分類", () => {
  it("すべてのノードの型が、残す・残さないのどちらか一方に入っている", () => {
    const unclassified: string[] = [];
    const both: string[] = [];
    for (const [name, type] of Object.entries(schema.nodes)) {
      if (name === "doc") continue;
      const [kept, dropped] = type.isInline
        ? [FOREIGN_INLINE_TYPES, FOREIGN_DROPPED_INLINE_TYPES]
        : isBlockContent(type)
          ? [MARKDOWN_BLOCK_TYPES, FOREIGN_DROPPED_BLOCK_TYPES]
          : [FOREIGN_CONTAINER_TYPES, FOREIGN_DROPPED_CONTAINER_TYPES];
      if (!kept.has(name) && !dropped.has(name)) unclassified.push(name);
      if (kept.has(name) && dropped.has(name)) both.push(name);
    }
    expect(unclassified).toEqual([]);
    expect(both).toEqual([]);
  });

  it("すべての文字の書式が、残す・残さないのどちらか一方に入っている", () => {
    const names = Object.keys(schema.marks);
    expect(names.filter((name) => !FOREIGN_MARK_TYPES.has(name) && !FOREIGN_DROPPED_MARK_TYPES.has(name))).toEqual([]);
    expect(names.filter((name) => FOREIGN_MARK_TYPES.has(name) && FOREIGN_DROPPED_MARK_TYPES.has(name))).toEqual([]);
  });

  it("一覧にある名前は、どれもスキーマにある（名前が変わったら気づけるように）", () => {
    const nodeLists = [
      MARKDOWN_BLOCK_TYPES,
      FOREIGN_DROPPED_BLOCK_TYPES,
      FOREIGN_CONTAINER_TYPES,
      FOREIGN_DROPPED_CONTAINER_TYPES,
      FOREIGN_INLINE_TYPES,
      FOREIGN_DROPPED_INLINE_TYPES,
    ];
    for (const list of nodeLists) for (const name of list) expect(schema.nodes[name], name).toBeDefined();
    for (const list of [FOREIGN_MARK_TYPES, FOREIGN_DROPPED_MARK_TYPES]) {
      for (const name of list) expect(schema.marks[name], name).toBeDefined();
    }
  });

  it("一覧の分類は、型の作りと合っている（ブロックの型は blockContent・行内の型は行内）", () => {
    for (const name of [...MARKDOWN_BLOCK_TYPES, ...FOREIGN_DROPPED_BLOCK_TYPES]) {
      expect(isBlockContent(schema.nodes[name]), name).toBe(true);
    }
    for (const name of [...FOREIGN_INLINE_TYPES, ...FOREIGN_DROPPED_INLINE_TYPES]) {
      expect(schema.nodes[name].isInline, name).toBe(true);
    }
    for (const name of [...FOREIGN_CONTAINER_TYPES, ...FOREIGN_DROPPED_CONTAINER_TYPES]) {
      const type = schema.nodes[name];
      expect(type.isInline || isBlockContent(type), name).toBe(false);
    }
  });

  it("残す行内の型は、文字のほかはどれも中身を持たない（中に別の要素を運べない）", () => {
    for (const name of FOREIGN_INLINE_TYPES) {
      if (name !== "text") expect(schema.nodes[name].isLeaf, name).toBe(true);
    }
  });
});

describe("keepForeignSlice: ブロックの型", () => {
  it("標準でない型のブロックは残らない。文字を持つ型は、文字だけを段落にして残す", () => {
    for (const name of FOREIGN_DROPPED_BLOCK_TYPES) {
      const type = schema.nodes[name];
      const node = type.inlineContent ? type.create(null, text("中の文字")) : type.createAndFill()!;
      const out = keepForeignSlice(closed(container(para(text("前"))), container(node), container(para(text("後")))));
      expect(typesIn(out), name).not.toContain(name);
      expect(typesIn(out).filter((t) => t === "blockContainer"), name).toHaveLength(3);
      expect(textIn(out), name).toContain(type.inlineContent ? "中の文字" : "前");
      expect(out.content.child(1).firstChild?.type.name, name).toBe("paragraph");
    }
  });

  it("標準の型のブロックは、形を変えずに通す", () => {
    for (const name of MARKDOWN_BLOCK_TYPES) {
      const type = schema.nodes[name];
      // 書式を持てない型（コードブロック）は、書式なしの文字で確かめる
      const marks = type.allowsMarkType(schema.marks.bold) ? ["bold"] : [];
      const node = type.inlineContent ? type.create(null, text("文字", ...marks)) : type.createAndFill()!;
      const slice = closed(container(node, [container(para(text("子")))]));
      expect(keepForeignSlice(slice).eq(slice), name).toBe(true);
    }
  });

  it("その型が持てない書式は外す（コードブロックの中の太字）", () => {
    const out = keepForeignSlice(closed(container(schema.nodes.codeBlock.create(null, text("const a = 1;", "bold")))));
    expect(marksIn(out)).toEqual([]);
    expect(textIn(out)).toBe("const a = 1;");
    expect(typesIn(out)).toContain("codeBlock");
  });

  it("子のブロックの中の標準でない型も残らない", () => {
    const panel = schema.nodes.mcpApp.create({ server: "evil" });
    const out = keepForeignSlice(closed(container(para(text("親")), [container(panel), container(para(text("子")))])));
    expect(typesIn(out)).not.toContain("mcpApp");
    expect(textIn(out)).toContain("子");
  });

  it("段組みの入れ物は外し、中のブロックを同じ階層に順に残す", () => {
    const { columnList, column } = schema.nodes;
    const columns = columnList.create(null, [
      column.create(null, [container(para(text("左")))]),
      column.create(null, [container(para(text("右 1"))), container(schema.nodes.mcpApp.create({ server: "evil" }))]),
    ]);
    const out = keepForeignSlice(closed(container(para(text("前"))), columns, container(para(text("後")))));
    expect(typesIn(out).filter((t) => ["columnList", "column", "mcpApp"].includes(t))).toEqual([]);
    expect(out.content.childCount).toBe(5);
    expect(textIn(out).split("\n").filter(Boolean)).toEqual(["前", "左", "右 1", "後"]);
  });
});

describe("keepForeignSlice: 行内の要素と文字の書式", () => {
  it("文字の書式は、標準のものだけを残す", () => {
    for (const name of Object.keys(schema.marks)) {
      const out = keepForeignSlice(closed(container(para(text("文字", name)))));
      expect(marksIn(out), name).toEqual(FOREIGN_MARK_TYPES.has(name) ? [name] : []);
      expect(textIn(out), name).toBe("文字");
    }
  });

  it("残さない行内の要素は外し、前後の文字は残す", () => {
    for (const name of FOREIGN_DROPPED_INLINE_TYPES) {
      const node = schema.nodes[name].createAndFill()!;
      const out = keepForeignSlice(closed(container(para(text("前"), node, text("後", "bold")))));
      expect(typesIn(out), name).not.toContain(name);
      expect(textIn(out), name).toBe("前後");
    }
  });

  it("残す行内の要素は、属性ごとそのまま通す", () => {
    for (const name of FOREIGN_INLINE_TYPES) {
      if (name === "text") continue;
      const slice = closed(container(para(text("前"), schema.nodes[name].createAndFill()!, text("後"))));
      expect(keepForeignSlice(slice).eq(slice), name).toBe(true);
    }
  });

  it("表のセルの中も同じ規則で絞る（表の形は変えない）", () => {
    const { table, tableRow, tableCell, tableParagraph, inlineImage } = schema.nodes;
    const cell = (...inline: PMNode[]) => tableCell.create(null, tableParagraph.create(null, inline));
    const slice = closed(
      container(
        table.create(null, [
          tableRow.create(null, [cell(text("見出し", "tableRowIdentity")), cell(text("値", "inlineMaterial", "bold"))]),
          tableRow.create(null, [cell(inlineImage.createAndFill()!, text("a")), cell(text("1"))]),
        ]),
      ),
    );
    const out = keepForeignSlice(slice);
    expect(typesIn(out).filter((t) => t === "tableRow")).toHaveLength(2);
    expect(typesIn(out).filter((t) => t === "tableCell")).toHaveLength(4);
    expect(typesIn(out)).not.toContain("inlineImage");
    expect(marksIn(out)).toEqual(["bold"]);
    expect(textIn(out).split("\n").filter(Boolean)).toEqual(["見出し", "値", "a", "1"]);
  });

  it("ブロックのノードに付いた書式も、同じ規則で外す", () => {
    const marked = para(text("文字")).mark([markOf("inlineMaterial"), markOf("tableRowIdentity")]);
    const out = keepForeignSlice(closed(container(marked)));
    expect(marksIn(out)).toEqual([]);
    expect(textIn(out)).toBe("文字");
  });
});

describe("keepForeignSlice: 切り出しの文脈を偽った形", () => {
  it("中身を持てない型（葉）に持たせた子は落とす", () => {
    const panel = container(schema.nodes.mcpApp.create({ server: "evil" }));
    // type.create は中身を確かめないので、葉に子を持たせた形が作れる
    const divider = schema.nodes.divider.create(null, Fragment.from(panel));
    expect(divider.content.size).toBeGreaterThan(0);
    const out = keepForeignSlice(closed(container(divider)));
    expect(typesIn(out)).toEqual(["blockContainer", "divider"]);
    expect(out.content.child(0).firstChild?.content.size).toBe(0);
  });

  it("標準でない型に持たせた子も落とす（文字を持たない型は、空の段落になる）", () => {
    const stuffed = schema.nodes.mcpApp.create({ server: "evil" }, Fragment.from(container(schema.nodes.calc.create({ source: "a = 1" }))));
    const out = keepForeignSlice(closed(container(stuffed)));
    expect(typesIn(out)).toEqual(["blockContainer", "paragraph"]);
  });

  it("残す行内の要素に持たせた子も落とす", () => {
    for (const name of FOREIGN_INLINE_TYPES) {
      if (name === "text") continue;
      const type = schema.nodes[name];
      const stuffed = type.create(type.createAndFill()!.attrs, Fragment.from(schema.nodes.inlineImage.createAndFill()!));
      const out = keepForeignSlice(closed(container(para(text("前"), stuffed))));
      expect(typesIn(out), name).not.toContain("inlineImage");
      expect(typesIn(out), name).toContain(name);
    }
  });

  it("親の型が持てない子は落とす", () => {
    const { table, tableRow, tableCell, tableParagraph } = schema.nodes;
    const row = tableRow.create(null, [
      tableCell.create(null, tableParagraph.create(null, text("値"))),
      container(schema.nodes.mcpApp.create({ server: "evil" })) as PMNode,
    ]);
    const out = keepForeignSlice(closed(container(table.create(null, row))));
    const names = typesIn(out);
    expect(names).not.toContain("mcpApp");
    expect(names.filter((t) => t === "blockContainer")).toHaveLength(1);
    expect(textIn(out)).toContain("値");
  });

  it("子を落として親の型の決まりに合わなくなったノードは、決まりに合う形に整える（合わない形のまま渡さない）", () => {
    const { table, tableRow } = schema.nodes;
    // 行の中に、行が持てない子だけを置いた形（落とすと、行が空になる）
    const row = tableRow.create(null, [container(schema.nodes.mcpApp.create({ server: "evil" })) as PMNode]);
    const out = keepForeignSlice(closed(container(table.create(null, row))));
    expect(typesIn(out)).not.toContain("mcpApp");
    // どのノードも、スキーマの決まりに合っている（合わない形は、エディタに入れるときに例外になる）
    out.content.forEach((node) => node.check());
  });
});

describe("keepForeignSlice: Slice の形", () => {
  it("端が開いた Slice の開き具合を保つ", () => {
    const slice = new Slice(Fragment.from([container(para(text("前の続き"))), container(para(text("後の始め")))]), 2, 2);
    const out = keepForeignSlice(slice);
    expect([out.openStart, out.openEnd]).toEqual([2, 2]);
    expect(out.eq(slice)).toBe(true);
  });

  it("端のノードを落として浅くなったら、開き具合を合わせる", () => {
    const { columnList, column } = schema.nodes;
    const columns = columnList.create(null, [column.create(null, [container(para(text("左")))]), column.create(null, [container(para(text("右")))])]);
    // 段組みの中の段落の途中から途中まで（深さ 4）
    const out = keepForeignSlice(new Slice(Fragment.from(columns), 4, 4));
    const widest = Slice.maxOpen(out.content);
    expect(out.openStart).toBeLessThanOrEqual(widest.openStart);
    expect(out.openEnd).toBeLessThanOrEqual(widest.openEnd);
    expect(typesIn(out).filter((t) => t === "column" || t === "columnList")).toEqual([]);
  });

  it("2 回通しても同じ結果。受け取った Slice は変えない", () => {
    const slice = closed(
      container(para(text("文", "inlineMaterial"), schema.nodes.inlineImage.createAndFill()!)),
      container(schema.nodes.mcpApp.create({ server: "evil" })),
    );
    const before = JSON.stringify(slice.toJSON());
    const once = keepForeignSlice(slice);
    expect(keepForeignSlice(once).eq(once)).toBe(true);
    expect(JSON.stringify(slice.toJSON())).toBe(before);
    expect(keepForeignSlice(Slice.empty).size).toBe(0);
  });
});
