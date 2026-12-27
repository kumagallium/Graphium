import { describe, expect, it } from "vitest";
import {
  HTML_BLOCK_RESULT_MAX_CHARS,
  htmlBlockName,
  htmlBlockOutputFrom,
  htmlTitleOf,
  isHtmlMaterial,
  parseBlockManifest,
  sha256Hex,
  toCallToolResult,
} from "./html-block";
import { resultPartsFromProps } from "../../blocks/mcp-app/result-parts";

const manifest = (body: string, attrs = 'type="application/json" id="graphium-block"') =>
  `<!doctype html><html><head><title>題</title><script ${attrs}>${body}</script></head><body></body></html>`;

describe("parseBlockManifest", () => {
  it("名前・説明・入力の形を読む", () => {
    const m = parseBlockManifest(
      manifest(JSON.stringify({ name: "秤量表", description: "組成から秤量", inputSchema: { type: "object", properties: {} } })),
    );
    expect(m).toEqual({ name: "秤量表", description: "組成から秤量", inputSchema: { type: "object", properties: {} } });
  });

  it("属性の順序と引用符の違いを許す", () => {
    expect(parseBlockManifest(manifest('{"name":"a"}', "id='graphium-block' type='application/json'"))?.name).toBe("a");
  });

  it("id か type が違う script は読まない", () => {
    expect(parseBlockManifest(manifest('{"name":"a"}', 'type="application/json" id="other"'))).toBeNull();
    expect(parseBlockManifest(manifest('{"name":"a"}', 'type="text/javascript" id="graphium-block"'))).toBeNull();
  });

  it("JSON でない・名前が無いときは null", () => {
    expect(parseBlockManifest(manifest("{oops"))).toBeNull();
    expect(parseBlockManifest(manifest('{"description":"x"}'))).toBeNull();
    expect(parseBlockManifest(manifest("[1,2]"))).toBeNull();
  });

  it("名前の改行・見えない文字を除き、長さを切る", () => {
    const m = parseBlockManifest(manifest(JSON.stringify({ name: `a\n‮b${"x".repeat(300)}` })));
    expect(m?.name.startsWith("a b")).toBe(true);
    expect(m!.name.length).toBeLessThanOrEqual(120);
  });

  it("object でない inputSchema は落とす", () => {
    expect(parseBlockManifest(manifest(JSON.stringify({ name: "a", inputSchema: { type: "string" } }))))
      .toEqual({ name: "a" });
  });
});

describe("htmlBlockName", () => {
  it("書き置き → title → ファイル名 → HTML の順", () => {
    expect(htmlBlockName(manifest('{"name":"書き置き"}'))).toBe("書き置き");
    expect(htmlBlockName("<title>題 &amp; 名</title>")).toBe("題 & 名");
    expect(htmlTitleOf("<p>no title</p>")).toBe("");
    // 二重に戻さない・閉じタグの後ろに何か付いていても読む
    expect(htmlTitleOf("<title>a &amp;lt; b</title >")).toBe("a &lt; b");
    expect(parseBlockManifest('<script type="application/json" id="graphium-block">{"name":"x"}</script\t\n bar>')?.name).toBe("x");
    expect(htmlBlockName("<p></p>", "weighing.html")).toBe("weighing");
    expect(htmlBlockName("<p></p>")).toBe("HTML");
  });
});

describe("htmlBlockOutputFrom", () => {
  it("structuredContent の { input, result } を取り出す", () => {
    expect(htmlBlockOutputFrom({ content: [], structuredContent: { input: { a: 1 }, result: [{ x: 1 }] } })).toEqual({
      input: { a: 1 },
      result: [{ x: 1 }],
    });
  });

  it("形が違うものは null", () => {
    expect(htmlBlockOutputFrom(null)).toBeNull();
    expect(htmlBlockOutputFrom({ content: [{ type: "text", text: "hi" }] })).toBeNull();
    expect(htmlBlockOutputFrom({ structuredContent: { input: [], result: {} } })).toBeNull();
    expect(htmlBlockOutputFrom({ structuredContent: { input: {}, result: "text" } })).toBeNull();
  });

  it("大きすぎるものは null", () => {
    const big = "x".repeat(HTML_BLOCK_RESULT_MAX_CHARS);
    expect(htmlBlockOutputFrom({ structuredContent: { input: {}, result: { big } } })).toBeNull();
  });
});

describe("toCallToolResult", () => {
  it("行の並びは「ノートに使う」で表になる", () => {
    const result = toCallToolResult([
      { 原料: "Cu", 秤量_g: 1.2 },
      { 原料: "Se", 秤量_g: 3.4 },
    ]);
    const parts = resultPartsFromProps({ result: JSON.stringify(result) }, { keyValueHeaders: ["項目", "値"] });
    expect(parts.table?.headers).toEqual(["原料", "秤量_g"]);
    expect(parts.table?.rows.length).toBe(2);
  });

  it("1 件のオブジェクトは 2 列の表になる", () => {
    const result = toCallToolResult({ 合計_g: 10 });
    const parts = resultPartsFromProps({ result: JSON.stringify(result) }, { keyValueHeaders: ["項目", "値"] });
    expect(parts.table?.headers).toEqual(["項目", "値"]);
  });
});

describe("sha256Hex", () => {
  it("16 進 64 文字", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("isHtmlMaterial", () => {
  it("MIME か拡張子で見る。URL・会話・メモは除く", () => {
    expect(isHtmlMaterial({ mimeType: "text/html; charset=utf-8", name: "a" })).toBe(true);
    expect(isHtmlMaterial({ mimeType: "application/octet-stream", name: "a.HTM" })).toBe(true);
    expect(isHtmlMaterial({ mimeType: "text/plain", name: "a.txt" })).toBe(false);
    expect(isHtmlMaterial({ type: "url", mimeType: "text/html", name: "x.html" })).toBe(false);
  });
});

describe("長い HTML の名前読み", () => {
  // 閉じの無い開きが上限いっぱい（512 KB）並んでも固まらない
  it.each(["<title ", "<script ", "<script>", "<title>"])("%s の繰り返し", (unit) => {
    const html = unit.repeat(Math.floor((512 * 1024) / unit.length));
    const start = performance.now();
    expect(htmlBlockName(html, "a.html")).toBe("a");
    expect(performance.now() - start).toBeLessThan(3_000);
  });

  it("先の script を飛ばして書き置きと title を読む", () => {
    const html =
      '<script>let a = "<script>";</script ><TITLE lang="ja">題</title foo>' +
      '<script id="graphium-block" type="application/json">{"name":"表"}</script>';
    expect(parseBlockManifest(html)?.name).toBe("表");
    expect(htmlTitleOf(html)).toBe("題");
  });
});
