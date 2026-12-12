// 画面のリソース読み出しの関所（確認の要否・同じ読む先は 1 回・断りは覚えない）のテスト

import { describe, it, expect, vi } from "vitest";
import { classifyResourceRead, resourceContentsSize, RESOURCE_READ_MAX_BYTES } from "../../lib/mcp-app-resource-read";
import { createResourceReadGate } from "./resource-read-gate";

describe("classifyResourceRead", () => {
  it("ui:// は確認なし（大文字のスキームも）", () => {
    expect(classifyResourceRead("ui://chem/index.html")).toEqual({ kind: "free" });
    expect(classifyResourceRead("UI://chem/x")).toEqual({ kind: "free" });
  });
  it("スキームの無い・空・長すぎる URI は読ませない", () => {
    expect(classifyResourceRead("/etc/passwd")).toBeNull();
    expect(classifyResourceRead("")).toBeNull();
    expect(classifyResourceRead("ui://" + "a".repeat(3000))).toBeNull();
  });
  it("独自スキームは host までが読む先（同じファイルの区切りは同じ key）", () => {
    const a = classifyResourceRead("audiofile-range://%2FUsers%2Fme%2Ft.wav/0/100");
    const b = classifyResourceRead("audiofile-range://%2FUsers%2Fme%2Ft.wav/100/100");
    const c = classifyResourceRead("audiofile-range://%2FUsers%2Fme%2Fother.wav/0/100");
    expect(a).toMatchObject({ kind: "ask", key: "audiofile-range://%2FUsers%2Fme%2Ft.wav", display: "audiofile-range:///Users/me/t.wav" });
    expect(b).toEqual(a);
    expect(c && c.kind === "ask" && a && a.kind === "ask" && c.key !== a.key).toBe(true);
  });
  it("file: は host が空なので URI 全体が読む先（別のファイルは別に聞く）", () => {
    const a = classifyResourceRead("file:///Users/me/a.txt");
    const b = classifyResourceRead("file:///Users/me/b.txt");
    expect(a).toMatchObject({ kind: "ask", key: "file:///Users/me/a.txt" });
    expect(a).not.toEqual(b);
  });
});

describe("resourceContentsSize", () => {
  it("テキストは UTF-8 のバイト数、blob は文字数の合計", () => {
    expect(resourceContentsSize([{ text: "あ" }, { blob: "AAAA" }])).toBe(3 + 4);
    expect(resourceContentsSize([{ uri: "x" } as never])).toBe(0);
  });
  it("上限は 20 MB", () => {
    expect(RESOURCE_READ_MAX_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe("createResourceReadGate", () => {
  it("ui:// は聞かずに通す", async () => {
    const ask = vi.fn(async () => true);
    expect(await createResourceReadGate(ask)("ui://a/b")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
  it("それ以外は聞く。許したら同じ読む先は聞き直さない", async () => {
    const ask = vi.fn(async () => true);
    const gate = createResourceReadGate(ask);
    expect(await gate("x-range://p/0/10")).toBe(true);
    expect(await gate("x-range://p/10/10")).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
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
  it("断ったら覚えない（次はまた聞く）。聞く側の例外も断り", async () => {
    const ask = vi.fn<(i: { uri: string; display: string }) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const gate = createResourceReadGate(ask);
    expect(await gate("file:///a")).toBe(false);
    expect(await gate("file:///a")).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
    const boom = createResourceReadGate(async () => {
      throw new Error("x");
    });
    expect(await boom("file:///b")).toBe(false);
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
