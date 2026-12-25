import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { canOpenInApp, isOpenInAppBlockedError, OPEN_IN_APP_EXTS, openInAppFailureKey } from "./open-in-app";

vi.mock("../../lib/platform", () => ({ isTauri: vi.fn(() => true) }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({ id: "filesystem" }) }));

describe("openInAppFailureKey", () => {
  it("Rust が実行ファイルの拡張子で断ったときは専用の文言にする", () => {
    // Tauri の invoke は Err(String) を文字列のまま reject する
    expect(isOpenInAppBlockedError("blocked-executable-type:bat")).toBe(true);
    expect(openInAppFailureKey("blocked-executable-type:exe")).toBe("asset.openInAppBlocked");
  });

  it("それ以外の失敗は従来の文言", () => {
    expect(openInAppFailureKey("アプリで開けませんでした: x")).toBe("asset.openInAppFailed");
    expect(openInAppFailureKey(new Error("boom"))).toBe("asset.openInAppFailed");
    expect(openInAppFailureKey(undefined)).toBe("asset.openInAppFailed");
  });
});

describe("canOpenInApp", () => {
  const doc = (name: string) => canOpenInApp({ type: "document", name });

  it("許可一覧の拡張子の文書には出す", () => {
    for (const name of ["report.docx", "REPORT.DOCX", "a.xls", "a.ppt", "a.pages"]) {
      expect(doc(name), name).toBe(true);
    }
  });

  it("名前の拡張子が開けないと分かる種類なら出さない", () => {
    for (const name of ["a.pyzw", "a.pyz", "a.docm", "a.xlsb", "a.svg", "a.html", "a.exe ", "a.pyzw."]) {
      expect(doc(name), name).toBe(false);
    }
  });

  it("名前を付け替えて拡張子が無くなった文書には、今までどおり出す", () => {
    for (const name of ["第1回の報告", "2024.12.23 の測定", "試料 No.3"]) {
      expect(doc(name), name).toBe(true);
    }
  });

  // 開くときに本体の拡張子が足されるので、「.」を含むだけの名前では隠さない
  it("英字入りの「.」以降がある名前へ付け替えた文書にも出す", () => {
    for (const name of ["XRD Sample.No3", "報告.v2", "Meeting with Dr.Smith", "report.final"]) {
      expect(doc(name), name).toBe(true);
    }
  });

  it("本体の種類が分かる文書は、付け替えた名前の末尾を見ない", () => {
    const mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    for (const name of ["見積 example.com", "解析.app", "第3回.action", "使い方 index.html"]) {
      expect(canOpenInApp({ type: "document", name, mimeType }), name).toBe(true);
    }
  });

  it("本体の種類が開けるものと分からなければ、今までどおり隠す", () => {
    const mimeType = "application/vnd.ms-word.document.macroEnabled.12";
    for (const name of ["a.docm", "解析.app"]) {
      expect(canOpenInApp({ type: "document", name, mimeType }), name).toBe(false);
    }
  });

  it("旧形式の MIME は本体の拡張子が決まらないので、名前で判定する", () => {
    for (const [name, mimeType] of [
      ["a.xlt", "application/vnd.ms-excel"],
      ["a.dot", "application/msword"],
      ["a.pot", "application/vnd.ms-powerpoint"],
      ["a.pps", "application/vnd.ms-powerpoint"],
    ]) {
      expect(canOpenInApp({ type: "document", name, mimeType }), name).toBe(false);
    }
    for (const [name, mimeType] of [
      ["a.doc", "application/msword"],
      ["a.xls", "application/vnd.ms-excel"],
      ["a.ppt", "application/vnd.ms-powerpoint"],
      ["第1回の報告", "application/msword"],
    ]) {
      expect(canOpenInApp({ type: "document", name, mimeType }), name).toBe(true);
    }
  });

  it("文書でない素材には出さない", () => {
    expect(canOpenInApp({ type: "other", name: "a.docx" })).toBe(false);
  });
});

// Rust と TS の許可一覧のずれを、ソースを読んで突き合わせる（ビルドが別でコンパイラは検査できない）
describe("OPEN_IN_APP_EXTS ↔ Rust の許可一覧", () => {
  it("PLACE_OPENABLE_EXTS と MATERIAL_OPENABLE_EXTRA_EXTS を合わせたものと一致する", () => {
    const rs = readFileSync(new URL("../../../src-tauri/src/lib.rs", import.meta.url), "utf8");
    const rust = ["PLACE_OPENABLE_EXTS", "MATERIAL_OPENABLE_EXTRA_EXTS"].flatMap((constName) => {
      const m = new RegExp(`const ${constName}[^=]*=\\s*&\\[([^\\]]+)\\]`).exec(rs);
      expect(m, `${constName} が lib.rs に無い`).toBeTruthy();
      return [...m![1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    });
    expect([...OPEN_IN_APP_EXTS].sort()).toEqual(rust.sort());
  });
});
