import { describe, expect, it } from "vitest";
import type { CaptureEntry } from "../mobile-capture/capture-store";
import { buildRecords } from "./from-indexes";

function memo(id: string, over: Partial<CaptureEntry> = {}): CaptureEntry {
  return { id, text: `本文 ${id}`, createdAt: "2026-11-17T04:00:00.000Z", ...over };
}

const conn = { key: "a|b", a: "a", b: "b", at: "2026-11-18T00:00:00.000Z", note: "同じ現象" };

describe("buildRecords の残したつながり", () => {
  it("2 つのメモが両方あれば、残した日時の行になる", () => {
    const records = buildRecords({ notes: [], media: [], captures: [memo("a"), memo("b")], connections: [conn] });
    const row = records.find((r) => r.id === "connection:a|b");
    expect(row).toBeDefined();
    expect(row!.kind).toBe("memo");
    expect(row!.origin).toBe("connection");
    expect(row!.at).toBe(conn.at);
    expect(row!.pair).toEqual({ a: "本文 a", b: "本文 b", note: "同じ現象" });
  });

  it("一言が無ければ pair に note を入れない", () => {
    const records = buildRecords({
      notes: [],
      media: [],
      captures: [memo("a"), memo("b")],
      connections: [{ key: "a|b", a: "a", b: "b", at: conn.at }],
    });
    expect(records.find((r) => r.id === "connection:a|b")!.pair).toEqual({ a: "本文 a", b: "本文 b" });
  });

  it("片方が無い・deletedAt のときは行を作らない", () => {
    const missing = buildRecords({ notes: [], media: [], captures: [memo("a")], connections: [conn] });
    expect(missing.some((r) => r.id.startsWith("connection:"))).toBe(false);
    const deleted = buildRecords({
      notes: [],
      media: [],
      captures: [memo("a"), memo("b", { deletedAt: "2026-11-19T00:00:00.000Z" })],
      connections: [conn],
    });
    expect(deleted.some((r) => r.id.startsWith("connection:"))).toBe(false);
  });

  it("connections を渡さなければ行は増えない", () => {
    const records = buildRecords({ notes: [], media: [], captures: [memo("a"), memo("b")] });
    expect(records.map((r) => r.id).sort()).toEqual(["memo:a", "memo:b"]);
  });
});
