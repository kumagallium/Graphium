// @vitest-environment jsdom
// 送る側: 名前の形・同名があるときの再試行・上限・メモの中身。

import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (_cmd: string, _args: unknown) => {});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args: unknown) => invoke(cmd, args),
}));

import { parseGraphiumCaptureFile } from "./capture-file";
import {
  OUTBOX_MAX_BYTES,
  OutboxTooLargeError,
  getOutboxRoot,
  sendFileToInbox,
  sendMemoToInbox,
  setOutboxRoot,
} from "./outbox";

type WriteArgs = { root: string; name: string; dataBase64: string };
const argsOf = (i: number) => invoke.mock.calls[i][1] as WriteArgs;
const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
// jsdom の File は arrayBuffer を持たないので、中身を持つ形で差し替える
function fileOf(bytes: Uint8Array, name: string, type: string): File {
  const file = new File([bytes as BlobPart], name, { type });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.slice().buffer });
  return file;
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  localStorage.clear();
});

describe("outbox", () => {
  it("送り先は受け取りと別のキーに持つ", () => {
    setOutboxRoot("/out");
    expect(getOutboxRoot()).toBe("/out");
    expect(localStorage.getItem("graphium-outbox-root")).toBe("/out");
    expect(localStorage.getItem("graphium-inbox-root")).toBeNull();
    setOutboxRoot(null);
    expect(getOutboxRoot()).toBeNull();
  });

  it("正規化した名前で書き、大きなファイルも中身が崩れない", async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
    const name = await sendFileToInbox("/r", fileOf(bytes, "image.jpg", "image/jpeg"), {
      when: new Date(2026, 11, 23, 9, 5, 7),
    });
    expect(name).toBe("graphium-20261223-090507-01.jpg");
    expect(invoke.mock.calls[0][0]).toBe("inbox_write");
    expect(argsOf(0)).toMatchObject({ root: "/r", name });
    expect(decode(argsOf(0).dataBase64)).toEqual(bytes);
  });

  it("同じ名前があれば連番を上げる", async () => {
    invoke.mockRejectedValueOnce("inbox-file-exists: a");
    const name = await sendFileToInbox("/r", fileOf(new Uint8Array([1]), "a.png", "image/png"));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(name).toMatch(/-02\.png$/);
  });

  it("20 回ぶつかったら諦める。ほかのエラーは再試行しない", async () => {
    const file = fileOf(new Uint8Array([1]), "a.png", "image/png");
    invoke.mockRejectedValue("inbox-file-exists: a");
    await expect(sendFileToInbox("/r", file)).rejects.toMatch(/inbox-file-exists/);
    expect(invoke).toHaveBeenCalledTimes(20);
    invoke.mockClear();
    invoke.mockRejectedValue("inbox-root-unreachable: /r");
    await expect(sendFileToInbox("/r", file)).rejects.toMatch(/unreachable/);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("上限を超えるファイルは送らない", async () => {
    const file = fileOf(new Uint8Array([1]), "a.mov", "video/quicktime");
    Object.defineProperty(file, "size", { value: OUTBOX_MAX_BYTES + 1 });
    await expect(sendFileToInbox("/r", file)).rejects.toBeInstanceOf(OutboxTooLargeError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("メモは書いた時刻と本文を運ぶ", async () => {
    const realArrayBuffer = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(this);
      });
    };
    try {
      const createdAt = "2026-12-23T01:02:03.456Z";
      const name = await sendMemoToInbox("/r", { text: "試料 A", createdAt, folder: "実験" });
      expect(name).toMatch(/^graphium-\d{8}-\d{6}-01-memo\.graphium\.json$/);
      const json = new TextDecoder().decode(decode(argsOf(0).dataBase64));
      expect(parseGraphiumCaptureFile(name, json)).toMatchObject({
        kind: "memo",
        text: "試料 A",
        createdAt,
        folder: "実験",
      });
    } finally {
      File.prototype.arrayBuffer = realArrayBuffer;
    }
  });
});
