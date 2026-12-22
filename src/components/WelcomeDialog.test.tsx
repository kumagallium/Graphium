// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = "/var/mobile/Containers/Data/Application/ABC/Documents/Graphium";
const isIpad = vi.hoisted(() => ({ value: false }));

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
});
