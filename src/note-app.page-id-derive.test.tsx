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
const memoMenu = vi.hoisted(() => ({ open: null as null | ((params: { blockId: string; blockText: string }) => void) }));
vi.mock("./components/side-menu", async (importOriginal) => {
  const original = await importOriginal<typeof import("./components/side-menu")>();
  return {
    ...original,
    setOpenLinkDropdownFn: (fn: Parameters<typeof original.setOpenLinkDropdownFn>[0]) => {
      menu.derive = fn as typeof menu.derive;
      original.setOpenLinkDropdownFn(fn);
    },
    setOpenBlockMemoFn: (fn: Parameters<typeof original.setOpenBlockMemoFn>[0]) => {
      memoMenu.open = fn as typeof memoMenu.open;
      original.setOpenBlockMemoFn(fn);
    },
  };
});

// ヘッダーの「…」の「幅いっぱい」を、メニューを開かずに切り替えられるようにする
const header = vi.hoisted(() => ({ toggleFullWidth: null as null | (() => void) }));
vi.mock("./features/note-header/NoteHeaderMenu", () => ({
  NoteHeaderMenu: (props: { onToggleFullWidth?: () => void }) => {
    header.toggleFullWidth = props.onToggleFullWidth ?? null;
    return null;
  },
}));

import { LocaleProvider } from "./i18n";
import { getActiveProvider } from "./lib/storage/registry";
import type { GraphiumDocument } from "./lib/document-types";
import { NoteApp } from "./note-app";
import { requestNewMemo } from "./features/note-tools/CaptureDock";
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
  // 元のノートに留まり、新しいノートは横に開く。取り消しの知らせも出る
  expect(window.location.hash).toContain(a);
  expect(view.container.ownerDocument.querySelector(`[data-note-root=${JSON.stringify(derivedId)}]`)).not.toBeNull();
  const source = await provider.loadFile(a);
  expect(source.title).toBe("EDITED");
  expect(source.noteLinks).toEqual([{ targetNoteId: derivedId, sourceBlockId: "page-uuid-c-h", type: "derived_from" }]);
  expect((await provider.loadFile(derivedId)).derivedFromNoteId).toBe(a);
  expect(source.documentProvenance?.activities.map((x) => x.type)).toContain("derive_source");
  create.mockRestore();
});

/** 開いているメモの入力欄に書いて残す */
async function submitMemo(container: HTMLElement, text: string) {
  const field = await vi.waitFor(() => {
    const found = [...container.ownerDocument.querySelectorAll("textarea")].find((t) => t.value === "");
    expect(found).toBeDefined();
    return found!;
  });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
  });
}

