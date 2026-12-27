// @vitest-environment jsdom
// 外のアプリで直した素材を「新しい版」として取り込むとき、前の版の「参照しない」を引き継ぐこと

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import { registerProvider, setActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { TRUST_APP_DATA_KEY, type TrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";
import type { MediaIndexEntry } from "./media-index";

vi.mock("../../lib/platform", async (original) => ({
  ...(await original<typeof import("../../lib/platform")>()),
  isTauri: () => true,
}));

const rebaseOpenedCopy = vi.fn(async () => {});
vi.mock("./opened-copy-sync", async (original) => ({
  ...(await original<typeof import("./opened-copy-sync")>()),
  listChangedOpenedCopies: async () => [{ fileId: "v1", fileName: "記録.docx" }],
  readOpenedCopy: async () => new Uint8Array([1, 2, 3]),
  rebaseOpenedCopy: (...args: unknown[]) => rebaseOpenedCopy(...(args as [])),
}));

import { OpenedCopyNotice } from "./OpenedCopyNotice";

const store = new Map<string, unknown>();
const marks = () => (store.get(TRUST_APP_DATA_KEY) as TrustFile).media;

const entry: MediaIndexEntry = {
  fileId: "v1",
  name: "記録.docx",
  type: "document",
  mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  url: "file-media://v1",
  thumbnailUrl: "",
  uploadedAt: "2026-10-30T00:00:00Z",
  usedIn: [{ noteId: "n1", noteTitle: "ノート", blockId: "b1" }],
};

async function adoptNewVersion(duplicate: boolean) {
  const uploadAsset = vi.fn(async () => ({ fileId: "v2", duplicate }));
  const patchMediaEntry = vi.fn(async () => {});
  render(
    <LocaleProvider>
      <OpenedCopyNotice
        mediaIndex={{ version: 1, updatedAt: "", media: [entry] } as never}
        uploadAsset={uploadAsset}
        patchMediaEntry={patchMediaEntry}
        countExtraRefs={async () => ({ snapshots: 0, templates: 0 })}
      />
    </LocaleProvider>,
  );
  fireEvent.click(await screen.findByText(t("asset.openedCopy.addVersion")));
  await waitFor(() => expect(rebaseOpenedCopy).toHaveBeenCalledTimes(1));
  return { uploadAsset, patchMediaEntry };
}

beforeEach(() => {
  cleanup();
  rebaseOpenedCopy.mockClear();
  store.clear();
  store.set(TRUST_APP_DATA_KEY, { version: 1, folders: {}, notes: {}, media: { v1: "excluded" } });
  registerProvider({
    id: "filesystem",
    getAuthState: () => ({ isSignedIn: true }),
    readAppData: async (key: string) => store.get(key) ?? null,
    writeAppData: async (key: string, data: unknown) => void store.set(key, JSON.parse(JSON.stringify(data))),
  } as unknown as StorageProvider);
  setActiveProvider("filesystem");
  __resetAiGateForTest();
  __setTrustFileForTest(null);
  setAiGateIndexes({ notes: [], media: [entry], memos: [] });
});

describe("OpenedCopyNotice: 新しい版として取り込む", () => {
  it("前の版の「参照しない」を、新しい版にも付ける", async () => {
    const { uploadAsset, patchMediaEntry } = await adoptNewVersion(false);
    // 登録の時点で前の版につながっている（印を書くまでのあいだも、前の版の「参照しない」が効く）
    expect(uploadAsset).toHaveBeenCalledWith(expect.any(File), { derivedFromAssets: ["v1"], revisionOf: "v1" });
    expect(marks()).toEqual({ v1: "excluded", v2: "excluded" });
    expect(patchMediaEntry).toHaveBeenCalledWith("v2", expect.objectContaining({ revisionOf: "v1" }));
  });

  it("同じ中身の素材が既にあったときは、その素材の印を変えない", async () => {
    const { patchMediaEntry } = await adoptNewVersion(true);
    expect(marks()).toEqual({ v1: "excluded" });
    expect(patchMediaEntry).not.toHaveBeenCalled();
  });
});
