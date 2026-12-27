// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));

import { MemoComposer } from "../asset-browser/MemoComposer";
import { MemoEditor } from "../asset-browser/MemoEditor";
import { LocaleProvider } from "../../i18n";
import type { CaptureIndex } from "../mobile-capture";
import type { GraphiumIndex } from "../navigation/index-file";
import { setMemoConnectSources } from "./connect-sources";
import { findMemoMention, searchMemoConnectTargets } from "./connect-targets";
import { __setMemoConnectionProviderForTest, type MemoConnectionFile } from "./memo-connection-store";
import { installMemoryMemoConnectionProvider } from "./story-provider";

const AT = "2026-12-01T00:00:00.000Z";
const captureIndex = {
  version: 1,
  updatedAt: AT,
  captures: [
    { id: "m1", text: "低温で寝かせると香りが残る", createdAt: "2026-11-01T00:00:00.000Z" },
    { id: "m2", text: "急ぐと香りが抜ける\n\n— パンの本", createdAt: "2026-12-01T00:00:00.000Z", sourceNote: { fileId: "k1" } },
    { id: "gone", text: "香りの捨てたメモ", createdAt: AT, deletedAt: AT },
    { id: "old", text: "香りのしまったメモ", createdAt: AT, archivedAt: AT },
  ],
} as CaptureIndex;
const note = (noteId: string, title: string, extra: object = {}) => ({
  noteId, title, modifiedAt: AT, createdAt: AT, headings: [], labels: [], outgoingLinks: [], ...extra,
});
const noteIndex = {
  version: 1,
  updatedAt: AT,
  notes: [note("n1", "香りの実験"), note("k1", "香りの知識", { source: "ai", wikiKind: "topic" }), note("n2", "香りの捨てたノート", { deletedAt: AT })],
} as unknown as GraphiumIndex;

let provider: ReturnType<typeof installMemoryMemoConnectionProvider>;
const saved = async () => Object.keys(((await provider.readAppData!("memo-connections")) as MemoConnectionFile).connections);

beforeEach(() => {
  provider = installMemoryMemoConnectionProvider();
  setMemoConnectSources({ captureIndex, noteIndex });
});
afterEach(() => {
  cleanup();
  setMemoConnectSources(null);
  __setMemoConnectionProviderForTest(null);
});

const render = (ui: ReactElement) => rtlRender(<LocaleProvider>{ui}</LocaleProvider>);

function type(el: HTMLTextAreaElement, value: string) {
  act(() => el.focus());
  fireEvent.change(el, { target: { value, selectionStart: value.length } });
}

describe("findMemoMention", () => {
  it("カーソルの直前の @ を見つける（全角も）。空白のあとは終わり", () => {
    expect(findMemoMention("これと@香り", 6)).toEqual({ start: 3, query: "香り" });
    expect(findMemoMention("＠", 1)).toEqual({ start: 0, query: "" });
    expect(findMemoMention("@香り　同じ", 6)).toBeNull();
    expect(findMemoMention("これと@香り", 2)).toBeNull();
  });
  it("メールアドレスは対象にしない", () => {
    expect(findMemoMention("a@example", 9)).toBeNull();
  });
});

describe("searchMemoConnectTargets", () => {
  it("メモ → ノート → ナレッジの順。捨てた・しまったものは出さない", () => {
    expect(searchMemoConnectTargets("香り", { captureIndex, noteIndex }).map((x) => x.id)).toEqual(["m2", "m1", "note:n1", "note:k1"]);
  });
  it("選び済みと自分自身は除く", () => {
    expect(searchMemoConnectTargets("香り", { captureIndex, noteIndex }, new Set(["m2", "note:n1"])).map((x) => x.id)).toEqual(["m1", "note:k1"]);
  });
});

describe("書く欄の @", () => {
  it("Enter で相手を選び、⌘+Enter で保存してつなげる", async () => {
    const onSubmit = vi.fn(async () => ({ id: "new" }));
    render(<MemoComposer onSubmit={onSubmit} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    type(el, "これと同じだった@香り");
    fireEvent.keyDown(el, { key: "ArrowDown" });
    fireEvent.keyDown(el, { key: "ArrowDown" });
    fireEvent.keyDown(el, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(el.value).toBe("これと同じだった");
    expect(screen.getByText("香りの実験")).toBeTruthy();
    fireEvent.keyDown(el, { key: "Enter", metaKey: true });
    await waitFor(async () => expect(await saved()).toEqual(["new|note:n1"]));
    expect(onSubmit).toHaveBeenCalledWith("これと同じだった");
    await waitFor(() => expect(screen.queryByText("香りの実験")).toBeNull());
  });

  it("変換を確定する Enter では選ばない", () => {
    render(<MemoComposer onSubmit={vi.fn()} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    type(el, "@香り");
    fireEvent.compositionStart(el);
    fireEvent.compositionEnd(el);
    fireEvent.keyDown(el, { key: "Enter" });
    expect(el.value).toBe("@香り");
  });

  it("Esc は候補だけを閉じ、外へ伝えない。そのあとの ⌘+Enter は保存", async () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    const onSubmit = vi.fn(async () => ({ id: "new" }));
    render(<MemoComposer onSubmit={onSubmit} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    type(el, "@香り");
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(el, { key: "Escape" });
    document.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(el, { key: "Enter", metaKey: true });
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("@香り"));
    expect(await saved()).toEqual([]);
  });

  it("保存に失敗したら、文も選んだ相手も残る", async () => {
    render(<MemoComposer onSubmit={vi.fn(async () => Promise.reject(new Error("x")))} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    type(el, "同じ@実験");
    fireEvent.keyDown(el, { key: "Enter" });
    await act(async () => { fireEvent.keyDown(el, { key: "Enter", metaKey: true }); });
    expect(el.value).toBe("同じ");
    expect(screen.getByText("香りの実験")).toBeTruthy();
    expect(await saved()).toEqual([]);
  });

  it("つなげられなかったときは知らせる", async () => {
    provider.writeAppData = async () => { throw new Error("disk"); };
    render(<MemoComposer onSubmit={async () => ({ id: "new" })} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    type(el, "同じ@実験");
    fireEvent.keyDown(el, { key: "Enter" });
    fireEvent.keyDown(el, { key: "Enter", metaKey: true });
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("探し先が無い場所では候補を出さない", () => {
    setMemoConnectSources(null);
    render(<MemoComposer onSubmit={vi.fn()} />);
    type(screen.getByRole("textbox") as HTMLTextAreaElement, "@香り");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

it("書き直し: 文を変えずに相手だけ足せる。自分自身と付け先のノートは出ない", async () => {
  const onEdit = vi.fn();
  const onClose = vi.fn();
  render(<MemoEditor memo={captureIndex.captures[1]} onEdit={onEdit} onClose={onClose} />);
  const el = screen.getByRole("textbox") as HTMLTextAreaElement;
  type(el, "急ぐと香りが抜ける@香り");
  expect(screen.getAllByRole("option")).toHaveLength(2);
  fireEvent.keyDown(el, { key: "Enter" });
  fireEvent.keyDown(el, { key: "Enter", metaKey: true });
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onEdit).not.toHaveBeenCalled();
  expect(await saved()).toEqual(["m1|m2"]);
});
