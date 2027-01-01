// @vitest-environment jsdom
// ノートのチャットの「停止」を、アプリ全体を起動して確かめる。
// 送る前の準備（ノートをまたぐ検索など）の間に押しても、質問が AI へ送られないこと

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
// 右パネルの見た目は描かずに、渡ってくるハンドラ（本物）だけを取り出す
type Submit = (question: string, attached: undefined, scope: string) => Promise<void>;
const chat = vi.hoisted(() => ({
  submit: null as unknown,
  stop: null as null | (() => void),
  openChat: null as null | ((params: { sourceBlockIds: string[]; quotedMarkdown: string }) => void),
  sent: 0,
  searching: [] as (() => void)[],
}));
vi.mock("./features/ai-assistant/panel", async (original) => ({
  ...(await original<typeof import("./features/ai-assistant/panel")>()),
  AiAssistantPanel: (props: { onSubmit?: unknown; onStop?: () => void }) => {
    chat.submit = props.onSubmit;
    chat.stop = props.onStop ?? null;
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
  // モデルが 1 件ある体にする（無いとチャットの入口が出ない）
  fetchModels: async () => ({ models: [{ name: "m" }], default_model: "m" }),
  runAgent: async () => {
    chat.sent++;
    return { message: "回答", session_id: "s" };
  },
}));
// ノートをまたぐ検索は、試験が合図するまで終わらない
vi.mock("./features/wiki/retriever", async (original) => ({
  ...(await original<typeof import("./features/wiki/retriever")>()),
  retrieveWikiContext: () => new Promise((resolve) => chat.searching.push(() => resolve(null))),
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

it.each([
  ["準備の間に止めると送らない", true, 0],
  ["止めなければ送る（対照）", false, 1],
])("%s", { timeout: 60_000 }, async (_name, stop, expected) => {
  chat.sent = 0;
  chat.searching = [];
  await openNote("S900", "BODY-STOP");
  await act(async () => {
    chat.openChat!({ sourceBlockIds: [], quotedMarkdown: "" });
  });
  await vi.waitFor(() => expect(chat.submit).toBeTruthy(), { timeout: 10_000 });
  let done: Promise<void> | undefined;
  await act(async () => {
    done = (chat.submit as Submit)("質問", undefined, "internal");
    await vi.waitFor(() => expect(chat.searching).toHaveLength(1), { timeout: 10_000 });
  });
  if (stop) await act(async () => chat.stop!());
  await act(async () => {
    chat.searching[0]();
    await done;
    await sleep(300);
  });
  expect(chat.sent).toBe(expected);
});
