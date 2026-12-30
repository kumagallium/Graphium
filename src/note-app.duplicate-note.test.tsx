// @vitest-environment jsdom
// 「…」→「複製して新しいノートを作る」を、アプリ全体を起動して確かめる。
// 打った直後（自動保存の 3 秒を待たない）に複製しても、写しに直前の内容が入り、元の線も残ること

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
// ヘッダーの「…」の項目を、メニューを開かずに押せるようにする（渡ってくるハンドラは本物）
const header = vi.hoisted(() => ({ duplicate: null as null | (() => void), toggleFullWidth: null as null | (() => void) }));
vi.mock("./features/note-header/NoteHeaderMenu", () => ({
  NoteHeaderMenu: (props: { onDeriveWholeNote?: () => void; onToggleFullWidth?: () => void }) => {
    header.duplicate = props.onDeriveWholeNote ?? null;
    header.toggleFullWidth = props.onToggleFullWidth ?? null;
    return null;
  },
}));

import { LocaleProvider } from "./i18n";
import { getActiveProvider } from "./lib/storage/registry";
import type { GraphiumDocument } from "./lib/document-types";
import { NoteApp } from "./note-app";
import { AppErrorBoundary } from "./ui/app-error-boundary";

const T = "2026-01-01T00:00:00Z";
const noteOf = (title: string, text: string) =>
  ({
    version: 6,
    kind: "note",
    title,
    createdAt: T,
    modifiedAt: T,
    pages: [
      {
        id: "main",
        title,
        blocks: [{ id: `${title}-b`, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  }) as unknown as GraphiumDocument;

/** 本文の画面に開いているノートの id */
const openNoteId = () => document.querySelector("[data-note-root]")?.getAttribute("data-note-root");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 題の欄を書き換える（React の onChange が拾う形）。本文と同じ保存に乗る */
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

async function openNote(title: string, text: string) {
  const provider = getActiveProvider();
  const id = await provider.createFile(title, noteOf(title, text));
  history.replaceState(null, "", `#note/${id}`);
  const view = render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteApp />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await vi.waitFor(() => expect(view.container.textContent).toContain(text), { timeout: 30_000 });
  await sleep(500);
  return { provider, id, view, create: vi.spyOn(provider, "createFile") };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("打った直後に続けて押しても、直前の内容が入った写しが 1 つだけでき、元の線と来歴が残る", { timeout: 60_000 }, async () => {
  const { provider, id, view, create } = await openNote("T900", "BODY-DUP");
  expect(typeTitle(view.container, "T900", "T920")).toBe(true);
  await sleep(50);
  await act(async () => {
    header.duplicate!();
    header.duplicate!();
  });
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1), { timeout: 10_000 });
  const copyId = (await create.mock.results[0].value) as string;
  await vi.waitFor(() => expect(openNoteId()).toBe(copyId), { timeout: 10_000 });
  // 自動保存と、外れた元のエディタの書き出しが済むまで待つ
  await sleep(4000);
  expect(create).toHaveBeenCalledTimes(1);
  const [source, copy] = [await provider.loadFile(id), await provider.loadFile(copyId)];
  expect(source.title).toBe("T920");
  expect(copy.title).toBe("↳ T920");
  expect(copy.derivedFromNoteId).toBe(id);
  expect(source.noteLinks).toEqual([{ targetNoteId: copyId, sourceBlockId: "", type: "derived_from" }]);
  expect(source.documentProvenance?.activities.map((a) => a.type)).toContain("derive_source");
});

it("元を保存できなければ写しを作らず、書きかけを持ったまま次の保存で書く", { timeout: 60_000 }, async () => {
  const { provider, id, view, create } = await openNote("F900", "BODY-FAIL");
  const alerts: unknown[] = [];
  vi.stubGlobal("alert", (m: unknown) => alerts.push(m));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = vi.spyOn(provider, "saveFile").mockRejectedValue(new Error("offline"));
  expect(typeTitle(view.container, "F900", "F920")).toBe(true);
  await act(async () => {
    header.duplicate!();
  });
  await vi.waitFor(() => expect(alerts).toHaveLength(1), { timeout: 10_000 });
  expect(create).not.toHaveBeenCalled();
  expect((await provider.loadFile(id)).title).toBe("F900");
  expect(openNoteId()).toBe(id);
  failing.mockRestore();
  // 止めていた入力が戻り、続けて打てる
  await vi.waitFor(() => expect(typeTitle(view.container, "F920", "F921")).toBe(true));
  await vi.waitFor(async () => expect((await provider.loadFile(id)).title).toBe("F921"), { timeout: 10_000 });
});

it("複製の書き込み中に切り替えた幅は、元のエディタが外れるときに書かれ、派生の線も消えない", { timeout: 60_000 }, async () => {
  const { provider, id, create } = await openNote("W900", "BODY-WIDTH");
  const save = provider.saveFile.bind(provider);
  let slowed = false;
  vi.spyOn(provider, "saveFile").mockImplementation(async (fileId, doc) => {
    // 派生の線を書く 1 回だけを遅らせる
    if (!slowed && doc.noteLinks?.length) {
      slowed = true;
      await sleep(1000);
    }
    return save(fileId, doc);
  });
  await act(async () => {
    header.duplicate!();
  });
  await vi.waitFor(() => expect(slowed).toBe(true), { timeout: 10_000 });
  await act(async () => {
    header.toggleFullWidth!();
  });
  const copyId = (await create.mock.results[0].value) as string;
  await vi.waitFor(() => expect(openNoteId()).toBe(copyId), { timeout: 10_000 });
  await sleep(4000);
  const source = await provider.loadFile(id);
  expect(source.fullWidth).toBe(true);
  expect(source.noteLinks).toHaveLength(1);
  expect(source.documentProvenance?.activities.map((a) => a.type)).toContain("derive_source");
});
