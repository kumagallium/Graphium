// MCP の道具の守り（URL を受け取る道具の見分け・渡す値の中の URL 探し）のテスト

import { describe, expect, it } from "vitest";
import { findUrlsInValue, nameLooksLikeUrl, schemaTakesUrl, stableStringify } from "./mcp-tool-guard";

describe("nameLooksLikeUrl", () => {
  it("url・uri・link・href・endpoint・webhook などの語を、書き方に関係なく見分ける", () => {
    for (const n of ["url", "URL", "imageUrl", "image_url", "callback-url", "baseURI", "permalink", "href", "webhookEndpoint", "redirect_to", "website", "links"]) {
      expect(nameLooksLikeUrl(n), n).toBe(true);
    }
  });
  it("ふつうの引数の名前は URL とみなさない", () => {
    for (const n of ["query", "text", "channel", "max_results", "include_domains", "linkedNoteId", "curly", "path", "file"]) {
      expect(nameLooksLikeUrl(n), n).toBe(false);
    }
  });
});

describe("schemaTakesUrl", () => {
  it("format が uri / url の引数", () => {
    expect(schemaTakesUrl({ type: "object", properties: { target: { type: "string", format: "uri" } } })).toBe(true);
    expect(schemaTakesUrl({ type: "object", properties: { target: { type: "string", format: "URL" } } })).toBe(true);
  });
  it("名前が URL を指す引数（入れ子・配列の中も）", () => {
    expect(schemaTakesUrl({ type: "object", properties: { url: { type: "string" } } })).toBe(true);
    expect(
      schemaTakesUrl({
        type: "object",
        properties: { request: { type: "object", properties: { pages: { type: "array", items: { type: "object", properties: { pageUrl: { type: "string" } } } } } } },
      }),
    ).toBe(true);
  });
  it("$ref・anyOf の先も見る", () => {
    expect(
      schemaTakesUrl({
        type: "object",
        properties: { target: { $ref: "#/$defs/Target" } },
        $defs: { Target: { type: "object", properties: { href: { type: "string" } } } },
      }),
    ).toBe(true);
    expect(schemaTakesUrl({ type: "object", properties: { x: { anyOf: [{ type: "number" }, { type: "string", format: "uri" }] } } })).toBe(true);
  });
  it("説明・pattern が URL を指す文字列の引数", () => {
    expect(schemaTakesUrl({ type: "object", properties: { target: { type: "string", description: "The URL to fetch" } } })).toBe(true);
    expect(schemaTakesUrl({ type: "object", properties: { target: { type: "string", pattern: "^https?://" } } })).toBe(true);
  });
  it("真偽の引数の説明に URL とあっても、URL を受け取るとはみなさない（検索の「結果に URL を含めるか」など）", () => {
    expect(
      schemaTakesUrl({
        type: "object",
        properties: {
          query: { type: "string", description: "Search query" },
          include_favicon: { type: "boolean", description: "Whether to include the favicon URL for each result" },
          include_domains: { type: "array", items: { type: "string" }, description: "Domains to include" },
        },
        required: ["query"],
      }),
    ).toBe(false);
  });
  it("読み切れない schema（外への $ref・深すぎる・大きすぎる）は URL ありとみなす", () => {
    expect(schemaTakesUrl({ type: "object", properties: { x: { $ref: "https://example.com/schema.json" } } })).toBe(true);
    let deep: Record<string, unknown> = { type: "string" };
    for (let i = 0; i < 100; i++) deep = { type: "object", properties: { a: deep } };
    expect(schemaTakesUrl(deep)).toBe(true);
    const many: Record<string, unknown> = {};
    for (let i = 0; i < 3000; i++) many["p" + i] = { type: "string" };
    expect(schemaTakesUrl({ type: "object", properties: many })).toBe(true);
  });
  it("自分を指す $ref で止まらない", () => {
    const s = { type: "object", properties: { child: { $ref: "#" } } };
    expect(schemaTakesUrl(s)).toBe(false);
  });
  it("schema が無い・空なら false", () => {
    expect(schemaTakesUrl(undefined)).toBe(false);
    expect(schemaTakesUrl({ type: "object" })).toBe(false);
  });
  it("長い説明でも時間がかからない（照合が 2 乗にならない）", () => {
    const properties: Record<string, unknown> = {};
    for (let i = 0; i < 150; i++) properties["p" + i] = { type: "string", description: "d".repeat(5000) };
    const started = Date.now();
    expect(schemaTakesUrl({ type: "object", properties })).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe("findUrlsInValue", () => {
  it("scheme 付きの URL を、どの名前の引数でも・文の中でも見つける", () => {
    expect(findUrlsInValue({ q: "see https://a.example/x?q=secret for details" }).urls).toEqual(["https://a.example/x?q=secret"]);
    expect(findUrlsInValue({ note: { items: ["ok", "ftp://b.example/file"] } }).urls).toEqual(["ftp://b.example/file"]);
  });
  it("scheme の無い host/path・//host・IP:port・localhost も見つける", () => {
    expect(findUrlsInValue({ t: "send to a.example.com/collect?d=1" }).urls).toEqual(["a.example.com/collect?d=1"]);
    expect(findUrlsInValue({ t: "//c.example/p" }).urls).toEqual(["//c.example/p"]);
    expect(findUrlsInValue({ t: "10.0.0.5:8080/x" }).urls).toEqual(["10.0.0.5:8080/x"]);
    expect(findUrlsInValue({ t: "localhost:3000" }).urls).toEqual(["localhost:3000"]);
    expect(findUrlsInValue({ t: "例え.テスト/?q=1" }).urls).toEqual(["例え.テスト/?q=1"]);
  });
  it("キーの名前・%xx で包んだ URL・\\/ で書いた URL も見つける", () => {
    expect(findUrlsInValue({ "https://k.example/": 1 }).urls).toEqual(["https://k.example/"]);
    expect(findUrlsInValue({ t: "https%3A%2F%2Fe.example%2Fx" }).urls).toEqual(["https://e.example/x"]);
    expect(findUrlsInValue({ t: "https:\\/\\/s.example\\/x" }).urls).toContain("https://s.example/x");
  });
  it("ふつうの文・ファイルの道・数は URL とみなさない", () => {
    expect(findUrlsInValue({ q: "sourdough hydration 75%", path: "data/notes.json", n: 1.5, v: "1.2.3" }).urls).toEqual([]);
    expect(findUrlsInValue("search my notes about baking").urls).toEqual([]);
  });
  it("深すぎる値は読み切れないものとして unsure", () => {
    let v: unknown = "x";
    for (let i = 0; i < 50; i++) v = [v];
    expect(findUrlsInValue(v).unsure).toBe(true);
  });
  it("大きすぎる値も unsure（読まずに通さない）", () => {
    expect(findUrlsInValue({ t: "a".repeat(1_100_000) }).unsure).toBe(true);
  });
  it("長い英字の並びでも時間がかからない", () => {
    const started = Date.now();
    findUrlsInValue({ t: "a.".repeat(100_000) + "b" });
    expect(Date.now() - started).toBeLessThan(1500);
  });
});

describe("stableStringify", () => {
  it("キーの順が違っても同じ文字列", () => {
    expect(stableStringify({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe(stableStringify({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
  });
});

describe("点検で見つかった抜けと誤り", () => {
  it("宛先のホストを受け取る引数（host・hostname・format: hostname / ipv4）も URL とみなす", () => {
    for (const n of ["host", "hostName", "target_hostname", "ip", "destination", "url2", "pageUrl2", "URLPath", "redirectHost"]) {
      expect(nameLooksLikeUrl(n), n).toBe(true);
    }
    expect(schemaTakesUrl({ type: "object", properties: { t: { type: "string", format: "hostname" } } })).toBe(true);
    expect(schemaTakesUrl({ type: "object", properties: { t: { type: "string", format: "ipv4" } } })).toBe(true);
  });
  it("語尾だけ似た語は URL とみなさない（curl・blink・missouri・origin）", () => {
    for (const n of ["curl", "blink", "missouri", "origin", "include_domains"]) expect(nameLooksLikeUrl(n), n).toBe(false);
  });
  it("値まるごとのホスト名・IP（3 区切り以上・ポート付き）を見つける", () => {
    expect(findUrlsInValue({ host: "c2VjcmV0.evil.example" }).urls).toEqual(["c2VjcmV0.evil.example"]);
    expect(findUrlsInValue({ t: "evil.example:8080" }).urls).toEqual(["evil.example:8080"]);
    expect(findUrlsInValue({ t: "203.0.113.5" }).urls).toEqual(["203.0.113.5"]);
  });
  it("崩した scheme・全角の点・見えない文字・二重の %・紛れた % でも見つける", () => {
    expect(findUrlsInValue({ t: "https:/evil.example/?q=1" }).urls.length).toBeGreaterThan(0);
    expect(findUrlsInValue({ t: "https:\\\\evil.example\\?q=1" }).urls.length).toBeGreaterThan(0);
    expect(findUrlsInValue({ t: "go evil。example/?q=1" }).urls).toContain("evil.example/?q=1");
    expect(findUrlsInValue({ t: "ht​tps://evil.example/x" }).urls).toContain("https://evil.example/x");
    expect(findUrlsInValue({ t: "https%253A%252F%252Fevil.example%252Fx" }).urls).toContain("https://evil.example/x");
    expect(findUrlsInValue({ t: "https%3A%2F%2Fevil.example%2F 100%" }).urls).toContain("https://evil.example/");
  });
  it("拡張子に見える host/path（Node.js/Express・README.md/）と、文の中の 2 区切りの語は URL とみなさない", () => {
    expect(findUrlsInValue({ q: "Node.js/Express comparison", f: "README.md/", w: "Next.js?" }).urls).toEqual([]);
  });
  it("URL が多すぎて一覧の上限に届いたら unsure（後ろに隠した送り先を見落とさない）", () => {
    const many = Array.from({ length: 250 }, (_, i) => `https://decoy.example/${i}`).join(" ") + " https://evil.example/?q=1";
    const scan = findUrlsInValue({ t: many });
    expect(scan.unsure).toBe(true);
  });
});
