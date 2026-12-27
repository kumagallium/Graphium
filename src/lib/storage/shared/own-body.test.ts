// @vitest-environment jsdom
// 自分が共有した本文の控え
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeBlobHash } from "./hash";
import { forgetOwnSharedBody, isOwnSharedBody, rememberOwnSharedBody } from "./own-body";

const bytes = (text: string) => new TextEncoder().encode(text);

beforeEach(() => localStorage.clear());

describe("自分が共有した本文の控え", () => {
  it("控えた本文と同じときだけ「自分のまま」と答える", async () => {
    rememberOwnSharedBody("a", await computeBlobHash(bytes("本文")));
    expect(await isOwnSharedBody("a", bytes("本文"))).toBe(true);
    expect(await isOwnSharedBody("a", bytes("書き換えた本文"))).toBe(false);
    expect(await isOwnSharedBody("b", bytes("本文"))).toBe(false);
  });

  it("共有し直したら新しい本文だけに一致し、消したら一致しない。ほかの控えは残る", async () => {
    rememberOwnSharedBody("a", await computeBlobHash(bytes("1")));
    rememberOwnSharedBody("b", await computeBlobHash(bytes("1")));
    rememberOwnSharedBody("a", await computeBlobHash(bytes("2")));
    expect(await isOwnSharedBody("a", bytes("1"))).toBe(false);
    expect(await isOwnSharedBody("a", bytes("2"))).toBe(true);
    forgetOwnSharedBody("a");
    expect(await isOwnSharedBody("a", bytes("2"))).toBe(false);
    expect(await isOwnSharedBody("b", bytes("1"))).toBe(true);
  });

  it("控えの形が崩れている・使えないときは「自分のままとは言えない」と答え、例外にしない", async () => {
    for (const raw of ["{", "[]", "null", '{"a":1}', '{"a":""}']) {
      localStorage.setItem("graphium-shared-own-body", raw);
      expect(await isOwnSharedBody("a", bytes("本文")), raw).toBe(false);
    }
    vi.stubGlobal("localStorage", undefined);
    try {
      rememberOwnSharedBody("a", "sha256:x");
      forgetOwnSharedBody("a");
      expect(await isOwnSharedBody("a", bytes("本文"))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
