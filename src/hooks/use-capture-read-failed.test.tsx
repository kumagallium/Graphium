// @vitest-environment jsdom
// メモの索引を読めなかった・読み終わる前に書いても、既にあるメモを消さない。
// 空の索引のまま保存すると、その 1 件だけで全部のメモを置き換えてしまう

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const store = vi.hoisted(() => ({
  save: vi.fn(async (_index: unknown) => {}),
  read: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock("../features/mobile-capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/mobile-capture")>()),
  readCaptureIndexChecked: store.read,
  saveCaptureIndex: store.save,
}));
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));

import { useCapture } from "./use-capture";

const stored = () => ({
  version: 1,
  updatedAt: "2026-12-21T08:00:00.000Z",
  captures: [{ id: "m1", text: "前からのメモ", createdAt: "2026-12-21T08:00:00.000Z" }],
});
const texts = (index: unknown) => (index as { captures: { text: string }[] }).captures.map((c) => c.text);

beforeEach(() => {
  store.save.mockReset().mockResolvedValue(undefined);
  store.read.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("起動時に読めなくても、書く前に読み直して、前のメモに足す", async () => {
  store.read.mockRejectedValueOnce(new Error("503")).mockImplementation(async () => stored());
  const { result } = renderHook(() => useCapture(true));
  await waitFor(() => expect(result.current.captureIndexReadFailed).toBe(true));
  await act(async () => {
    expect(await result.current.handleCreateCapture("新しいメモ")).toBe(true);
  });
  expect(texts(store.save.mock.calls[0][0])).toEqual(["新しいメモ", "前からのメモ"]);
  expect(result.current.captureIndexReadFailed).toBe(false);
});

it("読み直しても読めなければ、書かずに失敗を返す（作る・取り込む・記録する）", async () => {
  store.read.mockRejectedValue(new Error("503"));
  const { result } = renderHook(() => useCapture(true));
  await waitFor(() => expect(result.current.captureIndexReadFailed).toBe(true));
  await act(async () => {
    expect(await result.current.handleCreateCapture("新しいメモ")).toBe(false);
    await expect(result.current.handleImportCapture("届いたメモ")).rejects.toThrow("503");
    expect(await result.current.handleRecordKnowledged("m1", "n1", "題")).toBe(false);
    await result.current.handleRecordUsage("m1", "n1", "題");
  });
  expect(store.save).not.toHaveBeenCalled();
});

it("読み終わる前に書いても前のメモに足し、あとから終わった読み込みで新しいメモを消さない", async () => {
  let finishFirst: (v: unknown) => void = () => {};
  store.read
    .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
    .mockImplementation(async () => stored());
  const { result } = renderHook(() => useCapture(true));
  await act(async () => {
    expect(await result.current.handleCreateCapture("新しいメモ")).toBe(true);
  });
  expect(texts(store.save.mock.calls[0][0])).toEqual(["新しいメモ", "前からのメモ"]);
  await act(async () => finishFirst(stored()));
  expect(texts(result.current.captureIndex)).toEqual(["新しいメモ", "前からのメモ"]);
  expect(result.current.captureLoading).toBe(false);
});
