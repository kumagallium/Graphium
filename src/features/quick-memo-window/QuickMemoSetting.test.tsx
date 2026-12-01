// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { QuickMemoSetting } from "./QuickMemoSetting";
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

  it("キーを決めるまで OS に登録しない", async () => {
    const set = await setup(OFF);
    const sw = screen.getByRole("switch");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(set).not.toHaveBeenCalled();
    const box = screen.getByRole("button", { name: /shortcut|キー/i });
    await act(async () => void fireEvent.keyDown(box, { code: "ControlLeft", ctrlKey: true }));
    expect(set).not.toHaveBeenCalled();
    await act(async () => void fireEvent.keyDown(box, { code: "KeyJ", ctrlKey: true, shiftKey: true }));
    expect(set).toHaveBeenCalledWith(true, "Control+Shift+KeyJ");
  });

  it("断られたら理由を出し、オンにはしない", async () => {
    const set = vi.fn(async () => {
      throw "reserved";
    });
    await setup({ ...OFF, accelerator: "Control+Shift+KeyJ" }, set as never);
    await act(async () => void fireEvent.click(screen.getByRole("switch")));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  });

  it("オフにしてもキーは覚えておく", async () => {
    const set = await setup({ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ" });
    await act(async () => void fireEvent.click(screen.getByRole("switch")));
    expect(set).toHaveBeenCalledWith(false, "Control+Shift+KeyJ");
  });
});
