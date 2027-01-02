// @vitest-environment jsdom
// ステップの図の線から、間に入れる・移す・外す（計算と本文の操作）

import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { StepBlock } from "../../blocks/step/view";
import { inlineLabelStyleSpecs } from "../inline-label/styles";
import {
  describeStepInput,
  isNamedHandoff,
  moveBlockNextTo,
  nextSiblingId,
  planStepBetween,
  previousSiblingId,
  removeStepInput,
  stepsMovableBetween,
  blockInDoc,
  syncLinksWithHistory,
} from "./step-rewire";
import type { Node } from "prosemirror-model";

/** "焼く<混ぜる" = 焼くの前のステップは混ぜる */
const link = (spec: string, extra = {}) => {
  const [source, target] = spec.split("<");
  return { id: spec, sourceBlockId: source, targetBlockId: target, type: "informed_by" as const, ...extra };
};
/** 付け替えたあとのつながり */
const after = (specs: string[], from: string, to: string, step: string, named: string[] = []) => {
  const plan = planStepBetween({
    links: specs.map((s) => link(s)),
    from,
    to,
    step,
    isNamed: (p) => named.includes(`${p.source}<${p.target}`),
  });
  if (!plan) return null;
  return [...specs.filter((s) => !plan.removeIds.includes(s)), ...plan.add.map((p) => `${p.source}<${p.target}`)].sort();
};

describe("planStepBetween", () => {
  it("新しいステップを間に入れる", () => {
    expect(after(["B<A"], "A", "B", "X")).toEqual(["B<X", "X<A"]);
  });

  it("後ろのステップを前へ移すと、元の前後がつながる（A→B→X→C を A→X→B→C に）", () => {
    expect(after(["B<A", "X<B", "C<X"], "A", "B", "X")).toEqual(["B<X", "C<B", "X<A"]);
  });

  it("前のステップを後ろへ移す（X→A→B を A→X→B に）", () => {
    expect(after(["A<X", "B<A"], "A", "B", "X")).toEqual(["B<X", "X<A"]);
  });

  it("つながりの無いステップも入れられる", () => {
    expect(after(["B<A"], "A", "B", "X")).toEqual(["B<X", "X<A"]);
  });

  it("枝: すでに A の後ろにある X は、枝の先（C）をそのまま残す", () => {
    expect(after(["B<A", "X<A", "C<X"], "A", "B", "X")).toEqual(["B<X", "C<X", "X<A"]);
  });

  it("合流: すでに B の前にある X は、A とつなぐだけ", () => {
    expect(after(["B<A", "B<X", "X<P"], "A", "B", "X")).toEqual(["B<X", "X<A", "X<P"]);
  });

  it("材料の名前が書いてある受け渡しは残す", () => {
    expect(after(["B<A"], "A", "B", "X", ["B<A"])).toEqual(["B<A", "B<X", "X<A"]);
    expect(after(["B<A", "X<B", "C<X"], "A", "B", "X", ["C<X"])).toEqual(["B<X", "C<B", "C<X", "X<A"]);
  });

  it("名前が書いてあっても、輪になるものは残さない", () => {
    expect(after(["B<A", "X<B"], "A", "B", "X", ["X<B"])).toEqual(["B<X", "X<A"]);
  });

  it("間が無い組（渡す側が後ろにある）は null", () => {
    expect(after(["A<B"], "A", "B", "X")).toBeNull();
  });

  it("ほかのノートへのつながりと、ほかの種類のリンクには触らない", () => {
    const plan = planStepBetween({
      links: [link("B<A"), link("X<Z", { targetNoteId: "other" }), { ...link("X<B"), id: "d", type: "derived_from" as const }],
      from: "A",
      to: "B",
      step: "X",
    });
    expect(plan?.removeIds).toEqual(["B<A"]);
  });
});

const p = (id: string, content: any = id) => ({ id, type: "paragraph", content });
const step = (id: string, children: any[] = [p(`${id}-1`)]) => ({ id, type: "step", content: id, children });
const text = (t: string, styles = {}) => ({ type: "text", text: t, styles });

function setup(blocks: any[]): any {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
    styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
  });
  const editor = BlockNoteEditor.create({ schema, initialContent: structuredClone(blocks) as any });
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  return editor;
}
const ids = (editor: any) => editor.document.map((b: any) => b.id).filter((id: string) => id.length < 8);
const block = (editor: any, id: string) => editor.getBlock(id);

describe("本文の移動", () => {
  it("中身ごと移し、1 回の取り消しで戻る", () => {
    const editor = setup([step("A"), step("B"), p("memo"), step("X", [p("x1"), p("x2")])]);
    const original = structuredClone(block(editor, "X"));
    expect(moveBlockNextTo(editor, "X", "A", "after")).toBe(true);
    expect(ids(editor)).toEqual(["A", "X", "B", "memo"]);
    expect(block(editor, "X")).toEqual(original);
    editor.undo();
    expect(ids(editor)).toEqual(["A", "B", "memo", "X"]);
  });

  it("前から後ろへも、先頭へも移せる", () => {
    const editor = setup([step("X"), step("A"), step("B")]);
    expect(moveBlockNextTo(editor, "X", "A", "after")).toBe(true);
    expect(ids(editor)).toEqual(["A", "X", "B"]);
    expect(moveBlockNextTo(editor, "X", "A", "before")).toBe(true);
    expect(ids(editor)).toEqual(["X", "A", "B"]);
  });

  it("もうその場所にあるとき・自分の中へは動かさない", () => {
    const editor = setup([step("A"), step("X"), step("B")]);
    expect(moveBlockNextTo(editor, "X", "A", "after")).toBe(false);
    expect(moveBlockNextTo(editor, "X", "X-1", "after")).toBe(false);
    expect(ids(editor)).toEqual(["A", "X", "B"]);
    expect([previousSiblingId(editor.document, "X"), nextSiblingId(editor.document, "X")]).toEqual(["A", "B"]);
    expect(previousSiblingId(editor.document, "A")).toBeNull();
  });

  it("移せるのは同じ並びのステップだけ。すでに間にあるものは出さない", () => {
    const doc = [step("A"), step("M"), step("B"), step("C", [step("nested")]), p("memo")];
    const movable = stepsMovableBetween({ doc: doc.map((b) => ({ ...b, content: [text(b.id)] })), links: [link("M<A"), link("B<M"), link("B<A")], from: "A", to: "B" });
    expect(movable).toEqual([{ id: "C", title: "C" }]);
  });
});

