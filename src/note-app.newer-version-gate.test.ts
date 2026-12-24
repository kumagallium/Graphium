// 関所（メインエディタ）: 新しい版のページは、読むだけで開き、書かない。
// 【これは字面の検査です】動きを実際に確かめるものではなく、判定の行が消えたり別の式に変わったりしたら
// 気づくための番人。動きそのものは、保存先の口・ピーク・ufm・各純関数のテストが確かめる。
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
    // テンプレートの閲覧（読むだけ）も同じ「書かない」判定に入る
    expect(source).toContain("const noWrite = newerVersion || unknownBlocksLocked || templateViewOnly;");
    expect(source).toContain("const readOnlyPage = archived || trashed || noWrite;");
  });

  it("知らない種類のブロックは、掃除の前の initialDoc から数え、番号が新しいノートには付けない", () => {
    expect(source).toContain("unknownBlockTypesOf(initialDoc)");
    expect(source).toContain(`!newerVersion && unknownBlockTypes.length > 0 && unlockedUnknownFor !== (fileId ?? "")`);
  });

  it("SandboxEditor と SourceDateLine の editable は readOnlyPage を使う", () => {
    // 層（メモの引用・画像の注釈・新しいバージョンの知らせ）と SandboxEditor・SourceDateLine の 5 か所。
    // SandboxEditor と SourceDateLine は、版に戻している間も編集させない
    expect(source.match(/editable=\{!readOnlyPage\}/g)?.length).toBe(3);
    expect(source.match(/editable=\{!readOnlyPage && !restoring\}/g)?.length).toBe(2);
  });

  it("handleSave と flushPending は、新しい版なら書かずに返す", () => {
    expect(head("const handleSave = useCallback(async (): Promise<boolean> => {")).toContain("if (noWrite) return true;");
    expect(head("const flushPending = useCallback((ready: Promise<boolean>")).toContain("if (noWrite || restoringRef.current) return;");
  });

  it("帯を出し、共有を止める", () => {
    expect(source).toMatch(/\{newerVersion && \(\s*<NewerVersionBanner/);
    expect(head("const handleShare = useCallback(async (chosenRoot?: string, options?: { quiet?: boolean }) => {")).toContain("if (newerVersion)");
  });

  it("題の入力・メモ・音声・選択の保存は、読むだけの判定に入っている", () => {
    expect(head("const handleTitleChange = useCallback(", 400)).toContain("if (noWrite || trashed || restoreLockRef.current) return;");
    expect(source).toMatch(/const canWriteNoteMemo = [^;]*!readOnlyPage;/);
    expect(source).toMatch(/const canSaveSelection = [^;]*!readOnlyPage[^;]*;/);
    expect(source).toContain("archived: !!archived || newerVersion");
  });

  it("追記・提案の取り下げは、新しい版のページを断る", () => {
    expect(source).toContain("if (open && open.isReadOnly?.()) return false;");
    expect(source).toContain("if (isNewerDocumentVersion(doc)) return false;");
    expect(head("const handleWithdrawProposal = useCallback(", 700)).toContain("if (newerVersion)");
  });

  it("再生成と版に戻すは、新しい版のページを作り直さない", () => {
    expect(source).toMatch(/if \(isNewerDocumentVersion\(doc\)\) \{\s*return \{ ok: false, error: tStatic\("noteVersionGate\.notChanged"\) \};/);
    expect(source.match(/isNewerDocumentVersion\(current\)/g)?.length).toBe(2);
  });
});
