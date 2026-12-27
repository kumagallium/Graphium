// @vitest-environment jsdom
// 他人が書ける共有ノート・テンプレートの欄の型が違っても、複製・新規ノート・投影が壊れないこと。

import { afterEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));

import { cleanup, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import type { SharedEntry } from "../../lib/storage/shared";
import { computeSharedEntryHash } from "../../lib/storage/shared/hash";
import { AppErrorBoundary } from "../../ui/app-error-boundary";
import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../navigation/index-file";
import { PROCESS_INDEX_VERSION } from "../network-graph/process-index";
import { NoteListView } from "../navigation/NoteListView";
import { buildDocumentFromTemplate } from "../template/from-page-template";
import { deserializeTemplate } from "../template/save";
import { parseTemplateFile, TEMPLATE_FILE_FORMAT } from "../template/template-file";
import { forkSharedNote } from "./fork-note";
import { parseStoredProjection, projectSharedNote, SHARED_PROJECTION_VERSION } from "./shared-projection";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// jsdom には matchMedia が無い。広い画面として描く
(window as any).matchMedia ??= (query: string) => ({
  matches: true,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const SHARED_ID = "0195e000-0000-7000-8000-000000000001";

const badDoc = {
  version: 6,
  title: { a: 1 },
  generatedBy: { agent: "a", sessionId: "s", user: { username: { a: 1 } } },
  pages: [
    {
      id: "main",
      title: "n",
      blocks: [{ id: "s1", type: "step", props: {}, content: [], children: [] }],
      labels: { s1: 5 },
      provLinks: [],
      knowledgeLinks: [],
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  modifiedAt: "2026-01-01T00:00:00.000Z",
};

const envelope: SharedEntry = {
  id: SHARED_ID,
  type: "note",
  author: { name: "Tanaka", email: "tanaka@example.com" },
  created_at: "2026-05-01T00:00:00Z",
  updated_at: "2026-05-04T00:00:00Z",
  hash: "h",
  prov: { derived_from: [] },
  extra: {},
};

async function expectListRenders(doc: GraphiumDocument): Promise<void> {
  const built = buildIndexEntry("n1", doc);
  const index = { version: 1, updatedAt: built.createdAt, notes: [built] };
  render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteListView noteIndex={index} onOpenNote={() => {}} onBack={() => {}} />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await new Promise((r) => setTimeout(r, 50));
  expect(localStorage.getItem("graphium:last-render-crash")).toBeNull();
}

describe("共有ノートの複製", () => {
  it("型の合わない欄は消え、ノート一覧が描ける", async () => {
    const body = new TextEncoder().encode(JSON.stringify(badDoc));
    const entry = { ...envelope, hash: await computeSharedEntryHash(envelope, body) };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "shared_read") return JSON.stringify({ entry, body_base64: btoa(String.fromCharCode(...body)) });
      throw new Error(`unmocked: ${cmd}`);
    });
    const r = await forkSharedNote(SHARED_ID, { root: "/tmp/shared" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.generatedBy?.user?.username).toBeUndefined();
    expect(r.doc.title).toBe("Untitled (forked)");
    expect(r.doc.pages[0].labels).toEqual({});
    await expectListRenders(r.doc);
  });
});

describe("テンプレート", () => {
  const template = {
    name: { a: 1 },
    pageTitle: "p",
    blocks: [{ id: "i1", type: "image", props: {}, children: [] }],
    labels: [["i1", 5]],
    attributes: [],
    mediaInlineLabels: { i1: { label: 5, entityId: "e" } },
  };

  it("共有の本文は型の合わない欄を落とし、できたノートの一覧が描ける", async () => {
    const parsed = deserializeTemplate(JSON.stringify(template));
    expect(parsed.name).toBe("");
    expect(parsed.labels).toEqual([]);
    expect(parsed.mediaInlineLabels).toEqual({});
    const doc = buildDocumentFromTemplate(parsed, {
      title: { a: 1 } as unknown as string,
      templateFrom: { sharedId: SHARED_ID, hash: "h", title: "t", usedAt: "2026-01-01T00:00:00.000Z" },
    });
    expect(doc.title).toBe("");
    await expectListRenders(doc);
  });

  it("ファイルは、文字列でないラベルを壊れたものとして断る", () => {
    const file = (t: unknown) =>
      parseTemplateFile(JSON.stringify({ format: TEMPLATE_FILE_FORMAT, version: 1, title: "t", template: t }));
    expect(file({ ...template, mediaInlineLabels: undefined })).toMatchObject({ ok: false, detail: "labels" });
    expect(file({ ...template, labels: [] })).toMatchObject({ ok: false, detail: "mediaInlineLabels" });
  });
});

describe("共有ノートの投影", () => {
  it("題がオブジェクトでも文字列で控える", () => {
    const projected = projectSharedNote(envelope, structuredClone(badDoc) as unknown as GraphiumDocument);
    expect(projected.title).toBe("");
  });

  it("壊れた控えは読むときに直り、オブジェクトが元から持つ名前（constructor など）の id は採らない", () => {
    const good = projectSharedNote(envelope, { ...structuredClone(badDoc), title: "n" } as unknown as GraphiumDocument);
    const parsed = parseStoredProjection(
      JSON.parse(
        `{"version":${SHARED_PROJECTION_VERSION},"updatedAt":"x","logic":${JSON.stringify(currentLogic())},"entries":{` +
          `"a":${JSON.stringify({ ...good, title: { a: 1 }, labels: [{ blockId: "s1", label: 5, preview: "" }] })},` +
          `"__proto__":${JSON.stringify(good)},"constructor":${JSON.stringify(good)}}}`,
      ),
    )!;
    expect(Object.keys(parsed.entries)).toEqual(["a"]);
    expect(parsed.entries.a.title).toBe("");
    expect(parsed.entries.a.labels).toEqual([]);
  });

  it("正しい控えは変えない", () => {
    const good = projectSharedNote(envelope, { ...structuredClone(badDoc), title: "n" } as unknown as GraphiumDocument);
    const stored = JSON.parse(JSON.stringify(good));
    const parsed = parseStoredProjection({ version: SHARED_PROJECTION_VERSION, updatedAt: "x", logic: currentLogic(), entries: { a: stored } })!;
    expect(parsed.entries.a).toBe(stored);
  });
});

function currentLogic() {
  return { index: INDEX_SCHEMA_VERSION, process: PROCESS_INDEX_VERSION };
}
