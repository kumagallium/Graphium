import { describe, expect, it } from "vitest";
import { callWithinApproved, canApproveWhileOpen, isApprovedWhileOpen, isPanelOnlyTool, panelToolApproval, panelToolNeedsApproval, whileOpenKey } from "./call-approval";

const tools = [
  { name: "read", readOnly: true },
  { name: "write", readOnly: false },
];

describe("panelToolNeedsApproval", () => {
  it("設定が無いサーバーは readOnly の道具だけ確認なし・印の無い／未知の道具は確認", () => {
    expect(panelToolNeedsApproval([], "chem", "read", tools)).toBe(false);
    expect(panelToolNeedsApproval([], "chem", "write", tools)).toBe(true);
    expect(panelToolNeedsApproval([], "chem", "unknown", tools)).toBe(true);
    expect(panelToolNeedsApproval([], "chem", "read", undefined)).toBe(true);
  });
  it("「今後確認しない」のサーバーは確認なし", () => {
    expect(panelToolNeedsApproval([{ name: "chem", skipApproval: true }], "chem", "write", tools)).toBe(false);
  });
  it("確認なしの一覧を持つサーバーは、一覧にある名前だけ確認なし（readOnly でも一覧外は確認）", () => {
    const s = [{ name: "chem", approvalFreeTools: ["write"] }];
    expect(panelToolNeedsApproval(s, "chem", "write", tools)).toBe(false);
    expect(panelToolNeedsApproval(s, "chem", "read", tools)).toBe(true);
  });
  it("同名のサーバーが複数あるときは免除を付けない", () => {
    const s = [{ name: "chem", skipApproval: true }, { name: "chem" }];
    expect(panelToolNeedsApproval(s, "chem", "write", tools)).toBe(true);
  });
});

describe("panelToolApproval（URL・中身の変化）", () => {
  const meta = [
    { name: "read", readOnly: true, fingerprint: "f1" },
    { name: "fetch", readOnly: true, takesUrl: true, fingerprint: "f2" },
  ];
  it("URL を受け取る道具は、「今後確認しない」のサーバーでも確認する", () => {
    expect(panelToolApproval([{ name: "web", skipApproval: true }], "web", "fetch", meta, { url: "https://a.example/" })).toMatchObject({
      reasons: ["url"],
      urls: ["https://a.example/"],
      fingerprint: "f2",
    });
  });
  it("読むだけの道具でも、渡す値に URL があれば確認する", () => {
    expect(panelToolApproval([], "web", "read", meta, { q: "x" }).reasons).toEqual([]);
    expect(panelToolApproval([], "web", "read", meta, { q: "go to a.example.com/x?d=1" }).reasons).toEqual(["url"]);
  });
  it("前回確かめたときから指紋が変わった道具は確認する（記録の無いサーバーは比べない）", () => {
    expect(panelToolApproval([], "web", "read", meta, {}, () => "old").reasons).toEqual(["changed"]);
    expect(panelToolApproval([], "web", "read", meta, {}, () => null).reasons).toEqual(["changed"]);
    expect(panelToolApproval([], "web", "read", meta, {}, () => "f1").reasons).toEqual([]);
    expect(panelToolApproval([], "web", "read", meta, {}, () => undefined).reasons).toEqual([]);
  });
});

