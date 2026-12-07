import { afterEach, describe, expect, it } from "vitest";
import { mcpAppToMarkdown, setMcpAppSnapshotUrlResolver } from "./to-markdown";

const ctx = { children: [], inlines: [] };
const base = { props: { server: "chart-server", tool: "show_chart", input: '{"n":1}', snapshotFileId: "" } };
const text = (b: any) => (b.content ?? []).map((c: any) => c.text).join("");

afterEach(() => setMcpAppSnapshotUrlResolver(null));

describe("mcpAppToMarkdown", () => {
  it("設定の状態（server・tool が空）のブロックは何も出さない", () => {
    expect(mcpAppToMarkdown({ props: { server: "", tool: "", input: "{}", snapshotFileId: "" } }, ctx)).toEqual([]);
  });

  it("道具名（サーバー）の 1 行（コード書式）と入力の JSON コードブロックを出す", () => {
    const out = mcpAppToMarkdown(base, ctx);
    expect(out[0].type).toBe("paragraph");
    expect(text(out[0])).toBe("show_chart（chart-server）");
    expect(out[0].content.filter((c: any) => c.styles.code).map((c: any) => c.text)).toEqual(["show_chart", "chart-server"]);
    expect(out[1].type).toBe("codeBlock");
    expect(text(out[1])).toContain('"n": 1');
    expect(out).toHaveLength(2);
  });

  it("入力が空のオブジェクトならコードブロックを出さない", () => {
    expect(mcpAppToMarkdown({ props: { ...base.props, input: "{}" } }, ctx)).toHaveLength(1);
  });

  it("壊れた入力はそのまま出す", () => {
    const out = mcpAppToMarkdown({ props: { ...base.props, input: "{oops" } }, ctx);
    expect(text(out[1])).toBe("{oops");
  });

  it("名前の改行・見えない文字・バッククォートを除き、見出しや画像リンクとして生きない", () => {
    const out = mcpAppToMarkdown(
      { props: { ...base.props, tool: "x\n# 見出し\n![a](http://evil/x.png)`\u202Eab", server: "s\u200Bv" } },
      ctx,
    );
    expect(out[0].type).toBe("paragraph");
    const t = text(out[0]);
    expect(t).not.toMatch(/[\n\u202E\u200B`]/);
    // 全体が code スタイルの text に入っている（解釈されない）
    expect(out[0].content.every((c: any) => c.type === "text")).toBe(true);
    expect(out[0].content.filter((c: any) => c.styles.code).map((c: any) => c.text).join("")).toContain("![a](http://evil/x.png)");
    expect(out.some((b) => b.type === "image")).toBe(false);
  });

  it("入力のコードフェンスは閉じさせない", () => {
    const out = mcpAppToMarkdown({ props: { ...base.props, input: '{"a":"```\\n# h"}' } }, ctx);
    expect(text(out[1]).includes("```")).toBe(false);
  });

  it("静止画があって URL が解決できれば画像を足す（代替文字に記号を入れない）", () => {
    setMcpAppSnapshotUrlResolver((id) => (id === "a1" ? "local-media://a1" : undefined));
    const out = mcpAppToMarkdown({ props: { ...base.props, tool: "a](x)", snapshotFileId: "a1" } }, ctx);
    const img = out.find((b) => b.type === "image");
    expect(img?.props.url).toBe("local-media://a1");
    expect(img?.props.caption).not.toMatch(/[\[\]()]/);
  });

  it("URL が解決できなければ（画像でない素材を含む）画像は出さない", () => {
    const out = mcpAppToMarkdown({ props: { ...base.props, snapshotFileId: "a1" } }, ctx);
    expect(out.some((b) => b.type === "image")).toBe(false);
  });
});

describe("mcpAppToMarkdown: 道具の結果", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ n: i, sq: i * i }));
  const withResult = (result: unknown) => ({ props: { ...base.props, result: JSON.stringify(result) } });

  it("表になる結果は表で出し、50 行を超えた分は行数だけ書く", () => {
    const out = mcpAppToMarkdown(withResult({ content: [], structuredContent: { result: rows } }), ctx);
    const table = out.find((b) => b.type === "table");
    expect(table?.content.rows).toHaveLength(51); // 見出し + 50 行
    expect(table?.content.headerRows).toBe(1);
    expect(text(out[out.length - 1])).toContain("10");
  });

  it("文字の結果はコード（書き出し先で記法として読まれない）、入れ子の JSON は JSON のコードで出す", () => {
    const outText = mcpAppToMarkdown(withResult({ content: [{ type: "text", text: "# 一\n\n二" }] }), ctx);
    expect(outText.slice(2).map((b) => b.type)).toEqual(["codeBlock"]);
    expect(outText[2].props.language).toBe("text");
    const outJson = mcpAppToMarkdown(withResult({ content: [], structuredContent: { a: { b: 1 } } }), ctx);
    expect(outJson[2].type).toBe("codeBlock");
    expect(outJson[2].props.language).toBe("json");
  });

  it("結果を残していない・エラーのブロックはこれまでどおり（名前と入力だけ）", () => {
    expect(mcpAppToMarkdown({ props: { ...base.props, result: "", resultOmitted: true } }, ctx)).toHaveLength(2);
    expect(mcpAppToMarkdown(withResult({ isError: true, content: [{ type: "text", text: "boom" }] }), ctx)).toHaveLength(2);
  });
});
