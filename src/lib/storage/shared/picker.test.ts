// iPad では、共有フォルダ・素材の置き場・受け取りフォルダを「ファイル」の選択画面（Rust の ios_pick_folder）で選ぶ。
// Tauri のダイアログは iOS でフォルダを選べないので、そちらへ行くと「追加」を押しても何も起きない。
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const open = vi.fn();
let ipad = false;

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: (...a: unknown[]) => open(...a) }));
vi.mock("../../platform", () => ({ isTauri: () => true }));
vi.mock("../../in-process-backend", () => ({ getInProcessBackend: () => (ipad ? {} : null) }));

import { pickBlobRoot, pickInboxRoot, pickSharedRoot } from "./picker";

beforeEach(() => {
  invoke.mockReset();
  open.mockReset();
});

describe("shared folder picker", () => {
  it("on iPad, asks the Files picker and remembers the folder", async () => {
    ipad = true;
    invoke.mockResolvedValue("/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/Lab");
    for (const pick of [pickSharedRoot, pickBlobRoot, pickInboxRoot]) {
      await expect(pick()).resolves.toBe("/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/Lab");
    }
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenCalledWith("ios_pick_folder", { remember: true });
    expect(open).not.toHaveBeenCalled();
  });

  it("on iPad, a cancelled picker gives null", async () => {
    ipad = true;
    invoke.mockResolvedValue(null);
    await expect(pickSharedRoot()).resolves.toBeNull();
  });

  it("on desktop, keeps using the dialog plugin", async () => {
    ipad = false;
    open.mockResolvedValue("/Users/me/Shared");
    await expect(pickSharedRoot("/Users/me")).resolves.toBe("/Users/me/Shared");
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ directory: true, defaultPath: "/Users/me" }));
    expect(invoke).not.toHaveBeenCalled();
  });
});
