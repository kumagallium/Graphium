// @vitest-environment jsdom
// ピークの ⋯ の「履歴に残す」「AI でタイトル」「複製」「テンプレート」「計画」。
// 書けるふつうのノートだけに出て、未保存の編集を取りこぼさず・書き戻さない。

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
      readAppData: async (key: string) => storage.appData.get(key) ?? null,
      writeAppData: async (key: string, value: unknown) => {
        storage.appData.set(key, structuredClone(value));
      },
    }),
  };
});

import { render, cleanup, act, fireEvent, screen, waitFor } from "@testing-library/react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { UndoToastHost, dismissUndoNotice } from "../../ui/undo-toast";
import type { PeekNoteTools } from "./peek-note-menu";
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

function paragraph(text: string) {
  return { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

function docWithFolder(): GraphiumDocument {
  return {
    version: 6,
    title: "音声ノート 10:02",
    pages: [{ id: "p1", title: "ノート", blocks: [paragraph("本文")], labels: {}, provLinks: [], knowledgeLinks: [] }],
    noteContexts: ["実験"],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

function Wrap({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <LocaleProvider>
        {children}
        <UndoToastHost />
      </LocaleProvider>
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

syncLocale("ja");

function tools(over: Partial<PeekNoteTools> = {}): PeekNoteTools {
  return { renameSaved: vi.fn(async () => true), duplicate: vi.fn(async () => "n2"), ...over };
}

async function openPeek(props: Partial<Parameters<typeof SidePeek>[0]> = {}) {
  const doc = { ...docWithFolder(), ...(props.cachedDoc ?? {}) } as GraphiumDocument;
  storage.files.set("n1", doc);
  const view = render(
    <SidePeek noteId="n1" onClose={() => {}} onNavigate={() => {}} inline {...props} cachedDoc={doc} />,
    { wrapper: Wrap },
  );
  await waitFor(() => expect(editors.list.length).toBeGreaterThan(0));
  return view;
}

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: t("common.menu") }));
const item = (key: string) => screen.queryByRole("button", { name: t(key) });
async function choose(key: string) {
  openMenu();
  await act(async () => {
    fireEvent.click(item(key)!);
  });
}
const titleOf = (view: { container: HTMLElement }) => (view.container.querySelector("textarea") as HTMLTextAreaElement).value;

afterEach(async () => {
  cleanup();
  dismissUndoNotice();
  await waitFor(() => expect(pendingPeekSave("n1")).toBeNull());
  editors.list = [];
  storage.files.clear();
  storage.appData.clear();
  storage.saves = [];
});

describe("SidePeek: ⋯ のノートの操作", () => {
  const KEYS = ["version.take", "editor.aiTitle.menu", "editor.deriveWholeNote", "template.save.menu", "editor.treatAsPlan"];

  it.each([
    ["アーカイブ", { archived: true }],
    ["ゴミ箱", { trashed: true }],
    ["AI が作ったページ", { cachedDoc: { source: "ai" } as unknown as GraphiumDocument }],
  ])("%sでは出さない", async (_name, props) => {
    await openPeek({ noteTools: tools({ suggestTitle: async () => ({ name: "x" }) }), onOpenNoteInPeek: vi.fn(), ...props });
    openMenu();
    for (const key of KEYS) expect(item(key)).toBeNull();
  });

  it("AI を使っていないときは、題の項目だけ出さない", async () => {
    await openPeek({ noteTools: tools(), onOpenNoteInPeek: vi.fn() });
    openMenu();
    expect(item("editor.aiTitle.menu")).toBeNull();
    expect(item("version.take")).not.toBeNull();
    expect(item("editor.deriveWholeNote")).not.toBeNull();
  });

  it("題は、いま画面にある本文から付き、元に戻せる", async () => {
    const suggestTitle = vi.fn(async () => ({ name: "加水率の比較" }));
    const view = await openPeek({ noteTools: tools({ suggestTitle }) });
    await typeInPeek("打ったばかりの本文");
    await choose("editor.aiTitle.menu");
    expect(JSON.stringify(suggestTitle.mock.calls[0])).toContain("打ったばかりの本文");
    expect(titleOf(view)).toBe("加水率の比較");
    fireEvent.click(screen.getByRole("button", { name: t("common.undo") }));
    expect(titleOf(view)).toBe("音声ノート 10:02");
  });

  it("考えている間に自分で題を変えたら、そちらを残す", async () => {
    let done!: (v: { name: string }) => void;
    const view = await openPeek({ noteTools: tools({ suggestTitle: () => new Promise((r) => (done = r)) }) });
    await choose("editor.aiTitle.menu");
    fireEvent.change(view.container.querySelector("textarea")!, { target: { value: "自分の題" } });
    await act(async () => done({ name: "AI の題" }));
    expect(titleOf(view)).toBe("自分の題");
  });

  it("閉じたあとの「元に戻す」は、保存されているノートの題を戻す", async () => {
    const noteTools = tools({ suggestTitle: async () => ({ name: "加水率の比較" }) });
    const view = await openPeek({ noteTools });
    await choose("editor.aiTitle.menu");
    const undo = screen.getByRole("button", { name: t("common.undo") });
    view.rerender(<></>);
    await act(async () => {
      fireEvent.click(undo);
    });
    expect(noteTools.renameSaved).toHaveBeenCalledWith("加水率の比較", "音声ノート 10:02");
  });

  it("履歴に残すと、未保存の本文も入る", async () => {
    await openPeek({ noteTools: tools() });
    await typeInPeek("残したい本文");
    await choose("version.take");
    await waitFor(() => expect(screen.getByText(t("version.savedToast", { version: "1" }))).toBeTruthy());
    expect(JSON.stringify([...storage.appData.values()])).toContain("残したい本文");
  });

  it("複製は、未保存を書いてから作り、横で開く。元のノートを後から書き戻さない", async () => {
    const onOpenNoteInPeek = vi.fn();
    const duplicate = vi.fn(async () => {
      expect(JSON.stringify(storage.files.get("n1"))).toContain("書きかけ");
      return "n2";
    });
    const view = await openPeek({ noteTools: tools({ duplicate }), onOpenNoteInPeek });
    await typeInPeek("書きかけ");
    await choose("editor.deriveWholeNote");
    await waitFor(() => expect(onOpenNoteInPeek).toHaveBeenCalledWith("n2"));
    const saved = storage.saves.length;
    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(storage.saves.length).toBe(saved);
  });

  it("複製できなかったら、元のノートを続けて書ける", async () => {
    const onOpenNoteInPeek = vi.fn();
    const view = await openPeek({ noteTools: tools({ duplicate: async () => null }), onOpenNoteInPeek });
    await choose("editor.deriveWholeNote");
    expect(onOpenNoteInPeek).not.toHaveBeenCalled();
    expect((editors.list[editors.list.length - 1].editor as { isEditable?: boolean }).isEditable).not.toBe(false);
    fireEvent.change(view.container.querySelector("textarea")!, { target: { value: "続き" } });
    expect(titleOf(view)).toBe("続き");
  });

  it("計画として扱うと、種類が保存される", async () => {
    const view = await openPeek({ noteTools: tools() });
    await choose("editor.treatAsPlan");
    view.unmount();
    await waitFor(() => expect(storage.files.get("n1").kind).toBe("plan"));
  });
});
