// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEscapeClose } from "./use-escape-close";
import { DIALOG_LAYER } from "../ui/z-layers";

function Harness({ onClose }: { onClose: () => void }) {
  useEscapeClose(onClose);
  return <input aria-label="field" />;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("useEscapeClose", () => {
  it("何も開いていなければ Esc で閉じる", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    await tick();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ポップアップが開いているとき・変換中・defaultPrevented・入力欄では閉じない", async () => {
    const onClose = vi.fn();
    const { getByLabelText } = render(<Harness onClose={onClose} />);
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.appendChild(menu);
    // 押した瞬間に開いていれば、その Esc で先に消えても閉じない
    document.addEventListener("keydown", () => menu.remove(), { once: true });
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
    fireEvent.keyDown(getByLabelText("field"), { key: "Escape" });
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener("keydown", prevent, { once: true });
    fireEvent.keyDown(document.body, { key: "Escape" });
    await tick();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("useEscapeClose と重なった画面", () => {
  it.each([
    ["data-esc-layer", (el: HTMLElement) => el.setAttribute("data-esc-layer", "")],
    ["全画面のダイアログ", (el: HTMLElement) => (el.className = DIALOG_LAYER)],
  ])("%s が開いている間は閉じない", async (_name, mark) => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const layer = document.createElement("div");
    mark(layer);
    document.body.appendChild(layer);
    fireEvent.keyDown(document.body, { key: "Escape" });
    await tick();
    expect(onClose).not.toHaveBeenCalled();
  });
});
