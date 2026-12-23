// @vitest-environment jsdom
// メモの書き直し（handleEditCapture）の成否。保存できなかった書き直しを、保存されたように見せない。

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
  const edit = async (id: string, text: string) => {
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.handleEditCapture(id, text); });
    return ok;
  };
  return { edit, memo: () => result.current.captureIndex!.captures[0] };
}

it("保存できたら true。前の文は履歴に残る", async () => {
  const { edit, memo } = await setup();
  expect(await edit("m1", "後")).toBe(true);
  expect(memo().text).toBe("後");
  expect(memo().editHistory?.map((h) => h.previousText)).toEqual(["前"]);
});

it("保存に失敗したら false を返し、本文を戻す", async () => {
  const { edit, memo } = await setup();
  store.save.mockRejectedValueOnce(new Error("disk"));
  expect(await edit("m1", "後")).toBe(false);
  expect(memo().text).toBe("前");
});

it("見つからないメモは保存しない", async () => {
  const { edit } = await setup();
  expect(await edit("none", "後")).toBe(false);
  expect(store.save).not.toHaveBeenCalled();
});
