// @vitest-environment jsdom
// 素材の中の検索: Cmd+F を誰が受けるか、件数と移動、PDF に譲る場面
import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render as rtlRender, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FindInMaterial, FindInMaterialButton, isFindableMaterial } from "./FindInMaterial";
import { LocaleProvider } from "../../i18n";

// jsdom には配置が無い。画面に出ている扱いにする
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: LocaleProvider });
const style = { overflow: "auto" } as const;
const pressFind = (target: Element = document.body) =>
  fireEvent.keyDown(target, { key: "f", metaKey: true });

describe("FindInMaterial", () => {
  it("Cmd+F で開き、件数を数えて Enter で次へ、Esc で閉じる", () => {
    const onEscape = vi.fn();
    window.addEventListener("keydown", onEscape);
    render(
      <FindInMaterial enabled materialKey="a" style={style}>
        <p>yeast and Yeast</p>
      </FindInMaterial>,
    );
    expect(pressFind()).toBe(false); // preventDefault された
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "yeast" } });
    expect(screen.getByText("1/2")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("2/2")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("1/2")).toBeTruthy();
    onEscape.mockClear();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    // 伝わると、Escape で閉じる親（サイドピーク）まで閉じてしまう
    expect(onEscape).not.toHaveBeenCalled();
    window.removeEventListener("keydown", onEscape);
  });

  it("中にフォーカスがあれば、ほかの Cmd+F（document の bubble）より先に取る", () => {
    const other = vi.fn();
    document.addEventListener("keydown", other);
    render(
      <FindInMaterial enabled materialKey="a" style={style}>
        <a href="#x">link</a>
      </FindInMaterial>,
    );
    const link = screen.getByText("link");
    link.focus();
    pressFind(link);
    expect(other).not.toHaveBeenCalled();
    expect(screen.getByRole("search")).toBeTruthy();
    document.removeEventListener("keydown", other);
  });

  it("外に居て、ほかが Cmd+F を取ったら開かない", () => {
    const other = (e: KeyboardEvent) => e.preventDefault();
    document.addEventListener("keydown", other);
    render(
      <FindInMaterial enabled materialKey="a" style={style}>
        <p>text</p>
      </FindInMaterial>,
    );
    pressFind();
    expect(screen.queryByRole("search")).toBeNull();
    document.removeEventListener("keydown", other);
  });

  it("PDF ビューアが中に居る・検索しない種類では、何も取らない", () => {
    const { rerender } = render(
      <FindInMaterial enabled materialKey="a" style={style}>
        <div data-find-own>pdf</div>
      </FindInMaterial>,
    );
    expect(pressFind()).toBe(true);
    rerender(
      <FindInMaterial enabled={false} materialKey="a" style={style}>
        <FindInMaterialButton />
      </FindInMaterial>,
    );
    expect(pressFind()).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("開いている間に中身が変わったら数え直す", async () => {
    const view = (body: string) => (
      <FindInMaterial enabled materialKey="a" style={style}>
        <p>{body}</p>
      </FindInMaterial>
    );
    const { rerender } = render(view("loading"));
    pressFind();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "flour" } });
    rerender(view("flour, water, flour"));
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(screen.getByText("1/2")).toBeTruthy();
  });

  it("別の素材に切り替わったら閉じる", () => {
    const view = (key: string) => (
      <FindInMaterial enabled materialKey={key} style={style}>
        <p>text</p>
      </FindInMaterial>
    );
    const { rerender } = render(view("a"));
    pressFind();
    expect(screen.getByRole("search")).toBeTruthy();
    rerender(view("b"));
    expect(screen.queryByRole("search")).toBeNull();
  });
});

describe("isFindableMaterial", () => {
  it("読み物の種類だけ", () => {
    expect(["url", "document", "conversation", "data"].every((x) => isFindableMaterial(x as "url"))).toBe(true);
    expect(isFindableMaterial("pdf")).toBe(false);
    expect(isFindableMaterial("image")).toBe(false);
  });
});
