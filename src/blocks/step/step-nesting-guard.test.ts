// @vitest-environment jsdom
// Tab・Shift+Tab・字下げボタン・並べ替えのキーで、ステップが今より深い入れ子にならないこと。
// ほかは今までどおり（既定のエディタと同じ結果になること）

import { describe, it, expect } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import { TextSelection } from "prosemirror-state";
import { StepBlock } from "./view";
import {
  deepensStep,
  stepDepths,
  stepNestingGuardExtension,
  stepSwapFor,
} from "./step-nesting-guard";

const p = (id: string, children: any[] = []) => ({ id, type: "paragraph", content: id, children });
const step = (id: string, children: any[] = []) => ({ id, type: "step", content: id, children });

/** guard = false は守りを入れないエディタ。塞ぐ対象が実在することの確認と、既定との比較に使う */
function setup(blocks: any[], guard = true) {
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, step: (StepBlock as any)() } as any,
  });
  const editor: any = BlockNoteEditor.create({
    schema,
    initialContent: structuredClone(blocks),
    extensions: guard ? [stepNestingGuardExtension()] : [],
    tabBehavior: "prefer-indent",
  });
  const el = document.createElement("div");
  document.body.appendChild(el);
  editor.mount(el);
  return editor;
}

const view = (editor: any) => editor.prosemirrorView;

/** 文書の木（id と子）。末尾に自動で足される空の段落（id が長い）は除く */
const tree = (blocks: any[]): any[] =>
  blocks.filter((b) => b.id.length < 8).map((b) => [b.id, tree(b.children ?? [])]);

/** いちばん深いステップの「囲んでいるステップの数」 */
const deepest = (editor: any) => Math.max(0, ...stepDepths(view(editor).state.doc).values());

const cursor = (blockId: string) => (editor: any) => editor.setTextCursorPosition(blockId, "end");

/** 本文の中の位置（id と同じ文字列を持つテキストの末尾）をまたぐ範囲選択を作る */
const select = (fromText: string, toText: string) => (editor: any) => {
  const v = view(editor);
  const pos = new Map<string, number>();
  v.state.doc.descendants((node: any, offset: number) => {
    if (node.isText) pos.set(node.text, offset + node.nodeSize);
  });
  v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, pos.get(fromText)!, pos.get(toText)!)));
};

const press = (editor: any, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { cancelable: true, ...init });
  return view(editor).someProp("handleKeyDown", (f: any) => f(view(editor), event));
};
const tab = (editor: any) => press(editor, { key: "Tab" });
const shiftTab = (editor: any) => press(editor, { key: "Tab", shiftKey: true });

type Place = (editor: any) => void;
type Act = (editor: any) => unknown;

/** blocks を開き、place で選んでから act をしたあとの木 */
function after(blocks: any[], place: Place, act: Act, guard = true): any[] {
  const editor = setup(blocks, guard);
  place(editor);
  act(editor);
  return tree(editor.document);
}

/** 守りがあると何も起きず、守りが無いとステップが深くなる */
function expectBlocked(blocks: any[], place: Place, act: Act) {
  expect(after(blocks, place, act)).toEqual(tree(blocks));
  const unguarded = setup(blocks, false);
  const before = view(unguarded).state.doc;
  place(unguarded);
  act(unguarded);
  expect(deepensStep(before, view(unguarded).state.doc)).toBe(true);
}

/** 守りがあっても、既定のエディタと同じ結果になる */
function expectDefault(blocks: any[], place: Place, act: Act) {
  expect(after(blocks, place, act)).toEqual(after(blocks, place, act, false));
}

describe("stepDepths / deepensStep", () => {
  const docOf = (blocks: any[]) => view(setup(blocks, false)).state.doc;

  it("ステップごとに、囲んでいるステップの数を数える", () => {
    const doc = docOf([p("x", [step("s0")]), step("s1", [p("a"), step("s2", [step("s3")])])]);
    expect(Object.fromEntries(stepDepths(doc))).toEqual({ s0: 0, s1: 0, s2: 1, s3: 2 });
  });

  it("どれかのステップが深くなったときだけ true", () => {
    const flat = docOf([step("s1"), step("s2")]);
    const nested = docOf([step("s1", [step("s2")])]);
    expect(deepensStep(flat, nested)).toBe(true);
    expect(deepensStep(nested, flat)).toBe(false);
    expect(deepensStep(nested, nested)).toBe(false);
    // 親が替わるだけ（数は同じ）は対象外
    expect(
      deepensStep(docOf([step("A", [step("B"), step("C")])]), docOf([step("A"), step("B", [step("C")])])),
    ).toBe(false);
  });
});

