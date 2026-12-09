// @vitest-environment jsdom
// 関所（ピーク）: 新しい版のアプリが保存したページは、読むだけで開く。
//
// - 帯が出る・エディタは編集できない（editable=false）
// - 本文を変えても、⌘S でも、保存先へ書かない（「未保存」も出さない）
// - 対照: 版 6 のページは、これまでどおり編集でき、書く

import { StrictMode, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));

type FakeEditorEntry = { editor: { document: any[] }; onChange?: () => void; editable?: boolean };
const editors = vi.hoisted(() => ({ list: [] as FakeEditorEntry[] }));
vi.mock("../../base/editor", async () => {
  const { useEffect } = await import("react");
  return {
    SandboxEditor: ({
      initialContent,
      onEditorReady,
      onChange,
      editable,
    }: {
      initialContent?: any[];
      onEditorReady?: (editor: any) => void;
      onChange?: () => void;
      editable?: boolean;
    }) => {
      useEffect(() => {
        const editor = {
          document: initialContent ?? [],
          domElement: document.createElement("div"),
          getBlock: (id: string) => editor.document.find((b: any) => b.id === id) ?? null,
          updateBlock: () => {},
        };
        editors.list.push({ editor, onChange, editable });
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
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";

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

function paragraph(text: string) {
  return { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

const NEWER_VERSION = MAX_DOCUMENT_VERSION + 1;

function docOfVersion(version: number): GraphiumDocument {
  return {
    version,
    title: "ノート",
    pages: [{ id: "p1", title: "ノート", blocks: [paragraph("本文")], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

function Wrap({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <LocaleProvider>{children}</LocaleProvider>
    </StrictMode>
  );
}

async function typeInPeek(text: string) {
  const entry = editors.list[editors.list.length - 1];
  entry.editor.document = [paragraph(text)];
  await act(async () => {
    entry.onChange?.();
  });
}

async function pressSave(container: HTMLElement) {
  const titleBox = container.querySelector("textarea") as HTMLTextAreaElement;
  titleBox.focus();
  await act(async () => {
    fireEvent.keyDown(document, { key: "s", metaKey: true });
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(pendingPeekSave("n1")).toBeNull());
  editors.list = [];
  storage.files.clear();
  storage.saves = [];
});

describe("SidePeek: 新しい版のページ（関所）", () => {
  it("帯が出て、エディタは編集できず、本文を変えても ⌘S でも書かない・未保存にならない", async () => {
    const doc = docOfVersion(NEWER_VERSION);
    storage.files.set("n1", doc);
    const { container, getByTestId } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    expect(getByTestId("newer-version-banner")).toBeTruthy();
    expect(editors.list[editors.list.length - 1].editable).toBe(false);

    await typeInPeek("変えた");
    await pressSave(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves).toEqual([]);
    expect(container.textContent).not.toContain("Unsaved");
  });

  it("対照: 版 6 のページは帯が出ず、編集でき、書く", async () => {
    const doc = docOfVersion(6);
    storage.files.set("n1", doc);
    const { container, queryByTestId } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    expect(queryByTestId("newer-version-banner")).toBeNull();
    expect(editors.list[editors.list.length - 1].editable).toBe(true);

    await typeInPeek("変えた");
    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
  });
});

/** このアプリが知らない種類のブロックを 1 つ持つ文書 */
function docWithUnknownBlock(version: number): GraphiumDocument {
  const d = docOfVersion(version);
  d.pages[0].blocks = [paragraph("本文"), { id: "u1", type: "futureWidget", props: {}, content: [], children: [] }] as never;
  return d;
}

describe("SidePeek: 知らない種類のブロックを含むページ（関所）", () => {
  afterEach(() => __setConfirmResponderForTest(null));

  it("版は新しくなくても、読むだけで開く。帯に「このまま編集する」が出て、本文を変えても ⌘S でも書かない", async () => {
    const doc = docWithUnknownBlock(BASE_DOCUMENT_VERSION);
    storage.files.set("n1", doc);
    const { container, getByTestId } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    expect(getByTestId("newer-version-banner").textContent).toContain("futureWidget");
    expect(getByTestId("newer-version-edit-anyway")).toBeTruthy();
    expect(editors.list[editors.list.length - 1].editable).toBe(false);

    await typeInPeek("変えた");
    await pressSave(container);
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves).toEqual([]);
    expect(container.textContent).not.toContain("Unsaved");
  });

  it("確認で「いいえ」なら読むだけのまま。「はい」なら、開いているあいだだけ編集でき、保存すると書く", async () => {
    const doc = docWithUnknownBlock(BASE_DOCUMENT_VERSION);
    storage.files.set("n1", doc);
    const { container, getByTestId, queryByTestId } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));

    const messages: string[] = [];
    __setConfirmResponderForTest((m) => {
      messages.push(m);
      return false;
    });
    await act(async () => {
      fireEvent.click(getByTestId("newer-version-edit-anyway"));
      await Promise.resolve();
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("futureWidget");
    expect(queryByTestId("newer-version-edit-anyway")).not.toBeNull();
    expect(storage.saves).toEqual([]);

    __setConfirmResponderForTest(() => true);
    await act(async () => {
      fireEvent.click(getByTestId("newer-version-edit-anyway"));
      await Promise.resolve();
    });
    await waitFor(() => expect(queryByTestId("newer-version-banner")).toBeNull());
    // 解いただけでは、何も書かない
    expect(storage.saves).toEqual([]);
    // 題の欄も書ける（見本のエディタは最初の editable しか控えないので、題の欄で確かめる）
    expect((container.querySelector("textarea") as HTMLTextAreaElement).readOnly).toBe(false);

    await typeInPeek("変えた");
    await pressSave(container);
    await waitFor(() => expect(storage.saves).toHaveLength(1));
  });

  it("番号が新しいページには「このまま編集する」を出さない（番号の帯のまま）", async () => {
    const doc = docWithUnknownBlock(NEWER_VERSION);
    storage.files.set("n1", doc);
    const { getByTestId, queryByTestId } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    expect(getByTestId("newer-version-banner").textContent).not.toContain("futureWidget");
    expect(queryByTestId("newer-version-edit-anyway")).toBeNull();
    expect(editors.list[editors.list.length - 1].editable).toBe(false);
  });
});

describe("SidePeek: 新しい版のページは題とフォルダも変えない（関所）", () => {
  const withContexts = (version: number): GraphiumDocument =>
    ({ ...docOfVersion(version), noteContexts: ["実験"] }) as GraphiumDocument;

  it("題は読むだけ・フォルダの外すと追加の入口が無い。対照: 版 6 は入口がある", async () => {
    for (const [version, editable] of [[NEWER_VERSION, false], [6, true]] as const) {
      const doc = withContexts(version);
      storage.files.set("n1", doc);
      const { container, unmount } = render(
        <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
        { wrapper: Wrap },
      );
      await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
      const title = container.querySelector("textarea") as HTMLTextAreaElement;
      expect(title.readOnly).toBe(!editable);
      expect(container.textContent).toContain("実験");
      const addButton = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("＋"));
      expect(!!addButton).toBe(editable);
      unmount();
      editors.list = [];
    }
  });
});
