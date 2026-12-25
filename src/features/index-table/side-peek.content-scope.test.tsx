// @vitest-environment jsdom
// ピークの本文は、自分のノートなら自分の中身として描く（道具の画面と図を自動で読み込む）。
// 他人の中身を描く画面（共有テンプレートの閲覧画面）の中から開いても、外側の指定を引き継がない。
// 規則そのものは peek-content-scope.test.tsx。ここは、ピークの本文のエディタがその包みの中にあることを確かめる

import { StrictMode, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));

/** 本文のエディタが見た指定（描くたびに控える） */
const seen = vi.hoisted(() => ({ list: [] as { panels: boolean; diagrams: boolean }[] }));
vi.mock("../../base/editor", async () => {
  const { useContext, useEffect } = await import("react");
  const { McpAppAutoLoadContext } = await import("../../blocks/mcp-app/auto-load");
  const { DiagramAutoLoadContext } = await import("../../blocks/diagram/auto-load");
  return {
    SandboxEditor: ({
      initialContent,
      onEditorReady,
    }: {
      initialContent?: any[];
      onEditorReady?: (editor: any) => void;
    }) => {
      seen.list.push({ panels: useContext(McpAppAutoLoadContext), diagrams: useContext(DiagramAutoLoadContext) });
      useEffect(() => {
        const editor = {
          document: initialContent ?? [],
          domElement: document.createElement("div"),
          getBlock: (id: string) => editor.document.find((b: any) => b.id === id) ?? null,
          updateBlock: () => {},
        };
        onEditorReady?.(editor);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="fake-editor" />;
    },
  };
});

const storage = vi.hoisted(() => ({ files: new Map<string, any>() }));
vi.mock("../../lib/storage/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/storage/registry")>();
  return {
    ...actual,
    getActiveProvider: () => ({
      loadFile: async (id: string) => structuredClone(storage.files.get(id)),
      saveFile: async (id: string, doc: any) => {
        storage.files.set(id, structuredClone(doc));
      },
    }),
  };
});

import { render, cleanup, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { McpAppAutoLoadContext } from "../../blocks/mcp-app/auto-load";
import { DiagramAutoLoadContext } from "../../blocks/diagram/auto-load";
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

function ownNote(): GraphiumDocument {
  return {
    version: 6,
    title: "自分のノート",
    pages: [
      {
        id: "p1",
        title: "自分のノート",
        blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "本文", styles: {} }], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-12-24T00:00:00.000Z",
    modifiedAt: "2026-12-24T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

/** outer: 外側の画面の指定（false は、他人の中身を描く画面） */
function Wrap({ outer, children }: { outer: boolean; children: ReactNode }) {
  return (
    <StrictMode>
      <LocaleProvider>
        <McpAppAutoLoadContext.Provider value={outer}>
          <DiagramAutoLoadContext.Provider value={outer}>{children}</DiagramAutoLoadContext.Provider>
        </McpAppAutoLoadContext.Provider>
      </LocaleProvider>
    </StrictMode>
  );
}

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(pendingPeekSave("n1")).toBeNull());
  seen.list = [];
  storage.files.clear();
});

describe("SidePeek: 本文の中身の扱い", () => {
  it.each([
    ["他人の中身を描く画面の中から開いた", false],
    ["自分のノートの画面の中から開いた", true],
  ])("%s自分のノートのピークは、自分の中身として描く", async (_name, outer) => {
    const doc = ownNote();
    storage.files.set("n1", doc);
    render(
      <Wrap outer={outer}>
        <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />
      </Wrap>,
    );
    await waitFor(() => expect(seen.list.length).toBeGreaterThan(0));
    expect(seen.list.every((v) => v.panels && v.diagrams)).toBe(true);
  });
});