describe("Tab（字下げ）", () => {
  const table = { id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: ["x", "y"] }] } };

  it("ステップは、直前のステップの中に入らない", () => {
    expectBlocked([step("s1"), step("s2")], cursor("s2"), tab);
  });
  it("字下げされる範囲にステップがあり、直前がステップのときも入らない", () => {
    expectBlocked([step("s1"), p("a"), step("s2")], select("a", "s2"), tab);
  });
  it("子にステップを持つブロックも入らない", () => {
    expectBlocked([step("s1"), p("a", [step("s2")])], cursor("a"), tab);
  });
  it("入れ子の中でも、内側のステップ同士は入れ子にしない", () => {
    expectBlocked([step("s1", [step("s2"), step("s3")])], cursor("s3"), tab);
  });

  it("段落は今までどおりステップの中に入る", () => {
    expectDefault([step("s1"), p("a")], cursor("a"), tab);
    expect(after([step("s1"), p("a")], cursor("a"), tab)).toEqual([["s1", [["a", []]]]]);
  });
  it("段落の次のステップ・本文の段落・表のセル・コードブロックは、既定のまま", () => {
    expectDefault([p("a"), step("s1")], cursor("s1"), tab);
    expectDefault([step("s1", [p("a"), p("b")])], cursor("b"), tab);
    const blocks = [step("s1"), table, step("s2", [{ id: "c", type: "codeBlock", content: "c" }])];
    expectDefault(blocks, select("x", "x"), tab);
    expectDefault(blocks, cursor("c"), tab);
  });

  it("表のセルとコードブロックの Tab は、子にステップがあっても横取りしない", () => {
    // 表やコードブロックを字下げすると子のステップが深くなる形。ただし Tab は字下げにならない
    // （セルの移動・空白の挿入）ので、守りが握ってはいけない
    const withTable = [step("s1", [p("a")]), { ...table, children: [step("s2", [p("b")])] }];
    const withCode = [step("s1", [p("a")]), { id: "k", type: "codeBlock", content: "c", children: [step("s2")] }];
    const pressed = (blocks: any[], place: Place, guard: boolean) => {
      const editor = setup(blocks, guard);
      place(editor);
      const before = view(editor).state.selection.from;
      const handled = tab(editor);
      const state = view(editor).state;
      return { handled, moved: state.selection.from - before, text: state.doc.textContent, tree: tree(editor.document) };
    };

    const cell = pressed(withTable, select("x", "x"), true);
    expect(cell).toEqual(pressed(withTable, select("x", "x"), false));
    expect(cell.handled).toBe(true);
    expect(cell.moved).toBeGreaterThan(0); // 次のセルへ移った

    const code = pressed(withCode, cursor("k"), true);
    expect(code).toEqual(pressed(withCode, cursor("k"), false));
    expect(code.text).toContain("c  "); // 空白が入った
  });
});

describe("Shift+Tab（字下げを戻す）", () => {
  it("入れ子のステップは外に出せる", () => {
    expect(after([step("s1", [step("s2")])], cursor("s2"), shiftTab)).toEqual([["s1", []], ["s2", []]]);
  });

  it("後ろに続くブロックは、外に出したステップの中へ移る（既定のまま）", () => {
    const blocks = [step("A", [p("a"), step("B"), step("C"), p("x")])];
    expectDefault(blocks, cursor("B"), shiftTab);
    expect(after(blocks, cursor("B"), shiftTab)).toEqual([
      ["A", [["a", []]]],
      ["B", [["C", []], ["x", []]]],
    ]);
  });

  it("段落の子に並んだステップは、1 つ目から出すと 2 つ目が中に入るので、出さない", () => {
    expectBlocked([p("P", [step("s0"), step("s1")])], cursor("s0"), shiftTab);
  });

  it("そのときも、後ろから順に出せば 1 段に並ぶ", () => {
    const editor = setup([p("P", [step("s0"), step("s1")])]);
    cursor("s1")(editor);
    shiftTab(editor);
    expect(tree(editor.document)).toEqual([["P", [["s0", []]]], ["s1", []]]);
    cursor("s0")(editor);
    shiftTab(editor);
    expect(tree(editor.document)).toEqual([["P", []], ["s0", []], ["s1", []]]);
  });

  it("入れ子の無いノートで Tab と Shift+Tab を重ねても、ステップの中にステップはできない", () => {
    const editor = setup([p("P"), step("s0"), step("s1")]);
    cursor("s0")(editor);
    tab(editor);
    cursor("s1")(editor);
    tab(editor);
    expect(tree(editor.document)).toEqual([["P", [["s0", []], ["s1", []]]]]);
    cursor("s0")(editor);
    shiftTab(editor);
    expect(deepest(editor)).toBe(0);
  });
});

