// @vitest-environment jsdom
// 一覧の「AI の扱い…」。素材の一覧は版を 1 行にまとめるので、その行に付けた印がすべての版に付くこと

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { registerProvider, setActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { __resetAiGateForTest, setAiGateIndexes } from "./ai-gate";
import { TRUST_APP_DATA_KEY, type TrustFile } from "./trust-file-format";
import { __setTrustFileForTest, ensureTrustFile } from "./trust-store";
import { useTrustBulkAction } from "./use-trust-bulk-action";

const store = new Map<string, unknown>();
const saved = () => store.get(TRUST_APP_DATA_KEY) as TrustFile | undefined;

function Bar({ ids, kind }: { ids: string[]; kind: "notes" | "media" }) {
  const { action, menu } = useTrustBulkAction(ids, kind);
  return (
    <>
      <button type="button" onClick={(e) => action.onClick(e)}>
        open
      </button>
      {menu}
    </>
  );
}

async function openMenu(ids: string[], kind: "notes" | "media") {
  render(
    <LocaleProvider>
      <Bar ids={ids} kind={kind} />
    </LocaleProvider>,
  );
  fireEvent.click(screen.getByText("open"));
  return screen.findByTestId("trust-menu-excluded");
}

beforeEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  store.clear();
  registerProvider({
    id: "trust-bulk-test",
    getAuthState: () => ({ isSignedIn: true }),
    readAppData: async (key: string) => store.get(key) ?? null,
    writeAppData: async (key: string, data: unknown) => void store.set(key, JSON.parse(JSON.stringify(data))),
  } as unknown as StorageProvider);
  setActiveProvider("trust-bulk-test");
  __resetAiGateForTest();
  __setTrustFileForTest(null);
  setAiGateIndexes({
    notes: [{ noteId: "n1" }],
    media: [{ fileId: "v1" }, { fileId: "v2", revisionOf: "v1" }, { fileId: "alone" }],
    memos: [],
  });
});

describe("一覧で付ける「AI の扱い」", () => {
  it("素材の行（最新の版）に付けると、前の版にも付く", async () => {
    fireEvent.click(await openMenu(["v2", "alone"], "media"));
    await waitFor(() => expect(saved()?.media).toEqual({ v1: "excluded", v2: "excluded", alone: "excluded" }));
  });

  it("前の版だけに付いている印も、チェックが付いて見え、外せる", async () => {
    store.set(TRUST_APP_DATA_KEY, { version: 1, folders: {}, notes: {}, media: { v1: "excluded" } });
    await ensureTrustFile();
    const row = await openMenu(["v2"], "media");
    expect(row.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(row);
    await waitFor(() => expect(saved()?.media).toEqual({}));
  });

  it("ノートは、選んだノートだけに付く", async () => {
    fireEvent.click(await openMenu(["n1"], "notes"));
    await waitFor(() => expect(saved()?.notes).toEqual({ n1: "excluded" }));
    expect(saved()?.media).toEqual({});
  });
});
