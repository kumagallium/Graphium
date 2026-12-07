// 別の共有フォルダへ移す操作（handleMoveShared）の関所の配線のテスト。
//
// note-app.tsx は単体で描画できる大きさではないので、note-app.proposals.wiring.test と同じく
// **ソースの字面** で不変条件を守る。移した先には封筒がまだ無く、shareNote の関所（共有側の本文の版）は
// 元のフォルダの本文を見ない。移すと元の本文は消えるので、元のフォルダの本文が新しい版なら、
// 何も書く前に止める（この確認が書き込みより後ろへ動く・return が消えると、新しい版の本文を壊す）。

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(import.meta.dirname, "..", "..", "note-app.tsx"), "utf-8");

/** handleMoveShared の本体（定義から、依存配列の行まで） */
function moveBody(): string {
  const start = source.indexOf("const handleMoveShared = useCallback(async (toRoot: string) => {");
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf("}, [sharedRefState, sharedAuthor, moveFromRoot,", start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("handleMoveShared の関所", () => {
  const body = moveBody();
  const gate = "isSharedCopyNewer(sharedRefState.id, moveFromRoot)";

  it("元のフォルダの本文の確認が、文書の組み立て・共有の書き込み・共有解除より前にある", () => {
    const gateAt = body.indexOf(gate);
    expect(gateAt).toBeGreaterThan(-1);
    for (const later of ["buildDocument()", "(isWikiDoc ? shareKnowledge : shareNote)(", "unshareEntry("]) {
      const at = body.indexOf(later);
      expect(at, later).toBeGreaterThan(-1);
      expect(gateAt, later).toBeLessThan(at);
    }
  });

  it("確認は元のフォルダ（moveFromRoot）に対して行い、真のときは新しい版のエラーを出して return する", () => {
    const gateAt = body.indexOf(`if (await ${gate}) {`);
    expect(gateAt).toBeGreaterThan(-1);
    const block = body.slice(gateAt, body.indexOf("\n      }", gateAt));
    expect(block).toContain('window.alert(t("share.failed") + ": " + NEWER_SHARED_COPY_ERROR);');
    expect(block).toContain("return;");
    // alert のあとに return（エラーを出すだけで先へ進まない）
    expect(block.indexOf("return;")).toBeGreaterThan(block.indexOf("window.alert("));
  });

  it("確認は共有中のビジー表示の中（finally で戻る）にあり、移し先と同じフォルダのときの早期 return の後ろにある", () => {
    const busyAt = body.indexOf("setShareBusy(true);");
    const tryAt = body.indexOf("try {", busyAt);
    const gateAt = body.indexOf(gate);
    expect(busyAt).toBeGreaterThan(-1);
    expect(tryAt).toBeGreaterThan(busyAt);
    expect(gateAt).toBeGreaterThan(tryAt);
    expect(body.indexOf("toRoot === moveFromRoot")).toBeLessThan(busyAt);
    expect(body.indexOf("} finally {")).toBeGreaterThan(gateAt);
  });

  it("関数とエラー文は、共有の入口と版の関所から取り込んでいる", () => {
    expect(source).toMatch(/import \{ isNewerDocumentVersion, NEWER_SHARED_COPY_ERROR \} from "\.\/lib\/document-version-gate";/);
    expect(source).toMatch(/import \{\s*shareNote,\s*isSharedCopyNewer,/);
  });
});
