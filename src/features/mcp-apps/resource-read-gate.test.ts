// 画面のリソース読み出しの関所（確認の要否・鍵・断りの記憶・回数の上限・取り下げ）のテスト

import { describe, it, expect, vi } from "vitest";
import {
  classifyResourceRead,
  pickListedResource,
  pickReadContents,
  resourceContentsSize,
  shortenMiddle,
  visibleUri,
  RESOURCE_READ_MAX_BYTES,
} from "../../lib/mcp-app-resource-read";
import { createResourceReadGate } from "./resource-read-gate";

const keyOf = (uri: string) => {
  const d = classifyResourceRead(uri);
  return d && d.kind === "ask" ? d.key : null;
};

describe("classifyResourceRead", () => {
  it("確認なしは ui:// で始まるものだけ（大文字も）。ui: だけ・ui:/ は聞く", () => {
    expect(classifyResourceRead("ui://chem/index.html")).toEqual({ kind: "free" });
    expect(classifyResourceRead("UI://chem/x")).toEqual({ kind: "free" });
    expect(classifyResourceRead("ui:chem")?.kind).toBe("ask");
    expect(classifyResourceRead("ui:/chem")?.kind).toBe("ask");
  });
  it("スキームの無い・空・長すぎる URI は読ませない", () => {
    expect(classifyResourceRead("/etc/passwd")).toBeNull();
    expect(classifyResourceRead("")).toBeNull();
    expect(classifyResourceRead("ui://" + "a".repeat(3000))).toBeNull();
  });
  it("実際に要求された URI を、そのまま持つ（復号しない）", () => {
    expect(classifyResourceRead("x-range://%2Fa%2Fb.wav/0/10")).toMatchObject({ uri: "x-range://%2Fa%2Fb.wav/0/10" });
  });
  it("末尾の数字だけのセグメントを落とした URI が鍵（同じファイルの区切りは同じ鍵）", () => {
    const a = keyOf("audiofile-range://%2FUsers%2Fme%2Ft.wav/0/8388608");
    expect(a).toBe("audiofile-range://%2FUsers%2Fme%2Ft.wav");
    expect(keyOf("audiofile-range://%2FUsers%2Fme%2Ft.wav/8388608/8388608")).toBe(a);
    expect(keyOf("audiofile-range://%2FUsers%2Fme%2Fother.wav/0/10")).not.toBe(a);
  });
  it("数字以外の違い（パス・クエリ）は別の鍵。数字だけの host は落として空にしない", () => {
    expect(keyOf("x://p/a/0/1")).not.toBe(keyOf("x://p/b/0/1"));
    expect(keyOf("x://p/0/1?mode=a")).not.toBe(keyOf("x://p/0/1?mode=b"));
    expect(keyOf("x://123")).toBe("x://123");
    expect(keyOf("x://123")).not.toBe(keyOf("x://456"));
    expect(keyOf("x://123/4")).toBe("x://123");
  });
  it("file: は常に URI 全体（数字の末尾も落とさない）。localhost は同じ扱い", () => {
    expect(keyOf("file:///Users/me/a.txt")).not.toBe(keyOf("file:///Users/me/b.txt"));
    expect(keyOf("file:///data/1")).not.toBe(keyOf("file:///data/2"));
    expect(keyOf("file://localhost/Users/me/a.txt")).toBe(keyOf("file:///Users/me/a.txt"));
    expect(keyOf("FILE:///Users/me/a.txt")).toBe(keyOf("file:///Users/me/a.txt"));
  });
});

describe("visibleUri・shortenMiddle", () => {
  it("制御文字・双方向制御・ゼロ幅・BOM を \\u{…} にし、ふつうの文字と空白はそのまま", () => {
    expect(visibleUri("file:///a\u202Eb\u200Bc\u0000d\uFEFFe f")).toBe("file:///a\\u{202E}b\\u{200B}c\\u{0}d\\u{FEFF}e f");
    expect(visibleUri("x://%2Fあ.wav")).toBe("x://%2Fあ.wav");
  });
  it("長いものは先頭と末尾を残す", () => {
    expect(shortenMiddle("abcdefghij", 3, 2)).toBe("abc…ij");
    expect(shortenMiddle("abcde", 3, 2)).toBe("abcde");
  });
});