describe("書式バーのボタン（editor.canNestBlock / nestBlock / canUnnestBlock / unnestBlock）", () => {
  it("ステップがステップの中に入るときは、字下げが押せない・押しても動かない", () => {
    const editor = setup([step("s1"), step("s2")]);
    cursor("s2")(editor);
    expect(editor.canNestBlock()).toBe(false);
    editor.nestBlock();
    expect(tree(editor.document)).toEqual([["s1", []], ["s2", []]]);
  });

  it("段落は今までどおりステップの中に入れられる", () => {
    const editor = setup([step("s1"), p("a")]);
    cursor("a")(editor);
    expect(editor.canNestBlock()).toBe(true);
    editor.nestBlock();
    expect(tree(editor.document)).toEqual([["s1", [["a", []]]]]);
  });

  it("字下げを戻すと別のステップが中に入るときは、押せない・押しても動かない", () => {
    const blocks = [p("P", [step("s0"), step("s1")])];
    const editor = setup(blocks);
    cursor("s0")(editor);
    expect(editor.canUnnestBlock()).toBe(false);
    editor.unnestBlock();
    expect(tree(editor.document)).toEqual(tree(blocks));
  });

  it("入れ子のステップを外に出すボタンは押せる", () => {
    const editor = setup([step("s1", [step("s2")])]);
    cursor("s2")(editor);
    expect(editor.canUnnestBlock()).toBe(true);
    editor.unnestBlock();
    expect(tree(editor.document)).toEqual([["s1", []], ["s2", []]]);
  });

  it("試すだけでは、画面の状態も取り消しの履歴も変わらない", () => {
    const editor = setup([step("s1"), step("s2")]);
    cursor("s2")(editor);
    const state = view(editor).state;
    editor.canNestBlock();
    editor.canUnnestBlock();
    editor.nestBlock();
    expect(view(editor).state).toBe(state);
    // Tab キーは、守りの前に表の拡張が空のトランザクションを流す（BlockNote の既定。
    // 守りの無いエディタでも同じ）。文書と選択は変わらない
    tab(editor);
    expect(view(editor).state.doc).toBe(state.doc);
    expect(view(editor).state.selection.eq(state.selection)).toBe(true);
    editor.undo();
    expect(tree(editor.document)).toEqual([["s1", []], ["s2", []]]);
  });

  it("守りが無いと、既定のままステップが中に入る（塞ぐ対象が実在することの確認）", () => {
    const editor = setup([step("s1"), step("s2")], false);
    cursor("s2")(editor);
    expect(editor.canNestBlock()).toBe(true);
    editor.nestBlock();
    expect(tree(editor.document)).toEqual([["s1", [["s2", []]]]]);
  });
});

