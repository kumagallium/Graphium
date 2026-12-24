// @vitest-environment jsdom
// ピークのフォルダ欄: フォルダだけの変更は更新日時を進めない。本文も変わっていれば進める。

import type { ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));

type FakeEditorEntry = { editor: { document: any[] }; onChange?: () => void };
const editors = vi.hoisted(() => ({ list: [] as FakeEditorEntry[] }));
vi.mock("../../base/editor", async () => {
  const { useEffect } = await import("react");
  return {
    SandboxEditor: ({
      initialContent,
      onEditorReady,
      onChange,
    }: {
      initialContent?: any[];
      onEditorReady?: (editor: any) => void;
      onChange?: () => void;
    }) => {
      useEffect(() => {
        const editor = {
          document: initialContent ?? [],
          domElement: document.createElement("div"),
          getBlock: (id: string) => editor.document.find((b: any) => b.id === id) ?? null,
          updateBlock: () => {},
        };
        editors.list.push({ editor, onChange });
        onEditorReady?.(editor);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="fake-editor" />;
    },
  };
});

const storage = vi.hoisted(() => ({
  files: new Map<string, any>(),
  saves: [] as any[],
}));
vi.mock("../../lib/storage/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/storage/registry")>();
  return {
    ...actual,
    getActiveProvider: () => ({
      loadFile: async (id: string) => structuredClone(storage.files.get(id)),
      saveFile: async (id: string, doc: any) => {
        storage.saves.push(structuredClone(doc));
        storage.files.set(id, structuredClone(doc));
      },
    }),
  };
});

import { render, cleanup, act, fireEvent, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SidePeek } from "./side-peek";
import { pendingPeekSave } from "../../lib/peek-save-queue";
import type { GraphiumDocument } from "../../lib/document-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;
(globalThis as { CSS?: { escape?: (s: string) => string } }).CSS ??= {} as any;
(globalThis.CSS as { escape?: (s: string) => string }).escape ??= (s: string) => s;
window.matchMedia ??= ((query: string) => ({
  matches: true,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

const STAMP = "2026-09-25T00:00:00.000Z";

function paragraph(text: string) {
  return { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

function docWithFolder(): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    pages: [{ id: "p1", title: "ノート", blocks: [paragraph("本文")], labels: {}, provLinks: [], knowledgeLinks: [] }],
    noteContexts: ["実験"],
    createdAt: STAMP,
    modifiedAt: STAMP,
  } as unknown as GraphiumDocument;
}

function Wrap({ children }: { children: ReactNode }) {
  return <LocaleProvider>{children}</LocaleProvider>;
}

/** フォルダの × を押して、保存が終わるまで待つ */
async function removeFolder(container: HTMLElement) {
  const before = storage.saves.length;
  const button = container.querySelector('button[aria-label="Remove from folder"]') as HTMLButtonElement;
  await act(async () => {
    fireEvent.click(button);
  });
  await waitFor(() => expect(storage.saves.length).toBe(before + 1));
}

async function openPeek() {
  const doc = docWithFolder();
  storage.files.set("n1", doc);
  const view = render(<SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />, {
    wrapper: Wrap,
  });
  await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
  return view;
}

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(pendingPeekSave("n1")).toBeNull());
  editors.list = [];
  storage.files.clear();
  storage.saves = [];
});

describe("SidePeek: フォルダ欄と更新日時", () => {
  it("フォルダだけを外した保存は、更新日時を変えない", async () => {
    const { container } = await openPeek();
    await removeFolder(container);
    expect(storage.saves[0].noteContexts).toBeUndefined();
    expect(storage.saves[0].modifiedAt).toBe(STAMP);
  });

  it("本文も変えていれば、更新日時を進める", async () => {
    const { container } = await openPeek();
    const entry = editors.list[editors.list.length - 1];
    entry.editor.document = [paragraph("直した本文")];
    await act(async () => {
      entry.onChange?.();
    });
    await removeFolder(container);
    expect(storage.saves[0].modifiedAt).not.toBe(STAMP);
  });
});
