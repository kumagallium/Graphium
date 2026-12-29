// @vitest-environment jsdom
// 欄の入力: 日本語の変換中の Enter で確定しないこと、Esc で取り消すこと

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import { FieldText, AddRow } from "./step-fields-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

const open = (onCommit: (v: string) => void) => {
  render(<FieldText value="粉" label="名前" editable onCommit={onCommit} />);
  fireEvent.click(screen.getByRole("button"));
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "混合粉" } });
  return input;
};

describe("FieldText", () => {
  it("変換中の Enter では確定せず、確定後の Enter で確定する", () => {
    const onCommit = vi.fn();
    const input = open(onCommit);
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true, keyCode: 229 });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toBeTruthy();
    fireEvent.compositionEnd(input);
    // WebKit 順: compositionend の直後に普通の Enter が届く
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).not.toHaveBeenCalled();
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
    fireEvent.keyDown(input, { key: "Enter" });
    later.mockRestore();
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("混合粉");
  });

  it("Esc は取り消し", () => {
    const onCommit = vi.fn();
    fireEvent.keyDown(open(onCommit), { key: "Escape" });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("フォーカスが外れたら確定する", () => {
    const onCommit = vi.fn();
    fireEvent.blur(open(onCommit));
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("混合粉");
  });
});

describe("AddRow", () => {
  it("変換中の Enter では足さない", () => {
    const onAdd = vi.fn();
    render(<AddRow label="条件" namePlaceholder="項目" valuePlaceholder="値" onAdd={onAdd} />);
    fireEvent.click(screen.getByRole("button"));
    const name = screen.getByPlaceholderText("項目");
    fireEvent.change(name, { target: { value: "温度" } });
    fireEvent.keyDown(name, { key: "Enter", isComposing: true });
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.keyDown(name, { key: "Enter" });
    // 値の欄がある行は、項目名の Enter では足さずに値へ進む
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByPlaceholderText("値"), { key: "Enter" });
    expect(onAdd).toHaveBeenCalledExactlyOnceWith("温度", "");
  });
});
