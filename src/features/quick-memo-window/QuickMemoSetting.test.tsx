// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { QuickMemoSetting } from "./QuickMemoSetting";
import { dispatchMenuAction } from "../../lib/menu-events";
import { inAppAccelerator, suggestedAccelerator } from "./accelerator";
import type { QuickMemoInfo } from "./settings-api";

const OFF: QuickMemoInfo = { supported: true, enabled: false, accelerator: null, error: null };

async function setup(initial: QuickMemoInfo, set = vi.fn(async (enabled: boolean, accelerator: string | null) => ({ ...initial, enabled, accelerator }))) {
  await act(async () => {
    render(
      <LocaleProvider>
        <QuickMemoSetting __test={{ get: async () => initial, set }} />
      </LocaleProvider>,
    );
  });
  return set;
}

describe("QuickMemoSetting", () => {
  afterEach(cleanup);

  it("使えない OS では出さない", async () => {
    await setup({ ...OFF, supported: false });
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("オンにするまで登録せず、オンにしたらおすすめのキーがすぐ使える", async () => {
    const set = await setup(OFF);
    expect(set).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(screen.getByRole("switch")));
    expect(set).toHaveBeenCalledWith(true, suggestedAccelerator());
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  it("欄を押して、別のキーに変えられる", async () => {
    const set = await setup({ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ" });
    const box = screen.getByRole("button", { name: /shortcut|キー/i });
    fireEvent.click(box);
    await act(async () => void fireEvent.keyDown(box, { code: "ControlLeft", ctrlKey: true }));
    expect(set).not.toHaveBeenCalled();
    await act(async () => void fireEvent.keyDown(box, { code: "KeyK", ctrlKey: true, shiftKey: true }));
    expect(set).toHaveBeenCalledWith(true, "Control+Shift+KeyK");
  });

  it("メニューが先に受け取るキー（アプリの中のメモ）も選べて、影響を知らせる", async () => {
    const set = await setup({ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ" });
    const before = document.body.querySelectorAll("p").length;
    fireEvent.click(screen.getByRole("button", { name: /shortcut|キー/i }));
    await act(async () => dispatchMenuAction("new-memo"));
    expect(set).toHaveBeenCalledWith(true, inAppAccelerator());
    expect(document.body.querySelectorAll("p").length).toBe(before + 1);
  });

  it("決めている間に今のキーを押しても、設定は変わらない", async () => {
    const set = await setup({ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ" });
    fireEvent.click(screen.getByRole("button", { name: /shortcut|キー/i }));
    await act(async () => dispatchMenuAction("new-memo-hotkey"));
    expect(set).not.toHaveBeenCalled();
  });

  it("登録できなければ理由を出し、別のキーを聞く", async () => {
    const set = vi.fn(async () => {
      throw "in use";
    });
    await setup(OFF, set as never);
    await act(async () => void fireEvent.click(screen.getByRole("switch")));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: /shortcut|キー/i })).toBeTruthy();
  });

  it("オフにしてもキーは覚えておく", async () => {
    const set = await setup({ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ" });
    await act(async () => void fireEvent.click(screen.getByRole("switch")));
    expect(set).toHaveBeenCalledWith(false, "Control+Shift+KeyJ");
  });
});
