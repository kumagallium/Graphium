// 画面のリソース読み出しの関所（確認の要否・鍵・断りの記憶・回数の上限・一覧・取り下げ）のテスト

import { describe, it, expect, vi } from "vitest";
import {
  classifyResourceRead,
  hasNonAscii,
  pickListedResource,
  pickReadContents,
  resourceContentsSize,
  visibleUri,
  RESOURCE_READ_MAX_BYTES,
} from "../../lib/mcp-app-resource-read";
import { createResourceReadGate, type ResourceAskInfo } from "./resource-read-gate";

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
  it("パス末尾ちょうど 2 段の数字（開始・長さ）だけを落とす。同じファイルの区切りは同じ鍵", () => {
    const a = keyOf("x-range://host/Users%2Fme%2Ft.wav/0/8388608");
    expect(a).toBe("range:x-range://host/Users%2Fme%2Ft.wav");
    expect(keyOf("x-range://host/Users%2Fme%2Ft.wav/8388608/8388608")).toBe(a);
    expect(keyOf("x-range://host/Users%2Fme%2Fother.wav/0/10")).not.toBe(a);
    // host が対象を表し、パスが数字 2 段だけの形は、host を残して落とす（audiofile-range://<パス>/<開始>/<長さ>）
    const b = keyOf("audiofile-range://%2FUsers%2Fme%2Ft.wav/0/8388608");
    expect(b).toBe("range:audiofile-range://%2FUsers%2Fme%2Ft.wav");
    expect(keyOf("audiofile-range://%2FUsers%2Fme%2Ft.wav/8388608/8388608")).toBe(b);
    expect(keyOf("audiofile-range://%2FUsers%2Fme%2Fother.wav/0/8388608")).not.toBe(b);
  });
  it("1 段・3 段以上は落とさない（fs://root/files/123 → /456 は別、x://a/b/1/2/3 は全体）", () => {
    expect(keyOf("fs://root/files/123")).not.toBe(keyOf("fs://root/files/456"));
    expect(keyOf("fs://root/1")).not.toBe(keyOf("fs://root/2"));
    expect(keyOf("x://a/b/1/2/3")).toBe("uri:x://a/b/1/2/3");
    expect(keyOf("x://a/b/1/2/4")).not.toBe(keyOf("x://a/b/1/2/3"));
  });
  it("パスが数字 2 段だけで host があるなら host を残して落とす。1 段・3 段・先頭が数字の 3 段・? # .. は落とさない", () => {
    expect(keyOf("fs://root/1/2")).toBe("range:fs://root");
    expect(keyOf("fs://root/3/4")).toBe("range:fs://root");
    expect(keyOf("fs://root/1")).toBe("uri:fs://root/1");
    expect(keyOf("fs://root/1")).not.toBe(keyOf("fs://root/2"));
    expect(keyOf("x://root/1/2/3")).toBe("uri:x://root/1/2/3");
    expect(keyOf("x://root/1/2?m=1")).toBe("uri:x://root/1/2?m=1");
    expect(keyOf("x://root/../1/2")).toBe("uri:x://root/../1/2");
    expect(keyOf("x:///1/2")).toBe("uri:x:///1/2");
  });
  it("? や # があれば落とさない。. や .. の段を含めば落とさない", () => {
    expect(keyOf("x://a/b/1/2?mode=r")).toBe("uri:x://a/b/1/2?mode=r");
    expect(keyOf("x://a/b/1/2#frag")).toBe("uri:x://a/b/1/2#frag");
    expect(keyOf("x://a/../b/1/2")).toBe("uri:x://a/../b/1/2");
    expect(keyOf("x://a/./b/1/2")).toBe("uri:x://a/./b/1/2");
    expect(keyOf("x://a/%2e%2e/b/1/2")).toBe("uri:x://a/%2e%2e/b/1/2");
  });
  it("緩めた鍵（range:）は、承認時と同じ形の URI だけが同じ鍵（URI 全体の鍵とは重ならない）", () => {
    expect(keyOf("x://a/b/1/2")).toBe("range:x://a/b");
    expect(keyOf("x://a/b/1/2")).not.toBe(keyOf("x://a/b"));
    expect(keyOf("x://a/b")).toBe("uri:x://a/b");
  });
  it("file: は常に URI 全体（数字の末尾も落とさない）。localhost は同じ扱い", () => {
    expect(keyOf("file:///Users/me/a.txt")).not.toBe(keyOf("file:///Users/me/b.txt"));
    expect(keyOf("file:///data/f/1/2")).not.toBe(keyOf("file:///data/f/3/4"));
    expect(keyOf("file://localhost/Users/me/a.txt")).toBe(keyOf("file:///Users/me/a.txt"));
    expect(keyOf("FILE:///Users/me/a.txt")).toBe(keyOf("file:///Users/me/a.txt"));
  });
});

