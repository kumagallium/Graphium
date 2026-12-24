// @vitest-environment jsdom
// 本文より下の余白を押したら末尾に書き始められることの回帰テスト

import { describe, it, expect, vi, afterEach } from "vitest";
import { attachBelowBodyClick } from "./below-body-click";

vi.mock("./tail-paragraph", () => ({ focusDocumentEnd: vi.fn() }));
import { focusDocumentEnd } from "./tail-paragraph";

function setup({ editable = true } = {}) {
  document.body.innerHTML = `
    <div id="header">見出しの帯</div>
    <div id="pane" style="overflow-y: auto">
      <div id="column">
        <div id="editor"><div class="bn-block-group"><p>本文</p></div></div>
        <div id="drawer"><button>関連</button></div>
      </div>
    </div>`;
  const $ = (id: string) => document.getElementById(id)!;
  const group = document.querySelector<HTMLElement>(".bn-block-group")!;
  group.getBoundingClientRect = () => ({ bottom: 100 }) as DOMRect;
  const editor = { domElement: $("editor"), isEditable: editable };
  const detach = attachBelowBodyClick(editor);
  const press = (el: Element, clientY: number, upY = clientY) => {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientY }));
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientY: upY }));
  };
  return { $, editor, press, detach };
}

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
});

describe("attachBelowBodyClick", () => {
  it("本文より下の枠の地を押すと末尾へ移る", () => {
    const { $, press, detach } = setup();
    press($("column"), 300);
    press($("pane"), 500);
    expect(focusDocumentEnd).toHaveBeenCalledTimes(2);
    detach();
  });

  it("本文の高さの中・別の部品・本文の外の帯では何もしない", () => {
    const { $, press, detach } = setup();
    press($("column"), 80);
    press(document.querySelector("button")!, 300);
    press($("drawer"), 300);
    press($("header"), 300);
    press(document.body, 300);
    expect(focusDocumentEnd).not.toHaveBeenCalled();
    detach();
  });

  it("ドラッグ（文字の選択）では何もしない", () => {
    const { $, press, detach } = setup();
    press($("column"), 300, 120);
    expect(focusDocumentEnd).not.toHaveBeenCalled();
    detach();
  });

  it("読み取り専用では何もしない", () => {
    const { $, press, detach } = setup({ editable: false });
    press($("column"), 300);
    expect(focusDocumentEnd).not.toHaveBeenCalled();
    detach();
  });
});