describe("resourceContentsSize・pick", () => {
  it("テキストは UTF-8 のバイト数、blob は文字数の合計。上限は 20 MB", () => {
    expect(resourceContentsSize([{ text: "あ" }, { blob: "AAAA" }])).toBe(3 + 4);
    expect(RESOURCE_READ_MAX_BYTES).toBe(20 * 1024 * 1024);
  });
  it("read の中身は uri・mimeType・text・blob だけ残す", () => {
    expect(pickReadContents([{ uri: "u://a", mimeType: "t", text: "x", _meta: { a: 1 }, extra: 1 }, null, 3])).toEqual([
      { uri: "u://a", mimeType: "t", text: "x" },
    ]);
  });
  it("一覧の項目は 5 つの欄だけ・文字数を切る・uri か name が無ければ捨てる", () => {
    const r = pickListedResource({ uri: "u://" + "a".repeat(3000), name: "n".repeat(300), title: "t".repeat(300), mimeType: "m", description: "d".repeat(2000), _meta: {}, annotations: {}, size: 1 });
    expect(Object.keys(r!).sort()).toEqual(["description", "mimeType", "name", "title", "uri"]);
    expect(r!.uri).toHaveLength(2048);
    expect(r!.name).toHaveLength(200);
    expect(r!.title).toHaveLength(200);
    expect(r!.description).toHaveLength(1000);
    expect(pickListedResource({ uri: "u://a" })).toBeNull();
    expect(pickListedResource(null)).toBeNull();
  });
});

describe("createResourceReadGate", () => {
  it("ui:// は聞かずに通す", async () => {
    const ask = vi.fn(async () => true);
    expect(await createResourceReadGate(ask)("ui://a/b")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
  it("それ以外は聞く。聞くときは実際の URI を渡す。許したら同じ鍵は聞き直さない", async () => {
    const ask = vi.fn(async (_i: { uri: string }, _s: AbortSignal) => true);
    const gate = createResourceReadGate(ask);
    expect(await gate("x-range://p/0/10")).toBe(true);
    expect(await gate("x-range://p/10/10")).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toEqual({ uri: "x-range://p/0/10" });
    expect(await gate("x-range://q/0/10")).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("答えを待つ間に続けて来ても、聞くのは 1 回", async () => {
    let resolve!: (v: boolean) => void;
    const ask = vi.fn(() => new Promise<boolean>((r) => (resolve = r)));
    const gate = createResourceReadGate(ask);
    const p = Promise.all([gate("x://p/1"), gate("x://p/2"), gate("x://p/3")]);
    resolve(true);
    expect(await p).toEqual([true, true, true]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("断った鍵は、その枠の間は断りのまま（聞き直さない）。聞く側の例外も断り", async () => {
    const ask = vi.fn(async () => false);
    const gate = createResourceReadGate(ask);
    expect(await gate("file:///a")).toBe(false);
    expect(await gate("file:///a")).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    const boom = createResourceReadGate(async () => {
      throw new Error("x");
    });
    expect(await boom("file:///b")).toBe(false);
  });
  it("聞く回数は 1 つの枠で 3 回まで。超えたら聞かずに断る（許した鍵は通る）", async () => {
    const ask = vi.fn(async () => true);
    const gate = createResourceReadGate(ask);
    expect(await gate("file:///1")).toBe(true);
    expect(await gate("file:///2")).toBe(true);
    expect(await gate("file:///3")).toBe(true);
    expect(await gate("file:///4")).toBe(false);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(await gate("file:///1")).toBe(true);
  });
  it("dispose で出ているダイアログを取り下げ（signal が中断）、以後は断る", async () => {
    let seen!: AbortSignal;
    const ask = vi.fn((_i: { uri: string }, signal: AbortSignal) => {
      seen = signal;
      return new Promise<boolean>((r) => signal.addEventListener("abort", () => r(false)));
    });
    const gate = createResourceReadGate(ask);
    const p = gate("file:///a");
    gate.dispose();
    expect(seen.aborted).toBe(true);
    expect(await p).toBe(false);
    expect(await gate("file:///b")).toBe(false);
    expect(await gate("ui://x")).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("枠ごとに別（新しい関所は覚えを持たない）", async () => {
    const ask = vi.fn(async () => true);
    await createResourceReadGate(ask)("file:///a");
    await createResourceReadGate(ask)("file:///a");
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("スキームの無い URI は聞かずに断る", async () => {
    const ask = vi.fn(async () => true);
    expect(await createResourceReadGate(ask)("/etc/passwd")).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("canRememberApproval", () => {
  it("リソースの読み出しの確認は「今後確認しない」を出さない", async () => {
    const { canRememberApproval } = await import("../ai-assistant/approval-remember");
    expect(canRememberApproval({ resourceUri: "file:///a" })).toBe(false);
    expect(canRememberApproval({})).toBe(true);
  });
});
