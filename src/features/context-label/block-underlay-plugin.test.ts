// @vitest-environment jsdom
// マウスが乗っているブロックの塗り（装飾）: 付く場所・外れる・本文の変化に付いていく・履歴に積まない
import { describe, expect, it } from "vitest";
import { Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { Transaction } from "prosemirror-state";
import {
  HOVER_UNDERLAY_CLASS,
  blockUnderlayPluginKey,
  buildUnderlayDecorations,
  createBlockUnderlayPlugin,
  setHoverUnderlay,
} from "./block-underlay-plugin";

// BlockNote と同じ形の最小のスキーマ（blockGroup > blockContainer(id) > paragraph）
const schema = new Schema({
  nodes: {
    doc: { content: "blockGroup" },
    blockGroup: { content: "blockContainer+", toDOM: () => ["div", { "data-node-type": "blockGroup" }, 0] },
    blockContainer: {
      content: "paragraph blockGroup?",
      attrs: { id: { default: null } },
      toDOM: (n) => ["div", { "data-node-type": "blockOuter", "data-id": n.attrs.id }, 0],
    },
    paragraph: { content: "text*", toDOM: () => ["p", 0] },
    text: {},
  },
});

function block(id: string, text: string, children: ReturnType<typeof schema.node>[] = []) {
  const content = [schema.node("paragraph", null, text ? [schema.text(text)] : [])];
  if (children.length) content.push(schema.node("blockGroup", null, children));
  return schema.node("blockContainer", { id }, content);
}

function makeDoc() {
  return schema.node("doc", null, [
    schema.node("blockGroup", null, [block("a", "一つ目"), block("b", "二つ目", [block("c", "子")])]),
  ]);
}

function decoClasses(state: EditorState) {
  const set = blockUnderlayPluginKey.getState(state)!.decorations;
  return set.find().map((d) => {
    const node = state.doc.nodeAt(d.from)!;
    return `${node.attrs.id}:${(d as unknown as { type: { attrs: { class: string } } }).type.attrs.class}`;
  });
}

describe("block-underlay-plugin", () => {
  it("指定したブロック（子ブロックも）だけに塗りの class を付け、null で外す", () => {
    const doc = makeDoc();
    expect(buildUnderlayDecorations(doc, null).find()).toHaveLength(0);
    expect(buildUnderlayDecorations(doc, "無い").find()).toHaveLength(0);

    let state = EditorState.create({ doc, plugins: [createBlockUnderlayPlugin()] });
    state = state.apply(state.tr.setMeta(blockUnderlayPluginKey, { hover: "c" }));
    expect(decoClasses(state)).toEqual([`c:${HOVER_UNDERLAY_CLASS}`]);
    state = state.apply(state.tr.setMeta(blockUnderlayPluginKey, { hover: null }));
    expect(decoClasses(state)).toEqual([]);
  });

  it("本文が変わっても、塗ったブロックに付いていく", () => {
    let state = EditorState.create({ doc: makeDoc(), plugins: [createBlockUnderlayPlugin()] });
    state = state.apply(state.tr.setMeta(blockUnderlayPluginKey, { hover: "b" }));
    // 前のブロックに文字を足して、b の位置をずらす
    state = state.apply(state.tr.insertText("足した", 3));
    expect(decoClasses(state)).toEqual([`b:${HOVER_UNDERLAY_CLASS}`]);
  });

  it("DOM ではブロックの外側の要素に class が付き、取り消しの履歴には積まない", () => {
    const place = document.createElement("div");
    const sent: Transaction[] = [];
    const view: EditorView = new EditorView(place, {
      state: EditorState.create({ doc: makeDoc(), plugins: [createBlockUnderlayPlugin()] }),
      dispatchTransaction(tr) {
        sent.push(tr);
        view.updateState(view.state.apply(tr));
      },
    });
    try {
      setHoverUnderlay(view, "b");
      const marked = place.querySelectorAll(`.${HOVER_UNDERLAY_CLASS}`);
      expect(marked).toHaveLength(1);
      expect(marked[0].getAttribute("data-id")).toBe("b");
      // 同じブロックの中を動いても流さない
      const before = view.state;
      setHoverUnderlay(view, "b");
      expect(view.state).toBe(before);
      setHoverUnderlay(view, null);
      expect(place.querySelectorAll(`.${HOVER_UNDERLAY_CLASS}`)).toHaveLength(0);
      expect(sent).toHaveLength(2);
      expect(sent.every((tr) => tr.getMeta("addToHistory") === false && !tr.docChanged)).toBe(true);
    } finally {
      view.destroy();
    }
  });
});
