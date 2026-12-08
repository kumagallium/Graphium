import { describe, expect, it } from "vitest";
import {
  backupOutcomeText,
  backupProgressText,
  classifyBackupError,
  classifyBackupSummary,
  type BackupSummary,
} from "./backup-result";

const base: BackupSummary = {
  folderName: "Graphium-backup-20261208-101500",
  files: 3,
  bytes: 2048,
  failed: 0,
  skipped: 0,
  cancelled: false,
};

// キーと params をそのまま返す簡易 t
const t = (key: string, params?: Record<string, string>) =>
  params ? `${key}|${JSON.stringify(params)}` : key;

describe("classifyBackupSummary", () => {
  it("失敗が無ければ done", () => {
    expect(classifyBackupSummary(base).kind).toBe("done");
  });
  it("失敗があれば doneWithFailures", () => {
    expect(classifyBackupSummary({ ...base, failed: 2 }).kind).toBe("doneWithFailures");
  });
  it("飛ばしたものがあれば doneWithFailures（成功と出さない）", () => {
    const o = classifyBackupSummary({ ...base, skipped: 1 });
    expect(o.kind).toBe("doneWithFailures");
    expect(backupOutcomeText(o, t)).toContain('"skipped":"1"');
  });
  it("取り消しは失敗より優先", () => {
    expect(classifyBackupSummary({ ...base, failed: 2, cancelled: true }).kind).toBe("cancelled");
  });
});

describe("classifyBackupError", () => {
  it("BACKUP_DEST_INSIDE_ROOT は insideRoot", () => {
    expect(classifyBackupError("BACKUP_DEST_INSIDE_ROOT: 中には作れません").kind).toBe("insideRoot");
  });
  it("BACKUP_ALREADY_RUNNING は running", () => {
    expect(classifyBackupError("BACKUP_ALREADY_RUNNING: 実行中").kind).toBe("running");
  });
  it("その他は error（メッセージを保つ）", () => {
    expect(classifyBackupError(new Error("x"))).toEqual({ kind: "error", message: "x" });
  });
});

describe("文言", () => {
  it("done はフォルダ名・件数・サイズを渡す", () => {
    const text = backupOutcomeText(classifyBackupSummary(base), t);
    expect(text).toContain("settings.export.folderBackup.done");
    expect(text).toContain('"count":"3"');
    expect(text).toContain('"size":"2.0 KB"');
  });
  it("error は failed キーに本文を続ける", () => {
    expect(backupOutcomeText({ kind: "error", message: "boom" }, t)).toBe("settings.export.failed: boom");
  });
  it("進み具合", () => {
    expect(
      backupProgressText({ filesDone: 1, filesTotal: 4, bytesDone: 10, bytesTotal: 40 }, t),
    ).toContain('"total":"4"');
  });
});
