import { describe, expect, it } from "vitest";
import { ipadFolderLabel } from "./ipad-folder-label";

describe("ipadFolderLabel", () => {
  it("iCloud Drive", () => {
    expect(ipadFolderLabel("/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/Graphium/")).toEqual({
      place: "icloud",
      parts: ["Graphium"],
    });
  });
  it("iCloud Drive の直下", () => {
    expect(ipadFolderLabel("/private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs")).toEqual({
      place: "icloud",
      parts: [],
    });
  });
  it("ほかのアプリの iCloud の置き場は Documents を省く", () => {
    expect(
      ipadFolderLabel("/private/var/mobile/Library/Mobile Documents/iCloud~md~obsidian/Documents/Vault"),
    ).toEqual({ place: "icloud", parts: ["Vault"] });
  });
  it("このiPad内", () => {
    expect(
      ipadFolderLabel("/private/var/mobile/Containers/Shared/AppGroup/ABC-123/File Provider Storage/Lab/2026"),
    ).toEqual({ place: "onDevice", parts: ["Lab", "2026"] });
  });
  it("ファイルサーバーは中の ID を見せない", () => {
    expect(
      ipadFolderLabel("/private/var/mobile/Library/LiveFiles/com.apple.filesystems.smbclientd/AbC123/share/Lab"),
    ).toEqual({ place: "server", parts: ["share", "Lab"] });
  });
  it("既定の保存先", () => {
    expect(ipadFolderLabel("/var/x/Documents/Graphium/", "/var/x/Documents/Graphium")).toEqual({
      place: "appDefault",
      parts: [],
    });
  });
  it("見分けられないものは最後の 2 段", () => {
    expect(ipadFolderLabel("/a/b/c/d")).toEqual({ place: "other", parts: ["c", "d"] });
  });
});
