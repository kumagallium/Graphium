// @vitest-environment jsdom
// 改訂案の受け取り待ち: 決めたら消し、取り込みを戻したら戻す
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, any>());
const provider = vi.hoisted(() => ({
  id: "filesystem",
  listAppDataKeys: async (prefix: string) => [...files.keys()].filter((k) => k.startsWith(prefix)),
  readAppData: async (key: string) => files.get(key) ?? null,
  deleteAppData: async (key: string) => void files.delete(key),
  writeAppData: async (key: string, data: unknown) => void files.set(key, data),
}));
vi.mock("../../lib/platform", async (original) => ({ ...(await original<object>()), isTauri: () => true }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => provider }));

import { useNoteRevisionOffers } from "./use-note-revision-offers";

const KEY = "note-revision-offer-o1";
const page = { title: "題", blocks: [{ id: "a", type: "paragraph", content: [], children: [] }] };
beforeEach(() => {
  files.clear();
  files.set(KEY, {
    version: 1, id: "o1", noteId: "n1", client: "Claude", offeredAt: new Date().toISOString(),
    base: page, proposed: page, summary: { replaced: 1, inserted: 0, deleted: 0, titleChanged: false },
  });
});
afterEach(cleanup);

it("全部決めた案は受け取り待ちとファイルから消え、バーを閉じるまで中身だけ残る", async () => {
  const { result } = renderHook(() => useNoteRevisionOffers({ noteId: "n1", enabled: true }));
  await waitFor(() => expect(result.current.offers).toHaveLength(1));
  const offer = result.current.offers[0];
  await act(() => result.current.settle(offer));
  expect(result.current.offers).toEqual([]);
  expect(result.current.held).toEqual([offer]);
  expect(files.has(KEY)).toBe(false);
  act(() => result.current.release("o1"));
  expect(result.current.held).toEqual([]);
});

it("取り込みを戻した案は、ファイルごと受け取り待ちに戻る", async () => {
  const { result } = renderHook(() => useNoteRevisionOffers({ noteId: "n1", enabled: true }));
  await waitFor(() => expect(result.current.offers).toHaveLength(1));
  const offer = result.current.offers[0];
  await act(async () => {
    // 消し終わる前に戻しても、戻した方が残る
    void result.current.settle(offer);
    await result.current.reopen(offer);
  });
  expect(files.get(KEY)).toEqual(offer);
  await act(() => result.current.refresh());
  expect(result.current.offers.map((o) => o.id)).toEqual(["o1"]);
});
