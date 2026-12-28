import { describe, expect, it, vi } from "vitest";
import type { SummaryDoc } from "../meeting-recorder/artifacts";
import { BODY_ENOUGH_CHARS, resolveNoteTitleSource } from "./title-source";

const paragraph = (text: string) => ({ id: text, type: "paragraph", content: [{ type: "text", text, styles: {} }], children: [] });
const recording = (fileId: string, props: Record<string, unknown> = {}) => ({
  id: `b-${fileId}`,
  type: "meetingTranscript",
  props: { fileId, ...props },
  children: [],
});
const doc = (...blocks: unknown[]) => ({ pages: [{ blocks }] }) as any;
const summary = (over: Partial<SummaryDoc> = {}): SummaryDoc => ({
  version: 1,
  createdAt: "",
  model: "m",
  basedOn: "transcript",
  overview: "加水率を佐藤さんと決めた",
  decisions: [],
  todos: [],
  issues: [],
  ...over,
});
const deps = (s: SummaryDoc | null) => ({ readSummary: vi.fn(async () => s), maskTerms: ["佐藤"], language: "ja" as const });

describe("resolveNoteTitleSource", () => {
  it("本文が十分あれば本文だけを読み、録音のまとめは読まない", async () => {
    const d = deps(summary());
    const body = "あ".repeat(BODY_ENOUGH_CHARS);
    expect(await resolveNoteTitleSource(doc(recording("r1"), paragraph(body)), d)).toEqual({ status: "ready", text: body, model: "base" });
    expect(d.readSummary).not.toHaveBeenCalled();
  });

  it("本文が空の音声ノートは、まとめを声の記録のモデルに読ませる", async () => {
    const r = await resolveNoteTitleSource(doc(recording("r1"), paragraph("")), deps(summary()));
    expect(r).toEqual({ status: "ready", text: "加水率を佐藤さんと決めた", model: "voice" });
  });

  it("短いメモがあれば、まとめと一緒に読ませる", async () => {
    const r = await resolveNoteTitleSource(doc(recording("r1"), paragraph("議題: 加水率")), deps(summary()));
    expect(r).toMatchObject({ model: "voice", text: "議題: 加水率\n\n加水率を佐藤さんと決めた" });
  });

  it("伏せる設定なら、伏せずに作ったまとめは使わない", async () => {
    const note = doc(recording("r1", { maskSensitive: true }));
    expect(await resolveNoteTitleSource(note, deps(summary()))).toEqual({ status: "needsSummary" });
    const r = await resolveNoteTitleSource(note, deps(summary({ masked: true })));
    expect(r.status === "ready" && r.text).not.toContain("佐藤");
  });

  it("まとめを本文に書き出してあれば、元のまとめに戻らない", async () => {
    const d = deps(summary());
    const r = await resolveNoteTitleSource(doc(recording("r1", { summaryBlockIds: '["x"]' }), paragraph("直した文")), d);
    expect(r).toEqual({ status: "ready", text: "直した文", model: "base" });
    expect(d.readSummary).not.toHaveBeenCalled();
  });

  it("まとめが無い録音と、何も無いノートを区別する", async () => {
    expect(await resolveNoteTitleSource(doc(recording("r1")), deps(null))).toEqual({ status: "needsSummary" });
    expect(await resolveNoteTitleSource(doc(recording("")), deps(null))).toEqual({ status: "empty" });
  });
});