/** 表の行から作ったノートと同じ形: 本文のブロックに id が無い */
async function openNoteWithoutBlockIds(marker: string) {
  const provider = getActiveProvider();
  const doc = imported(marker, `page-${marker}`, marker);
  delete (doc.pages[0].blocks[0] as { id?: string }).id;
  const id = await provider.createFile(marker, doc);
  const view = renderApp(`#note/${id}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain(marker), { timeout: 30_000 });
  await sleep(1000);
  const blockId = view.container.querySelector('[data-node-type="blockContainer"][data-id]')!.getAttribute("data-id")!;
  const fileBlockId = async () => (await provider.loadFile(id)).pages[0].blocks[0]?.id;
  return { provider, id, view, blockId, fileBlockId };
}

it("id の無いブロックから何も打たずに派生すると、線が指す id がファイルにある", { timeout: 120_000 }, async () => {
  const { provider, id, blockId, fileBlockId } = await openNoteWithoutBlockIds("BODY-NOID");
  await act(async () => {
    menu.derive!({ sourceBlockId: blockId });
  });
  await sleep(5500);
  expect((await provider.loadFile(id)).noteLinks?.[0]?.sourceBlockId).toBe(blockId);
  expect(await fileBlockId()).toBe(blockId);
});

it("id の無いブロックにメモを付けると、その id がファイルに入る", { timeout: 120_000 }, async () => {
  const { view, blockId, fileBlockId } = await openNoteWithoutBlockIds("BODY-MEMO");
  await act(async () => {
    memoMenu.open!({ blockId, blockText: "BODY-MEMO" });
  });
  await submitMemo(view.container, "memo");
  await vi.waitFor(async () => expect(await fileBlockId()).toBe(blockId), { timeout: 10_000 });
});

// 派生先が読めず元に留まったとき。エディタが派生の線と来歴を持っていないと、次の保存で消える
it("派生先を開けずに続けて打っても、元の線と来歴が残る", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const a = await provider.createFile("STAY", imported("STAY", "page-stay", "BODY-STAY"));
  const view = renderApp(`#note/${a}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-STAY"), { timeout: 30_000 });
  await sleep(500);
  vi.stubGlobal("alert", () => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const load = provider.loadFile.bind(provider);
  const loadSpy = vi.spyOn(provider, "loadFile").mockImplementation(async (id) => {
    if (id !== a) throw new Error("offline");
    return load(id);
  });
  await act(async () => {
    menu.derive!({ sourceBlockId: "page-stay-h" });
  });
  await sleep(1500);
  expect(typeTitle(view.container, "STAY", "STAY2")).toBe(true);
  await sleep(4500);
  loadSpy.mockRestore();
  const source = await load(a);
  expect(source.title).toBe("STAY2");
  expect(source.noteLinks).toHaveLength(1);
  expect(source.documentProvenance?.activities.map((x) => x.type)).toContain("derive_source");
});

// 派生が元を読み直して書くあいだに、このエディタが書くと、読み直した古い中身で上書きされる
it("派生の書き込み中に幅を切り替えて保存しても、消えない", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const a = await provider.createFile("RACE", imported("RACE", "page-race", "BODY-RACE"));
  const view = renderApp(`#note/${a}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-RACE"), { timeout: 30_000 });
  await sleep(500);
  const save = provider.saveFile.bind(provider);
  let slowed = false;
  const saveSpy = vi.spyOn(provider, "saveFile").mockImplementation(async (id, doc) => {
    // 派生元の線を書く 1 回だけを遅らせる
    if (!slowed && doc.noteLinks?.length) {
      slowed = true;
      await sleep(2000);
    }
    return save(id, doc);
  });
  await act(async () => {
    menu.derive!({ sourceBlockId: "page-race-h" });
  });
  await vi.waitFor(() => expect(slowed).toBe(true), { timeout: 10_000 });
  // 題と本文は止めているが、幅の切り替えは押せる
  await act(async () => {
    header.toggleFullWidth!();
  });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true }));
  });
  await sleep(8000);
  saveSpy.mockRestore();
  const source = await provider.loadFile(a);
  expect(source.fullWidth).toBe(true);
  expect(source.noteLinks).toHaveLength(1);
});

it("ナレッジのページには、派生の入口を出さない", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const doc = imported("KNOW", "page-know", "BODY-KNOW") as GraphiumDocument & { source?: string };
  doc.source = "ai";
  const id = await provider.createFile("KNOW", doc);
  menu.derive = null;
  const view = renderApp(`#note/${id}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-KNOW"), { timeout: 30_000 });
  await sleep(1000);
  expect(menu.derive).toBeNull();
});

it("ほかの保存の最中にメモを付けても、ブロックの id はあとでファイルに入る", { timeout: 120_000 }, async () => {
  const provider = getActiveProvider();
  const slow = await provider.createFile("SLOWSAVE", imported("SLOWSAVE", "page-slow", "BODY-SLOW"));
  const doc = imported("BUSY", "page-busy", "BODY-BUSY");
  delete (doc.pages[0].blocks[0] as { id?: string }).id;
  const id = await provider.createFile("BUSY", doc);
  const view = renderApp(`#note/${slow}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-SLOW"), { timeout: 30_000 });
  await sleep(500);
  const save = provider.saveFile.bind(provider);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let holding = false;
  const saveSpy = vi.spyOn(provider, "saveFile").mockImplementation(async (fileId, content) => {
    if (fileId === slow) {
      holding = true;
      await held;
    }
    return save(fileId, content);
  });
  // 前のノートの保存を書き込みの途中で止めて、次のノートへ移る
  expect(typeTitle(view.container, "SLOWSAVE", "SLOWSAVE2")).toBe(true);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true }));
  });
  await vi.waitFor(() => expect(holding).toBe(true));
  await goTo(`#note/${id}`);
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-BUSY"), { timeout: 30_000 });
  await sleep(1000);
  const blockId = view.container.querySelector('[data-node-type="blockContainer"][data-id]')!.getAttribute("data-id")!;
  await act(async () => {
    memoMenu.open!({ blockId, blockText: "BODY-BUSY" });
  });
  await submitMemo(view.container, "memo");
  await sleep(500);
  await act(async () => {
    release();
  });
  await vi.waitFor(async () => expect((await provider.loadFile(id)).pages[0].blocks[0]?.id).toBe(blockId), { timeout: 10_000 });
  saveSpy.mockRestore();
});

it("⌘⇧M は開いただけでは書かず、メモを残す時点でブロックの id を書く", { timeout: 120_000 }, async () => {
  const { provider, id, view, blockId, fileBlockId } = await openNoteWithoutBlockIds("BODY-QUICK");
  const save = vi.spyOn(provider, "saveFile");
  // jsdom には位置の計算が無い（エディタに焦点を置くと呼ばれる）
  for (const proto of [Element.prototype, Range.prototype, Text.prototype]) {
    Object.assign(proto, { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() });
  }
  const editorEl = view.container.querySelector<HTMLElement>(".ProseMirror")!;
  editorEl.tabIndex = 0;
  await act(async () => {
    editorEl.focus();
  });
  await act(async () => {
    // ⌘⇧M と同じ入口（書く道具の「メモ」）
    requestNewMemo();
  });
  await sleep(1500);
  expect(save.mock.calls.filter(([fileId]) => fileId === id)).toHaveLength(0);
  await submitMemo(view.container, "quick");
  await vi.waitFor(async () => expect(await fileBlockId()).toBe(blockId), { timeout: 10_000 });
  save.mockRestore();
});
