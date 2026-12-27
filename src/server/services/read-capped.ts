// 外から取ってきた応答の本文を、上限つきで読む。
//
// `res.text()` や `res.arrayBuffer()` は、相手が送るだけ全部を読んでメモリに載せる。時間切れ（timeout）
// だけでは大きさを縛れない（速い相手なら、時間内に何百 MB も送れる）。外のサーバーの応答を読むときは
// ここの関数を使い、上限を超えたら読むのをやめて接続を切る。

/** 本文が上限を超えた。 */
export class BodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`response body exceeds ${maxBytes} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/**
 * 本文をバイト列で読む。maxBytes を超えたら BodyTooLargeError を投げ、残りは読まない。
 * Content-Length が上限より大きいと申告されていれば、1 バイトも読まずに断る
 * （申告が無い・嘘の場合に備えて、読みながらも数える）。
 */
export async function readBodyCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = res.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new BodyTooLargeError(maxBytes);
  }
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** 本文を UTF-8 の文字列として読む（`res.text()` と同じ読み方）。上限の扱いは readBodyCapped と同じ。 */
export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  return new TextDecoder("utf-8").decode(await readBodyCapped(res, maxBytes));
}
