// note-app への配線（ソースの字面で守る）: AI の下書きの確定は、受け口の登録 → 溜める → 保存の来歴で ai_draft_adopt、
// 下書きを届けるとき書いたチャットのモデル名・会話 id を持ち回る、保存に失敗したら溜め直す

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(import.meta.dirname, "..", "..", "note-app.tsx"), "utf-8");

describe("note-app の配線: AI の下書きの確定", () => {
  it("メインのエディタに受け口を登録し、溜めて即保存する", () => {
    expect(source).toContain("setAiDraftAdoptHandler(mainEditor");
    expect(source).toContain("pendingAiDraftAdoptsRef.current.push(rec)");
    expect(source).toContain("saveNowRef.current?.()");
  });

  it("保存の来歴で recordAiDraftAdopts を通し、通常の記録はその土台から数える", () => {
    expect(source).toContain("recordAiDraftAdopts(doc, basePage, adopts)");
    expect(source).toContain("recordRevision(doc, basePage, actType");
  });

  it("保存に失敗した 2 つの経路（通常の保存・アンマウント時の書き出し）で溜め直す。成功では空にする", () => {
    expect(source.match(/restoreAiDraftAdopts\(\);/g)?.length).toBe(2);
    expect(source.match(/lastTakenAdoptsRef\.current = \[\];/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("下書きを届けるとき、run を送ったときのモデル名と会話 id を持ち回る（Python・カスタムブロックの両方）", () => {
    expect(source).toContain("runModelRef.current.set(runId, selectedModel)");
    expect(source).toContain("setPythonDraft(mainEditor, asked.blockId, pyCode, { model: draftModel, chatId: chatId ?? undefined })");
    expect(source).toContain("setMcpAppDraft(editor, res.entry.blockId, html, { model: draftModel, chatId: chatId ?? undefined })");
  });
});
