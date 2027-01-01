// @vitest-environment jsdom
// ナレッジのページ・スキルを版に戻したとき、戻す前の内容と会話が失われないことを、アプリ全体を起動して確かめる

import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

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
// 履歴の「この時点に戻す」を、パネルを開かずに押せるようにする（渡ってくるハンドラは本物）
const editor = vi.hoisted(() => ({ restore: null as null | ((snapshotId: string) => Promise<void>) }));
vi.mock("./features/document-provenance", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DocumentProvenancePanel: (props: { onRestoreSnapshot?: (id: string) => Promise<void> }) => {
    editor.restore = props.onRestoreSnapshot ?? null;
    return null;
  },
}));

// スキルの一覧は AI を設定したときだけ出る。入口のハンドラ（本物）を取り出して使う
const skills = vi.hoisted(() => ({ show: null as null | (() => void), open: null as null | ((id: string) => void) }));
vi.mock("./components/FileSidebar", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  FileSidebar: (props: { onShowSkillList?: () => void }) => {
    skills.show = props.onShowSkillList ?? null;
    return null;
  },
}));
vi.mock("./features/skill", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SkillListView: (props: { onOpenSkill: (id: string) => void }) => {
    skills.open = props.onOpenSkill;
    return null;
  },
}));

import { LocaleProvider } from "./i18n";
import { getActiveProvider } from "./lib/storage/registry";
import { listSnapshots, loadSnapshot, takeSnapshot } from "./features/version-snapshots/snapshot-store";
import type { GraphiumDocument } from "./lib/document-types";
import { NoteApp } from "./note-app";
import { AppErrorBoundary } from "./ui/app-error-boundary";
import { __setConfirmResponderForTest } from "./ui/confirm-dialog";

const T = "2026-01-01T00:00:00Z";
const docOf = (text: string, extra: object) =>
  ({
    version: 6,
    title: "RESTORE-PAGE",
    createdAt: T,
    modifiedAt: T,
    pages: [
      {
        id: "main",
        title: "RESTORE-PAGE",
        blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    ...extra,
  }) as unknown as GraphiumDocument;
const textOf = (doc: GraphiumDocument | null) => JSON.stringify(doc?.pages[0].blocks);
const chat = { id: "chat-1", messages: [{ role: "user", content: "あとから聞いた", timestamp: T }], createdAt: T, modifiedAt: T };

const wiki = {
  source: "ai",
  wikiMeta: { kind: "topic", derivedFromNotes: [], derivedFromChats: [], generatedAt: T, generatedBy: { model: "m", version: "1" } },
};

async function open(hash: string, text: string, go?: (view: ReturnType<typeof render>) => Promise<void>) {
  history.replaceState(null, "", hash);
  const view = render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteApp />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await go?.(view);
  await vi.waitFor(() => expect(view.container.textContent).toContain(text), { timeout: 30_000 });
  await vi.waitFor(() => {
    if (!editor.restore) fireEvent.click(view.container.querySelector('[aria-label="History"], [data-tooltip="History"], [title="History"]')!);
    expect(editor.restore).toBeTruthy();
  }, { timeout: 10_000, interval: 300 });
  return view;
}

afterEach(() => {
  cleanup();
  editor.restore = null;
  skills.show = skills.open = null;
  __setConfirmResponderForTest(null);
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("ナレッジのページを版に戻しても、版より後の会話は残る", { timeout: 60_000 }, async () => {
  const provider = getActiveProvider();
  const id = await provider.createWikiFile!("RESTORE-PAGE", docOf("NOW-BODY", { ...wiki, chats: [chat] }));
  const taken = await takeSnapshot(provider, id, docOf("OLD-BODY", wiki));
  __setConfirmResponderForTest(() => true);
  await open(`#knowledge/topic/${id}`, "NOW-BODY");
  await act(async () => editor.restore!(taken.meta.id));
  await vi.waitFor(async () => expect(textOf(await provider.loadWikiFile!(id))).toContain("OLD-BODY"), { timeout: 10_000 });
  expect((await provider.loadWikiFile!(id)).chats).toHaveLength(1);
});

/** スキルは URL で開けないので、一覧から開く */
const skill = { source: "skill", skillMeta: { description: "d", availableForIngest: false, prompt: "", createdAt: T, updatedAt: T } };
async function openSkill(id: string, text: string) {
  return open("", text, async () => {
    await vi.waitFor(() => expect(skills.show).toBeTruthy(), { timeout: 30_000 });
    // 起動の続き（最後のノートを開く処理）が一覧を閉じることがあるので、開くまで押す
    await vi.waitFor(async () => {
      await act(async () => skills.show!());
      expect(skills.open).toBeTruthy();
    }, { timeout: 10_000, interval: 300 });
    await act(async () => skills.open!(id));
  });
}

it("スキルを版に戻すと、戻す前の内容が版に残る", { timeout: 60_000 }, async () => {
  const provider = getActiveProvider();
  const id = await provider.createSkillFile!("RESTORE-PAGE", docOf("NOW-SKILL", skill));
  const taken = await takeSnapshot(provider, id, docOf("OLD-SKILL", skill));
  __setConfirmResponderForTest(() => true);
  await openSkill(id, "NOW-SKILL");
  await act(async () => editor.restore!(taken.meta.id));
  await vi.waitFor(async () => expect(textOf(await provider.loadSkillFile!(id))).toContain("OLD-SKILL"), { timeout: 10_000 });
  const versions = await listSnapshots(provider, id);
  const kept = await Promise.all(versions.map((v) => loadSnapshot(provider, v.id)));
  expect(kept.some((d) => textOf(d).includes("NOW-SKILL"))).toBe(true);
});

it("スキルを版に戻せなければ、失敗を知らせる", { timeout: 60_000 }, async () => {
  const provider = getActiveProvider();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const id = await provider.createSkillFile!("RESTORE-PAGE", docOf("KEEP-SKILL", skill));
  const taken = await takeSnapshot(provider, id, docOf("OLD-SKILL", skill));
  __setConfirmResponderForTest(() => true);
  const view = await openSkill(id, "KEEP-SKILL");
  const failing = vi.spyOn(provider, "saveSkillFile").mockRejectedValue(new Error("offline"));
  await act(async () => editor.restore!(taken.meta.id));
  await vi.waitFor(() => expect(view.baseElement.textContent).toContain("Could not restore the version"), { timeout: 10_000 });
  failing.mockRestore();
  expect(textOf(await provider.loadSkillFile!(id))).toContain("KEEP-SKILL");
});
