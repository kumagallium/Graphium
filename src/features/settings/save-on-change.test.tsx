// 設定は変えた時点で保存する。触った項目だけを書き、打つ欄は欄を離れる・閉じるときに保存する。
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";

const STORAGE_KEY = "graphium-settings";
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("graphium_locale", "en");
  vi.stubGlobal("__GRAPHIUM_IN_PROCESS_CORE__", false);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open() {
  const { SettingsModal } = await import("./modal");
  const onClose = vi.fn();
  render(
    <LocaleProvider>
      <SettingsModal isOpen onClose={onClose} initialTab="display" />
    </LocaleProvider>,
  );
  return onClose;
}

describe("設定の即時保存", () => {
  it("明るさは選んだ時点で保存し、ほかの項目（見つからないモデル名）は変えない", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ model: "gone-model", modelTiersV1: true }));
    await open();
    fireEvent.change(await screen.findByLabelText("Brightness"), { target: { value: "dark" } });
    await waitFor(() => expect(stored().theme).toBe("dark"));
    expect(stored().model).toBe("gone-model");
  });

  it("打つ欄は打っている途中では保存せず、欄を離れたときに保存する", async () => {
    await open();
    fireEvent.click(await screen.findByText("Provenance label names"));
    const input = screen.getAllByRole("textbox")[0];
    fireEvent.change(input, { target: { value: "Raw" } });
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    fireEvent.blur(input);
    expect(Object.values(stored().customLabels ?? {})).toContain("Raw");
  });

  it("欄を離れずに Esc で閉じても、打ちかけの値は保存する", async () => {
    const onClose = await open();
    fireEvent.click(await screen.findByText("Provenance label names"));
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Raw" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(Object.values(stored().customLabels ?? {})).toContain("Raw");
  });

  it("下の「保存」「キャンセル」は無く、書き込みに失敗したら画面に出る", async () => {
    await open();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    fireEvent.change(await screen.findByLabelText("Brightness"), { target: { value: "dark" } });
    expect((await screen.findByRole("alert")).textContent).toContain("quota");
    spy.mockRestore();
  });
});

describe("閉じるときの保存の失敗", () => {
  it("打った値を保存できないときは一度閉じずに理由を出し、もう一度で閉じる", async () => {
    const onClose = await open();
    fireEvent.click(await screen.findByText("Provenance label names"));
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const input = screen.getAllByRole("textbox")[0];
    fireEvent.change(input, { target: { value: "Raw" } });
    // × を押す前に欄の blur が起きる順
    fireEvent.blur(input);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("quota");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    spy.mockRestore();
  });
});
