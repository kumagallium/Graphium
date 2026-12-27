// 同期の SHA-256 / HMAC-SHA-256 が、標準の実装（node:crypto）と同じ値を返すこと
import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bytesToHex, hmacSha256, sha256, sha256Constants, sha256Hex, utf8Bytes } from "./sha256-sync";

/** 決まった種から作る擬似乱数のバイト列（試験を毎回同じにする） */
function bytesOf(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

describe("sha256", () => {
  it("定数の表は、素数の平方根・立方根の小数部の上位 32 bit", () => {
    const primes: number[] = [];
    for (let n = 2; primes.length < 64; n++) {
      if (primes.every((p) => n % p !== 0)) primes.push(n);
    }
    const frac32 = (x: number) => Math.floor((x - Math.floor(x)) * 0x100000000) >>> 0;
    const { init, k } = sha256Constants();
    expect(init).toEqual(primes.slice(0, 8).map((p) => frac32(Math.sqrt(p))));
    expect(k).toEqual(primes.map((p) => frac32(Math.cbrt(p))));
  });

  it("かたまりの境目（55・56・63・64・65 バイトなど）を含む長さで一致する", () => {
    const lengths = [0, 1, 3, 54, 55, 56, 57, 62, 63, 64, 65, 119, 120, 121, 127, 128, 129, 1000, 4096, 100_003];
    for (const length of lengths) {
      const data = bytesOf(length, length + 7);
      expect(bytesToHex(sha256(data)), `length ${length}`).toBe(createHash("sha256").update(data).digest("hex"));
    }
  });

  it("文字列は UTF-8 で読む", () => {
    for (const s of ["", "abc", "加水率 72 %", "🍞".repeat(40), "a".repeat(1_000)]) {
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
    }
  });
});

describe("hmacSha256", () => {
  it("鍵と中身の長さを変えても一致する（かたまりより長い鍵は先に縮める）", () => {
    const keyLengths = [0, 1, 16, 32, 63, 64, 65, 200];
    const messageLengths = [0, 1, 55, 64, 65, 1000, 50_000];
    for (const kl of keyLengths) {
      for (const ml of messageLengths) {
        const key = bytesOf(kl, kl * 31 + 1);
        const message = bytesOf(ml, ml + kl + 3);
        expect(bytesToHex(hmacSha256(key, message)), `key ${kl} / message ${ml}`).toBe(
          createHmac("sha256", key).update(message).digest("hex"),
        );
      }
    }
  });

  it("中身が 1 文字でも違えば別の値になる", () => {
    const key = bytesOf(32, 5);
    const a = bytesToHex(hmacSha256(key, utf8Bytes("own\n<p>本文</p>")));
    const b = bytesToHex(hmacSha256(key, utf8Bytes("own\n<p>本文。</p>")));
    const c = bytesToHex(hmacSha256(key, utf8Bytes("shared\n<p>本文</p>")));
    expect(new Set([a, b, c]).size).toBe(3);
  });
});
