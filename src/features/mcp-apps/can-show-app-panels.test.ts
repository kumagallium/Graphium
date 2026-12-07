// パネル（枠）を開ける環境の判定。Windows のデスクトップ版でも開く（v0.201.x までは開かなかった）
import { afterEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ tauri: false, mac: false }));
vi.mock("../../lib/platform", () => ({ isTauri: () => platform.tauri }));
vi.mock("../../lib/shortcut-label", () => ({ isMacLike: () => platform.mac }));

import { canShowAppPanels } from "./sandbox";

afterEach(() => {
  platform.tauri = false;
  platform.mac = false;
  vi.unstubAllGlobals();
});

describe("canShowAppPanels", () => {
  it("Web 版は開く", () => {
    expect(canShowAppPanels()).toBe(true);
  });
  it("デスクトップ版の macOS は開く", () => {
    platform.tauri = true;
    platform.mac = true;
    expect(canShowAppPanels()).toBe(true);
  });
  it("デスクトップ版の Windows も開く（根拠は iframe_ipc_probe の CI）", () => {
    platform.tauri = true;
    vi.stubGlobal("navigator", { platform: "Win32" });
    expect(canShowAppPanels()).toBe(true);
  });
  it("デスクトップ版のそれ以外（Linux の開発ビルド）は開かない。CSP が枠を許していない", () => {
    platform.tauri = true;
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    expect(canShowAppPanels()).toBe(false);
  });
});
