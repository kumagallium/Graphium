// @vitest-environment jsdom
// ノートのチャットの「新しいノートにする」を、アプリ全体を起動して確かめる。
// 元のノートに書いた派生の線と来歴が、そのあと元のノートを編集しても残ること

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
// 右パネルのチャットは開かずに、渡ってくるハンドラ（本物）と会話の状態だけを取り出す
const chat = vi.hoisted(() => ({
  derive: null as null | ((question: string, answer: string) => Promise<void>),
  openChat: null as null | ((params: { sourceBlockIds: string[]; quotedMarkdown: string }) => void),
}));
vi.mock("./features/ai-assistant/panel", async (original) => ({
  ...(await original<typeof import("./features/ai-assistant/panel")>()),
  AiAssistantPanel: (props: { onDeriveNote?: typeof chat.derive }) => {
    chat.derive = props.onDeriveNote ?? null;
    return null;
  },
}));
vi.mock("./features/note-header/NoteHeaderMenu", async () => {
  const { useAiAssistant } = await import("./features/ai-assistant/store");
  return {
    NoteHeaderMenu: () => {
      chat.openChat = useAiAssistant().openChat;
      return null;
    },
  };
});
vi.mock("./features/ai-assistant/api", async (original) => ({
  ...(await original<typeof import("./features/ai-assistant/api")>()),
  generateTitle: async () => "ANSWER-TITLE",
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

it("回答から作ったノートへの線と来歴は、元のノートを続けて編集しても消えない", { timeout: 60_000 }, async () => {
  const { provider, id, view, create } = await openNote("C900", "BODY-CHAT");
  await act(async () => {
    chat.openChat!({ sourceBlockIds: ["C900-b"], quotedMarkdown: "BODY-CHAT" });
  });
  await vi.waitFor(() => expect(chat.derive).toBeTruthy(), { timeout: 10_000 });
  await act(async () => {
    await chat.derive!("質問", "回答の本文");
  });
  expect(create).toHaveBeenCalledTimes(1);
  const childId = (await create.mock.results[0].value) as string;
  const link = { targetNoteId: childId, sourceBlockId: "C900-b", type: "derived_from" };
  expect((await provider.loadFile(id)).noteLinks).toEqual([link]);

  expect(typeTitle(view.container, "C900", "C920")).toBe(true);
  await vi.waitFor(async () => expect((await provider.loadFile(id)).title).toBe("C920"), { timeout: 10_000 });
  const source = await provider.loadFile(id);
  expect(source.noteLinks).toEqual([link]);
  expect(source.documentProvenance?.activities.map((a) => a.type)).toContain("derive_source");
});
