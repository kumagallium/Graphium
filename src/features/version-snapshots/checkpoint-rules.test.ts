import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import {
  CHECKPOINT_RULES,
  checkpointsToDrop,
  decideCheckpoint,
  hasEmptyBody,
  isLargeRemoval,
  type CheckpointMeta,
} from "./checkpoint-rules";

const para = (id: string, text: string) => ({ id, type: "paragraph", content: [{ type: "text", text, styles: {} }], children: [] });
const doc = (blocks: unknown[], modifiedAt = "2026-01-01T00:00:00.000Z", title = "t") =>
  ({ version: 6, title, createdAt: modifiedAt, modifiedAt, pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;
const later = "2026-01-01T00:01:00.000Z";
const NOW = new Date(2026, 5, 15, 12, 0, 0).getTime();
const MIN = 60_000;

describe("大きく消えたかの判断", () => {
  const five = ["a", "b", "c", "d", "e"].map((id) => para(id, "x"));
  it("ブロックが 3 個かつ 3 割以上消えると大きい", () => {
    expect(isLargeRemoval(doc(five), doc(five.slice(3)))).toBe(true);
    expect(isLargeRemoval(doc(five), doc(five.slice(2)))).toBe(false);
  });
  it("表のセルの文字も数える", () => {
    const table = (text: string) => ({ id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text }], { type: "tableCell", content: [{ type: "text", text }] }] }] } });
    expect(isLargeRemoval(doc([table("x".repeat(150))]), doc([table("")]))).toBe(true);
  });
  it("空の段落だけは空。画像だけは空ではない", () => {
    expect(hasEmptyBody(doc([para("a", "")]))).toBe(true);
    expect(hasEmptyBody(doc([{ id: "i", type: "image", props: {} }]))).toBe(false);
  });
});

describe("取る時機", () => {
  const prev = doc([para("a", "元")]);
  const next = doc([para("a", "元と追記")], later);
  const clock = { lastWriteAt: NOW, lastTakenAt: NOW };

  it("起動後の最初の書き込みで取る", () => {
    expect(decideCheckpoint(prev, next, NOW, undefined)?.take).toBe(true);
  });
  it("10 分空くと取る。空かなければ取らない", () => {
    expect(decideCheckpoint(prev, next, NOW + 9 * MIN, clock)?.take).toBe(false);
    expect(decideCheckpoint(prev, next, NOW + 10 * MIN, clock)?.take).toBe(true);
  });
  it("書き続けて 30 分で取る", () => {
    const writing = { lastWriteAt: NOW + 29 * MIN, lastTakenAt: NOW };
    expect(decideCheckpoint(prev, next, NOW + 30 * MIN, writing)?.take).toBe(true);
  });
  it("全部消すと、直後でも「消す前」で取る", () => {
    expect(decideCheckpoint(doc([para("a", "x".repeat(300))]), doc([para("z", "")], later), NOW + 1, clock))
      .toMatchObject({ take: true, reason: "before_removal" });
  });
  it("空の本文は取らない", () => {
    expect(decideCheckpoint(doc([para("a", "")]), next, NOW, undefined)?.take).toBe(false);
  });
  it("フォルダだけの変更・中身が同じ書き込みは何もしない", () => {
    expect(decideCheckpoint(prev, { ...next, modifiedAt: prev.modifiedAt }, NOW, undefined)).toBeNull();
    expect(decideCheckpoint(prev, { ...prev, modifiedAt: later, noteContexts: ["x"] }, NOW, undefined)).toBeNull();
  });
});

describe("間引き", () => {
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour).toISOString();
  const meta = (id: string, content: string, taken = content, reason?: "before_removal"): CheckpointMeta =>
    ({ id, noteId: "n", contentAt: content, takenAt: taken, contentHash: id, ...(reason ? { reason } : {}) });

  it("今日の分は全部残す", () => {
    expect(checkpointsToDrop([meta("a", at(15, 1)), meta("b", at(15, 2))], NOW).size).toBe(0);
  });
  it("翌日は日ごとに最新の 1 件と「消す前」だけ残す", () => {
    const metas = [meta("a", at(14, 1), at(14, 1), "before_removal"), meta("b", at(14, 2)), meta("c", at(14, 3))];
    expect([...checkpointsToDrop(metas, NOW)]).toEqual(["b"]);
  });
  it("期限は取った時刻で数える（古い内容を今日取った控えは残る）", () => {
    const old = new Date(2025, 0, 1).toISOString();
    expect(checkpointsToDrop([meta("a", old, at(15, 1))], NOW).size).toBe(0);
    expect(checkpointsToDrop([meta("b", old, old)], NOW).has("b")).toBe(true);
  });
  it("今日の分が上限を超えたら「消す前」でない古いものから外す", () => {
    const metas = [meta("keep", at(15, 0), at(15, 0), "before_removal")];
    for (let i = 0; i < CHECKPOINT_RULES.maxToday; i++) {
      const t = new Date(2026, 5, 15, 1, i).toISOString();
      metas.push(meta(`m${i}`, t));
    }
    expect([...checkpointsToDrop(metas, NOW)]).toEqual(["m0"]);
  });
});
