import { describe, expect, it } from "vitest";
import { blockedExtOfName } from "./blocked-material-exts";

describe("blockedExtOfName", () => {
  it("Python のアーカイブ・キー操作の自動化・サンドボックス設定を断る", () => {
    expect(blockedExtOfName("解析結果.pyz")).toBe("pyz");
    expect(blockedExtOfName("report.PYZW")).toBe("pyzw");
    expect(blockedExtOfName("a.ahk")).toBe("ahk");
    expect(blockedExtOfName("a.wsb")).toBe("wsb");
  });

  it("解析用の .py と文書は断らない", () => {
    expect(blockedExtOfName("fit.py")).toBeNull();
    expect(blockedExtOfName("report.docx")).toBeNull();
  });
});
