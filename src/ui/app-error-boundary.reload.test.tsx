// @vitest-environment jsdom
// 「ホームを開く」のあとの起動で、落ちたノートを開き直さない

import "../hooks/save-path-test-polyfills";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { useFileManager } from "../hooks/use-file-manager";
import { LocaleProvider } from "../i18n";
import { registerProvider, setActiveProvider } from "../lib/storage/registry";
import { CrashScreen } from "./app-error-boundary";

const doc = {
  version: 6,
  title: "bad",
  createdAt: "2026-01-01T00:00:00Z",
  modifiedAt: "2026-01-01T00:00:00Z",
  pages: [{ id: "main", title: "bad", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
};
const loadFile = vi.fn(async () => structuredClone(doc));
registerProvider({
  id: "test-open-home",
  displayName: "test",
  async init() {},
  signIn() {},
  signOut() {},
  getAuthState: () => ({ isSignedIn: true, userEmail: "t@example.com" }),
  onAuthChange: () => () => {},
  listFiles: async () => [
    { id: "bad", name: "bad.graphium.json", modifiedTime: doc.modifiedAt, createdTime: doc.createdAt },
  ],
  loadFile,
  saveFile: async () => {},
  listWikiFiles: async () => [],
  extractFileId: () => null,
  getUserEmail: async () => "t@example.com",
  listMediaFiles: async () => [],
  readAppData: async () => null,
  writeAppData: async () => {},
  clearCache() {},
} as any);
setActiveProvider("test-open-home");

const originalLocation = window.location;

afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  cleanup();
  localStorage.clear();
});

describe("エラー画面の「ホームを開く」", () => {
  it("押したあとの起動では、直前のノートを開き直さない", async () => {
    localStorage.setItem("graphium_last_file", "bad");
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/", search: "", hash: "#note/bad", reload },
    });
    const view = render(
      <LocaleProvider>
        <CrashScreen crash={{ at: "", message: "m" }} />
      </LocaleProvider>,
    );
    fireEvent.click(view.getByText(/Open home|ホームを開く/));
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();

    const hook = renderHook(() => useFileManager(true));
    await waitFor(() => expect(hook.result.current.filesLoading).toBe(false));
    expect(hook.result.current.activeFileId).toBeNull();
    expect(localStorage.getItem("graphium_last_file")).toBeNull();
  });
});
