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

describe("getMediaBlobUrl", () => {
  const MB = 1024 * 1024;
  let made: Blob[] = [];
  beforeEach(() => {
    invoke.mockReset();
    made = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      made.push(b as Blob);
      return `blob:${made.length}`;
    });
  });

  it("大きい素材は分けて読み、すき間なく元の大きさになる", async () => {
    const size = 70 * MB + 5;
    invoke.mockImplementation(async (cmd: string, args: { length: number }) =>
      cmd === "meeting_media_file_size" ? size : new ArrayBuffer(args.length));
    const p = await provider();
    await p.getMediaBlobUrl("id1", "video/quicktime");
    const chunks = invoke.mock.calls.filter((c) => c[0] === "read_media_chunk").map((c) => c[1]);
    let next = 0;
    for (const c of chunks) {
      expect(c.offset).toBe(next);
      next += c.length;
    }
    expect(next).toBe(size);
    expect(made[0].size).toBe(size);
    expect(made[0].type).toBe("video/quicktime");
    expect(commands()).not.toContain("read_media_file");
  });

  it("小さい素材と、大きさが分からないときは、これまでどおりまとめて読む", async () => {
    for (const sizeAnswer of [async () => 3, async () => null, async () => { throw "未対応"; }]) {
      invoke.mockReset();
      made = [];
      invoke.mockImplementation(async (cmd: string) => (cmd === "meeting_media_file_size" ? sizeAnswer() : "AQID"));
      const p = await provider();
      await p.getMediaBlobUrl("id1", "image/png");
      expect(commands()).toEqual(["meeting_media_file_size", "read_media_file"]);
      expect(made[0].size).toBe(3);
    }
  });

  it("生バイトが数の配列で返る環境でも開ける", async () => {
    const size = 64 * MB + 3;
    invoke.mockImplementation(async (cmd: string, args: { length: number }) => {
      if (cmd === "meeting_media_file_size") return size;
      return args.length === 3 ? [7, 8, 9] : new ArrayBuffer(args.length);
    });
    const p = await provider();
    await p.getMediaBlobUrl("id1", "video/mp4");
    expect(made[0].size).toBe(size);
  });

  it("大きすぎる素材は分けて読まず、まとめて読む側に断らせる", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "meeting_media_file_size") return 1_500_000_001;
      throw "大きすぎて開けません";
    });
    const p = await provider();
    await expect(p.getMediaBlobUrl("id1", "video/mp4")).rejects.toContain("大きすぎて");
    expect(commands()).toEqual(["meeting_media_file_size", "read_media_file"]);
  });

  it("読んでいる間に中身が差し替わったら、混ざった素材を出さない", async () => {
    let asked = 0;
    invoke.mockImplementation(async (cmd: string, args: { length: number }) =>
      cmd === "meeting_media_file_size" ? 70 * MB + asked++ : new ArrayBuffer(args.length));
    const p = await provider();
    await expect(p.getMediaBlobUrl("id1", "video/mp4")).rejects.toThrow("大きさが変わりました");
    expect(made).toHaveLength(0);
  });

  it("同じ素材を同時に開いても、読むのは 1 回", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "meeting_media_file_size" ? 3 : "AQID"));
    const p = await provider();
    const urls = await Promise.all([p.getMediaBlobUrl("id1", "image/png"), p.getMediaBlobUrl("id1", "image/png")]);
    expect(urls[0]).toBe(urls[1]);
    expect(commands().filter((c) => c === "read_media_file")).toHaveLength(1);
  });

  it("途中で短く返ってきたら、欠けた素材を出さずに失敗にする", async () => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === "meeting_media_file_size" ? 70 * MB : new ArrayBuffer(10));
    const p = await provider();
    await expect(p.getMediaBlobUrl("id1", "video/mp4")).rejects.toThrow();
    expect(made).toHaveLength(0);
  });
});