describe("visibleUri・hasNonAscii", () => {
  it("見える ASCII と空白以外・バックスラッシュを escape（制御・双方向・ゼロ幅・全角・絵文字も）", () => {
    expect(visibleUri("file:///a\u202Eb\u200Bc\u0000d\uFEFFe f")).toBe("file:///a\\u{202E}b\\u{200B}c\\u{0}d\\u{FEFF}e f");
    expect(visibleUri("x://%2Fa\\b")).toBe("x://%2Fa\\\\b");
    expect(visibleUri("x://あ")).toBe("x://\\u{3042}");
    expect(visibleUri("x://\u{1F600}")).toBe("x://\\u{1F600}");
    expect(visibleUri("x://\u0430pple")).toBe("x://\\u{430}pple");
  });
  it("非 ASCII を含むかを返す", () => {
    expect(hasNonAscii("x://a b/1")).toBe(false);
    expect(hasNonAscii("x://あ")).toBe(true);
    expect(hasNonAscii("x://a\u0000")).toBe(true);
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
  it("一覧の項目は uri・name・title・mimeType だけ（description は外す）・文字数を切る・uri か name が無ければ捨てる", () => {
    const r = pickListedResource({ uri: "u://" + "a".repeat(3000), name: "n".repeat(300), title: "t".repeat(300), mimeType: "m", description: "d", _meta: {}, size: 1 });
    expect(Object.keys(r!).sort()).toEqual(["mimeType", "name", "title", "uri"]);
    expect(r!.uri).toHaveLength(2048);
    expect(r!.name).toHaveLength(200);
    expect(r!.title).toHaveLength(200);
    expect(pickListedResource({ uri: "u://a" })).toBeNull();
    expect(pickListedResource(null)).toBeNull();
  });
});

describe("createResourceReadGate", () => {
  it("ui:// は聞かずに通す", async () => {
    const ask = vi.fn(async () => true);
    expect(await createResourceReadGate(ask)("ui://a/b")).toBe("ok");
    expect(ask).not.toHaveBeenCalled();
  });
  it("それ以外は聞く。聞くときは実際の URI を渡す。許したら同じ鍵は聞き直さない", async () => {
    const ask = vi.fn(async (_i: ResourceAskInfo, _s: AbortSignal) => true);
    const gate = createResourceReadGate(ask);
    expect(await gate("x-range://p/f/0/10")).toBe("ok");
    expect(await gate("x-range://p/f/10/10")).toBe("ok");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toEqual({ uri: "x-range://p/f/0/10" });
    expect(await gate("x-range://p/g/0/10")).toBe("ok");
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("答えを待つ間に続けて来ても、聞くのは 1 回", async () => {
    let resolve!: (v: boolean) => void;
    const ask = vi.fn(() => new Promise<boolean>((r) => (resolve = r)));
    const gate = createResourceReadGate(ask);
    const p = Promise.all([gate("x://p/f/0/1"), gate("x://p/f/2/3"), gate("x://p/f/4/5")]);
    resolve(true);
    expect(await p).toEqual(["ok", "ok", "ok"]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("断った鍵は、その枠の間は断りのまま（聞き直さない）。聞く側の例外も断り", async () => {
    const ask = vi.fn(async () => false);
    const gate = createResourceReadGate(ask);
    expect(await gate("file:///a")).toBe("declined");
    expect(await gate("file:///a")).toBe("declined");
    expect(ask).toHaveBeenCalledTimes(1);
    const boom = createResourceReadGate(async () => {
      throw new Error("x");
    });
    expect(await boom("file:///b")).toBe("declined");
  });
  it("聞く回数は 1 つの枠で 3 回まで。超えたら聞かずに limit（利用者の断りとは別。許した鍵は通る）", async () => {
    const ask = vi.fn(async () => true);
    const gate = createResourceReadGate(ask);
    expect(await gate("file:///1")).toBe("ok");
    expect(await gate("file:///2")).toBe("ok");
    expect(await gate("file:///3")).toBe("ok");
    expect(await gate("file:///4")).toBe("limit");
    expect(await gate.list()).toBe("limit");
    expect(ask).toHaveBeenCalledTimes(3);
    expect(await gate("file:///1")).toBe("ok");
  });
  it("一覧は枠で 1 回だけ聞き、回数の上限に数える。断りも覚える", async () => {
    const ask = vi.fn(async (_i: ResourceAskInfo) => true);
    const gate = createResourceReadGate(ask);
    expect(await gate.list()).toBe("ok");
    expect(await gate.list()).toBe("ok");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toEqual({ list: true });
    await gate("file:///1");
    await gate("file:///2");
    expect(await gate("file:///3")).toBe("limit");
    const no = createResourceReadGate(async () => false);
    expect(await no.list()).toBe("declined");
    expect(await no.list()).toBe("declined");
  });
  it("dispose で出ているダイアログを取り下げ（signal が中断）、以後は closed", async () => {
    let seen!: AbortSignal;
    const ask = vi.fn((_i: ResourceAskInfo, signal: AbortSignal) => {
      seen = signal;
      return new Promise<boolean>((r) => signal.addEventListener("abort", () => r(false)));
    });
    const gate = createResourceReadGate(ask);
    const p = gate("file:///a");
    gate.dispose();
    expect(seen.aborted).toBe(true);
    expect(await p).toBe("closed");
    expect(await gate("file:///b")).toBe("closed");
    expect(await gate("ui://x")).toBe("closed");
    expect(await gate.list()).toBe("closed");
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("枠ごとに別（新しい関所は覚えを持たない）", async () => {
    const ask = vi.fn(async () => true);
    await createResourceReadGate(ask)("file:///a");
    await createResourceReadGate(ask)("file:///a");
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("スキームの無い URI は聞かずに closed", async () => {
    const ask = vi.fn(async () => true);
    expect(await createResourceReadGate(ask)("/etc/passwd")).toBe("closed");
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("canRememberApproval", () => {
  it("リソースの読み出し・一覧の確認は「今後確認しない」を出さない", async () => {
    const { canRememberApproval } = await import("../ai-assistant/approval-remember");
    expect(canRememberApproval({ resourceUri: "file:///a" })).toBe(false);
    expect(canRememberApproval({ resourceList: true })).toBe(false);
    expect(canRememberApproval({})).toBe(true);
  });
});
