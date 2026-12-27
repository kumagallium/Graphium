// @vitest-environment jsdom
// エディタが保存内容から作れず、合わないブロックを文字にして開いたノートは、読むだけで開く。
// 画面にあるのは修復後の本文なので、題を直す・離れるなどで書くと、表示できなかった所がファイルから消える。
// アプリ全体を起動して、保存先が開く前と同じままであることを確かめる（ふつうのノートは今までどおり保存される）

import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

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

import { LocaleProvider } from "./i18n";
import { getActiveProvider } from "./lib/storage/registry";
import type { GraphiumDocument } from "./lib/document-types";
import { NoteApp } from "./note-app";
import { AppErrorBoundary } from "./ui/app-error-boundary";

const T = "2026-01-01T00:00:00Z";
const FULL = { backgroundColor: "default", textColor: "default", textAlignment: "left" };
const paragraph = (id: string, text: string) => ({ id, type: "paragraph", props: { ...FULL }, content: [{ type: "text", text, styles: {} }], children: [] });
const column = (id: string, children: unknown[]) => ({ id, type: "column", props: { width: 1 }, children });
const columnList = (id: string, children: unknown[]) => ({ id, type: "columnList", props: {}, children });
/** 列の中に列の並びを入れた形（エディタはこの形から作れない） */
const nestedColumns = columnList("n", [
  column("nc1", [columnList("nl2", [column("nc3", [paragraph("nx", "BODY-X")]), column("nc4", [paragraph("ny", "BODY-Y")])])]),
  column("nc2", [paragraph("nc", "BODY-C")]),
]);
const note = (blocks: unknown[], extra: Record<string, unknown> = {}) =>
  ({
    version: 6,
    kind: "note",
    title: "ONE",
    createdAt: T,
    modifiedAt: T,
    pages: [{ id: "main", title: "ONE", blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...extra }],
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

/** ノートを開いて題を直し、自動保存を待ってから閉じる。保存先に残った文書と、保存の回数を返す */
async function openRenameClose(doc: GraphiumDocument) {
  const provider = getActiveProvider();
  const id = await provider.createFile("ONE", structuredClone(doc));
  const before = await provider.loadFileRaw!(id);
  const save = vi.spyOn(provider, "saveFile");
  history.replaceState(null, "", `/#note/${id}`);
  const view = render(
    <LocaleProvider>
      <AppErrorBoundary>
        <NoteApp />
      </AppErrorBoundary>
    </LocaleProvider>,
  );
  await vi.waitFor(() => expect(view.container.textContent).toContain("BODY-A"), { timeout: 30_000 });
  await sleep(500);
  const typed = typeTitle(view.container, "ONE", "RENAMED");
  // 自動保存の間隔より長く待つ
  await sleep(5500);
  const crashed = view.container.querySelector("[role=alert]") !== null;
  view.unmount();
  await sleep(700);
  const saves = save.mock.calls.filter(([fileId]) => fileId === id).length;
  save.mockRestore();
  return { before, after: await provider.loadFileRaw!(id), saves, typed, crashed };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

it("修復して開いたノートは、題を直しても離れても書き換わらない", { timeout: 120_000 }, async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const doc = note([paragraph("a", "BODY-A"), nestedColumns], {
    labels: { a: "procedure", nx: "material" },
    provLinks: [{ id: "L1", sourceBlockId: "nx", targetBlockId: "a", type: "used", layer: "prov", createdBy: "human" }],
  });
  const { before, after, saves, crashed } = await openRenameClose(doc);
  expect(crashed).toBe(false);
  expect(saves).toBe(0);
  expect(after).toEqual(before);
  // 列の中の本文・ラベル・リンクが残っている
  expect(JSON.stringify(after)).toContain("BODY-X");
  expect(after.pages[0].labels).toEqual({ a: "procedure", nx: "material" });
  expect(after.pages[0].provLinks).toHaveLength(1);
  errors.mockRestore();
});

it("ふつうのノートは、題を直すと今までどおり保存される", { timeout: 120_000 }, async () => {
  const { after, saves, typed, crashed } = await openRenameClose(note([paragraph("a", "BODY-A"), paragraph("b", "BODY-B")]));
  expect(crashed).toBe(false);
  expect(typed).toBe(true);
  expect(saves).toBeGreaterThan(0);
  expect(after.title).toBe("RENAMED");
  expect(JSON.stringify(after)).toContain("BODY-B");
});