describe("並べ替えのキー（editor.moveBlocksUp / moveBlocksDown）", () => {
  const two = [step("s1", [p("a")]), step("s2", [p("b")])];
  const swapped = [["s2", [["b", []]]], ["s1", [["a", []]]]];
  const up: Act = (editor) => editor.moveBlocksUp();
  const down: Act = (editor) => editor.moveBlocksDown();

  it("上へ: 前のステップの中に入らず、順番が入れ替わる。カーソルは動かしたステップに残る", () => {
    const editor = setup(two);
    cursor("s2")(editor);
    editor.moveBlocksUp();
    expect(tree(editor.document)).toEqual(swapped);
    expect(editor.getTextCursorPosition().block.id).toBe("s2");
  });

  it("下へ: 次のステップの中に入らず、順番が入れ替わる。カーソルは動かしたステップに残る", () => {
    const editor = setup(two);
    cursor("s1")(editor);
    editor.moveBlocksDown();
    expect(tree(editor.document)).toEqual(swapped);
    expect(editor.getTextCursorPosition().block.id).toBe("s1");
  });

  it("キー（Shift+Mod+↑）も同じ処理を通る", () => {
    const editor = setup(two);
    cursor("s2")(editor);
    // Mod は環境で Ctrl か Meta になる。効いたほうで確かめる
    const arrowUp = (init: KeyboardEventInit) => press(editor, { key: "ArrowUp", shiftKey: true, ...init });
    if (!arrowUp({ ctrlKey: true })) arrowUp({ metaKey: true });
    expect(tree(editor.document)).toEqual(swapped);
  });

  it("取り消すと、元の順番に戻る", () => {
    const editor = setup(two);
    cursor("s2")(editor);
    editor.moveBlocksUp();
    editor.undo();
    expect(tree(editor.document)).toEqual(tree(two));
  });

  it("ステップと段落をまとめて選んでいても、隣のステップと入れ替わる", () => {
    expect(after([step("s1", [p("a")]), p("x"), step("s2", [p("b")])], select("x", "s2"), up)).toEqual([
      ["x", []],
      ["s2", [["b", []]]],
      ["s1", [["a", []]]],
    ]);
  });

  it("入れ子の中のステップ同士は、入れ替えるだけ（深くしない）", () => {
    const nested = [step("s1", [p("a"), step("s2", [p("b")]), step("s3", [p("c")])])];
    expect(after(nested, cursor("s3"), up)).toEqual([
      ["s1", [["a", []], ["s3", [["c", []]]], ["s2", [["b", []]]]]],
    ]);
  });

  it("入れ子を持つステップの隣でも、その中には入らない", () => {
    const blocks = [step("A", [step("B", [p("q")])]), step("C", [p("c")])];
    expect(after(blocks, cursor("C"), up)).toEqual([
      ["C", [["c", []]]],
      ["A", [["B", [["q", []]]]]],
    ]);
  });

  it("選択がステップの本文から外のステップへ続くときは、動かさない（既定ではステップが中に入る）", () => {
    const blocks = [step("s1", [p("z"), p("a")]), step("s2", [p("b")])];
    expectBlocked(blocks, select("a", "s2"), up);
    expectBlocked(blocks, select("a", "b"), up);
    // 前にステップがあっても、選んでいないステップを動かして言い換えない
    expectBlocked([step("s0", [p("y")]), ...blocks], select("a", "s2"), up);
  });

  it("段落の移動と、ステップが深くならない移動は、既定のまま", () => {
    // 段落は今までどおりステップの中へ入る
    expectDefault([step("s1", [p("a")]), p("x")], cursor("x"), up);
    expect(after([step("s1", [p("a")]), p("x")], cursor("x"), up)).toEqual([["s1", [["a", []], ["x", []]]]]);
    // 本文の段落を、本文の中で動かす
    expectDefault([step("s1", [p("a"), p("b")])], cursor("b"), up);
    // 隣が段落のステップ
    expectDefault([p("x"), step("s1", [p("a")])], cursor("s1"), up);
    // 入れ子の先頭のステップを上へ／末尾のステップを下へ（親の外に出る）
    expectDefault([step("s1", [step("s2", [p("b")]), p("a")])], cursor("s2"), up);
    expectDefault([step("s1", [p("a"), step("s2", [p("b")])])], cursor("s2"), down);
    // ステップでないブロックだけを選んでいるとき（隣のステップは動かさない）
    expectDefault([step("s0", [p("y")]), step("s1", [p("z"), p("a")]), p("t")], select("a", "t"), up);
    expectDefault([step("s1", [p("z"), p("a")]), p("t"), step("s2", [p("b")])], select("a", "t"), down);
  });

  it("transact の中から呼ばれたときは試さず、既定のとおり動く", () => {
    const editor = setup([p("x"), p("y")]);
    cursor("y")(editor);
    editor.transact(() => editor.moveBlocksUp());
    expect(tree(editor.document)).toEqual([["y", []], ["x", []]]);
  });

  it("入れ替えの対象は、既定が動かすブロックと同じ範囲で、隣がステップのときだけ", () => {
    const editor = setup([p("x"), step("s1", [p("z"), p("a")]), step("s2", [p("b")])]);
    const swap = (direction: "up" | "down", moved?: string[]) =>
      stepSwapFor(view(editor).state, direction, moved);
    cursor("a")(editor);
    expect(swap("up")).toBeNull();
    cursor("s1")(editor);
    expect(swap("up")).toBeNull();
    expect(swap("down", ["s1"])).not.toBeNull();
    select("a", "s2")(editor);
    expect(swap("down", ["a", "s2"])).toBeNull();
  });

  it("守りが無いと、既定のままステップが前のステップの中に入る（塞ぐ対象が実在することの確認）", () => {
    expect(after(two, cursor("s2"), up, false)).toEqual([["s1", [["a", []], ["s2", [["b", []]]]]]]);
  });
});
