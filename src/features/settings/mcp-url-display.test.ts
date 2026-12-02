import { describe, expect, it } from "vitest";
import { maskUrlQuery } from "./mcp-url-display";

describe("maskUrlQuery", () => {
  it("クエリの値だけを伏せる", () => {
    expect(maskUrlQuery("https://mcp.tavily.com/mcp/?tavilyApiKey=tvly-secret")).toBe("https://mcp.tavily.com/mcp/?tavilyApiKey=…");
  });
  it("複数のパラメータはそれぞれ伏せる", () => {
    expect(maskUrlQuery("https://x.example/mcp?a=1&b=2")).toBe("https://x.example/mcp?a=…&b=…");
  });
  it("値の無い形は丸ごと伏せ、ハッシュの中身も伏せる", () => {
    expect(maskUrlQuery("https://x.example/mcp?token123#top")).toBe("https://x.example/mcp?…#…");
  });
  it("user:pass@ も伏せる", () => {
    expect(maskUrlQuery("https://user:pass@x.example/mcp?k=v")).toBe("https://…@x.example/mcp?k=…");
    expect(maskUrlQuery("https://user:pass@x.example/mcp")).toBe("https://…@x.example/mcp");
    expect(maskUrlQuery("https://x.example/a@b")).toBe("https://x.example/a@b");
  });
  it("クエリが無ければそのまま", () => {
    expect(maskUrlQuery("https://x.example/mcp")).toBe("https://x.example/mcp");
    expect(maskUrlQuery("https://x.example/mcp?")).toBe("https://x.example/mcp");
  });
  it("見た目と実際の接続先がずれる形でも、表示の host は実際の host と一致する", () => {
    const hostOf = (masked: string) => new URL(masked.replace("…@", "")).host;
    for (const raw of ["https://a:b@c@host.example/mcp", "https://evil.com\\@trusted.com/mcp", "https://trusted.com@evil.com/mcp"]) {
      expect(hostOf(maskUrlQuery(raw)), raw).toBe(new URL(raw).host);
    }
    expect(maskUrlQuery("https://a:b@c@host.example/mcp")).toBe("https://…@host.example/mcp");
    expect(maskUrlQuery("https://evil.com\\@trusted.com/mcp")).toBe("https://evil.com/@trusted.com/mcp");
  });
  it("解析できない URL は … だけ", () => {
    expect(maskUrlQuery("not a url?key=secret")).toBe("…");
  });
});
