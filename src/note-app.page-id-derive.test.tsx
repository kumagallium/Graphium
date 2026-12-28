// @vitest-environment jsdom
// 取り込んだノート（ページ id が "main" でない）を開いても書かないことと、派生の線が両側に付くことを、
// アプリ全体を起動して確かめる

import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

vi.hoisted(() => {
  const noop = () => {};
  class Observer {
    observe = noop;
    unobserve = noop;
    disconnect = noop;
  }
  // 外へは要求を出さない
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: /min-width/.test(media),
    media,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
  }));
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("IntersectionObserver", Observer);
});
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("./lib/pdfjs-config", () => ({}));
// ⠿ メニューの「ここから新しいノートを作る」を、メニューを開かずに押せるようにする
const menu = vi.hoisted(() => ({ derive: null as null | ((params: { sourceBlockId: string }) => void) }));
vi.mock("./components/side-menu", async (importOriginal) => {
  const original = await importOriginal<typeof import("./components/side-menu")>();
  return {
    ...original,
    setOpenLinkDropdownFn: (fn: Parameters<typeof original.setOpenLinkDropdownFn>[0]) => {
      menu.derive = fn as typeof menu.derive;
      original.setOpenLinkDropdownFn(fn);
    },
  };
});

import { LocaleProvider } from "./i18n";
import { getActiveProvider } from "./lib/storage/registry";
import type { GraphiumDocument } from "./lib/document-types";
import { NoteApp } from "./note-app";
import { AppErrorBoundary } from "./ui/app-error-boundary";

const T = "2026-01-01T00:00:00Z";
/** 取り込んだノートと同じ形: ページ id は "main" でなく、見出しにはエディタが読み込むと落とす props がある */
const imported = (title: string, pageId: string, marker: string) =>
  ({
    version: 6,
    kind: "note",
    title,
    createdAt: T,
    modifiedAt: T,
    pages: [
      {
        id: pageId,
        title,
        blocks: [
          { id: `${pageId}-h`, type: "heading", props: { level: 2, isToggleable: false }, content: [{ type: "text", text: marker, styles: {} }], children: [] },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  }) as unknown as GraphiumDocument;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 題の欄を書き換える（React の onChange が拾う形） */
function typeTitle(container: HTMLElement, from: string, to: string): boolean {
  const fields = [...container.ownerDocument.querySelectorAll("textarea, input")] as (HTMLTextAreaElement | HTMLInputElement)[];
  const field = fields.find((el) => el.value === from);
  if (!field) return false;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, to);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function renderApp(hash: string) {
  history.replaceState(null, "", hash);
  return render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteApp />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
}

async function goTo(hash: string) {
  await act(async () => {
    window.location.hash = hash;
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

it("取り込んだノートは開いただけでは書かれず、書くときはページ id を保つ。切り替えても混ざらない", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const a = await provider.createFile("ONE", imported("ONE", "page-uuid-a", "BODY-A"));
  const b = await provider.createFile("TWO", imported("TWO", "page-uuid-b", "BODY-B"));
  const save = vi.spyOn(provider, "saveFile");
  const view = renderApp(`#note/${a}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-A"), { timeout: 30_000 });
  await sleep(5500);
  await goTo(`#note/${b}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-B"), { timeout: 30_000 });
  await sleep(500);
  expect(save.mock.calls.filter(([id]) => id === a || id === b)).toHaveLength(0);

  // 本文に触らず題だけ直す。エディタが形を整えた見出しは、版の「変更」に数えない
  expect(typeTitle(view.container, "TWO", "RENAMED")).toBe(true);
  await sleep(5500);
  const saved = await provider.loadFile(b);
  expect(saved.title).toBe("RENAMED");
  expect(saved.pages[0].id).toBe("page-uuid-b");
  expect(saved.documentProvenance?.revisions ?? []).toHaveLength(0);
  expect((await provider.loadFile(a)).pages[0].id).toBe("page-uuid-a");
  expect(save.mock.calls.filter(([id]) => id === a)).toHaveLength(0);
  save.mockRestore();
});

it("自動保存を待たずに派生しても、元と先の両方に線が付き、直前の書きかけが残る", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const a = await provider.createFile("ONE", imported("ONE", "page-uuid-c", "BODY-C"));
  const view = renderApp(`#note/${a}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-C"), { timeout: 30_000 });
  await sleep(500);
  const create = vi.spyOn(provider, "createFile");
  // 自動保存（3 秒後）を待たずに派生する
  expect(typeTitle(view.container, "ONE", "EDITED")).toBe(true);
  await sleep(50);
  await act(async () => {
    menu.derive!({ sourceBlockId: "page-uuid-c-h" });
  });
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1), { timeout: 10_000 });
  await sleep(5500);
  const derivedId = await create.mock.results[0].value;
  const source = await provider.loadFile(a);
  expect(source.title).toBe("EDITED");
  expect(source.noteLinks).toEqual([{ targetNoteId: derivedId, sourceBlockId: "page-uuid-c-h", type: "derived_from" }]);
  expect((await provider.loadFile(derivedId)).derivedFromNoteId).toBe(a);
  expect(source.documentProvenance?.activities.map((x) => x.type)).toContain("derive_source");
  create.mockRestore();
});
