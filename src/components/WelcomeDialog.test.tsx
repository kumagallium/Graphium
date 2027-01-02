// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = "/var/mobile/Containers/Data/Application/ABC/Documents/Graphium";
const isIpad = vi.hoisted(() => ({ value: false }));
const folder = vi.hoisted(() => ({
  choose: vi.fn<(current?: string) => Promise<unknown>>(),
  relaunch: vi.fn(async () => {}),
}));

vi.mock("../lib/platform", async (orig) => ({
  ...(await orig<typeof import("../lib/platform")>()),
  isTauri: () => true,
}));
vi.mock("../lib/storage/shared/picker", async (orig) => ({
  ...(await orig<typeof import("../lib/storage/shared/picker")>()),
  isIpadBuild: () => isIpad.value,
}));
vi.mock("../lib/storage/registry", async (orig) => ({
  ...(await orig<typeof import("../lib/storage/registry")>()),
  probeServerProvider: async () => {},
}));
vi.mock("../lib/graphium-root", async (orig) => ({
  ...(await orig<typeof import("../lib/graphium-root")>()),
  chooseGraphiumRoot: folder.choose,
}));
vi.mock("../lib/relaunch", () => ({ relaunchApp: folder.relaunch }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) =>
    cmd === "get_graphium_root"
      ? { current: ROOT, defaultRoot: ROOT, isCustom: false }
      : { note_count: 0, wiki_count: 0, skill_count: 0 },
}));

import { LocaleProvider } from "../i18n";
import { WelcomeDialog } from "./WelcomeDialog";

describe("WelcomeDialog の保存先", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("デスクトップ版はパスをそのまま見せる", async () => {
    isIpad.value = false;
    render(<LocaleProvider><WelcomeDialog /></LocaleProvider>);
    expect(await screen.findByText(ROOT)).toBeTruthy();
  });

  it("iPad 版は内側の長いパスを見せず、場所の名前で見せる", async () => {
    isIpad.value = true;
    render(<LocaleProvider><WelcomeDialog /></LocaleProvider>);
    await screen.findByRole("dialog");
    expect(document.body.textContent).not.toContain("/var/mobile");
    expect(document.body.textContent).toMatch(/iPad/);
  });

  it("その場でフォルダを選べて、始めるときに開き直す", async () => {
    isIpad.value = false;
    folder.relaunch.mockClear();
    folder.choose.mockResolvedValue({ current: "/Users/ken/Drive/Graphium", defaultRoot: ROOT, isCustom: true });
    render(<LocaleProvider><WelcomeDialog /></LocaleProvider>);
    await screen.findByText(ROOT);
    fireEvent.click(screen.getByRole("button", { name: /変更|Change/ }));
    expect(await screen.findByText("/Users/ken/Drive/Graphium")).toBeTruthy();
    expect(folder.choose).toHaveBeenCalledWith(ROOT);
    await waitFor(() => expect((screen.getByRole("button", { name: /開始|Open Graphium/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /開始|Open Graphium/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(folder.relaunch).toHaveBeenCalledTimes(1);
  });

  it("選ぶのをやめたら何も変えず、開き直しもしない", async () => {
    folder.relaunch.mockClear();
    folder.choose.mockResolvedValue(null);
    render(<LocaleProvider><WelcomeDialog /></LocaleProvider>);
    await screen.findByText(ROOT);
    fireEvent.click(screen.getByRole("button", { name: /変更|Change/ }));
    await waitFor(() => expect((screen.getByRole("button", { name: /開始|Open Graphium/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /開始|Open Graphium/ }));
    expect(folder.relaunch).not.toHaveBeenCalled();
  });

  it("選べないフォルダなら、理由を見せて元の保存先のままにする", async () => {
    folder.choose.mockRejectedValue(new Error("共有フォルダです"));
    render(<LocaleProvider><WelcomeDialog /></LocaleProvider>);
    await screen.findByText(ROOT);
    fireEvent.click(screen.getByRole("button", { name: /変更|Change/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("共有フォルダです");
    expect(screen.getByText(ROOT)).toBeTruthy();
  });
});