describe("材料を外す", () => {
  const material = (id: string) => ({ inlineMaterial: id });
  const table = {
    id: "t1",
    type: "table",
    content: { type: "tableContent", rows: [{ cells: ["名前", "量"] }, { cells: ["TiO2", "5 g"] }, { cells: ["BaCO3", "12 g"] }] },
  };
  const labels = new Map([["t1", "material"]]);

  it("本文は印だけを外して文字を残し、ほかのステップの同じ名前には触らない。元に戻せる", () => {
    const line = [text("TiO2", material("e1")), text(" を焼く")];
    const editor = setup([step("A", [p("a1", line)]), step("B", [p("b1", line)])]);
    expect(describeStepInput(editor, new Map(), "A", "tio2")).toEqual({ inTable: false });
    const undo = removeStepInput(editor, new Map(), "A", "TiO2");
    expect(block(editor, "a1").content).toEqual([text("TiO2 を焼く")]);
    expect(block(editor, "b1").content[0].styles).toEqual(material("e1"));
    undo!();
    expect(block(editor, "a1").content[0].styles).toEqual(material("e1"));
  });

  it("表は行を消し、元に戻すと列の値も戻る", () => {
    const editor = setup([step("A", [table])]);
    const before = structuredClone(block(editor, "t1").content);
    expect(describeStepInput(editor, labels, "A", "TiO2")).toEqual({ inTable: true });
    const undo = removeStepInput(editor, labels, "A", "TiO2");
    expect(block(editor, "t1").content.rows).toHaveLength(2);
    undo!();
    expect(block(editor, "t1").content).toEqual(before);
  });

  it("外したあとに書き換えたブロックは、元に戻すで上書きしない", () => {
    const editor = setup([step("A", [p("a1", [text("TiO2", material("e1"))])])]);
    const undo = removeStepInput(editor, new Map(), "A", "TiO2");
    editor.updateBlock("a1", { content: "書き直した" });
    undo!();
    expect(block(editor, "a1").content).toEqual([text("書き直した")]);
  });

  it("書いていない材料は外せない", () => {
    const editor = setup([step("A")]);
    expect(describeStepInput(editor, labels, "A", "TiO2")).toBeNull();
    expect(removeStepInput(editor, labels, "A", "TiO2")).toBeNull();
  });

  it("渡す側が作った物の名前が書いてあるかを見分ける", () => {
    const editor = setup([step("A"), step("B", [p("b1", [text("混合粉", material("e2"))])]), step("C")]);
    const graph: any = {
      entities: [{ id: "out", label: "混合粉", kind: "output", attrs: [] }],
      edges: [{ id: "g", kind: "generates", source: "A", target: "out" }],
    };
    expect(isNamedHandoff(editor, graph, new Map(), { source: "B", target: "A" })).toBe(true);
    expect(isNamedHandoff(editor, graph, new Map(), { source: "C", target: "A" })).toBe(false);
  });
});

describe("syncLinksWithHistory", () => {
  it("⌘Z とやり直しに合わせて切り替わる。ふつうの編集と、関係のない取り消しでは動かない", () => {
    const editor = setup([step("A"), step("B"), step("X")]);
    const seen: string[] = [];
    const where = (doc: Node) => (blockInDoc(doc, "X")?.previousId === "A" ? "after" : "before");
    moveBlockNextTo(editor, "X", "A", "after");
    syncLinksWithHistory(editor, where, (s) => seen.push(s));
    editor.updateBlock("B-1", { content: "編集" });
    expect(seen).toEqual([]);
    editor.undo();
    expect(seen).toEqual([]);
    editor.undo();
    expect(seen).toEqual(["before"]);
    editor.redo();
    expect(seen).toEqual(["before", "after"]);
  });

  it("2 つの操作を続けたあとの取り消しでも、1 つずつ、新しい操作から戻る", () => {
    const editor = setup([step("A"), step("B"), step("X"), step("Y")]);
    const seen: string[] = [];
    for (const id of ["X", "Y"]) {
      moveBlockNextTo(editor, id, "A", "after");
      const at = (doc: Node) => blockInDoc(doc, id)!.previousId;
      const moved = at(editor._tiptapEditor.state.doc);
      syncLinksWithHistory(editor, (doc) => (id === "X" ? ["A", "Y"].includes(at(doc)!) : at(doc) === moved) ? "after" : "before", (s) => seen.push(`${id} ${s}`));
    }
    editor.undo();
    editor.undo();
    expect(seen).toEqual(["Y before", "X before"]);
    editor.redo();
    editor.redo();
    expect(seen.slice(2)).toEqual(["X after", "Y after"]);
  });
});
