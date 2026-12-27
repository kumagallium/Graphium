import { describe, expect, it } from "vitest";
import { BodyTooLargeError, readBodyCapped, readTextCapped } from "./read-capped";

/** 指定した大きさの塊を、指定した回数だけ流す応答（Content-Length は付けない）。 */
function streamed(chunkBytes: number, chunks: number, onPull?: () => void): Response {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.();
      if (sent >= chunks) return controller.close();
      sent += 1;
      controller.enqueue(new Uint8Array(chunkBytes).fill(97));
    },
  });
  return new Response(body);
}

describe("readBodyCapped", () => {
  it("上限以内なら全部読む", async () => {
    const bytes = await readBodyCapped(streamed(10, 3), 30);
    expect(bytes.byteLength).toBe(30);
  });

  it("上限を超えたら投げ、残りを読みに行かない", async () => {
    let pulls = 0;
    const res = streamed(1024, 1000, () => (pulls += 1));
    await expect(readBodyCapped(res, 4096)).rejects.toBeInstanceOf(BodyTooLargeError);
    // 上限（4 塊）を超えた時点で止まる。1000 塊を読み切らない
    expect(pulls).toBeLessThan(20);
  });

  it("Content-Length が上限より大きければ、読まずに断る", async () => {
    let pulls = 0;
    const res = streamed(10, 1, () => (pulls += 1));
    res.headers.set("content-length", "99999999");
    await expect(readBodyCapped(res, 100)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(pulls).toBeLessThanOrEqual(1);
  });

  it("Content-Length が小さく偽られていても、読みながら数えて止める", async () => {
    const res = streamed(1024, 100);
    res.headers.set("content-length", "10");
    await expect(readBodyCapped(res, 2048)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it("本文の無い応答は空を返す", async () => {
    expect((await readBodyCapped(new Response(null), 10)).byteLength).toBe(0);
  });
});

describe("readTextCapped", () => {
  it("UTF-8 として読み、BOM を除く", async () => {
    const res = new Response(new Uint8Array([0xef, 0xbb, 0xbf, 0xe3, 0x81, 0x82]));
    expect(await readTextCapped(res, 100)).toBe("あ");
  });

  it("上限を超えたら投げる", async () => {
    await expect(readTextCapped(new Response("x".repeat(200)), 100)).rejects.toBeInstanceOf(BodyTooLargeError);
  });
});
