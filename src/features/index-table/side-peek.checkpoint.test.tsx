// @vitest-environment jsdom
// サイドピークからの保存でも、書く前の内容の控えを取る。開いただけでは取らない

import { StrictMode, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";

// pdf ビューアは jsdom に無い API（DOMMatrix）を要求するので、他のテストと同じく差し替える
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));

// BlockNote 実体は jsdom で描けないので、本文（document）と変更通知だけを持つ偽エディタに
// 差し替える（side-peek.unmount-save.test.tsx と同じ）
type FakeEditorEntry = { editor: { document: any[] }; onChange?: () => void; initialContent: any[] };
// normalize: エディタが読み込んだ本文を自分の形に直す動き（BlockNote は表を完全な形に直す）を真似る
const editors = vi.hoisted(() => ({
  list: [] as FakeEditorEntry[],
  normalize: null as ((blocks: any[]) => any[]) | null,
  // updateBlock がその場で変更通知を出す（実物の BlockNote は、表の行の identity を揃える
  // 書き換えでも onChange を同期的に呼ぶ。実機で確認）
  updateBlockNotifies: false,
}));
vi.mock("../../base/editor", async () => {
  const { useEffect, useRef, useState } = await import("react");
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
      // 実物と同じく、エディタは 1 回の表示につき 1 つ（StrictMode で effect が 2 回走っても
      // 同じものを渡す）
      const onChangeRef = useRef(onChange);
      onChangeRef.current = onChange;
      const [editor] = useState(() => {
        const e = {
          document: editors.normalize ? editors.normalize(initialContent ?? []) : (initialContent ?? []),
          domElement: document.createElement("div"),
          getBlock: (id: string) => e.document.find((b: any) => b.id === id) ?? null,
          updateBlock: (id: string, patch: any) => {
            e.document = e.document.map((b: any) => (b.id === id ? { ...b, ...patch } : b));
            if (editors.updateBlockNotifies) onChangeRef.current?.();
          },
        };
        return e;
      });
      useEffect(() => {
        editors.list.push({ editor, onChange, initialContent: initialContent ?? [] });
        onEditorReady?.(editor);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="fake-editor" />;
    },
  };
});

// 保存先（provider）はメモリ上の偽物。saveFile が呼ばれた回数と中身を記録する
const storage = vi.hoisted(() => ({
  files: new Map<string, any>(),
  saves: [] as any[],
  appData: new Map<string, any>(),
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
      readAppData: async (key: string) => structuredClone(storage.appData.get(key) ?? null),
      writeAppData: async (key: string, value: any) => void storage.appData.set(key, structuredClone(value)),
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
// AlignmentStyleLayer が center/right の配置がある時に CSS.escape を使う（jsdom に無い）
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
  return {
    id: "b1",
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  };
}


const note = () =>
  ({
    version: 6,
    title: "ノート",
    pages: [{ id: "p1", title: "ノート", blocks: [paragraph("元の本文")], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
  }) as unknown as GraphiumDocument;

function Wrap({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <LocaleProvider>{children}</LocaleProvider>
    </StrictMode>
  );
}

/** ピーク内の最新の偽エディタで「入力」する */
async function typeInPeek(text: string) {
  const entry = editors.list[editors.list.length - 1];
  entry.editor.document = [paragraph(text)];
  await act(async () => {
    entry.onChange?.();
  });
}

/** ⌘S で即時保存を試みる（自動保存の 3 秒を待たない） */
async function pressSave(container: HTMLElement) {
  const titleBox = container.querySelector("textarea") as HTMLTextAreaElement;
  titleBox.focus();
  await act(async () => {
    fireEvent.keyDown(document, { key: "s", metaKey: true });
    // doSave は async。書き込み・スキップのどちらでも、内部の await が解決するまで進める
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
  storage.appData.clear();
});

describe("SidePeek: 本文の控え", () => {
  it("開いただけでは取らず、書き換えて保存すると前の本文を取る", async () => {
    const doc = note();
    storage.files.set("n1", doc);
    const { container } = render(
      <SidePeek noteId="n1" cachedDoc={doc} onClose={() => {}} onNavigate={() => {}} inline />,
      { wrapper: Wrap },
    );
    await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
    await pressSave(container);
    expect(storage.appData.size).toBe(0);

    await typeInPeek("書き換えた");
    await pressSave(container);
    await waitFor(() => expect(storage.appData.get("checkpoint-index_n1")).toHaveLength(1));
    const [meta] = storage.appData.get("checkpoint-index_n1");
    expect(storage.appData.get(`checkpoint_${meta.id}`).pages[0].blocks[0].content[0].text).toBe("元の本文");
  });
});
