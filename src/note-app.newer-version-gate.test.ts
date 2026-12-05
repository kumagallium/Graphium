// 関所（メインエディタ）: 新しい版のページは、読むだけで開き、書かない。
// note-app.tsx は単体で描画できないので、ソースの字面で、守る 4 点を見る
// （ピークは side-peek.newer-version.test.tsx、保存先の口は storage/providers/version-gate.test.ts が実際に動かす）。
//   1. 版が新しいかを、読み込んだ文書（initialDoc）から判定し、編集不可の判定（readOnlyPage）に入れる
//   2. 編集できるかの判定（SandboxEditor の editable）は readOnlyPage を使う
//   3. handleSave と flushPending は、新しい版なら書かずに返す
//   4. 帯を出す・共有を止める

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(import.meta.dirname, "note-app.tsx"), "utf-8");

/** 名前つきの useCallback の本体の先頭付近（関数の頭 600 字）を返す */
function head(marker: string, size = 600): string {
  const at = source.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  return source.slice(at, at + size);
}

describe("note-app.tsx の関所", () => {
  it("新しい版かを initialDoc から判定し、読むだけの判定に入れる", () => {
    expect(source).toContain("const newerVersion = isNewerDocumentVersion(initialDoc);");
    expect(source).toContain("const readOnlyPage = archived || trashed || newerVersion;");
  });

  it("SandboxEditor と SourceDateLine の editable は readOnlyPage を使う", () => {
    expect(source.match(/editable=\{!readOnlyPage\}/g)?.length).toBe(3);
  });

  it("handleSave と flushPending は、新しい版なら書かずに返す", () => {
    expect(head("const handleSave = useCallback(async (): Promise<boolean> => {")).toContain("if (newerVersion) return true;");
    expect(head("const flushPending = useCallback((ready: Promise<boolean>")).toContain("if (newerVersion) return;");
  });

  it("帯を出し、共有を止める", () => {
    expect(source).toMatch(/\{newerVersion && \(\s*<NewerVersionBanner/);
    expect(head("const handleShare = useCallback(async (chosenRoot?: string) => {")).toContain("if (newerVersion)");
  });

  it("再生成と版に戻すは、新しい版のページを作り直さない", () => {
    expect(source).toMatch(/if \(isNewerDocumentVersion\(doc\)\) \{\s*return \{ ok: false, error: tStatic\("noteVersionGate\.notChanged"\) \};/);
    expect(source.match(/isNewerDocumentVersion\(current\)/g)?.length).toBe(2);
  });
});
