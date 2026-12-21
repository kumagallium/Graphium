// @vitest-environment jsdom
// ノート内検索（Cmd+F）のフォーカス。バーを出したまま本文に戻って押し直しても、
// 入力欄へフォーカスが移ること（移らないと、打った字が本文に入る）

import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { LocaleProvider } from "../../i18n";
import { createSearchPlugin } from "./search-plugin";
import { DocumentSearchBar } from "./DocumentSearchBar";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    text: {},
    paragraph: { content: "text*", toDOM: () => ["p", 0] },
  },
});

function setup() {
  const place = document.createElement("div");
  document.body.appendChild(place);
  const doc = schema.node("doc", null, [schema.node("paragraph", null, [schema.text("bread and butter")])]);
  const view = new EditorView(place, { state: EditorState.create({ doc, plugins: [createSearchPlugin()] }) });
  const editor = { _tiptapEditor: { view, on() {}, off() {} } };
  render(
    <LocaleProvider>
      <DocumentSearchBar editor={editor} />
    </LocaleProvider>,
  );
  return view;
}

const pressFind = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "f", metaKey: true });
const input = () => screen.getByRole("textbox") as HTMLInputElement;
const select = (view: EditorView, from: number, to: number) =>
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("Cmd+F のフォーカス", () => {
  it("開いたまま本文に戻って押し直すと、入力欄へ戻って検索語が全選択される", () => {
    const view = setup();
    view.dom.focus();
    pressFind();
    expect(document.activeElement).toBe(input());
    fireEvent.change(input(), { target: { value: "butter" } });

    view.dom.focus();
    expect(document.activeElement).toBe(view.dom);
    pressFind();
    expect(document.activeElement).toBe(input());
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 6]);
  });

  it("検索欄に居るまま押し直しても、打った検索語を本文の選択で上書きしない", () => {
    const view = setup();
    view.dom.focus();
    select(view, 1, 6);
    pressFind();
    expect(input().value).toBe("bread");
    fireEvent.change(input(), { target: { value: "butter" } });
    pressFind();
    expect(input().value).toBe("butter");
  });
});
