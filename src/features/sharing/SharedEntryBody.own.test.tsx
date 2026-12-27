// @vitest-environment jsdom
// 共有の画面からのコピーに添う印。自分が共有したままの本文なら、自分のノートからのコピーと同じ印になる
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { LocaleProvider } from "../../i18n";
import { readTrustedClip } from "../../lib/clipboard-trust";
import { registerProvider, setActiveProvider } from "../../lib/storage/registry";
import { LocalFolderBlobProvider, type SharedEntry } from "../../lib/storage/shared";
import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import { computeBlobHash } from "../../lib/storage/shared/hash";
import { rememberOwnSharedBody } from "../../lib/storage/shared/own-body";
import type { StorageProvider } from "../../lib/storage/types";
import { copyOf, setupClipDom, text } from "../block-lifecycle/editor-clip.test-helpers";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { SharedEntryBody } from "./SharedEntryBody";

const entry = { id: "note-1", type: "note", author: { name: "A", email: "a@example.org" }, hash: "sha256:x", version: 1 } as SharedEntry;
const bodyOf = (value: string, ...more: unknown[]) =>
  JSON.stringify({
    version: 6,
    title: "t",
    pages: [{ id: "p1", title: "t", blocks: [text("b1", value), ...more], labels: {}, provLinks: [], knowledgeLinks: [] }],
  });
const hashOf = (body: string) => computeBlobHash(new TextEncoder().encode(body));

/** 手元のノートの読み出し（中身は試験ごとに差し替える） */
const loadFile = vi.fn();
let editor: any = null;
const view = (body: string) => (
  <LocaleProvider>
    <SharedEntryBody entry={entry} body={body} bodyError={null} onEditorReady={(e) => (editor = e)} />
  </LocaleProvider>
);
/** value が画面に出ているときに全体をコピーした、出どころの印 */
async function originOf(value: string) {
  await waitFor(() => expect(JSON.stringify(editor?.document)).toContain(value));
  // 照合が済むのを待つ
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(JSON.stringify(editor.document)).toContain(value);
  return readTrustedClip((await copyOf(editor)) as any)?.origin;
}

beforeAll(() => {
  setupClipDom();
  registerProvider({ id: "test", loadFile } as unknown as StorageProvider);
  setActiveProvider("test");
});
beforeEach(() => {
  localStorage.clear();
  editor = null;
});
afterEach(() => {
  cleanup();
  loadFile.mockReset();
  __resetAiGateForTest();
  vi.restoreAllMocks();
});

describe("共有の画面からのコピーの印", () => {
  it("自分が共有したままの本文だけが「自分のノート」の印になる", async () => {
    rememberOwnSharedBody("note-1", await hashOf(bodyOf("共有した文")));
    const { rerender } = render(view(bodyOf("共有した文")));
    expect(await originOf("共有した文")).toBe("own");
    rerender(view(bodyOf("書き換わった文")));
    expect(await originOf("書き換わった文")).toBe("shared");
  });

  it("控えが無くても、元のノートに残る共有の記録と同じ本文なら「自分のノート」の印になる", async () => {
    setAiGateIndexes({ notes: [{ noteId: "mine", sharedEntryId: "note-1" }], media: [] });
    loadFile.mockResolvedValue({ sharedRef: { id: "note-1", type: "note", bodyHash: await hashOf(bodyOf("共有した文")) } });
    const { rerender } = render(view(bodyOf("共有した文")));
    expect(await originOf("共有した文")).toBe("own");
    expect(loadFile).toHaveBeenCalledWith("mine");
    rerender(view(bodyOf("書き換わった文")));
    expect(await originOf("書き換わった文")).toBe("shared");
  });

  it("本文が差し替わっても、素材を読み終えるまでは、画面に出ている前の本文の印のまま", async () => {
    setSharedFolders([createSharedFolder("/tmp/shared")]);
    let release = (_url: string) => {};
    vi.spyOn(LocalFolderBlobProvider.prototype, "url").mockImplementation(() => new Promise((resolve) => (release = resolve)));
    const image = { id: "i1", type: "image", props: { url: `shared-blob:sha256:${"a".repeat(64)}`, name: "p.png" }, children: [] };
    const mine = bodyOf("共有した文", image);
    rememberOwnSharedBody("note-1", await hashOf(mine));

    const { rerender } = render(view(bodyOf("ほかの人の文")));
    expect(await originOf("ほかの人の文")).toBe("shared");
    rerender(view(mine));
    expect(await originOf("ほかの人の文")).toBe("shared");
    release("blob:x");
    expect(await originOf("共有した文")).toBe("own");
  });
});
