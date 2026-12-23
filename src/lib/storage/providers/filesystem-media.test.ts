// 素材の保存: 生バイトで渡ること・base64 へ退避する条件・しない条件・直接コピー
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

// 「受け取れない」と分かった状態はモジュールに残るので、毎回読み直す
async function provider() {
  vi.resetModules();
  const { LocalFilesystemProvider } = await import("./filesystem");
  return new LocalFilesystemProvider();
}

const file = () => new File([new Uint8Array([1, 2, 3])], "実験 写真.png", { type: "image/png" });
const commands = () => invoke.mock.calls.map((c) => c[0]);
const UNSUPPORTED = "RAW_BODY_UNSUPPORTED: 生バイトの本文を受け取れません";

describe("uploadMedia", () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue(undefined);
  });

  it("1 バイトで一度だけ確かめ、生バイトで渡す。名前などはエンコードしてヘッダーに載せる", async () => {
    const p = await provider();
    const [result] = await Promise.all([p.uploadMedia(file()), p.uploadMedia(file())]);
    expect(commands()).toEqual(["probe_raw_body", "save_media_file_raw", "save_media_file_raw"]);
    expect(invoke.mock.calls[0][1]).toEqual(new Uint8Array(1));
    const [, body, options] = invoke.mock.calls[1];
    expect(body).toEqual(new Uint8Array([1, 2, 3]));
    expect(options.headers).toEqual({
      "x-file-id": result.fileId,
      "x-file-name": encodeURIComponent("実験 写真.png"),
      "x-file-mime": "image%2Fpng",
    });
  });

  it("生バイトを受け取れない環境では、本体を raw で送らず base64 にする", async () => {
    invoke.mockImplementationOnce(async () => {
      throw UNSUPPORTED;
    });
    const p = await provider();
    await p.uploadMedia(file());
    expect(commands()).toEqual(["probe_raw_body", "save_media_file"]);
    expect(invoke.mock.calls[1][1]).toMatchObject({ name: "実験 写真.png", mimeType: "image/png", data: "AQID" });
    await p.uploadMedia(file());
    expect(commands().slice(2)).toEqual(["save_media_file"]);
  });

  it("確認の一時的な失敗では base64 にし、次の保存で確かめ直す", async () => {
    invoke.mockImplementationOnce(async () => {
      throw "一時的な失敗";
    });
    const p = await provider();
    await p.uploadMedia(file());
    await p.uploadMedia(file());
    expect(commands()).toEqual(["probe_raw_body", "save_media_file", "probe_raw_body", "save_media_file_raw"]);
  });

  it("確認の後で受け取れなくなったら、その保存も以後も base64", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "save_media_file_raw") throw UNSUPPORTED;
    });
    const p = await provider();
    await p.uploadMedia(file());
    await p.uploadMedia(file());
    expect(commands()).toEqual(["probe_raw_body", "save_media_file_raw", "save_media_file", "save_media_file"]);
  });

  it("書き込み先のエラーは落とし直さずそのまま投げる", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "save_media_file_raw") throw "メディア書き込み失敗: No space left on device";
    });
    const p = await provider();
    await expect(p.uploadMedia(file())).rejects.toContain("No space left");
    expect(commands()).toEqual(["probe_raw_body", "save_media_file_raw"]);
  });

  it("uploadMediaFromPath は中身を渡さずコピーのコマンドを呼ぶ", async () => {
    const p = await provider();
    const result = await p.uploadMediaFromPath("/nas/a.mp4", "a.mp4", "video/mp4");
    expect(invoke).toHaveBeenCalledWith("copy_scanned_file_to_media", {
      path: "/nas/a.mp4",
      fileId: result.fileId,
      name: "a.mp4",
      mimeType: "video/mp4",
    });
    expect(result.url).toBe(`file-media://${result.fileId}`);
  });
});
