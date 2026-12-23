// @vitest-environment jsdom
// 受信箱からのメモ取り込み（handleImportCapture）の重複よけ。

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const store = vi.hoisted(() => ({ save: vi.fn(async (_index: unknown) => {}) }));
vi.mock("../features/mobile-capture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/mobile-capture")>()),
  readCaptureIndexChecked: async () => ({
    version: 1,
    updatedAt: "2026-12-21T08:00:00.000Z",
    captures: [{ id: "m1", text: "前", createdAt: "2026-12-21T08:00:00.000Z" }],
  }),
  saveCaptureIndex: store.save,
}));
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));

import { useCapture } from "./use-capture";

beforeEach(() => store.save.mockReset().mockResolvedValue(undefined));
afterEach(cleanup);

async function setup() {
  const { result } = renderHook(() => useCapture(true));
  await waitFor(() => expect(result.current.captureIndex?.captures).toHaveLength(1));
  const importMemo = async (text: string, createdAt?: string) => {
    let id = "";
    await act(async () => { id = await result.current.handleImportCapture(text, createdAt); });
    return id;
  };
  return { importMemo, count: () => result.current.captureIndex!.captures.length };
}

it("時刻と本文が同じメモがあれば作らず、その id を返す", async () => {
  const { importMemo, count } = await setup();
  expect(await importMemo("前", "2026-12-21T08:00:00.000Z")).toBe("m1");
  expect(count()).toBe(1);
  expect(store.save).not.toHaveBeenCalled();
});

it("時刻か本文が違えば作る。時刻が無ければ毎回作る", async () => {
  const { importMemo, count } = await setup();
  await importMemo("後", "2026-12-21T08:00:00.000Z");
  await importMemo("前", "2026-12-21T09:00:00.000Z");
  await importMemo("前");
  expect(count()).toBe(4);
});

it("保存に失敗したメモは残さず、次の取り込みでもう一度保存する", async () => {
  const { importMemo, count } = await setup();
  store.save.mockRejectedValueOnce(new Error("disk"));
  await expect(importMemo("新", "2026-12-22T08:00:00.000Z")).rejects.toThrow("disk");
  expect(count()).toBe(1);
  await importMemo("新", "2026-12-22T08:00:00.000Z");
  expect(count()).toBe(2);
  expect(store.save).toHaveBeenCalledTimes(2);
});