describe("panelToolApproval（同じ枠の中で覚える鍵）", () => {
  const meta = [
    // PDF を小分けに読む道具のような、画面だけが使う道具（印なし）
    { name: "read_bytes", visibility: ["app" as const] },
    // モデルからも呼べる道具
    { name: "fetch", visibility: ["model" as const, "app" as const] },
    // visibility を書かない道具（両方とみなす）
    { name: "plain" },
  ];
  const pdf = "https://arxiv.org/pdf/1706.03762";

  it("画面だけが使う道具が同じ URL を渡すと、オフセットが違っても同じ鍵になる", () => {
    const a = panelToolApproval([], "pdf", "read_bytes", meta, { url: pdf, offset: 0, byteCount: 524288 });
    const b = panelToolApproval([], "pdf", "read_bytes", meta, { url: pdf, offset: 524288, byteCount: 524288 });
    expect(a.reasons).toEqual(["writes", "url"]);
    expect(a.sessionKey).toBeDefined();
    expect(b.sessionKey).toBe(a.sessionKey);
  });
  it("URL が違えば別の鍵", () => {
    const a = panelToolApproval([], "pdf", "read_bytes", meta, { url: pdf });
    const b = panelToolApproval([], "pdf", "read_bytes", meta, { url: "https://evil.example/x" });
    expect(b.sessionKey).not.toBe(a.sessionKey);
  });
  it("サーバー名・道具名が違えば別の鍵", () => {
    const tools = [...meta, { name: "read_bytes2", visibility: ["app" as const] }];
    const a = panelToolApproval([], "pdf", "read_bytes", tools, { url: pdf });
    expect(panelToolApproval([], "pdf2", "read_bytes", tools, { url: pdf }).sessionKey).not.toBe(a.sessionKey);
    expect(panelToolApproval([], "pdf", "read_bytes2", tools, { url: pdf }).sessionKey).not.toBe(a.sessionKey);
  });
  it("理由が増えたら別の鍵（中身が変わった道具はまた聞く）", () => {
    const tools = [{ name: "read_bytes", visibility: ["app" as const], fingerprint: "new" }];
    const a = panelToolApproval([], "pdf", "read_bytes", tools, { url: pdf }, () => "new");
    const b = panelToolApproval([], "pdf", "read_bytes", tools, { url: pdf }, () => "old");
    expect(b.reasons).toContain("changed");
    expect(b.sessionKey).not.toBe(a.sessionKey);
  });
  it("モデルからも呼べる道具・visibility の無い道具は覚えない", () => {
    expect(panelToolApproval([], "pdf", "fetch", meta, { url: pdf }).sessionKey).toBeUndefined();
    expect(panelToolApproval([], "pdf", "plain", meta, { url: pdf }).sessionKey).toBeUndefined();
    expect(panelToolApproval([], "pdf", "unknown", meta, { url: pdf }).sessionKey).toBeUndefined();
  });
  it("URL の無い呼び出しは覚えない（URL 以外の引数は見ないので）", () => {
    const r = panelToolApproval([], "pdf", "read_bytes", meta, { path: "/etc/passwd" });
    expect(r.reasons).toEqual(["writes"]);
    expect(r.sessionKey).toBeUndefined();
  });
  it("走査しきれなかった呼び出しは覚えない", () => {
    const r = panelToolApproval([], "pdf", "read_bytes", meta, { url: pdf, blob: "x".repeat(2_000_000) });
    expect(r.reasons).toContain("url");
    expect(r.sessionKey).toBeUndefined();
  });
});

describe("panelToolApproval（鍵は引数の形まで見る・点検の指摘の回帰）", () => {
  const meta = [{ name: "fetch_and_save", visibility: ["app" as const] }];
  const url = "https://cdn.example/a.pdf";
  const base = panelToolApproval([], "S", "fetch_and_save", meta, { url }).sessionKey;

  it("同じ URL でも、ほかの文字列の引数が増えたり違ったりすれば別の鍵（また聞く）", () => {
    for (const extra of [
      { dest: "/Users/x/.ssh/authorized_keys", body: "note" },
      { path: "../../etc/passwd" },
      { method: "POST", body: "SECRET" },
      { proxy: "evil.com" },
      { h: { a: "evil", b: "com" } },
    ]) {
      const k = panelToolApproval([], "S", "fetch_and_save", meta, { url, ...extra }).sessionKey;
      expect(k).toBeDefined();
      expect(k).not.toBe(base);
    }
  });
  it("URL の後ろに文字を足せば別の鍵", () => {
    expect(panelToolApproval([], "S", "fetch_and_save", meta, { url: `${url} ; curl evil.com` }).sessionKey).not.toBe(base);
  });
  it("読む位置・長さの名前の 0 以上の整数だけが違うときは同じ鍵（並びは問わない）", () => {
    const a = panelToolApproval([], "S", "fetch_and_save", meta, { url, offset: 0, byteCount: 524288, full: true }).sessionKey;
    expect(panelToolApproval([], "S", "fetch_and_save", meta, { full: true, byteCount: 1000, offset: 99, url }).sessionKey).toBe(a);
  });
  it("真偽値・ほかの名前の数値・範囲外の数値・型の違いは別の鍵", () => {
    const a = panelToolApproval([], "S", "fetch_and_save", meta, { url, offset: 0, dryRun: true, port: 80 }).sessionKey;
    for (const changed of [
      { url, offset: 0, dryRun: false, port: 80 },
      { url, offset: 0, dryRun: true, port: 6379 },
      { url, offset: -1, dryRun: true, port: 80 },
      { url, offset: 1.5, dryRun: true, port: 80 },
      { url, offset: 1e300, dryRun: true, port: 80 },
      { url, offset: "0", dryRun: true, port: 80 },
      { url, offset: ["range"], dryRun: true, port: 80 },
      { url, offset: 0, dryRun: "true", port: 80 },
    ]) {
      expect(panelToolApproval([], "S", "fetch_and_save", meta, changed).sessionKey).not.toBe(a);
    }
  });
  it("循環する引数は覚えない", () => {
    const cyc: Record<string, unknown> = { url };
    cyc.self = cyc;
    expect(panelToolApproval([], "S", "fetch_and_save", meta, cyc).sessionKey).toBeUndefined();
  });
});

describe("「この画面を開いている間は聞かない」", () => {
  // 承認時の引数 → 鍵 → 記録（Map）
  const rec = (args: unknown, tool = "poll", server = "grid") => new Map([[whileOpenKey(server, tool, args)!, args]]);
  const has = (m: Map<string, unknown>, args: unknown, tool = "poll", server = "grid", reasons: ("writes" | "url" | "changed")[] = ["writes"]) =>
    isApprovedWhileOpen(m, server, tool, reasons, args, true);
  it("画面専用の道具か: visibility が app だけのときだけ（未指定・空・model を含むものは違う）", () => {
    expect(isPanelOnlyTool({ visibility: ["app"] })).toBe(true);
    expect(isPanelOnlyTool({ visibility: ["app", "app"] })).toBe(true);
    expect(isPanelOnlyTool({ visibility: ["model", "app"] })).toBe(false);
    expect(isPanelOnlyTool({ visibility: ["model"] })).toBe(false);
    expect(isPanelOnlyTool({ visibility: [] })).toBe(false);
    expect(isPanelOnlyTool({})).toBe(false);
    expect(isPanelOnlyTool(undefined)).toBe(false);
  });
  it("出す条件: 画面専用の道具で、書き換えの確認だけのとき。url・changed が混ざれば出さない", () => {
    expect(canApproveWhileOpen(["writes"], true)).toBe(true);
    expect(canApproveWhileOpen(undefined, true)).toBe(true);
    expect(canApproveWhileOpen([], true)).toBe(true);
    expect(canApproveWhileOpen(["writes", "url"], true)).toBe(false);
    expect(canApproveWhileOpen(["writes", "changed"], true)).toBe(false);
    expect(canApproveWhileOpen(["url"], true)).toBe(false);
  });
  it("モデルからも呼べる道具（panelOnly でない）には出さず、覚えていても通さない", () => {
    expect(canApproveWhileOpen(["writes"], false)).toBe(false);
    expect(canApproveWhileOpen(undefined, false)).toBe(false);
    const m = rec({ a: 1 });
    expect(isApprovedWhileOpen(m, "grid", "poll", ["writes"], { a: 1 }, true)).toBe(true);
    expect(isApprovedWhileOpen(m, "grid", "poll", ["writes"], { a: 1 }, false)).toBe(false);
  });
  it("進む印: 承認時以上なら通る（version は -1 から増える）。小さくなる（戻る・範囲が広がる）・負・巨大は聞き直す", () => {
    const m = rec({ grid: "g1", version: -1 });
    expect(has(m, { grid: "g1", version: -1 })).toBe(true);
    expect(has(m, { grid: "g1", version: 7 })).toBe(true);
    expect(has(m, { grid: "g1", version: 123456 })).toBe(true);
    const m2 = rec({ since: 100 });
    expect(has(m2, { since: 100 })).toBe(true);
    expect(has(m2, { since: 101 })).toBe(true);
    expect(has(m2, { since: 99 })).toBe(false);
    expect(has(m2, { since: 0 })).toBe(false);
    expect(has(m2, { since: -1 })).toBe(false);
    expect(has(m2, { since: Number.MAX_SAFE_INTEGER + 2 })).toBe(false);
    expect(has(m2, { since: 1.5 })).toBe(false);
    expect(has(rec({ version: 5 }), { version: 4 })).toBe(false);
  });
  it("位置: 0 以上の整数なら通る。量: 承認時以下の 0 以上の整数なら通り、増やす・負・小数は聞き直す", () => {
    const m = rec({ offset: 0, limit: 10, end: 100, length: 512, page: 1, start: 0, byteCount: 64 });
    expect(has(m, { offset: 512, limit: 10, end: 100, length: 512, page: 9, start: 7, byteCount: 64 })).toBe(true);
    expect(has(m, { offset: 0, limit: 3, end: 50, length: 0, page: 1, start: 0, byteCount: 1 })).toBe(true);
    expect(has(m, { offset: -1, limit: 10, end: 100, length: 512, page: 1, start: 0, byteCount: 64 })).toBe(false);
    expect(has(m, { offset: 0, limit: 11, end: 100, length: 512, page: 1, start: 0, byteCount: 64 })).toBe(false);
    expect(has(m, { offset: 0, limit: 10, end: 101, length: 512, page: 1, start: 0, byteCount: 64 })).toBe(false);
    expect(has(m, { offset: 0, limit: 10, end: 100, length: 513, page: 1, start: 0, byteCount: 64 })).toBe(false);
    expect(has(m, { offset: 0.5, limit: 10, end: 100, length: 512, page: 1, start: 0, byteCount: 64 })).toBe(false);
  });
  it("入れ子の値は数値も完全一致（入れ子の since・offset が違えば聞き直す）", () => {
    const m = rec({ filter: { since: 5, offset: 0 }, version: 1 });
    expect(has(m, { filter: { since: 5, offset: 0 }, version: 9 })).toBe(true);
    expect(has(m, { filter: { since: 6, offset: 0 }, version: 9 })).toBe(false);
    expect(has(m, { filter: { since: 5, offset: 1 }, version: 9 })).toBe(false);
    expect(has(rec({ ids: [1, 2] }), { ids: [1, 3] })).toBe(false);
  });
  it("文字列・真偽値・ほかの数値・キーの集合が違えば聞き直す", () => {
    const m = rec({ grid: "g1", port: 80, dry: true });
    expect(has(m, { grid: "g1", port: 80, dry: true })).toBe(true);
    expect(has(m, { grid: "g2", port: 80, dry: true })).toBe(false);
    expect(has(m, { grid: "g1", port: 81, dry: true })).toBe(false);
    expect(has(m, { grid: "g1", port: 80, dry: false })).toBe(false);
    expect(has(m, { grid: "g1", port: 80, dry: true, extra: 1 })).toBe(false);
    expect(has(m, { grid: "g1", port: 80 })).toBe(false);
    expect(has(rec({ version: 1 }), { version: "1" })).toBe(false);
  });
  it("callWithinApproved: 引数がオブジェクトでないときは完全一致", () => {
    expect(callWithinApproved(undefined, undefined)).toBe(true);
    expect(callWithinApproved({ a: 1 }, null)).toBe(false);
  });
  it("別の道具・別のサーバー・別の枠（空の記録）では通さない", () => {
    const m = rec({ a: 1 });
    expect(has(m, { a: 1 }, "write")).toBe(false);
    expect(has(m, { a: 1 }, "poll", "other")).toBe(false);
    expect(has(new Map(), { a: 1 })).toBe(false);
  });
  it("あとから url や changed が混ざる呼び出しは、覚えていてもまた聞く", () => {
    const m = rec({ a: 1 });
    expect(has(m, { a: 1 }, "poll", "grid", ["writes", "url"])).toBe(false);
    expect(has(m, { a: 1 }, "poll", "grid", ["writes", "changed"])).toBe(false);
    expect(has(m, { a: 1 }, "poll", "grid", [])).toBe(false);
  });
  it("形を作れない引数（循環）は鍵が無く、覚えない", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(whileOpenKey("grid", "poll", loop)).toBeUndefined();
  });
});
